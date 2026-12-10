/*
 * esp32-cam-attendance.ino
 *
 * ESP32-CAM (AI-Thinker board) + RHYX M21-45 / GC2145 camera
 * BINHS Attendance System – Camera Terminal
 *
 * ─── Hardware Notes ───────────────────────────────────────────────────────
 *  Board  : AI-Thinker ESP32-CAM
 *  Camera : RHYX M21-45 (GC2145) – NO hardware JPEG encoder.
 *           Must use PIXFORMAT_RGB565; convert to JPEG in RAM with frame2jpg().
 *  LED    : GPIO 33 – status LED, active-LOW (HIGH = off, LOW = on).
 *           GPIO  4 – flash LED; server-controlled at 60% PWM during face registration.
 *
 * ─── Arduino IDE Board / Library Setup ────────────────────────────────────
 *  Board Manager URL : https://raw.githubusercontent.com/espressif/arduino-esp32/gh-pages/package_esp32_index.json
 *  Board             : "AI Thinker ESP32-CAM"  (esp32 package ≥ 2.0.14)
 *  Partition Scheme  : "Huge APP (3MB No OTA/1MB SPIFFS)"  (or any with ≥2 MB app)
 *  Libraries         : ArduinoJson 6.x/7.x
 *                      esp32 camera driver (bundled with the esp32 board package)
 *
 * ─── Secrets ──────────────────────────────────────────────────────────────
 *  Create  device-secrets.local.h  beside this sketch.  Do NOT commit it.
 *  See the template file for the required defines.
 *
 * ─── Backend Integration ──────────────────────────────────────────────────
 *  Registration mode  : POST /api/students/:id/biometrics   {type:"face"}
 *                       Triggers face_registered = true in Supabase.
 *                       Also uploads the JPEG frame to the existing
 *                       POST /api/attendance/scan device endpoint so the
 *                       live Biometric Registration UI refreshes.
 *
 *  Attendance mode    : POST /api/attendance/scan
 *                       {student_id, method:"Facial Recognition",
 *                        device_key, scanned_at, [assignment_id]}
 *                       Teacher kiosk polls GET /api/attendance.php
 *                       every 1.5 s and shows "CAMERA VERIFIED" badge.
 *
 *  Device commands    : GET /api/camera/devices/:deviceId/command
 *                       Server returns {command:"register_face",
 *                        student_id:N, enrollment_id:"…"} or {command:null}.
 *
 * ─── Modes ────────────────────────────────────────────────────────────────
 *  IDLE        : heartbeat LED slow-blink; no captures.
 *  REGISTER    : capture JPEG frames → upload to registration endpoint;
 *                confirm face_registered = true via /api/students/:id/biometrics.
 *  ATTENDANCE  : capture frames at FRAME_INTERVAL_MS; POST each to the
 *                face-recognition attendance endpoint on the server.
 *                Server resolves student_id from the face embedding / stored template.
 *
 * ─── Offline Resilience ───────────────────────────────────────────────────
 *  Failed attendance posts are queued in NVS (Preferences) and retried
 *  every ATTENDANCE_RETRY_MS using the same queue/flush pattern as the
 *  AS608 fingerprint sketch.  Queue capacity: MAX_QUEUE_SIZE entries.
 *
 * ─── Changes / Version Notes ──────────────────────────────────────────────
 *  v1.0 – Initial release mirroring fingerprintv2.ino architecture.
 *         PIXFORMAT_RGB565 + frame2jpg() for GC2145 compatibility.
 *         Camera device command polling for registration mode.
 *         SCAN_COOLDOWN_MS deduplication guard.
 */

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include <esp_camera.h>
#include <img_converters.h>
#include <time.h>

// ── Secrets ──────────────────────────────────────────────────────────────────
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

// ── AI-Thinker ESP32-CAM pinout (GC2145 / RHYX M21-45) ─────────────────────
#define PWDN_GPIO_NUM   32
#define RESET_GPIO_NUM  -1
#define XCLK_GPIO_NUM    0
#define SIOD_GPIO_NUM   26
#define SIOC_GPIO_NUM   27
#define Y9_GPIO_NUM     35
#define Y8_GPIO_NUM     34
#define Y7_GPIO_NUM     39
#define Y6_GPIO_NUM     36
#define Y5_GPIO_NUM     21
#define Y4_GPIO_NUM     19
#define Y3_GPIO_NUM     18
#define Y2_GPIO_NUM      5
#define VSYNC_GPIO_NUM  25
#define HREF_GPIO_NUM   23
#define PCLK_GPIO_NUM   22

// ── GPIO ─────────────────────────────────────────────────────────────────────
static const uint8_t STATUS_LED_PIN = 33;   // Active-LOW on AI-Thinker
static const uint8_t FLASH_LED_PIN  = 4;    // Active-HIGH onboard white flash LED
static const uint8_t FLASH_LED_DUTY = 153;  // 60% PWM duty for softer face lighting and lower power draw

// ── Timing constants ─────────────────────────────────────────────────────────
static const uint32_t COMMAND_POLL_MS       = 500;   // How often to poll for a camera command
static const uint32_t HEARTBEAT_INTERVAL_MS = 4000;  // Authenticated heartbeat interval (3-5 s)
static const uint32_t ATTENDANCE_RETRY_MS   = 5000;  // Offline queue flush interval
static const uint32_t SCAN_COOLDOWN_MS      = 5000;  // Min ms between attendance posts per face
static const uint32_t PREVIEW_INTERVAL_MS   = 140;   // Live modal & kiosk preview upload interval (~7 FPS)
static const uint32_t FRAME_INTERVAL_MS     = 650;   // Capture interval in attendance mode (~1.5 FPS)
static const uint8_t  PREVIEW_JPEG_QUALITY  = 72;    // Clear yet fast JPEG quality for live preview & registration capture
static const uint8_t  KIOSK_PREVIEW_QUALITY = 60;    // Lightweight JPEG quality for Kiosk video (while /scan uses 80)
static const uint8_t  RECOGNITION_JPEG_QUALITY = 80; // Full JPEG quality for registration & face recognition
static const uint32_t REG_FRAME_COUNT       = 5;     // JPEG frames to capture during registration
static const uint32_t REG_FRAME_DELAY_MS    = 500;   // Delay between registration frames
static const uint8_t  MAX_QUEUE_SIZE        = 24;

