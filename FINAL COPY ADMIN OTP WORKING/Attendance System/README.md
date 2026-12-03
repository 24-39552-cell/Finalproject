# Student Attendance System

Node.js/Express attendance application with a browser-based administrator and teacher interface, Supabase/PostgreSQL persistence, and an ESP32 + AS608 fingerprint scanner. The fingerprint sensor stores biometric templates in its own internal memory; the database stores a device/slot-to-student mapping, not the fingerprint image.

## Project layout

| Path | Purpose |
| --- | --- |
| `server.js` | Express application entry point; serves the web app and API on port 3000 by default. |
| `server/` | API routes, authentication, attendance processing, Supabase clients, and fingerprint integration. |
| `js/`, `css/`, `*.html` | Browser UI and its Supabase/API adapters. |
| `supabase/migrations/` | Additive fingerprint and schedule-validation migrations; the legacy application base schema is not included here. |
| `../fingerprintv2/fingerprintv2.ino` | ESP32 + AS608 Arduino firmware. |

## Prerequisites

- Node.js 22 or newer and npm. The locked Supabase client dependencies require Node.js 22 or newer.
- Access to the existing Supabase attendance project and its core application schema.
- Arduino IDE 2.x (or PlatformIO) with Espressif's ESP32 Arduino board support installed.
- Arduino libraries:
  - **Adafruit Fingerprint Sensor Library**
  - **ArduinoJson** (6.x or 7.x)
- An ESP32 development board, an AS608 fingerprint module, USB data cable, and Wi-Fi that can reach the computer running the API.

The firmware uses the ESP32 core's built-in Wi-Fi, HTTP, UART, Preferences/NVS, and time libraries. There is no display, external LED, buzzer, button, RTC, or SD card in this hardware setup.



## 2. Configure Supabase and the server

Supabase Dashboard → **Project Settings → API** provides the project URL and keys. Add the values to `Attendance System/.env` (create the file if absent; do not commit it):

```dotenv
PORT=3000
SUPABASE_URL=https://<your-project-ref>.supabase.co
SUPABASE_KEY=<publishable-or-anon-key>
SUPABASE_SERVICE_ROLE_KEY=<server-only-service-role-secret>
JWT_SECRET=<long-random-server-session-secret>
ADMIN_IDENTIFIERS=<admin-username,admin-email>
ADMIN_PASSWORD=<strong-admin-password>
RESEND_API_KEY=<server-only-resend-api-key>
SMTP_HOST=smtp.resend.com
SMTP_PORT=465
SMTP_USER=resend
SMTP_PASS=<server-only-resend-api-key>
SMTP_FROM=<verified-sender-address>
ADMIN_OTP_EMAIL=<optional-otp-recipient-if-no-email-is-in-identifiers>
FINGERPRINT_DEVICE_KEYS_JSON='{"ESP32-FP-01":"<same-random-device-key-used-in-firmware>"}'
```

Create Supabase administrator accounts as active Auth users with a matching `users` profile whose role is `Administrator`. The optional environment-configured super-admin uses `ADMIN_IDENTIFIERS` (comma-separated username/email values) and `ADMIN_PASSWORD`; set `ADMIN_OTP_EMAIL` or `ADMIN_EMAIL` if the identifiers do not include an email address. Environment credentials work only in Admin login mode and still require an OTP. Teacher accounts use the Teacher login mode and receive a session directly; administrator accounts must verify the emailed six-digit OTP before access. Admin OTP delivery uses Resend SMTP and requires either `RESEND_API_KEY` or the Resend SMTP settings (`SMTP_HOST=smtp.resend.com`, `SMTP_USER=resend`, and `SMTP_PASS` containing the Resend API key), plus a sender address verified by Resend. The legacy `admin-login` Supabase Edge Function is disabled in this source; redeploy the disabled function or remove the deployed function before production so the old endpoint cannot issue administrator sessions without OTP.

Generate a device key locally (use the same output in the `.env` JSON and the firmware header):

