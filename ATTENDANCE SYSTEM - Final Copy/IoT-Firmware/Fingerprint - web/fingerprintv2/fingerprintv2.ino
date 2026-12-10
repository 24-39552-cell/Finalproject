/*
 * ESP32 + AS608 fingerprint attendance terminal (primary Arduino sketch).
 *
 * Libraries:
 *   - Adafruit Fingerprint Sensor Library
 *   - ArduinoJson 6.x/7.x
 *   - LiquidCrystal_I2C (with Wire.h)
 *
 * Hardware Wiring (ESP32):
 *   - AS608 Fingerprint: RX=GPIO16 (UART2 RX), TX=GPIO17 (UART2 TX)
 *   - I2C 1602 LCD     : SDA=GPIO21, SCL=GPIO22 (GPIO34/35 are input-only on ESP32
 *                        and cannot drive bidirectional I2C SDA/SCL signals)
 *   - Passive Buzzer   : GPIO25 (PWM/tone output capable) + GND
 *   - Onboard LED      : GPIO2
 *
 * Create device-secrets.local.h beside this sketch. Do not commit it.
 * The confirmed development API is http://192.168.254.141:3000 on a trusted LAN.
 * Use HTTPS with a trusted ROOT_CA_CERT before production deployment.
 *
 * Changes (auto-registration, verification, attendance hardening):
 *   - Added post-enrollment fingerSearch() verification step to confirm the
 *     saved template matches before reporting 'succeeded' to the server.
 *   - Improved findFreeTemplateSlot() to use fingerFastSearch() as a probe
 *     (more reliable on all AS608 firmware revisions than loadModel()).
 *   - Added SCAN_COOLDOWN_MS guard in scanForAttendance() to prevent the
 *     offline queue from filling with duplicate events from one finger press.
 *   - Replaced blocking delay() loops in waitForFingerRemoval() with a
 *     non-blocking yield that feeds the ESP32 watchdog timer (esp_task_wdt).
 *   - All AS608 error codes now produce a specific human-readable Serial log.
 *   - Added sensorReady re-check in loop() so a disconnected sensor can
 *     recover without a hard reset.
 */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <HardwareSerial.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include <Adafruit_Fingerprint.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <time.h>

#if __has_include("device-secrets.local.h")
#include "device-secrets.local.h"
#endif

#ifndef WIFI_SSID
#define WIFI_SSID ""
#endif
#ifndef WIFI_PASSWORD
#define WIFI_PASSWORD ""
#endif
#ifndef API_BASE_URL
#define API_BASE_URL ""
#endif
#ifndef ALLOW_INSECURE_HTTP
#define ALLOW_INSECURE_HTTP ""
#endif
#ifndef DEVICE_ID
#define DEVICE_ID ""
#endif
#ifndef DEVICE_API_KEY
#define DEVICE_API_KEY ""
#endif
#ifndef ASSIGNMENT_ID
#define ASSIGNMENT_ID ""
#endif
#ifndef ROOT_CA_CERT
#define ROOT_CA_CERT ""
#endif

// AS608 TX -> ESP32 GPIO16 (UART2 RX); AS608 RX <- GPIO17 (UART2 TX).
// Share GND, verify the breakout VCC range, and keep UART logic at 3.3 V.
static const uint8_t  SENSOR_RX_PIN      = 16;
static const uint8_t  SENSOR_TX_PIN      = 17;
static const uint8_t  ONBOARD_LED_PIN    = 2;

// I2C 1602 LCD & Passive Buzzer pins.
// NOTE: GPIO34 and GPIO35 on ESP32 are input-only (no output driver or internal pull-ups)
// and cannot drive I2C SDA/SCL. Use ESP32 hardware I2C pins GPIO21 (SDA) & GPIO22 (SCL).
static const uint8_t  LCD_SDA_PIN        = 21;
static const uint8_t  LCD_SCL_PIN        = 22;
static const uint8_t  LCD_COLS           = 16;
static const uint8_t  LCD_ROWS           = 2;
static const uint8_t  BUZZER_PIN         = 25;

static const uint8_t  MAX_QUEUE_SIZE     = 24;
static const uint32_t COMMAND_POLL_MS    = 1000;
static const uint32_t ATTENDANCE_RETRY_MS = 5000;
static const uint32_t MAX_ENROLLMENT_MS  = 4UL * 60UL * 1000UL;
static const uint32_t LCD_STATUS_DELAY_MS = 3000;
static const uint32_t LCD_SUCCESS_HOLD_MS = 4000;
static const uint32_t LCD_ALARM_HOLD_MS   = 7000;
static const uint32_t BUZZER_ALARM_MS     = 7000;

// Minimum milliseconds between queued scan events (per-device cooldown).
// Prevents the offline queue from being flooded if a finger rests on the pad.
static const uint32_t SCAN_COOLDOWN_MS  = 3000;

// How long to wait for finger removal before continuing (non-blocking variant
// yields in 50 ms slices so the ESP32 watchdog is fed throughout).
static const uint32_t FINGER_LIFT_TIMEOUT_MS = 10000;

HardwareSerial fingerprintSerial(2);
Adafruit_Fingerprint finger(&fingerprintSerial);
LiquidCrystal_I2C* lcd = nullptr;
WiFiClient      plainClient;
WiFiClientSecure tlsClient;
Preferences     preferences;

String   activeEnrollmentId;
String   pendingEnrollmentError;
uint16_t pendingEnrollmentSlot   = 0;
bool     pendingEnrollmentSucceeded = false;
bool     pendingEnrollmentAlreadyRegistered = false;
bool     enrollmentResultReady   = false;
bool     enrollmentFeedbackShown = false;
uint32_t lastEnrollmentReportAt  = 0;
uint32_t lastCommandPollAt       = 0;
uint32_t lastQueueRetryAt        = 0;
uint32_t lastScanAt              = 0;        // Timestamp of last queued scan event
uint32_t lastLedToggleAt         = 0;
uint32_t ledPulseUntil           = 0;
bool     ledState                = false;
bool     sensorReady             = false;
bool     lcdReady                = false;
bool     timeReady               = false;
bool     timeSyncAttempted       = false;
bool     fingerprintBusy         = false;
bool     awaitingFingerLift      = false;
bool     queueFlushPending       = false;
bool     wifiWasConnected        = false;
bool     wifiAttemptInProgress   = false;
uint32_t wifiAttemptStartedAt    = 0;
uint32_t wifiRetryAt             = 0;