// ── State ─────────────────────────────────────────────────────────────────────
WiFiClient      plainClient;
WiFiClientSecure tlsClient;
WiFiClient      streamClient;
WiFiClientSecure streamTlsClient;
Preferences      preferences;

enum class CamMode { IDLE, PREVIEW, REGISTER, ATTENDANCE };
CamMode  camMode               = CamMode::IDLE;
String   activeRegEnrollmentId = "";
uint32_t activeRegStudentId    = 0;
uint8_t  regFramesCaptured     = 0;
bool     cameraReady           = false;
bool     timeReady             = false;
bool     wasWifiConnected      = false;
bool     cameraReconnectPending = false;

uint32_t lastCommandPollAt     = 0;
uint32_t lastHeartbeatAt       = 0;
uint32_t lastPreviewCaptureAt  = 0;
uint32_t lastFrameCaptureAt    = 0;
uint32_t lastQueueRetryAt      = 0;
uint32_t lastScanAt            = 0;
uint32_t lastLedToggleAt       = 0;
uint32_t lastWifiReconnectAt   = 0;
uint32_t wifiReconnectBackoff  = 3000;
uint32_t serverRetryBackoff    = 0;
uint8_t  consecutiveHttpErrors = 0;
bool     ledState              = false;
bool     flashLedOn            = false;

// ── Struct ────────────────────────────────────────────────────────────────────
struct HttpResult {
  int    code;
  String body;
};

struct CaptureTiming {
  uint32_t sensorMs;
  uint32_t jpegMs;
};

// ============================================================
// LED helpers
// ============================================================

/** Set the status LED.  Active-LOW: LOW turns the LED on, HIGH turns it off. */
void setStatusLed(bool on) {
  ledState = on;
  digitalWrite(STATUS_LED_PIN, on ? LOW : HIGH);
}

/** Control the onboard white flash LED (GPIO 4) via PWM to prevent overexposure & brownouts. */
void setFlashLed(bool on) {
  if (flashLedOn == on) return;
  flashLedOn = on;
  analogWrite(FLASH_LED_PIN, on ? FLASH_LED_DUTY : 0);
  Serial.printf("[FLASH] %s (GPIO %u, duty=%u/255)\n",
                on ? "ON" : "OFF", FLASH_LED_PIN, on ? FLASH_LED_DUTY : 0);
}

void applyServerFlashState(JsonVariantConst flashState) {
  if (flashState.is<bool>()) {
    setFlashLed(flashState.as<bool>());
  }
}

void flashSuccess() {
  setStatusLed(true);  delay(150);
  setStatusLed(false); delay(100);
  setStatusLed(true);  delay(150);
  setStatusLed(false);
}

void flashError() {
  for (uint8_t i = 0; i < 3; i++) {
    setStatusLed(true);  delay(80);
    setStatusLed(false); delay(100);
  }
}

void updateStatusLed() {
  const uint32_t now = millis();
  if (camMode == CamMode::REGISTER) {
    // Fast blink in registration mode
    if (now - lastLedToggleAt >= 250) {
      lastLedToggleAt = now;
      setStatusLed(!ledState);
    }
  } else if (camMode == CamMode::PREVIEW) {
    // Medium blink while streaming live modal preview
    if (now - lastLedToggleAt >= 400) {
      lastLedToggleAt = now;
      setStatusLed(!ledState);
    }
  } else if (camMode == CamMode::ATTENDANCE) {
    // Slow blink in attendance mode
    if (now - lastLedToggleAt >= 1000) {
      lastLedToggleAt = now;
      setStatusLed(!ledState);
    }
  } else {
    // IDLE: very slow blink (breathing)
    if (now - lastLedToggleAt >= 2000) {
      lastLedToggleAt = now;
      setStatusLed(!ledState);
    }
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
         strlen(DEVICE_API_KEY) >= 10 &&
         (https ? strlen(ROOT_CA_CERT) > 0 : apiUrl.startsWith("http://"));
}

void syncNtpTime(uint32_t maxWaitMs) {
  configTime(0, 0, "pool.ntp.org", "time.nist.gov");
  const uint32_t started = millis();
  while (time(nullptr) < 1700000000 && millis() - started < maxWaitMs) {
    delay(150);
    yield();
  }
  timeReady = time(nullptr) >= 1700000000;
}

void initWiFiSettings() {
  WiFi.mode(WIFI_STA);
  WiFi.persistent(false);
  WiFi.setAutoReconnect(true);
  WiFi.setSleep(false);
}

bool connectWiFiOnBoot() {
  if (strlen(WIFI_SSID) == 0) return false;
  initWiFiSettings();
  Serial.println(String("[WiFi] Auto-connecting to ") + WIFI_SSID + "...");
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  const uint32_t started = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - started < 10000) {
    delay(200);
    yield();
  }

  if (WiFi.status() == WL_CONNECTED) {
    wasWifiConnected = true;
    wifiReconnectBackoff = 3000;
    Serial.println("[WiFi] Connected. IP: " + WiFi.localIP().toString() +
                   " RSSI: " + String(WiFi.RSSI()) + " dBm -> API: " + String(API_BASE_URL));
    syncNtpTime(2500);
    return true;
  }

  wasWifiConnected = false;
  lastWifiReconnectAt = millis();
  Serial.printf("[WiFi] Initial connect pending (status=%d). Watchdog-safe backoff active.\n", (int)WiFi.status());
  return false;
}