```sh
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### Fix: `SUPABASE_SERVICE_ROLE_KEY` is required

If fingerprint registration reports a missing service-role key, open **Project Settings → API Keys** and copy the server-side secret/service-role key for this same project. Add it to `Attendance System/.env`:

```dotenv
SUPABASE_SERVICE_ROLE_KEY=<paste-the-project-server-secret-here>
```

Save the file and restart the Node server (`Ctrl+C`, then run `npm start` again). The backend reads `.env` at startup. Do not send this key in chat, add it to `js/supabase-config.js`, place it in the ESP32 sketch, or commit it. Do not use `SUPABASE_KEY` as a substitute: that is the browser-safe publishable/anon key and does not provide the backend's required service-role access.

Important:

- `SUPABASE_KEY` is the browser-safe publishable/anon key. Set the same project URL and publishable/anon key in `js/supabase-config.js` for browser access.
- `SUPABASE_SERVICE_ROLE_KEY` is required by the fingerprint backend. It bypasses RLS; keep it in the server `.env` only. Never put it in browser JavaScript, the ESP32, or a committed file.
- `FINGERPRINT_DEVICE_KEYS_JSON` must be valid JSON. The device ID is `ESP32-FP-01`, seeded by the first migration. Its key must be at least 24 characters and must exactly match `DEVICE_API_KEY` in the firmware's local header.
- Set a unique, strong `JWT_SECRET` and administrator password. Do not rely on development defaults.
- `ALLOWED_ORIGINS` can be set if the browser UI is hosted on a different origin. `IOT_DEVICE_KEYS` is for legacy IoT routes and is not the fingerprint device key.
- The project `.gitignore` excludes `.env`; keep credentials out of commits, screenshots, and shared logs.

## 3. Wire the ESP32 and AS608

Power off the board before wiring. Connect the AS608 UART to ESP32 UART2:

| AS608 pin | ESP32 pin | Notes |
| --- | --- | --- |
| `VCC` | `3V3` | Use 3.3 V only if it is within the rating printed for your AS608 breakout. Do not feed 5 V UART logic to ESP32 GPIO. |
| `GND` | `GND` | The sensor and ESP32 must share ground. |
| `TX` | `GPIO16` (`UART2 RX`) | Sensor transmit to ESP32 receive. |
| `RX` | `GPIO17` (`UART2 TX`) | Sensor receive to ESP32 transmit. |

No other peripherals are required. The firmware uses the ESP32 onboard LED on GPIO2 for minimal status flashes. The AS608 communicates at 57600 baud.

## 4. Configure and flash the firmware

Open `fingerprintv2/fingerprintv2.ino` in Arduino IDE. Install **Adafruit Fingerprint Sensor Library** and **ArduinoJson** in the IDE Library Manager, select the matching ESP32 board and serial port, then create the ignored local configuration file beside the sketch:

`fingerprintv2/device-secrets.local.h`

```cpp
#pragma once
#define WIFI_SSID "your-2.4-GHz-wifi-name"
#define WIFI_PASSWORD "your-wifi-password"
#define DEVICE_API_KEY "the-same-random-device-key-as-the-server"
#define API_BASE_URL "http://192.168.254.141:3000"
#define DEVICE_ID "ESP32-FP-01"
#define ASSIGNMENT_ID 0
#define ROOT_CA_CERT ""
```

Set `ASSIGNMENT_ID` to the active numeric `teacher_sections.id` for the class served by this device. The device includes it with every fingerprint scan; the server rejects an ID that does not belong to the student's active section. A value of `0` omits the ID: the server accepts this when the section has one active assignment, or when the scan time uniquely matches one scheduled class. If assignments overlap or do not have enough schedule information, configure the assignment ID explicitly. The ESP32-CAM must likewise send `assignment_id` and `method: "Facial Recognition"` to the authenticated `/api/attendance/scan` endpoint for each recognized student.

The ESP32-CAM request body uses this contract:

```json
{
  "student_id": "2026-0001",
  "assignment_id": 123,
  "method": "Facial Recognition",
  "timestamp": "2026-11-24T08:15:42+08:00",
  "device_key": "<configured-device-key>"
}
```

The server stores the exact modality in `attendance.method`; teacher attendance history and kiosk check-ins read the same value.

The fingerprint terminal posts matched events to `/api/fingerprint/attendance/scan` with `event_id`, `sensor_slot`, optional `assignment_id`, and `scanned_at`. An unmatched template is sent as `scan_status: "failed"` with `scan_reason: "unmatched"`; sensor capture errors use `scan_reason: "sensor_error"`. Unmatched scans generate a non-identifying warning event and never create attendance. The kiosk polls processing events every 400 ms so it can show a provisional check-in while the server validates and saves the attendance record.

### Philippine Standard Time handling

The application calendar, attendance date/time fields, schedule cutoffs, report date ranges, and browser clocks use `Asia/Manila` (PHT, UTC+8), independent of the computer's timezone. Device `timestamp` / `scanned_at` values must be ISO-8601 instants with an explicit timezone (for example the firmware's UTC `Z` timestamp or the ESP32-CAM `+08:00` example above). The server converts each instant to PHT before deriving the attendance `date` and `time_in`; do not manually add eight hours to an already-offset value.

Attendance `date` and `time_in` and schedule `start_time`, `late_after`, and `end_time` are PHT wall-clock values. PostgreSQL `timestamptz` / ISO timestamps remain absolute instants and are formatted as PHT only for display. The optional legacy PHP/MySQL API also configures PHP and each MySQL connection for `Asia/Manila`.

If the computer's LAN IPv4 address changes, update the URL in the local firmware header. The ESP32 cannot reach a server at `localhost`; use an address reachable on the same network. Keep the local header untracked. The sketch has safe empty Wi-Fi/key defaults and the development API URL/device ID shown above.

The example URL uses HTTP and is **only for a trusted, isolated development LAN**; the device key is sent over that connection. For production, use HTTPS and set `ROOT_CA_CERT` to the trusted server CA certificate. The firmware refuses HTTPS configuration without a CA certificate.

Upload the sketch, open Arduino IDE **Serial Monitor** at **115200 baud**, then reset the board. The firmware prints startup status and `Ready for fingerprint attendance scans.` when the sensor initializes. That message alone does not prove that Wi-Fi or the API is reachable; the sketch does not currently print a Wi-Fi-connected line. Confirm device/API connectivity by requesting enrollment from the dashboard and observing the enrollment prompts in Serial Monitor and live in the browser.

To confirm the computer's API is running, open `http://localhost:3000/health` in a browser. Ensure the OS firewall allows inbound connections to the configured port from the ESP32's LAN.