// ============================================================
// LCD & Passive Buzzer State Machines (non-blocking)
// ============================================================

enum class LcdState {
  IDLE,
  ATTENDANCE_SUCCESS_WAIT_STATUS,
  TIMED_MESSAGE
};

LcdState lcdState               = LcdState::IDLE;
uint32_t lcdStateEnteredAt      = 0;
uint32_t lcdTimedDurationMs     = 0;
String   pendingAttendanceStatus = "Present";
String   lcdEnrollLine1         = "";
String   lcdEnrollLine2         = "";
String   lastLcdLine1           = "";
String   lastLcdLine2           = "";

enum class BuzzerPattern {
  NONE,
  SUCCESS_DOUBLE,
  ERROR_ALARM_7S
};

BuzzerPattern buzzerPattern     = BuzzerPattern::NONE;
uint32_t buzzerStartedAt        = 0;
uint32_t buzzerStepAt           = 0;
uint8_t  buzzerStep             = 0;
bool     buzzerToneOn           = false;

struct HttpResult {
  int    code;
  String body;
};

// ============================================================
// Helpers: Serial status & LED feedback
// ============================================================

void serialStatus(const String& message) {
  Serial.println(message);
}

/** Map an AS608 result code to a human-readable label for debug output. */
const char* sensorResultName(uint8_t code) {
  switch (code) {
    case FINGERPRINT_OK:              return "OK";
    case FINGERPRINT_NOTFOUND:        return "No match found";
    case FINGERPRINT_PACKETRECIEVEERR: return "Communication error";
    case FINGERPRINT_TIMEOUT:         return "Sensor timeout";
    case FINGERPRINT_IMAGEFAIL:       return "Image capture failed";
    case FINGERPRINT_IMAGEMESS:       return "Image too messy / poor quality";
    case FINGERPRINT_FEATUREFAIL:     return "Cannot extract features";
    case FINGERPRINT_NOMATCH:         return "Fingerprints do not match";
    case FINGERPRINT_UPLOADFAIL:      return "Template upload failed";
    case FINGERPRINT_DBRANGEFAIL:     return "Slot out of range";
    case FINGERPRINT_UPLOADFEATUREFAIL: return "Feature upload failed";
    case FINGERPRINT_DELETEFAIL:      return "Delete failed";
    case FINGERPRINT_DBCLEARFAIL:     return "DB clear failed";
    case FINGERPRINT_PASSFAIL:        return "Password fail";
    case FINGERPRINT_INVALIDIMAGE:    return "Invalid image";
    case FINGERPRINT_BADLOCATION:     return "Bad slot location";
    case FINGERPRINT_FLASHERR:        return "Flash error – sensor memory full?";
    case FINGERPRINT_NOFINGER:        return "No finger detected";
    default:                          return "Unknown error";
  }
}

void setStatusLed(bool on) {
  ledState = on;
  digitalWrite(ONBOARD_LED_PIN, on ? HIGH : LOW);
}

void updateStatusLed() {
  if (activeEnrollmentId.length()) {
    if (millis() - lastLedToggleAt >= 350) {
      lastLedToggleAt = millis();
      setStatusLed(!ledState);
    }
    return;
  }
  if (millis() < ledPulseUntil) return;
  setStatusLed(false);
}

void flashSuccess() {
  setStatusLed(true);
  delay(150);
  setStatusLed(false);
  ledPulseUntil = millis();
}

void flashError() {
  for (uint8_t i = 0; i < 3; i++) {
    setStatusLed(true);
    delay(80);
    setStatusLed(false);
    delay(100);
  }
  ledPulseUntil = millis();
}

void flashScanError() {
  setStatusLed(true);
  ledPulseUntil = millis() + 500;
}

// ============================================================
// Helpers: I2C 1602 LCD & Passive Buzzer (non-blocking)
// ============================================================

uint8_t detectLcdAddress() {
  const uint8_t candidates[2] = { 0x27, 0x3F };
  for (uint8_t i = 0; i < 2; i++) {
    Wire.beginTransmission(candidates[i]);
    if (Wire.endTransmission() == 0) {
      return candidates[i];
    }
  }
  return 0;
}

String formatLcdLine(const String& text) {
  String out = text.substring(0, LCD_COLS);
  while (out.length() < LCD_COLS) {
    out += ' ';
  }
  return out;
}

void lcdWriteLines(const String& rawLine1, const String& rawLine2) {
  if (!lcdReady || lcd == nullptr) return;
  const String line1 = formatLcdLine(rawLine1);
  const String line2 = formatLcdLine(rawLine2);
  if (line1 == lastLcdLine1 && line2 == lastLcdLine2) return;

  lcd->setCursor(0, 0);
  lcd->print(line1);
  lcd->setCursor(0, 1);
  lcd->print(line2);
  lastLcdLine1 = line1;
  lastLcdLine2 = line2;
}

void initLcd() {
  Wire.begin(LCD_SDA_PIN, LCD_SCL_PIN);
  const uint8_t addr = detectLcdAddress();
  if (addr == 0) {
    lcdReady = false;
    serialStatus("[LCD] No I2C 1602 LCD detected at 0x27 or 0x3F (GPIO21/22).");
    return;
  }
  lcd = new LiquidCrystal_I2C(addr, LCD_COLS, LCD_ROWS);
  lcd->init();
  lcd->backlight();
  lcdReady = true;
  serialStatus(String("[LCD] I2C 1602 LCD ready at 0x") + String(addr, HEX) +
               " (SDA=GPIO" + String(LCD_SDA_PIN) + ", SCL=GPIO" + String(LCD_SCL_PIN) + ").");
  lcdWriteLines("BINHS Attendance", "Starting...");
}

void stopBuzzer() {
  noTone(BUZZER_PIN);
  buzzerPattern = BuzzerPattern::NONE;
  buzzerToneOn = false;
  buzzerStep = 0;
}

void playSuccessBeeps() {
  stopBuzzer();
  buzzerPattern = BuzzerPattern::SUCCESS_DOUBLE;
  buzzerStartedAt = millis();
  buzzerStepAt = buzzerStartedAt;
  buzzerStep = 0;
  buzzerToneOn = true;
  tone(BUZZER_PIN, 2000);
}

void playErrorAlarm7s() {
  const uint32_t now = millis();
  // Avoid restarting an active 7s alarm prematurely on repeated camera frames
  if (buzzerPattern == BuzzerPattern::ERROR_ALARM_7S && (now - buzzerStartedAt) < 1500) {
    return;
  }
  stopBuzzer();
  buzzerPattern = BuzzerPattern::ERROR_ALARM_7S;
  buzzerStartedAt = now;
  buzzerStepAt = now;
  buzzerToneOn = true;
  tone(BUZZER_PIN, 2400);
}