void maintainWiFiConnection() {
  const wl_status_t st = WiFi.status();
  if (st == WL_CONNECTED) {
    if (!wasWifiConnected) {
      wasWifiConnected = true;
      cameraReconnectPending = true;
      wifiReconnectBackoff = 3000;
      serverRetryBackoff = 0;
      consecutiveHttpErrors = 0;
      plainClient.stop();
      tlsClient.stop();
      streamClient.stop();
      streamTlsClient.stop();
      Serial.println("[WiFi] Reconnected. IP: " + WiFi.localIP().toString());
      if (!timeReady) configTime(0, 0, "pool.ntp.org", "time.nist.gov");
      // Immediately send heartbeat & pull active mode upon Wi-Fi recovery
      lastHeartbeatAt = 0;
      lastCommandPollAt = 0;
    }
    return;
  }

  if (wasWifiConnected) {
    wasWifiConnected = false;
    plainClient.stop();
    tlsClient.stop();
    streamClient.stop();
    streamTlsClient.stop();
    setFlashLed(false);
    lastWifiReconnectAt = 0; // Start first reconnect attempt immediately
    Serial.printf("[WiFi] Connection lost (status=%d). Scheduling reconnect...\n", (int)st);
  }

  const uint32_t now = millis();
  if (lastWifiReconnectAt == 0 || now - lastWifiReconnectAt >= wifiReconnectBackoff) {
    lastWifiReconnectAt = now;
    Serial.printf("[WiFi] Reconnecting (backoff=%lums)...\n", (unsigned long)wifiReconnectBackoff);
    initWiFiSettings();
    WiFi.disconnect(false, false);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    wifiReconnectBackoff = wifiReconnectBackoff < 30000 ? min((uint32_t)(wifiReconnectBackoff * 2), (uint32_t)30000) : 30000;
  }
}

String utcTimestamp() {
  const time_t now = time(nullptr);
  if (now < 1700000000) return "";
  struct tm utc;
  gmtime_r(&now, &utc);
  char buf[25];
  strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &utc);
  return String(buf);
}

// ============================================================
// HTTP helper (mirrors fingerprintv2.ino apiRequest())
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
  http.setReuse(false);
  http.setConnectTimeout(3000);
  http.setTimeout(8000);
  http.addHeader("Accept",       "application/json");
  http.addHeader("X-Device-ID",  DEVICE_ID);
  http.addHeader("X-Device-Key", DEVICE_API_KEY);
  if (method != "GET") http.addHeader("Content-Type", "application/json");

  if (method == "GET")       result.code = http.GET();
  else if (method == "POST") result.code = http.POST(body);
  else                       result.code = http.sendRequest(method.c_str(), body);
  if (result.code > 0) result.body = http.getString();
  http.end();
  if (result.code <= 0) {
    if (secure) tlsClient.stop();
    else plainClient.stop();
  }
  return result;
}

/**
 * POST a raw JPEG buffer (multipart or application/octet-stream).
 * Used to upload face frames to the backend image endpoint.
 */
HttpResult apiPostJpeg(const String& path, uint8_t* jpgBuf, size_t jpgLen, uint16_t timeoutMs = 10000) {
  HttpResult result = { -1, "" };
  if (WiFi.status() != WL_CONNECTED || !jpgBuf || jpgLen == 0) return result;

  const String url    = String(API_BASE_URL) + path;
  const bool   secure = url.startsWith("https://");

  for (uint8_t attempt = 0; attempt < 2; attempt++) {
    const bool reusedSocket = secure ? streamTlsClient.connected() : streamClient.connected();
    HTTPClient http;
    if (secure) {
      if (strlen(ROOT_CA_CERT) == 0) return result;
      streamTlsClient.setCACert(ROOT_CA_CERT);
      if (!http.begin(streamTlsClient, url)) {
        streamTlsClient.stop();
        return result;
      }
    } else {
      if (!ALLOW_INSECURE_HTTP) return result;
      if (!http.begin(streamClient, url)) {
        streamClient.stop();
        return result;
      }
    }
    http.setReuse(true);
    http.setConnectTimeout(2500);
    http.setTimeout(timeoutMs);
    http.addHeader("Accept",        "application/json");
    http.addHeader("X-Device-ID",   DEVICE_ID);
    http.addHeader("X-Device-Key",  DEVICE_API_KEY);
    http.addHeader("Content-Type",  "image/jpeg");

    result.code = http.POST(jpgBuf, jpgLen);
    if (result.code > 0) result.body = http.getString();
    http.end();

    if (result.code > 0) {
      return result;
    }

    if (secure) streamTlsClient.stop();
    else streamClient.stop();

    // Only retry immediately if we attempted to reuse a stale keep-alive socket
    if (!reusedSocket) {
      break;
    }
  }
  return result;
}

// ============================================================
// Camera init (PIXFORMAT_RGB565 — GC2145 has no HW JPEG encoder)
// ============================================================

