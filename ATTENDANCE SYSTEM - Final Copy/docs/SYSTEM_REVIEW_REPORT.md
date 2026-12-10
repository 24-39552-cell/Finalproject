# Attendance System Review Report

**Review date:** 9 December 2026  
**Scope:** Static review of the checked-out application, server, browser portals, Supabase integration, migration, firmware, and available tests/documentation. No deployment or Supabase account access was used. No tests or hardware builds were run. This is an engineering review, not a security certification.

## Executive summary

The project is a broad, integrated attendance application rather than a simple web form: it combines Admin and Teacher portals, OTP login and password recovery, attendance and reporting APIs, camera face matching, fingerprint enrollment, and two IoT firmware clients. It has meaningful security controls (role checks, signed sessions, database-backed MFA state, device authentication, rate limits, and a migration that restricts access to MFA tables).

The main work needed is to make its security boundaries and attendance guarantees consistent across all entry points, and to make the system easier to deploy and maintain. Highest-priority review items are: audit every API route and direct Supabase/browser access against a written role/data policy; verify biometric storage and lifecycle controls; enforce attendance uniqueness at the database boundary; standardize device credential handling and rotation; and establish repeatable tests and a complete database migration baseline. These are recommendations based on the repository; database policies, live configuration, and real deployment behavior require separate verification.

## System map

| Layer | Location | Responsibility |
| --- | --- | --- |
| HTTP server and page hosting | `server.js`, root HTML pages | Express setup, static assets, redirects, CORS, rate limits, health checks, startup/model warmup |
| API | `ATTENDANCE SYSTEM/backend/routes/apiRoutes.js`, `controllers/` | Authentication, attendance, student/section/user management, reporting, archives, camera and fingerprint workflows |
| Shared services | `ATTENDANCE SYSTEM/backend/services/`, `utils/`, `middleware/` | Supabase access, session revocation, MFA/email, face matching, attendance rules, device authentication and feedback |
| Browser clients | `ATTENDANCE SYSTEM/frontend/`, root `admin.html`, `teacher.html`, `login.html`, `kiosk.html`, OTP/reset pages | Admin and Teacher operations, kiosks, login and recovery |
| Data/auth platform | `ATTENDANCE SYSTEM/backend/config/`, `ATTENDANCE SYSTEM/database/` | Supabase clients and the checked-in MFA/password-reset migration |
| Hardware | `IoT-Firmware/` | ESP32-CAM face attendance/registration and fingerprint attendance/enrollment |
| Deployment/support | `render.yaml`, `RENDER_DEPLOYMENT.md`, `docs/`, `scripts/` | Render setup, email relay and email smoke-test utility |

The backend is the primary application boundary, but browser scripts also initialize a Supabase client and use local/session browser storage. Firmware talks to the same HTTP API using device credentials. Each of these paths needs to be included in authorization, privacy, and operational reviews.

## Findings and recommended changes

Priority meanings: **P0** = resolve before real student data/production operation; **P1** = high value before broad rollout; **P2** = maintainability and resilience improvement.

### P0 — Confirm data access and role boundaries across every access path

`apiRoutes.js` has route-level guards, and the authorization middleware normalizes roles and checks revocations. However, the server Supabase client uses the service-role credential when configured, which bypasses Row Level Security. That means route/controller mistakes are not contained by database policy. The browser also has a public Supabase configuration and a browser adapter, so direct client access may be possible depending on the adapter and the deployed RLS policies.

**Recommended work:** create a route/data-access matrix listing each API action, allowed roles, row scope (school, section, teacher assignment, student), and whether it is server-only or browser-accessible. Audit all routes and controller query filters against it. Review and test RLS for every exposed table using anon, authenticated, Teacher, and Administrator contexts. Keep privileged operations behind narrowly scoped server functions; avoid service-role access where user-scoped RLS is sufficient. Verify no private credential is injected by `/js/supabase-config.js` or `/api/public-config` (the expected browser key is publishable, but deployed values must be checked).

**Why this matters:** a missing application check can disclose or mutate records when a service-role client performs a broad query. Static review cannot establish the actual production RLS policy.

### P0 — Define biometric data governance and retention

Face recognition code, student biometric routes, and firmware support face registration and fingerprint enrollment. Face imagery/templates and fingerprint sensor slots are sensitive identifiers. The code repository alone does not establish consent, access audit, retention, deletion, backup encryption, or breach response. The face matching service also loads TensorFlow/model dependencies at application startup, making biometric processing part of the web service runtime.

**Recommended work:** document what raw images/templates are retained, where they live, who can view/export them, how enrollment and withdrawal work, and when deletion propagates to archives/backups. Minimize stored image data and API responses; encrypt sensitive data at rest and in transit; audit all biometric reads/writes; add a retention/deletion job and operator process. Confirm school policy and applicable privacy obligations with the responsible administrator before operational use.

### P0 — Make attendance duplicate prevention atomic

`attendanceService.js` performs duplicate checks and inserts attendance through service logic. If concurrent scans arrive for the same student/session, application-level read-then-write logic can race unless the database also enforces the invariant. The checked-in tests cover sequential duplicate behavior, not concurrent requests or a real database constraint.

**Recommended work:** define the attendance uniqueness key (for example student + assignment/session + local attendance date) and enforce it with a database unique constraint or atomic RPC/upsert. Treat a conflict as the normal “already recorded” response. Add concurrent-scan tests against the actual persistence behavior and document any legitimate re-entry/period rules.

### P1 — Standardize IoT device identity, key storage, and revocation

Attendance scan supports configured device keys and database device lookup; camera and fingerprint paths have device-auth middleware and device-specific lifecycle routes. These multiple mechanisms should be checked for consistent key validation, scope, and revocation. Firmware necessarily contains or receives a device secret, so a fleet-wide shared secret would make one physical compromise affect every device. Admin UI presents newly created device keys, and database device queries include `device_key` fields.