## 5. Install and start the web app

From the workspace root, install the unified Node dependencies and start the app:

```sh
npm ci
npm start
```

The single root package installs Node dependencies in the workspace-level `node_modules`; the application code remains under `Attendance System/`. The `start` and `dev` scripts launch `Attendance System/server.js`. For development with automatic Node server restarts, run this from the workspace root:

```sh
npm run dev
```

Run the isolated, non-destructive unit suites with:

```sh
npm run test:unit
```

Run the focused schedule validation tests with:

```sh
npm run test:schedule
```

Apply `supabase/migrations/20260623000000_validate_teacher_section_schedules.sql` to the existing database before using schedule creation or update endpoints. It adds database-side time/day validation and conflict checks for section schedules.

`npm test` runs the API integration suite, which creates and deletes test students in Supabase. Run it only against a disposable test project, never a live attendance database.

Open the administrator or teacher portal served by the same Node process (for example `http://localhost:3000/login`). The ESP32's `API_BASE_URL` must point to this computer's LAN IP and the same port.

Before using fingerprint endpoints, ensure the SQL migrations have run, the `SUPABASE_SERVICE_ROLE_KEY` and matching `FINGERPRINT_DEVICE_KEYS_JSON` are set in `.env`, the server has been restarted, and `fingerprint_devices` contains active device `ESP32-FP-01`. The device-status badge uses `last_seen_at`, refreshed by authenticated ESP32 requests, and treats a heartbeat up to five minutes old as online. Missing service-role configuration or unapplied migrations are surfaced as API errors rather than being presented as a sensor hardware failure.

## 6. Register and test attendance

1. Sign in as an administrator or a teacher authorized for the student's section.
2. Open the student list/profile and choose **Register FP** (or **Update FP** for an existing fingerprint).
3. Select an active fingerprint reader with an available slot, then click the registration button. Registration mode is triggered by software; no physical button is needed.
4. Follow the prompts shown in the web dialog: place a finger, lift it, place the same finger again, then lift it when prompted. Keep the browser open to see live progress.
5. After registration reports success, use the same enrolled finger for a normal scan. Successful and duplicate attendance results appear in the existing UI toast/feed. Failed or unrecognized scans are also reported there.

Each AS608 reader stores up to 127 fingerprint slots. If the student population exceeds one reader's capacity, add and configure additional readers; the enrollment dialog displays active readers and available slots.
6. Check the attendance view for the resulting row. The server supplies a timestamp when the device cannot provide synchronized time. For a scan buffered while offline without a valid device timestamp, that server time is when the event is uploaded, not necessarily the original scan time.

The AS608 stores templates in its internal slots 1–127; the database stores only the student/device/slot mapping. Attendance events can be buffered in ESP32 Preferences/NVS while offline (up to 24 queued events) and retried after connectivity returns. Templates are not stored in the server database.