bool initCamera() {
  camera_config_t config = {};
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer   = LEDC_TIMER_0;
  config.pin_d0       = Y2_GPIO_NUM;
  config.pin_d1       = Y3_GPIO_NUM;
  config.pin_d2       = Y4_GPIO_NUM;
  config.pin_d3       = Y5_GPIO_NUM;
  config.pin_d4       = Y6_GPIO_NUM;
  config.pin_d5       = Y7_GPIO_NUM;
  config.pin_d6       = Y8_GPIO_NUM;
  config.pin_d7       = Y9_GPIO_NUM;
  config.pin_xclk     = XCLK_GPIO_NUM;
  config.pin_pclk     = PCLK_GPIO_NUM;
  config.pin_vsync    = VSYNC_GPIO_NUM;
  config.pin_href     = HREF_GPIO_NUM;
  config.pin_sscb_sda = SIOD_GPIO_NUM;
  config.pin_sscb_scl = SIOC_GPIO_NUM;
  config.pin_pwdn     = PWDN_GPIO_NUM;
  config.pin_reset    = RESET_GPIO_NUM;
  config.xclk_freq_hz = 20000000;

  // GC2145 does NOT have a hardware JPEG encoder — initialising with
  // PIXFORMAT_JPEG fails with ESP_ERR_NOT_SUPPORTED (0x106).
  // Use PIXFORMAT_RGB565 and convert with frame2jpg() before transmitting.
  const bool hasPsram = psramFound();
  if (!hasPsram) {
    Serial.println("[CAM] WARNING: PSRAM not detected! Enable 'PSRAM: Enabled' in Tools menu.");
  }
  config.pixel_format = PIXFORMAT_RGB565;
  config.frame_size   = FRAMESIZE_QVGA;   // 320 x 240
  config.jpeg_quality = 12;               // unused for RGB565; frame2jpg() sets output quality
  config.fb_location  = hasPsram ? CAMERA_FB_IN_PSRAM : CAMERA_FB_IN_DRAM;
  config.fb_count     = hasPsram ? 2 : 1;
  config.grab_mode    = CAMERA_GRAB_LATEST;

  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) {
    Serial.printf("[CAM] esp_camera_init() failed with error 0x%x\n", err);
    esp_camera_deinit();
    return false;
  }

  // Apply sensor tweaks for GC2145 / M21-45 with flash illumination
  sensor_t* s = esp_camera_sensor_get();
  if (s) {
    s->set_brightness(s, 0);
    s->set_saturation(s, 0);
    s->set_whitebal(s, 1);      // auto white balance
    s->set_awb_gain(s, 1);
    s->set_gain_ctrl(s, 1);     // auto gain
    s->set_exposure_ctrl(s, 1); // auto exposure
  }

  Serial.printf("[CAM] Camera initialised (QVGA, RGB565, psram=%s, fb_count=%d).\n",
                hasPsram ? "yes" : "no", config.fb_count);
  return true;
}

bool initCameraWithRetries(uint8_t maxAttempts = 3) {
  for (uint8_t attempt = 1; attempt <= maxAttempts; attempt++) {
    if (initCamera()) {
      preferences.putUChar("cam_boot_err", 0);
      return true;
    }
    Serial.printf("[CAM] Init attempt %u/%u failed; retrying...\n", attempt, maxAttempts);
    delay(300);
    yield();
  }
  return false;
}

/**
 * Capture one frame and convert it to JPEG.
 * Caller MUST free(*outBuf) after use.
 * Returns true on success; false if capture or conversion fails.
 */
bool captureJpeg(uint8_t** outBuf, size_t* outLen, CaptureTiming* timing = nullptr, uint8_t quality = RECOGNITION_JPEG_QUALITY) {
  *outBuf = nullptr;
  *outLen = 0;

  const uint32_t captureStartedAt = millis();
  camera_fb_t* fb = esp_camera_fb_get();
  if (timing) timing->sensorMs = millis() - captureStartedAt;
  if (!fb) {
    Serial.println("[CAM] esp_camera_fb_get() returned NULL.");
    return false;
  }

  // fb->format == PIXFORMAT_RGB565; convert to JPEG in RAM
  const uint32_t jpegStartedAt = millis();
  bool ok = frame2jpg(fb, quality, outBuf, outLen);
  if (timing) timing->jpegMs = millis() - jpegStartedAt;
  esp_camera_fb_return(fb); // Always return the framebuffer immediately

  if (!ok || *outLen == 0) {
    Serial.println("[CAM] frame2jpg() conversion failed.");
    if (*outBuf) { free(*outBuf); *outBuf = nullptr; }
    return false;
  }
  return true;
}

// ============================================================
// Offline attendance queue (mirrors fingerprintv2.ino exactly)
// ============================================================

String storedQueue() {
  return preferences.getString("cam_queue", "[]");
}

bool queueAttendanceEvent(uint32_t studentId, const String& timestamp, String& eventId,
                          bool scanFailed = false, const String& error = "") {
  DynamicJsonDocument doc(8192);
  if (deserializeJson(doc, storedQueue())) return false;
  JsonArray queue = doc.as<JsonArray>();
  if (queue.size() >= MAX_QUEUE_SIZE) return false;

  uint32_t sequence = preferences.getUInt("cam_seq", 0) + 1;
  preferences.putUInt("cam_seq", sequence);
  eventId = String(DEVICE_ID) + "-" + String(sequence);

  JsonObject event = queue.createNestedObject();
  event["event_id"] = eventId;
  if (ASSIGNMENT_ID > 0) event["assignment_id"] = ASSIGNMENT_ID;
  if (scanFailed) {
    event["scan_failed"] = true;
    event["error"]       = error;
  } else {
    event["student_id"] = studentId;
  }
  event["scanned_at"] = timestamp;

  String serialized;
  serializeJson(doc, serialized);
  return preferences.putString("cam_queue", serialized) > 0;
}

void acknowledgeQueueItem(DynamicJsonDocument& doc) {
  JsonArray queue = doc.as<JsonArray>();
  if (queue.isNull() || queue.size() == 0) return;
  queue.remove(0);
  String serialized;
  serializeJson(doc, serialized);
  preferences.putString("cam_queue", serialized);
}