**Recommended work:** use a unique high-entropy credential per device, store only a verifier/hash server-side where feasible, scope each credential to allowed device actions, support rotation/revocation, and never return existing secrets after creation. Ensure device secrets are not committed in firmware source or included in logs. Verify `.gitignore` covers local secret headers and check repository history for previously committed secrets; rotate any credential found in history. Rate limit by authenticated device identity as well as IP and add replay/idempotency protection to scan events.

### P1 — Review auth token handling and browser session storage as one design

The backend issues HMAC session tokens and supports Supabase JWTs, revocation, MFA tickets, and password reset. The portals persist auth-related state in browser storage/session storage and make requests with tokens. This is a complex parallel-auth design, and a browser script injection issue could expose a bearer token held in web storage. Routes accepting both token families also need consistent expiry, identity, role, and revocation behavior.

**Recommended work:** document the canonical session format and retire legacy paths when safe. Consider secure, HttpOnly, SameSite cookies with CSRF protection for browser sessions; keep device credentials separate from staff sessions. Apply a restrictive Content Security Policy and audit dynamic HTML construction in `admin.js` and `teacher.js` for unescaped database/user strings. Add tests for MFA bypass, stale/revoked tokens, role changes, inactive users, reset-token replay, and enumeration-safe recovery responses.

### P1 — Complete schema/migration and database bootstrap coverage

The repository includes `add_mfa_and_reset_tables.sql`, while most application controllers rely on pre-existing tables such as users, students, attendance, schedules, assignments, devices, and archives. Deployment documentation instructs operators to apply the MFA migration manually. There is no complete schema baseline or automated migration command visible in the package scripts.

**Recommended work:** version all schema changes (including constraints, indexes, RLS policies, functions, and grants) in an ordered migration system. Add a clean-database bootstrap procedure and a staging migration check. Ensure migration rollback/forward-fix strategy and keep production changes out of manual, undocumented SQL editing.

### P1 — Expand automated tests from one service-level suite to system contracts

`package.json` exposes only `start`, `dev`, and `test:email`; a focused attendance schedule test exists. There is no general test/lint/typecheck command in the package manifest. The checked-in attendance tests mock dependencies, so they do not verify real Supabase policies, unique constraints, HTTP middleware ordering, firmware compatibility, or deployment configuration.

**Recommended work:** add test scripts and a CI pipeline. Cover controller/API authorization (including every role), request validation, HTML escaping, MFA/reset flows, camera/fingerprint device authentication, attendance concurrency/timezone edges, and migration/RLS behavior. Add firmware compile checks for both sketches. Keep an end-to-end smoke test for login, OTP, attendance capture, report, and device revocation.

### P1 — Make environment and deployment configuration fail fast and observable

`server.js` validates the JWT secret in production, and Supabase configuration checks required keys and HTTPS. Other required settings (allowed origins, device key policy, email provider, public URL, model availability, and expected database schema) are spread across startup/runtime. `/health` queries the `users` table, while `/api/health` reports online without a database check; these endpoints therefore communicate different readiness levels.

**Recommended work:** centralize typed configuration validation with clear startup errors, define separate liveness and readiness probes, and ensure readiness checks the dependencies actually needed for core attendance. Add structured logs with request IDs, actor/device IDs, and redaction rules; add metrics for scan latency, rejected scans, mail delivery, recognition failures, and database errors without logging biometric payloads or secrets. Document backup/restore and incident procedures in addition to deployment steps.

### P2 — Reduce controller/service coupling and duplicated compatibility routes

`apiRoutes.js` maps a large surface area with PHP-style aliases for backward compatibility, and controllers commonly call shared Supabase services directly. This increases the cost of checking authorization consistency and evolving schema. Some limiter objects are configured at multiple layers, making the effective limit harder to reason about.

**Recommended work:** inventory actual clients and deprecate unused aliases with a migration window. Separate validation, authorization policy, domain rules, and persistence into explicit modules. Centralize rate-limit definitions and document which endpoints are intentionally exempt for streaming/device polling. Add OpenAPI or an equivalent API contract for browser/firmware consumers.

### P2 — Improve maintainability and package hygiene

`server.js` contains routing, transport policy, rate limiting, static hosting, health logic, startup, and model warmup. The runtime is constrained to Node 22 and dependencies include native/large ML-related packages. Firmware, frontend, and backend are shipped together without an evident build/type-check pipeline.

**Recommended work:** split server setup into focused modules; pin and periodically update dependencies with automated vulnerability reporting; document model artifact provenance and warmup memory/time requirements; and add reproducible local setup/build instructions for both firmware targets. Ensure development-only tooling does not enter production dependencies.

## Suggested implementation order

1. Verify production secrets, Supabase RLS, API role/row scope, and device credential history; rotate exposed keys and close any unauthorized path.
2. Add database-level attendance uniqueness and test concurrent scan handling.
3. Agree on biometric retention/access rules and implement the controls in storage and application behavior.
4. Establish schema migrations, CI tests, and deployment readiness checks.
5. Simplify session/device credential models and reduce compatibility/coupling hotspots.

## Verification limits

- This review did not read or disclose `.env` values, connect to Supabase, inspect Render environment settings, or query live student records.
- The checked-in deployment guide describes intended production setup; it does not prove the currently deployed service matches that setup.
- Firmware was reviewed as source only; no board toolchain, sensor, camera, network, or flash behavior was exercised.
- The workspace has pre-existing staged, unstaged, and untracked changes. This report does not attribute those changes to a particular author or review whether they are intended.
- No tests were run as part of this report.