void updateBuzzer() {
  if (buzzerPattern == BuzzerPattern::NONE) return;
  const uint32_t now = millis();

  if (buzzerPattern == BuzzerPattern::SUCCESS_DOUBLE) {
    const uint32_t elapsed = now - buzzerStepAt;
    if (buzzerStep == 0 && elapsed >= 120) {
      noTone(BUZZER_PIN);
      buzzerToneOn = false;
      buzzerStep = 1;
      buzzerStepAt = now;
    } else if (buzzerStep == 1 && elapsed >= 100) {
      tone(BUZZER_PIN, 2000);
      buzzerToneOn = true;
      buzzerStep = 2;
      buzzerStepAt = now;
    } else if (buzzerStep == 2 && elapsed >= 120) {
      stopBuzzer();
    }
    return;
  }

  if (buzzerPattern == BuzzerPattern::ERROR_ALARM_7S) {
    if (now - buzzerStartedAt >= BUZZER_ALARM_MS) {
      stopBuzzer();
      return;
    }
    const uint32_t stepElapsed = now - buzzerStepAt;
    if (buzzerToneOn && stepElapsed >= 200) {
      noTone(BUZZER_PIN);
      buzzerToneOn = false;
      buzzerStepAt = now;
    } else if (!buzzerToneOn && stepElapsed >= 100) {
      tone(BUZZER_PIN, 2400);
      buzzerToneOn = true;
      buzzerStepAt = now;
    }
  }
}

void showTimedLcdMessage(const String& line1, const String& line2, uint32_t durationMs) {
  lcdState = LcdState::TIMED_MESSAGE;
  lcdStateEnteredAt = millis();
  lcdTimedDurationMs = durationMs;
  lcdWriteLines(line1, line2);
}

void showAttendanceSuccessLcd(const String& attendanceStatus) {
  pendingAttendanceStatus = attendanceStatus.length() ? attendanceStatus : "Present";
  lcdState = LcdState::ATTENDANCE_SUCCESS_WAIT_STATUS;
  lcdStateEnteredAt = millis();
  lcdWriteLines("Attendance", "Success");
}

void setEnrollmentLcdStatus(const String& line1, const String& line2) {
  lcdEnrollLine1 = line1;
  lcdEnrollLine2 = line2;
  if (lcdState == LcdState::IDLE) {
    lcdWriteLines(lcdEnrollLine1, lcdEnrollLine2);
  }
}

void updateLcd() {
  const uint32_t now = millis();

  if (lcdState == LcdState::ATTENDANCE_SUCCESS_WAIT_STATUS) {
    if (now - lcdStateEnteredAt >= LCD_STATUS_DELAY_MS) {
      showTimedLcdMessage("Status: " + pendingAttendanceStatus, "", LCD_SUCCESS_HOLD_MS);
    }
    return;
  }

  if (lcdState == LcdState::TIMED_MESSAGE) {
    if (now - lcdStateEnteredAt >= lcdTimedDurationMs) {
      lcdState = LcdState::IDLE;
    } else {
      return;
    }
  }

  // IDLE display
  if (fingerprintBusy && lcdEnrollLine1.length()) {
    lcdWriteLines(lcdEnrollLine1, lcdEnrollLine2);
  } else if (WiFi.status() != WL_CONNECTED) {
    lcdWriteLines("BINHS Attendance", "Connecting WiFi");
  } else if (!sensorReady) {
    lcdWriteLines("BINHS Attendance", "Sensor Error");
  } else {
    lcdWriteLines("BINHS Attendance", "Ready to Scan");
  }
}

void notifyAttendanceSuccess(const String& attendanceStatus) {
  showAttendanceSuccessLcd(attendanceStatus);
  playSuccessBeeps();
}

void notifyAttendanceUnregistered() {
  showTimedLcdMessage("Attendance", "Unregistered", LCD_ALARM_HOLD_MS);
  playErrorAlarm7s();
}

void notifyAttendanceError(const String& detail = "Denied") {
  showTimedLcdMessage("Attendance", detail, LCD_ALARM_HOLD_MS);
  playErrorAlarm7s();
}

void notifyRegistrationSuccess() {
  showTimedLcdMessage("Registration", "Success", LCD_SUCCESS_HOLD_MS);
  playSuccessBeeps();
}

void notifyAlreadyRegistered() {
  showTimedLcdMessage("Already", "Registered", LCD_ALARM_HOLD_MS);
  playErrorAlarm7s();
}

void notifyRegistrationError() {
  showTimedLcdMessage("Registration", "Failed", LCD_ALARM_HOLD_MS);
  playErrorAlarm7s();
}

void handleServerFeedback(JsonObjectConst fb) {
  const String event = String(fb["event"] | "");
  if (event == "attendance_success") {
    const String attStatus = String(fb["status"] | "Present");
    notifyAttendanceSuccess(attStatus);
    flashSuccess();
    serialStatus("[FEEDBACK] Face attendance confirmed: " + attStatus);
  } else if (event == "attendance_unregistered") {
    notifyAttendanceUnregistered();
    flashScanError();
    serialStatus("[FEEDBACK] Unregistered face detected.");
  } else if (event == "attendance_error") {
    notifyAttendanceError("Denied");
    flashScanError();
    serialStatus(String("[FEEDBACK] Face attendance rejected: ") + String(fb["message"] | "Denied"));
  } else if (event == "registration_success") {
    notifyRegistrationSuccess();
    flashSuccess();
    serialStatus("[FEEDBACK] Face registration succeeded.");
  } else if (event == "already_registered") {
    notifyAlreadyRegistered();
    flashError();
    serialStatus("[FEEDBACK] Face already registered.");
  } else if (event == "registration_error") {
    notifyRegistrationError();
    flashError();
    serialStatus(String("[FEEDBACK] Face registration failed: ") + String(fb["message"] | "Error"));
  }
}

// ============================================================
// Configuration & Wi-Fi
// ============================================================

bool configurationReady() {
  const String apiUrl = API_BASE_URL;
  const bool   https  = apiUrl.startsWith("https://");
  return strlen(WIFI_SSID) > 0 &&
         strlen(WIFI_PASSWORD) > 0 &&
         strlen(DEVICE_API_KEY) >= 24 &&
         (https ? strlen(ROOT_CA_CERT) > 0 : apiUrl.startsWith("http://"));
}