bool postCamAttendanceEvent(JsonObjectConst event) {
  StaticJsonDocument<384> payload;
  payload["event_id"]  = event["event_id"];
  payload["method"]    = "Facial Recognition";
  payload["device_key"] = DEVICE_API_KEY;
  if (!event["assignment_id"].isNull()) payload["assignment_id"] = event["assignment_id"];
  if (event["scan_failed"] == true) {
    payload["scan_failed"] = true;
    payload["error"]       = event["error"];
  } else {
    payload["student_id"] = event["student_id"];
  }
  payload["scanned_at"] = event["scanned_at"];

  String body;
  serializeJson(payload, body);
  HttpResult resp = apiRequest("POST", "/api/attendance/scan", body);

  // 200 = recorded; 409 = already logged (idempotent); both are "done"
  if (resp.code == 200 || resp.code == 409) {
    flashSuccess();
    Serial.println(resp.code == 409
      ? "[CAM] Attendance already recorded (duplicate)."
      : "[CAM] Attendance recorded via Facial Recognition.");
    return true;
  }
  if (resp.code == 400 || resp.code == 404 || resp.code == 410 || resp.code == 422) {
    flashError();
    Serial.println("[CAM] Attendance post rejected: " + resp.body);
    return true; // drop — won't succeed on retry
  }
  return false; // Network error — keep in queue
}

void flushAttendanceQueue() {
  if (WiFi.status() != WL_CONNECTED) return;
  if (millis() - lastQueueRetryAt < ATTENDANCE_RETRY_MS) return;
  lastQueueRetryAt = millis();

  DynamicJsonDocument doc(8192);
  if (deserializeJson(doc, storedQueue())) return;
  JsonArray queue = doc.as<JsonArray>();
  while (queue.size() > 0) {
    JsonObjectConst event = queue[0].as<JsonObjectConst>();
    if (!postCamAttendanceEvent(event)) break;
    acknowledgeQueueItem(doc);
    if (deserializeJson(doc, storedQueue())) break;
    queue = doc.as<JsonArray>();
  }
}

// ============================================================
// Camera command polling (registration mode signaling)
// ============================================================

/**
 * Poll GET /api/camera/devices/:deviceId/command
 *
 * Expected server response (registration):
 *   { "command": "register_face",
 *     "student_id": 42,
 *     "enrollment_id": "uuid-…" }
 *
 * Expected server response (attendance / idle):
 *   { "command": "attendance" }   or   { "command": null }
 *
 * The backend camera command endpoint mirrors the fingerprint command
 * endpoint (/api/fingerprint/devices/:deviceId/command) in structure.
 */
void recordHttpOutcome(int code) {
  if (code > 0) {
    consecutiveHttpErrors = 0;
    serverRetryBackoff = 0;
  } else {
    if (consecutiveHttpErrors < 10) consecutiveHttpErrors++;
    serverRetryBackoff = min((uint32_t)(1000UL << min((uint8_t)4, consecutiveHttpErrors)), (uint32_t)16000);
  }
}

const char* currentModeName() {
  switch (camMode) {
    case CamMode::PREVIEW:    return "preview";
    case CamMode::REGISTER:   return "register_face";
    case CamMode::ATTENDANCE: return "attendance";
    default:                  return "idle";
  }
}

void applyServerCommand(const String& commandName, uint32_t sid = 0, const String& eid = "") {
  if (commandName == "preview") {
    if (camMode != CamMode::PREVIEW) {
      Serial.println("[CAM] Live preview mode active — streaming frames to Teacher Portal.");
      camMode               = CamMode::PREVIEW;
      activeRegStudentId    = sid;
      activeRegEnrollmentId = "";
      regFramesCaptured     = 0;
      lastPreviewCaptureAt  = 0; // Push first frame immediately
      lastFrameCaptureAt    = 0;
    }
  } else if (commandName == "register_face" || commandName == "enroll") {
    if (sid == 0 || eid.length() == 0) {
      // If Teacher Portal initiated enroll without an explicit enrollment_id, switch to preview stream
      if (camMode != CamMode::PREVIEW) {
        Serial.println("[CAM] Enroll preview active — streaming live frames.");
        camMode               = CamMode::PREVIEW;
        activeRegStudentId    = sid;
        activeRegEnrollmentId = "";
        regFramesCaptured     = 0;
        lastPreviewCaptureAt  = 0;
        lastFrameCaptureAt    = 0;
      }
      return;
    }

    if (camMode != CamMode::REGISTER || activeRegStudentId != sid || activeRegEnrollmentId != eid) {
      Serial.printf("[CAM] Registration mode -> student_id=%u  enrollment_id=%s\n", sid, eid.c_str());
      camMode               = CamMode::REGISTER;
      activeRegStudentId    = sid;
      activeRegEnrollmentId = eid;
      regFramesCaptured     = 0;
      lastFrameCaptureAt    = 0;
    }
  } else if (commandName == "attendance") {
    if (camMode != CamMode::ATTENDANCE) {
      Serial.println("[CAM] Attendance mode active.");
      camMode               = CamMode::ATTENDANCE;
      activeRegStudentId    = 0;
      activeRegEnrollmentId = "";
      regFramesCaptured     = 0;
      lastPreviewCaptureAt  = 0;
      lastFrameCaptureAt    = 0;
    }
  } else {
    // null / idle / unknown -> idle
    if (camMode != CamMode::IDLE) {
      Serial.println("[CAM] Switching to IDLE mode.");
      camMode               = CamMode::IDLE;
      activeRegStudentId    = 0;
      activeRegEnrollmentId = "";
      regFramesCaptured     = 0;
    }
  }
}

void sendHeartbeat(bool force = false) {
  if (WiFi.status() != WL_CONNECTED) return;
  const uint32_t now = millis();
  const uint32_t interval = serverRetryBackoff > HEARTBEAT_INTERVAL_MS ? serverRetryBackoff : HEARTBEAT_INTERVAL_MS;
  if (!force && lastHeartbeatAt != 0 && now - lastHeartbeatAt < interval) return;
  lastHeartbeatAt = now;

  StaticJsonDocument<256> payload;
  payload["device_id"]    = DEVICE_ID;
  payload["camera_ready"] = cameraReady;
  payload["mode"]         = currentModeName();
  payload["ip"]           = WiFi.localIP().toString();
  payload["rssi"]         = WiFi.RSSI();
  payload["free_heap"]    = ESP.getFreeHeap();
  payload["psram_free"]   = psramFound() ? ESP.getFreePsram() : 0;
  payload["uptime_ms"]    = now;
  payload["reconnected"] = cameraReconnectPending;

  String body;
  serializeJson(payload, body);
  HttpResult resp = apiRequest(
    "POST",
    "/api/camera/devices/" + String(DEVICE_ID) + "/heartbeat",
    body
  );
  recordHttpOutcome(resp.code);

  if (resp.code == 200) {
    cameraReconnectPending = false;
    StaticJsonDocument<256> cmd;
    if (!deserializeJson(cmd, resp.body)) {
      const String commandName = String(cmd["command"] | "");
      const uint32_t sid       = cmd["student_id"] | 0;
      const String   eid       = String(cmd["enrollment_id"] | "");
      applyServerFlashState(cmd["flash"]);
      applyServerCommand(commandName, sid, eid);
    }
  } else {
    static uint32_t lastHbErrAt = 0;
    if (millis() - lastHbErrAt > 5000) {
      lastHbErrAt = millis();
      Serial.printf("[HB] Heartbeat failed (code=%d) -> %s\n", resp.code, API_BASE_URL);
    }
  }
}

void pollCameraCommand() {
  if (WiFi.status() != WL_CONNECTED) return;
  const uint32_t now = millis();
  const uint32_t interval = serverRetryBackoff > COMMAND_POLL_MS ? serverRetryBackoff : COMMAND_POLL_MS;
  if (lastCommandPollAt != 0 && now - lastCommandPollAt < interval) return;
  lastCommandPollAt = now;

  HttpResult resp = apiRequest(
    "GET",
    "/api/camera/devices/" + String(DEVICE_ID) + "/command"
  );
  recordHttpOutcome(resp.code);
  if (resp.code != 200) {
    static uint32_t lastErrLogAt = 0;
    if (millis() - lastErrLogAt > 5000) {
      lastErrLogAt = millis();
      Serial.printf("[HTTP] Command poll failed (code=%d) -> %s\n", resp.code, API_BASE_URL);
    }
    return;
  }

  StaticJsonDocument<256> cmd;
  if (deserializeJson(cmd, resp.body)) return;
  const String commandName = String(cmd["command"] | "");
  const uint32_t sid       = cmd["student_id"] | 0;
  const String   eid       = String(cmd["enrollment_id"] | "");
  applyServerFlashState(cmd["flash"]);
  applyServerCommand(commandName, sid, eid);
}

// ============================================================
// Preview mode: stream live RGB565->JPEG frames to backend
// ============================================================

void runPreviewStream() {
  if ((camMode != CamMode::PREVIEW && camMode != CamMode::ATTENDANCE) || !cameraReady) return;
  if (WiFi.status() != WL_CONNECTED) return;

  static uint32_t previewBackoffUntil = 0;
  static uint8_t  previewFailureCount = 0;
  static uint8_t  captureFailureCount = 0;

  const uint32_t now = millis();
  if (previewFailureCount > 0 && now < previewBackoffUntil) return;
  if (lastPreviewCaptureAt != 0 && now - lastPreviewCaptureAt < PREVIEW_INTERVAL_MS) return;
  lastPreviewCaptureAt = now;
  static uint32_t previousPreviewStartedAt = 0;
  static uint32_t frameCycleMsTotal = 0;
  static uint8_t frameCycleSamples = 0;
  if (previousPreviewStartedAt != 0) {
    const uint32_t frameCycleMs = now - previousPreviewStartedAt;
    if (frameCycleMs <= 5000) {
      frameCycleMsTotal += frameCycleMs;
      frameCycleSamples++;
    }
  }
  previousPreviewStartedAt = now;

  uint8_t* jpgBuf = nullptr;
  size_t   jpgLen = 0;
  CaptureTiming timing = {};
  const uint8_t previewQuality = (camMode == CamMode::ATTENDANCE) ? KIOSK_PREVIEW_QUALITY : PREVIEW_JPEG_QUALITY;
  if (!captureJpeg(&jpgBuf, &jpgLen, &timing, previewQuality)) {
    captureFailureCount++;
    if (captureFailureCount >= 5) {
      captureFailureCount = 0;
      Serial.println("[CAM] Repeated frame capture failures — reinitializing camera sensor...");
      esp_camera_deinit();
      cameraReady = initCameraWithRetries(2);
    }
    return;
  }
  captureFailureCount = 0;

  String path = "/api/camera/devices/" + String(DEVICE_ID) + "/preview";
  const uint32_t uploadStartedAt = millis();
  HttpResult resp = apiPostJpeg(path, jpgBuf, jpgLen, 4000);
  const uint32_t uploadMs = millis() - uploadStartedAt;
  free(jpgBuf);
  if (resp.code == 200) {
    previewFailureCount = 0;
    previewBackoffUntil = 0;
  } else {
    if (previewFailureCount < 5) previewFailureCount++;
    previewBackoffUntil = millis() + min((uint32_t)2000, (uint32_t)(400UL * previewFailureCount));
  }
  if (resp.code != 200) {
    static uint32_t lastPreviewErrorLogAt = 0;
    if (millis() - lastPreviewErrorLogAt >= 2000) {
      lastPreviewErrorLogAt = millis();
      Serial.printf(
        "[CAM] Preview upload failed (HTTP %d, %u bytes, %lums, RSSI=%d dBm); connection will retry.\n",
        resp.code,
        (unsigned int)jpgLen,
        (unsigned long)uploadMs,
        WiFi.RSSI()
      );
    }
  }

  static uint8_t timingSamples = 0;
  static uint32_t sensorMsTotal = 0;
  static uint32_t jpegMsTotal = 0;
  static uint32_t uploadMsTotal = 0;
  sensorMsTotal += timing.sensorMs;
  jpegMsTotal += timing.jpegMs;
  uploadMsTotal += uploadMs;
  timingSamples++;
  if (timingSamples >= 10) {
    Serial.printf(
      "[CAM] Preview avg over %u frames: cycle=%lums sensor=%lums jpeg=%lums upload=%lums bytes=%u HTTP=%d RSSI=%d dBm heap=%lu PSRAM=%lu\n",
      timingSamples,
      (unsigned long)(frameCycleSamples ? frameCycleMsTotal / frameCycleSamples : 0),
      (unsigned long)(sensorMsTotal / timingSamples),
      (unsigned long)(jpegMsTotal / timingSamples),
      (unsigned long)(uploadMsTotal / timingSamples),
      (unsigned int)jpgLen,
      resp.code,
      WiFi.RSSI(),
      (unsigned long)ESP.getFreeHeap(),
      (unsigned long)(psramFound() ? ESP.getFreePsram() : 0)
    );
    timingSamples = 0;
    sensorMsTotal = 0;
    jpegMsTotal = 0;
    uploadMsTotal = 0;
    frameCycleMsTotal = 0;
    frameCycleSamples = 0;
  }

  if (resp.code == 200) {
    StaticJsonDocument<192> doc;
    if (!deserializeJson(doc, resp.body)) {
      applyServerFlashState(doc["flash"]);
      const String nextCmd = String(doc["command"] | "");
      if (nextCmd != currentModeName()) {
        applyServerCommand(nextCmd);
      }
    }
  }
}