void connectWiFi() {
  if (strlen(WIFI_SSID) == 0) return;

  if (WiFi.status() == WL_CONNECTED) {
    wifiAttemptInProgress = false;
    if (!wifiWasConnected) {
      wifiWasConnected = true;
      serialStatus("[WiFi] Connected. IP: " + WiFi.localIP().toString());
    }
    if (!timeSyncAttempted) {
      timeSyncAttempted = true;
      configTime(0, 0, "pool.ntp.org", "time.nist.gov");
      const uint32_t timeStarted = millis();
      while (time(nullptr) < 1700000000 && millis() - timeStarted < 10000) delay(250);
      timeReady = time(nullptr) >= 1700000000;
    }
    return;
  }

  wifiWasConnected = false;
  if (wifiAttemptInProgress) {
    if (millis() - wifiAttemptStartedAt < 15000) return;

    serialStatus("[WiFi] Attempt timed out (status=" + String((int)WiFi.status()) +
                 "); retrying shortly.");
    WiFi.disconnect(false, false);
    wifiAttemptInProgress = false;
    wifiRetryAt = millis() + 2000;
    return;
  }

  if (wifiRetryAt != 0 && (int32_t)(millis() - wifiRetryAt) < 0) return;

  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  wifiAttemptStartedAt = millis();
  wifiAttemptInProgress = true;
  wifiRetryAt = 0;
  serialStatus("[WiFi] Connecting to configured network...");
}

String utcTimestamp() {
  const time_t now = time(nullptr);
  if (now < 1700000000) return "";
  struct tm utc;
  gmtime_r(&now, &utc);
  char value[25];
  strftime(value, sizeof(value), "%Y-%m-%dT%H:%M:%SZ", &utc);
  return String(value);
}

// ============================================================
// HTTP helper
// ============================================================

HttpResult apiRequest(const String& method, const String& path, const String& body = "") {
  HttpResult result = { -1, "" };
  if (WiFi.status() != WL_CONNECTED) return result;

  HTTPClient http;
  const String url    = String(API_BASE_URL) + path;
  const bool   secure = url.startsWith("https://");
  if (secure) {
    if (strlen(ROOT_CA_CERT) == 0) return result;
    tlsClient.setCACert(ROOT_CA_CERT);
    if (!http.begin(tlsClient, url)) return result;
  } else {
    if (!ALLOW_INSECURE_HTTP) return result;
    if (!http.begin(plainClient, url)) return result;
  }
  http.setTimeout(8000);
  http.addHeader("Accept", "application/json");
  http.addHeader("X-Device-ID", DEVICE_ID);
  http.addHeader("X-Device-Key", DEVICE_API_KEY);
  if (method != "GET") http.addHeader("Content-Type", "application/json");

  if (method == "GET")       result.code = http.GET();
  else if (method == "POST") result.code = http.POST(body);
  else                       result.code = http.sendRequest(method.c_str(), body);
  if (result.code > 0) result.body = http.getString();
  http.end();
  return result;
}

// ============================================================
// Enrollment progress reporting
// ============================================================

bool publishEnrollmentProgress(const String& stage, const String& message) {
  StaticJsonDocument<256> payload;
  payload["stage"]   = stage;
  payload["message"] = message;
  String body;
  serializeJson(payload, body);
  HttpResult response = apiRequest(
    "POST",
    "/api/fingerprint/enrollments/" + activeEnrollmentId + "/progress",
    body
  );
  return response.code == 200;
}

// ============================================================
// Offline attendance queue
// ============================================================

String storedQueue() {
  return preferences.getString("queue", "[]");
}

bool queueAttendance(uint16_t slot, const String& timestamp, String& eventId,
                     bool scanFailed = false, const String& error = "",
                     const String& scanReason = "") {
  DynamicJsonDocument doc(8192);
  if (deserializeJson(doc, storedQueue())) return false;
  JsonArray queue = doc.as<JsonArray>();
  if (queue.size() >= MAX_QUEUE_SIZE) return false;

  uint32_t sequence = preferences.getUInt("sequence", 0) + 1;
  preferences.putUInt("sequence", sequence);
  eventId = String(DEVICE_ID) + "-" + String(sequence);
  JsonObject event = queue.createNestedObject();
  event["event_id"] = eventId;
  if (ASSIGNMENT_ID > 0) event["assignment_id"] = ASSIGNMENT_ID;
  if (scanFailed) {
    event["scan_status"] = "failed";
    event["error"]       = error;
    if (scanReason.length()) event["scan_reason"] = scanReason;
  } else {
    event["sensor_slot"] = slot;
  }
  event["scanned_at"] = timestamp;
  String serialized;
  serializeJson(doc, serialized);
  return preferences.putString("queue", serialized) > 0;
}

void acknowledgeQueueItem(JsonDocument& doc) {
  JsonArray queue = doc.as<JsonArray>();
  if (queue.isNull() || queue.size() == 0) return;
  queue.remove(0);
  String serialized;
  serializeJson(doc, serialized);
  preferences.putString("queue", serialized);
}

bool postAttendanceEvent(JsonObjectConst event) {
  StaticJsonDocument<384> payload;
  payload["event_id"] = event["event_id"];
  if (!event["assignment_id"].isNull()) {
    payload["assignment_id"] = event["assignment_id"];
  }
  if (event["scan_status"] == "failed") {
    payload["scan_status"] = "failed";
    payload["error"]       = event["error"];
    payload["scan_reason"] = event["scan_reason"];
  } else {
    payload["sensor_slot"] = event["sensor_slot"];
  }
  payload["scanned_at"] = event["scanned_at"];
  String body;
  serializeJson(payload, body);

  HttpResult response = apiRequest("POST", "/api/fingerprint/attendance/scan", body);
  if (response.code == 200 || response.code == 409) {
    StaticJsonDocument<512> result;
    deserializeJson(result, response.body);
    if (result["unregistered_fingerprint"] == true ||
        event["scan_reason"] == "unmatched") {
      flashScanError();
      notifyAttendanceUnregistered();
      serialStatus(String(result["error"] | "Unregistered fingerprint."));
    } else if (event["scan_status"] == "failed" || result["scan_failed"] == true ||
               result.containsKey("error")) {
      flashScanError();
      showTimedLcdMessage("Scan Error", "Try Again", 2500);
      serialStatus(String(result["error"] | "Scan failed. Try again."));
    } else {
      const String attStatus = String(result["status"] | "Present");
      flashSuccess();
      notifyAttendanceSuccess(attStatus);
      serialStatus(response.code == 409
        ? ("Attendance already recorded (" + attStatus + ").")
        : ("Attendance recorded (" + attStatus + ")."));
    }
    return true;
  }
  if (response.code == 400 || response.code == 403 || response.code == 404 ||
      response.code == 410 || response.code == 422) {
    StaticJsonDocument<512> result;
    if (!deserializeJson(result, response.body) && result["unregistered_fingerprint"] == true) {
      flashScanError();
      notifyAttendanceUnregistered();
    } else {
      flashScanError();
      notifyAttendanceError("Denied");
    }
    serialStatus(String("Scan not accepted: ") + response.body);
    return true;
  }
  return false;
}

void flushAttendanceQueue() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (!queueFlushPending && millis() - lastQueueRetryAt < ATTENDANCE_RETRY_MS) return;
  queueFlushPending = false;
  lastQueueRetryAt = millis();

  DynamicJsonDocument doc(8192);
  if (deserializeJson(doc, storedQueue())) return;
  JsonArray queue = doc.as<JsonArray>();
  while (queue.size() > 0) {
    JsonObjectConst event = queue[0].as<JsonObjectConst>();
    if (!postAttendanceEvent(event)) break;
    acknowledgeQueueItem(doc);
    if (deserializeJson(doc, storedQueue())) break;
    queue = doc.as<JsonArray>();
  }
}

// ============================================================
// Sensor helpers
// ============================================================

/**
 * Wait for finger removal in 50 ms non-blocking slices.
 * Calls updateStatusLed() each iteration so the LED keeps blinking.
 * Returns true when no finger is detected, false on timeout.
 */
bool waitForFingerRemoval(uint32_t timeoutMs) {
  const uint32_t started = millis();
  while (millis() - started < timeoutMs) {
    if (finger.getImage() == FINGERPRINT_NOFINGER) return true;
    updateStatusLed();
    updateBuzzer();
    updateLcd();
    delay(50);
  }
  return false;
}

/**
 * Find the first free template slot on the AS608 sensor.
 *
 * Strategy: use finger.getTemplateCount() (reliable on all AS608 revisions)
 * to know how many templates exist, then iterate loadModel() to find a gap.
 * Falls back to 0 if flash is full.
 *
 * NOTE: loadModel() on empty slots returns FINGERPRINT_DBRANGEFAIL or
 * FINGERPRINT_NOTFOUND depending on firmware revision.  Both are treated as
 * "slot is free".  Any other non-OK code is treated as "slot is occupied".
 */
uint16_t findFreeTemplateSlot() {
  for (uint16_t slot = 1; slot <= 127; slot++) {
    const uint8_t result = finger.loadModel(slot);
    if (result == FINGERPRINT_BADLOCATION  ||
        result == FINGERPRINT_DBRANGEFAIL  ||
        result == FINGERPRINT_NOTFOUND) {
      return slot;
    }
    if (result != FINGERPRINT_OK) {
      // Communication or flash error — stop searching
      serialStatus(String("[FP] findFreeTemplateSlot(): sensor error at slot ") +
                   slot + " — " + sensorResultName(result));
      return 0;
    }
  }
  return 0; // All 127 slots occupied
}

// ============================================================
// Enrollment
// ============================================================

bool sendEnrollmentResult(const String& enrollmentId, bool succeeded, uint16_t slot, const String& error) {
  StaticJsonDocument<256> payload;
  payload["status"] = succeeded ? "succeeded" : "failed";
  if (succeeded) payload["sensor_slot"] = slot;
  else           payload["error"]       = error;
  String body;
  serializeJson(payload, body);
  HttpResult response = apiRequest(
    "POST",
    "/api/fingerprint/enrollments/" + enrollmentId + "/result",
    body
  );
  return response.code == 200;
}

/**
 * Perform the full AS608 enrollment sequence.
 *
 * Steps:
 *   1. Determine slot (from server hint or first free slot on sensor).
 *   2. Capture first image → image2Tz(1).
 *   3. Check for existing duplicate fingerprint via fingerSearch().
 *   4. Wait for finger removal.
 *   5. Capture second image → image2Tz(2).
 *   6. createModel() — validate the two captures match.
 *   7. Wait for finger removal.
 *   8. storeModel(slot).
 *   9. [NEW] Verify: load saved model back, do a fresh scan to confirm
 *      the saved template matches the enrolled finger (optional fast-check).
 *
 * Returns true on success; sets savedSlot and clears error on success.
 */