// ============================================================
// Registration mode: capture & upload face frames
// ============================================================

/**
 * Run registration mode.
 *
 * Captures REG_FRAME_COUNT JPEG frames and uploads each to:
 *   POST /api/camera/devices/:deviceId/frames?student_id=N&enrollment_id=E
 * (Content-Type: image/jpeg, raw JPEG body)
 *
 * On completion, marks face_registered = true via:
 *   POST /api/students/:id/biometrics   { type: "face" }
 * (requires a Teacher JWT — the device cannot call this directly because it
 *  has no JWT, only the device key.  The backend /api/camera/frames endpoint
 *  handles the biometric update on the server side once it has enough frames.)
 *
 * This follows the "honest" Option-B approach: the ESP32-CAM captures and
 * delivers frames; the server (or teacher UI) is responsible for the actual
 * face-embedding / registration decision.
 */
void runRegistration() {
  if (camMode != CamMode::REGISTER || activeRegStudentId == 0) return;

  // Rate-limit frame captures during registration
  if (millis() - lastFrameCaptureAt < REG_FRAME_DELAY_MS) return;
  lastFrameCaptureAt = millis();

  if (regFramesCaptured >= REG_FRAME_COUNT) {
    // All frames sent — wait for server to switch us back to idle/attendance
    return;
  }

  uint8_t* jpgBuf = nullptr;
  size_t   jpgLen = 0;
  if (!captureJpeg(&jpgBuf, &jpgLen)) {
    Serial.println("[CAM] Registration: frame capture failed — will retry.");
    return;
  }

  // Build the upload path: include student_id and enrollment_id as query params
  String path = "/api/camera/devices/" + String(DEVICE_ID) + "/frames"
                "?student_id=" + String(activeRegStudentId) +
                "&enrollment_id=" + activeRegEnrollmentId;

  HttpResult resp = apiPostJpeg(path, jpgBuf, jpgLen);
  free(jpgBuf);  // Always free immediately after request
  recordHttpOutcome(resp.code);

  if (resp.code == 200 || resp.code == 201) {
    regFramesCaptured++;
    flashSuccess();
    Serial.printf("[CAM] Registration frame %u/%u uploaded (student_id=%u).\n",
                  regFramesCaptured, (uint8_t)REG_FRAME_COUNT, activeRegStudentId);
  } else {
    flashError();
    Serial.printf("[CAM] Registration frame %u/%u upload failed (HTTP %d); will retry: %s\n",
                  (uint8_t)(regFramesCaptured + 1), (uint8_t)REG_FRAME_COUNT, resp.code, resp.body.c_str());
  }

  if (regFramesCaptured >= REG_FRAME_COUNT) {
    Serial.println("[CAM] All registration frames captured and sent.");
    flashSuccess();
    regFramesCaptured = 0; // Reset for next registration
  }
}

// ============================================================
// Attendance mode: capture frame → server resolves student_id
// ============================================================

/**
 * In attendance mode the ESP32-CAM captures a JPEG frame and POSTs it to:
 *   POST /api/camera/devices/:deviceId/scan
 *   Content-Type: image/jpeg, raw JPEG body
 *   (X-Device-ID and X-Device-Key headers authenticate the device)
 *
 * The server backend:
 *   1. Receives the JPEG.
 *   2. Runs face recognition against stored face templates in Supabase.
 *   3. If a match is found, calls attendanceService.processDeviceScan()
 *      with { student_id, method:"Facial Recognition", device_key }.
 *   4. Returns { ok:true, student_id, student_name } on match,
 *      or { ok:false, reason:"no_match" } when no face is recognised.
 *
 * On a successful match the ESP32-CAM flashes success; on no-match it
 * stays quiet so the kiosk UI does not spam the student.
 *
 * COOLDOWN: lastScanAt prevents repeated posts from a single face being
 * held in front of the camera.
 */
void runAttendanceScan() {
  if (camMode != CamMode::ATTENDANCE) return;
  if (!cameraReady) return;

  const uint32_t now = millis();
  if (now - lastFrameCaptureAt < FRAME_INTERVAL_MS) return;
  lastFrameCaptureAt = now;

  uint8_t* jpgBuf = nullptr;
  size_t   jpgLen = 0;
  if (!captureJpeg(&jpgBuf, &jpgLen)) return; // silent — camera busy or bad frame

  // POST raw JPEG to the server face-scan endpoint
  String path = "/api/camera/devices/" + String(DEVICE_ID) + "/scan";
  if (ASSIGNMENT_ID > 0) path += "?assignment_id=" + String(ASSIGNMENT_ID);

  HttpResult resp = apiPostJpeg(path, jpgBuf, jpgLen, 4000);
  free(jpgBuf);  // Always free immediately
  recordHttpOutcome(resp.code);

  if (resp.code <= 0) return; // Network failure — will retry on next frame

  StaticJsonDocument<384> result;
  if (deserializeJson(result, resp.body)) return;
  applyServerFlashState(result["flash"]);

  if (result.containsKey("command")) {
    const String nextCmd = String(result["command"] | "");
    if (nextCmd != "attendance") {
      applyServerCommand(nextCmd);
      return;
    }
  }

  if (resp.code == 200 && result["ok"] == true) {
    const char* studentName = result["student_name"] | "Student";
    const char* attStatus   = result["status"]       | "Present";

    if (result["cooldown"] == true) return;

    // Cooldown guard: ignore repeated matches from same student
    if (now - lastScanAt < SCAN_COOLDOWN_MS) return;
    lastScanAt = now;

    Serial.printf("[CAM] Face recognised: %s — %s.\n", studentName, attStatus);
    flashSuccess();

  } else if (resp.code == 200 && result["ok"] == false) {
    const char* reason = result["reason"] | "no_match";
    if (strcmp(reason, "unrecognized") == 0 || strcmp(reason, "no_registered_faces") == 0) {
      Serial.printf("[CAM] Unrecognized face (reason: %s).\n", reason);
    }
  } else if (resp.code == 429) {
    Serial.println("[CAM] Rate limit hit — slowing down captures.");
    lastFrameCaptureAt = now + 3000; // Back off 3 s
  } else {
    Serial.printf("[CAM] Attendance scan error (HTTP %d): %s\n", resp.code, resp.body.c_str());
  }
}

// ============================================================
// Setup & Loop
// ============================================================

void setup() {
  Serial.begin(115200);

  // Status LED (active-LOW on AI-Thinker ESP32-CAM)
  pinMode(STATUS_LED_PIN, OUTPUT);
  setStatusLed(false); // Off at boot

  // Onboard Flash LED (GPIO 4): stays off until explicitly enabled by an authenticated server command.
  pinMode(FLASH_LED_PIN, OUTPUT);
  analogWrite(FLASH_LED_PIN, 0);
  flashLedOn = false;

  Serial.println("====================================================");
  Serial.println(" BINHS ESP32-CAM Attendance Terminal");
  Serial.println("====================================================");

  if (!configurationReady()) {
    Serial.println("[ERROR] Configuration incomplete.");
    Serial.println("        Set WIFI_SSID, WIFI_PASSWORD, DEVICE_API_KEY, and");
    Serial.println("        ROOT_CA_CERT (if using HTTPS) in device-secrets.local.h.");
    while (true) delay(1000);
  }

  preferences.begin("cam-attendance", false);
  Serial.println("[INFO] NVS preferences opened.");

  // Initialise camera first with bounded retries (soft-restart once on transient sensor power-up fault)
  cameraReady = initCameraWithRetries(3);
  if (!cameraReady) {
    flashError();
    const uint8_t bootErrs = preferences.getUChar("cam_boot_err", 0);
    if (bootErrs < 1) {
      preferences.putUChar("cam_boot_err", bootErrs + 1);
      Serial.println("[CAM] Sensor init failed at boot — performing soft restart to re-seat sensor...");
      delay(600);
      ESP.restart();
    }
    Serial.println("[ERROR] Camera init failed after restart. Will keep retrying in loop.");
  }

  // Auto-connect Wi-Fi on boot and perform immediate authenticated handshake/heartbeat
  if (connectWiFiOnBoot()) {
    sendHeartbeat(true);
  } else {
    Serial.println("[WiFi] Initial connect pending. Retrying asynchronously in loop.");
  }

  Serial.println("[INFO] Device ready. Auto-heartbeat & command polling active.");
}

void loop() {
  // Watchdog-safe non-blocking Wi-Fi maintenance (exponential backoff)
  maintainWiFiConnection();

  // Sync NTP once connected
  if (WiFi.status() == WL_CONNECTED && !timeReady) {
    timeReady = time(nullptr) >= 1700000000;
  }

  // Camera init recovery (if it failed at boot)
  if (!cameraReady) {
    static uint32_t lastCamRetry = 0;
    if (millis() - lastCamRetry > 15000) {
      lastCamRetry = millis();
      cameraReady  = initCameraWithRetries(2);
      if (cameraReady) Serial.println("[CAM] Camera recovered.");
    }
  }

  // Authenticated heartbeat every 3-5 s (also pulls active mode in all states)
  sendHeartbeat(false);

  // Fast command polling when not actively streaming preview
  if (camMode != CamMode::PREVIEW) {
    pollCameraCommand();
  }

  // Execute the active mode
  if (camMode == CamMode::PREVIEW) {
    runPreviewStream();
  } else if (camMode == CamMode::REGISTER) {
    runRegistration();
  } else if (camMode == CamMode::ATTENDANCE) {
    // Decouple live Kiosk video (/preview at ~7 FPS) from face recognition (/scan at ~1.5 FPS)
    runPreviewStream();
    runAttendanceScan();
  }

  // Flush any queued attendance events
  flushAttendanceQueue();

  // Update status LED to reflect current mode
  updateStatusLed();

  delay((camMode == CamMode::PREVIEW || camMode == CamMode::ATTENDANCE) ? 5 : 20); // Feed watchdog; keep live video smooth
}