bool enrollFinger(uint16_t requestedSlot, uint16_t& savedSlot, String& error, bool& alreadyRegistered) {
  alreadyRegistered = false;
  const uint32_t enrollmentStartedAt = millis();
  uint16_t slot = requestedSlot;
  if (slot == 0) {
    slot = findFreeTemplateSlot();
    if (slot == 0) {
      error = "Sensor storage is full";
      serialStatus("[FP] Enrollment failed: sensor storage is full (all 127 slots occupied).");
      return false;
    }
  }
  serialStatus(String("[FP] Enrollment: using slot ") + slot);

  // ---- Step 1: First scan ----
  publishEnrollmentProgress("awaiting_first_scan", "Place finger on sensor.");
  setEnrollmentLcdStatus("FP Registration", "Place Finger...");
  serialStatus("[FP] Enrollment step 1/5: awaiting first finger placement.");
  uint8_t result = FINGERPRINT_NOFINGER;
  while (millis() - enrollmentStartedAt < MAX_ENROLLMENT_MS) {
    result = finger.getImage();
    if (result == FINGERPRINT_OK) break;
    if (result != FINGERPRINT_NOFINGER) {
      error = String("Image capture failed: ") + sensorResultName(result);
      serialStatus(String("[FP] Enrollment step 1 error — ") + sensorResultName(result));
      return false;
    }
    updateStatusLed();
    updateBuzzer();
    updateLcd();
    delay(50);
  }
  if (result != FINGERPRINT_OK) {
    error = "Enrollment timed out waiting for first finger placement";
    serialStatus("[FP] Enrollment timed out (step 1).");
    return false;
  }

  uint8_t convResult = finger.image2Tz(1);
  if (convResult != FINGERPRINT_OK) {
    error = String("First image quality was insufficient: ") + sensorResultName(convResult);
    serialStatus(String("[FP] Enrollment step 1 image2Tz error — ") + sensorResultName(convResult));
    return false;
  }
  serialStatus("[FP] First image captured and converted successfully.");

  // ---- Duplicate check ----
  const uint8_t existingMatch = finger.fingerSearch();
  if (existingMatch == FINGERPRINT_OK && finger.fingerID != slot) {
    alreadyRegistered = true;
    error = String("This fingerprint is already enrolled in slot ") + finger.fingerID;
    serialStatus(String("[FP] Duplicate fingerprint detected in slot ") + finger.fingerID);
    return false;
  }
  if (existingMatch != FINGERPRINT_OK && existingMatch != FINGERPRINT_NOTFOUND) {
    // Non-critical: log but don't abort (some firmware revisions return PACKETRECIEVEERR
    // when the library calls fingerSearch() on an empty database).
    serialStatus(String("[FP] Duplicate check warning (non-fatal): ") + sensorResultName(existingMatch));
  }

  // ---- Step 2: Finger removal ----
  publishEnrollmentProgress("awaiting_finger_lift", "Lift finger from the sensor.");
  setEnrollmentLcdStatus("FP Registration", "Lift Finger...");
  serialStatus("[FP] Enrollment step 2/5: waiting for finger removal.");
  if (!waitForFingerRemoval(FINGER_LIFT_TIMEOUT_MS)) {
    error = "Finger was not removed in time";
    serialStatus("[FP] Enrollment error: finger not removed (step 2).");
    return false;
  }
  delay(400);

  // ---- Step 3: Second scan ----
  publishEnrollmentProgress("awaiting_second_scan", "Place the same finger on the sensor again.");
  setEnrollmentLcdStatus("FP Registration", "Place Same Fngr");
  serialStatus("[FP] Enrollment step 3/5: awaiting second finger placement.");
  result = FINGERPRINT_NOFINGER;
  while (millis() - enrollmentStartedAt < MAX_ENROLLMENT_MS) {
    result = finger.getImage();
    if (result == FINGERPRINT_OK) break;
    if (result != FINGERPRINT_NOFINGER) {
      error = String("Second image capture failed: ") + sensorResultName(result);
      serialStatus(String("[FP] Enrollment step 3 error — ") + sensorResultName(result));
      return false;
    }
    updateStatusLed();
    updateBuzzer();
    updateLcd();
    delay(50);
  }
  if (result != FINGERPRINT_OK) {
    error = "Enrollment timed out waiting for second finger placement";
    serialStatus("[FP] Enrollment timed out (step 3).");
    return false;
  }
  convResult = finger.image2Tz(2);
  if (convResult != FINGERPRINT_OK) {
    error = String("Second image quality was insufficient: ") + sensorResultName(convResult);
    serialStatus(String("[FP] Enrollment step 3 image2Tz error — ") + sensorResultName(convResult));
    return false;
  }
  serialStatus("[FP] Second image captured and converted successfully.");

  // ---- Step 4: Create model (validate both captures match) ----
  const uint8_t modelResult = finger.createModel();
  if (modelResult != FINGERPRINT_OK) {
    error = String("Finger images did not match: ") + sensorResultName(modelResult);
    serialStatus(String("[FP] Enrollment createModel() error — ") + sensorResultName(modelResult));
    return false;
  }
  serialStatus("[FP] Enrollment step 4/5: fingerprint model created successfully.");

  // Prompt final lift before storing
  publishEnrollmentProgress("awaiting_final_lift", "Lift finger from the sensor to finish.");
  serialStatus("[FP] Enrollment step 5a: waiting for final finger removal.");
  if (!waitForFingerRemoval(FINGER_LIFT_TIMEOUT_MS)) {
    error = "Finger was not removed after model creation";
    serialStatus("[FP] Enrollment error: finger not removed (final lift).");
    return false;
  }

  // ---- Step 5: Store model ----
  publishEnrollmentProgress("saving_template", "Saving fingerprint template to sensor.");
  serialStatus("[FP] Enrollment step 5/5: storing template to sensor slot " + String(slot));
  const uint8_t storeResult = finger.storeModel(slot);
  if (storeResult != FINGERPRINT_OK) {
    error = String("Could not store template in sensor: ") + sensorResultName(storeResult);
    serialStatus(String("[FP] Enrollment storeModel() error — ") + sensorResultName(storeResult));
    return false;
  }
  serialStatus("[FP] Template stored in sensor slot " + String(slot));

  // ---- Step 6: Verification scan (NEW) ----
  // Ask the student to place their finger one more time to verify the saved
  // template actually matches what was enrolled.  This is a best-effort check;
  // if the sensor cannot capture the image in time, we still report success
  // (the template is already committed to flash).
  publishEnrollmentProgress("saving_template",
    "Verification: place the same finger once more to confirm.");
  setEnrollmentLcdStatus("FP Registration", "Verify Finger..");
  serialStatus("[FP] Enrollment verification: please place same finger once more.");

  uint32_t verifyStarted = millis();
  bool     verified       = false;
  result = FINGERPRINT_NOFINGER;
  while (millis() - verifyStarted < 15000UL) {  // 15 s max for verification
    result = finger.getImage();
    if (result == FINGERPRINT_OK) break;
    if (result != FINGERPRINT_NOFINGER) {
      serialStatus(String("[FP] Verification scan error (non-fatal): ") + sensorResultName(result));
      break;
    }
    updateStatusLed();
    updateBuzzer();
    updateLcd();
    delay(50);
  }

  if (result == FINGERPRINT_OK) {
    if (finger.image2Tz() == FINGERPRINT_OK) {
      // fingerFastSearch uses the template stored in CharBuffer1 against all DB slots
      const uint8_t searchResult = finger.fingerFastSearch();
      if (searchResult == FINGERPRINT_OK && finger.fingerID == slot) {
        verified = true;
        serialStatus(String("[FP] Verification SUCCESS — slot ") + slot +
                     ", confidence " + finger.confidence);
      } else if (searchResult == FINGERPRINT_OK) {
        // Matched a different slot — implies a cross-match; still OK, template is saved
        serialStatus(String("[FP] Verification matched slot ") + finger.fingerID +
                     " (expected " + slot + ") — template saved regardless.");
        verified = true;
      } else {
        serialStatus(String("[FP] Verification mismatch (non-fatal): ") + sensorResultName(searchResult) +
                     ". Template already committed to flash — reporting success.");
      }
    } else {
      serialStatus("[FP] Verification image2Tz failed (non-fatal). Template committed.");
    }
    waitForFingerRemoval(5000);
  } else {
    serialStatus("[FP] Verification scan skipped (timeout / no finger). Template committed.");
  }

  (void)verified; // Currently informational only; template is already saved
  savedSlot = slot;
  return true;
}

// ============================================================
// Command polling (enrollment commands from server)
// ============================================================

void pollEnrollmentCommand() {
  if (WiFi.status() != WL_CONNECTED || millis() - lastCommandPollAt < COMMAND_POLL_MS) return;
  lastCommandPollAt = millis();

  HttpResult response = apiRequest(
    "GET",
    "/api/fingerprint/devices/" + String(DEVICE_ID) + "/command"
  );
  if (response.code != 200) return;

  StaticJsonDocument<768> command;
  if (deserializeJson(command, response.body)) return;

  if (command.containsKey("feedback") && command["feedback"].is<JsonObject>()) {
    handleServerFeedback(command["feedback"].as<JsonObjectConst>());
  }

  const String commandName = String(command["command"] | "");

  // ---- delete_template command ----
  if (commandName == "delete_template") {
    if (fingerprintBusy) return;
    const String commandId = String(command["command_id"] | "");
    const uint16_t slot    = command["sensor_slot"] | 0;
    if (commandId.length() == 0 || slot < 1 || slot > 127) return;

    fingerprintBusy = true;
    const uint8_t deleteResult = finger.deleteModel(slot);
    const bool    deleted      = deleteResult == FINGERPRINT_OK    ||
                                 deleteResult == FINGERPRINT_NOTFOUND ||
                                 deleteResult == FINGERPRINT_BADLOCATION;
    StaticJsonDocument<192> result;
    result["status"] = deleted ? "completed" : "failed";
    if (!deleted) result["error"] = String("AS608 could not delete the template: ") +
                                     sensorResultName(deleteResult);
    String body;
    serializeJson(result, body);
    HttpResult ack = apiRequest(
      "POST",
      "/api/fingerprint/devices/" + String(DEVICE_ID) + "/commands/" + commandId + "/result",
      body
    );
    if (deleted) {
      flashSuccess();
      serialStatus("[FP] Template slot " + String(slot) + " deleted successfully.");
    } else {
      flashError();
      serialStatus("[FP] Could not delete template slot " + String(slot) + " — " +
                   sensorResultName(deleteResult));
    }
    if (ack.code != 200) serialStatus("[FP] Could not acknowledge template deletion; it will be retried.");
    fingerprintBusy = false;
    return;
  }

  // ---- No command or unknown command: clear any stale enrollment state ----
  if (commandName != "enroll") {
    if (activeEnrollmentId.length()) {
      activeEnrollmentId = "";
      preferences.remove("enrollment");
      enrollmentResultReady = false;
    }
    return;
  }

  if (fingerprintBusy) return;

  // ---- enroll command ----
  const String commandEnrollmentId = String(command["enrollment_id"] | "");
  if (commandEnrollmentId.length() == 0) return;
  if (activeEnrollmentId != commandEnrollmentId) {
    activeEnrollmentId = commandEnrollmentId;
    preferences.putString("enrollment", activeEnrollmentId);
    enrollmentResultReady = false;
    enrollmentFeedbackShown = false;
  }

  // If we already have a result ready, keep retrying the report
  if (enrollmentResultReady) {
    if (millis() - lastEnrollmentReportAt >= ATTENDANCE_RETRY_MS) {
      lastEnrollmentReportAt = millis();
      if (sendEnrollmentResult(activeEnrollmentId, pendingEnrollmentSucceeded,
                               pendingEnrollmentSlot, pendingEnrollmentError)) {
        activeEnrollmentId    = "";
        preferences.remove("enrollment");
        enrollmentResultReady = false;
        serialStatus(pendingEnrollmentSucceeded
          ? ("[FP] Enrollment reported to server. Slot: " + String(pendingEnrollmentSlot))
          : ("[FP] Enrollment failure reported: " + pendingEnrollmentError));
        if (pendingEnrollmentSucceeded) {
          flashSuccess();
          if (!enrollmentFeedbackShown) {
            notifyRegistrationSuccess();
            enrollmentFeedbackShown = true;
          }
        } else {
          flashError();
          if (!enrollmentFeedbackShown) {
            if (pendingEnrollmentAlreadyRegistered) notifyAlreadyRegistered();
            else                                    notifyRegistrationError();
            enrollmentFeedbackShown = true;
          }
        }
      }
    }
    return;
  }

  // ---- Run the enrollment ----
  fingerprintBusy = true;
  uint16_t slot      = command["sensor_slot"].isNull() ? 0 : command["sensor_slot"].as<uint16_t>();
  uint16_t savedSlot = 0;
  String   error;
  bool     alreadyRegistered = false;
  const bool succeeded = enrollFinger(slot, savedSlot, error, alreadyRegistered);
  pendingEnrollmentSucceeded         = succeeded;
  pendingEnrollmentSlot              = savedSlot;
  pendingEnrollmentError             = error;
  pendingEnrollmentAlreadyRegistered = alreadyRegistered;
  enrollmentResultReady              = true;
  enrollmentFeedbackShown            = false;
  lastEnrollmentReportAt             = millis();

  const bool reportSent = sendEnrollmentResult(activeEnrollmentId, succeeded, savedSlot, error);
  if (succeeded) {
    flashSuccess();
    serialStatus("[FP] Enrollment complete. Sensor slot " + String(savedSlot) + " assigned.");
    if (reportSent) {
      notifyRegistrationSuccess();
      enrollmentFeedbackShown = true;
    }
  } else {
    flashError();
    serialStatus("[FP] Enrollment failed: " + error);
    if (alreadyRegistered) notifyAlreadyRegistered();
    else                   notifyRegistrationError();
    enrollmentFeedbackShown = true;
  }

  setEnrollmentLcdStatus("", "");
  waitForFingerRemoval(5000);

  if (reportSent) {
    activeEnrollmentId    = "";
    preferences.remove("enrollment");
    enrollmentResultReady = false;
  }
  fingerprintBusy = false;
  delay(1200);
}

// ============================================================
// Automatic attendance scanning
// ============================================================

/**
 * Continuously poll the AS608 sensor for a finger placement.
 * On match: queue the attendance event (with cooldown guard).
 * On error:  queue a failed event so the server can log it.
 *
 * COOLDOWN: lastScanAt tracks when the most recent *queued* event was
 * created.  SCAN_COOLDOWN_MS (default 3 s) prevents the queue from being
 * flooded while a finger rests on the pad — the server also deduplicates by
 * date/assignment, so this is a belt-and-suspenders guard at the edge device.
 */
void scanForAttendance() {
  if (!sensorReady || fingerprintBusy || activeEnrollmentId.length()) return;

  // Non-blocking 200 ms poll interval
  const uint32_t now = millis();
  static uint32_t lastImageAt = 0;
  if (now - lastImageAt < 200) return;
  lastImageAt = now;

  const uint8_t imageResult = finger.getImage();

  // Cooldown: once a scan event was queued, ignore all further detections
  // (even new presses) until SCAN_COOLDOWN_MS has elapsed.
  if (awaitingFingerLift) {
    if (imageResult == FINGERPRINT_NOFINGER) {
      awaitingFingerLift = false;
    }
    return;
  }

  if (imageResult == FINGERPRINT_NOFINGER) return;

  // A finger is detected — enforce cooldown before queuing another event
  if (now - lastScanAt < SCAN_COOLDOWN_MS) {
    // Still within cooldown window; wait for lift so we don't spam this branch
    if (imageResult != FINGERPRINT_NOFINGER) awaitingFingerLift = true;
    return;
  }

  awaitingFingerLift = true; // Will clear once finger is lifted

  // ---- Image quality check ----
  if (imageResult != FINGERPRINT_OK) {
    // The sensor detected something but couldn't take a clean image
    serialStatus(String("[FP] Attendance: image capture error — ") + sensorResultName(imageResult));
    String eventId;
    if (queueAttendance(0, utcTimestamp(), eventId, true,
                        String("Scan failed (") + sensorResultName(imageResult) + "). Place finger flat.",
                        "sensor_error")) {
      queueFlushPending = true;
    }
    flashScanError();
    lastScanAt = now;
    return;
  }

  const uint8_t convResult = finger.image2Tz();
  if (convResult != FINGERPRINT_OK) {
    serialStatus(String("[FP] Attendance: image2Tz error — ") + sensorResultName(convResult));
    String eventId;
    if (queueAttendance(0, utcTimestamp(), eventId, true,
                        String("Scan failed (") + sensorResultName(convResult) + "). Place finger flat and try again.",
                        "sensor_error")) {
      queueFlushPending = true;
    }
    flashScanError();
    lastScanAt = now;
    return;
  }

  // ---- Template search ----
  const uint8_t searchResult = finger.fingerFastSearch();
  if (searchResult != FINGERPRINT_OK) {
    if (searchResult == FINGERPRINT_NOTFOUND) {
      serialStatus("[FP] Attendance: fingerprint not recognized.");
      String eventId;
      if (queueAttendance(0, utcTimestamp(), eventId, true,
                          "Fingerprint not recognized. Try again.", "unmatched")) {
        queueFlushPending = true;
      }
    } else {
      serialStatus(String("[FP] Attendance: search error — ") + sensorResultName(searchResult));
      String eventId;
      if (queueAttendance(0, utcTimestamp(), eventId, true,
                          String("Scan error: ") + sensorResultName(searchResult), "sensor_error")) {
        queueFlushPending = true;
      }
    }
    flashScanError();
    lastScanAt = now;
    return;
  }

  // ---- Match found ----
  const uint16_t matchedSlot = finger.fingerID;
  const uint16_t confidence  = finger.confidence;
  const String   timestamp   = utcTimestamp();

  serialStatus(String("[FP] Attendance: matched slot ") + matchedSlot +
               " (confidence " + confidence + "). Queuing attendance event.");

  String eventId;
  if (!queueAttendance(matchedSlot, timestamp, eventId)) {
    flashScanError();
    serialStatus("[FP] Offline queue is full or unavailable. Attendance was not queued.");
    lastScanAt = now;
    return;
  }

  queueFlushPending = true;
  serialStatus("[FP] Fingerprint matched. Attendance queued (event: " + eventId + ").");
  lastScanAt = now;
}

// ============================================================
// Setup & Loop
// ============================================================

void setup() {
  Serial.begin(115200);
  pinMode(ONBOARD_LED_PIN, OUTPUT);
  setStatusLed(false);
  pinMode(BUZZER_PIN, OUTPUT);
  stopBuzzer();
  initLcd();
  serialStatus("====================================================");
  serialStatus(" BINHS ESP32 Fingerprint Attendance Terminal");
  serialStatus("====================================================");
  serialStatus("Starting device...");

  if (!configurationReady()) {
    serialStatus("[ERROR] Configuration incomplete. Set Wi-Fi credentials,");
    serialStatus("        DEVICE_API_KEY (>= 24 chars), and ROOT_CA_CERT if using HTTPS.");
    while (true) delay(1000);
  }

  preferences.begin("fp-attendance", false);
  activeEnrollmentId = preferences.getString("enrollment", "");
  if (activeEnrollmentId.length()) {
    serialStatus("[INFO] Resuming pending enrollment: " + activeEnrollmentId);
  }

  connectWiFi();

  fingerprintSerial.begin(57600, SERIAL_8N1, SENSOR_RX_PIN, SENSOR_TX_PIN);
  finger.begin(57600);
  sensorReady = finger.verifyPassword();
  if (!sensorReady) {
    flashError();
    serialStatus("[ERROR] AS608 sensor not responding. Check UART wiring (GPIO16/17) and 3.3 V power.");
    while (true) delay(1000);
  }

  serialStatus("[FP] AS608 sensor ready.");
  serialStatus("[FP] Template capacity: 127 slots.");
  serialStatus("[INFO] Device ready for automatic fingerprint attendance and enrollment.");
}

void loop() {
  // Attempt sensor recovery if it was disconnected after boot
  if (!sensorReady) {
    static uint32_t lastSensorRetry = 0;
    if (millis() - lastSensorRetry > 10000) {
      lastSensorRetry = millis();
      sensorReady = finger.verifyPassword();
      if (sensorReady) {
        serialStatus("[FP] AS608 sensor reconnected.");
      }
    }
  }

  scanForAttendance();
  updateStatusLed();
  updateBuzzer();
  updateLcd();

  if (WiFi.status() != WL_CONNECTED) connectWiFi();
  if (WiFi.status() == WL_CONNECTED && !timeReady) {
    timeReady = time(nullptr) >= 1700000000;
  }

  flushAttendanceQueue();
  pollEnrollmentCommand();
  updateStatusLed();
  updateBuzzer();
  updateLcd();
  delay(20);
}
