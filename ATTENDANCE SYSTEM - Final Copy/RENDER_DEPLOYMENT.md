Login: http://localhost:3000/login
Admin: http://localhost:3000/admin
Teacher: http://localhost:3000/teacher
Kiosk: http://localhost:3000/kiosk

# Deploying to Render

## Repository alignment (required before deployment)

This checkout's `origin` is `king777-afk/BINHS-Attendance-System`, but the Render service is connected to `24-39552-cell/Finalproject`. Changes in this checkout do not reach that service automatically. Confirm with your group which repository is authoritative before deploying.

After review, transfer only the approved changed files into a clone of `24-39552-cell/Finalproject`, create `feature/email-mfa-render` there, and open a pull request. Do not copy `.env` or `node_modules`. Do not change remotes or push from this checkout as part of this procedure. Stage reviewed files by name only; never use `git add -A` or `git add .`.

## GitHub setup

The Node service and its `render.yaml` must be at the root of the Render-connected GitHub repository. Create or update the Render Blueprint from `render.yaml` after the reviewed pull request is merged.

The Blueprint uses:

- Build: `npm ci`
- Start: `npm start`
- Health check: `/health`
- Runtime: Node.js 22.22.0 (pinned; also bounded in `package.json`)

The Express process serves both the existing pages and `/api` endpoints. No separate static site is needed.

## Required Render environment

Set these in Render's Environment settings. Never commit actual values in `.env`, source, or this file.

| Variable | Value |
| --- | --- |
| `SUPABASE_URL` | HTTPS URL of the Supabase project |
| `SUPABASE_KEY` | Supabase publishable key (public; used by the browser and Auth client) |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service-role/secret key; server-only and must not be sent to a browser |
| `JWT_SECRET` | Random secret of at least 32 characters; the Blueprint generates one |
| `PUBLIC_BASE_URL` | Full deployed HTTPS origin, for example `https://your-service.onrender.com`; used to build reset links |
| `ALLOWED_ORIGINS` | Comma-separated exact browser origins, if additional origins are needed |
| `EMAIL_PROVIDER` | `auto` (default), `relay`, or `smtp`; use `relay` for Gmail HTTPS Relay only |
| `GMAIL_RELAY_URL` | Deployed Apps Script web-app `/exec` URL |
| `GMAIL_RELAY_SECRET` | Secret matching the Apps Script `RELAY_SECRET` Script Property |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE` | Gmail SMTP settings; use `smtp.gmail.com`, `465`, and `true` for implicit TLS |
| `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Gmail address, Google App Password, and matching sender address; keep secrets in Render Environment |
| `ADMIN_IDENTIFIERS` | Comma-separated admin login email addresses and/or usernames |
| `ADMIN_PASSWORD` | Password for the environment-configured administrator login |
| `ADMIN_OTP_EMAIL` | Verified recipient email for the environment-configured administrator when its login identifier is a username |
| `TEST_EMAIL` | Optional recipient used by `node scripts/test-email.js`; falls back to `ADMIN_OTP_EMAIL` |

For the Gmail HTTPS Relay, set `EMAIL_PROVIDER=relay` and configure `GMAIL_RELAY_URL` and `GMAIL_RELAY_SECRET`. For SMTP-only delivery, use `EMAIL_PROVIDER=smtp` and configure the SMTP fields. With `auto`, the app uses configured SMTP first and falls back to relay only for the documented network errors; if SMTP is not configured, it uses relay. See [GMAIL_RELAY_SETUP.md](./docs/GMAIL_RELAY_SETUP.md) for deployment, secret rotation, a `curl.exe` test, and current Google quota guidance.

A successful login still requires valid `ADMIN_IDENTIFIERS` and `ADMIN_PASSWORD`. Set `ADMIN_OTP_EMAIL` if the configured admin identifier is not itself an email address. Database-backed admin accounts continue to use their account email for OTP. The email OTP appears only in the message body, never its subject.

Set `ALLOWED_ORIGINS` only for additional browser origins, as a comma-separated exact-origin allowlist. Same-origin requests to the Render URL are accepted automatically. Supply the correct deployed origin if the frontend is later hosted separately.

Configure `IOT_DEVICE_KEYS`, `DEFAULT_IOT_DEVICE_KEY`, `REQUIRE_DEVICE_KEY`, and `FINGERPRINT_DEVICE_KEYS_JSON` as needed for the deployed hardware. Keep all device keys private.

## Supabase and production checks

Before deploying the new MFA and password recovery flows, open the intended Supabase project → **SQL Editor** → **New query**, paste the complete contents of [`add_mfa_and_reset_tables.sql`](./ATTENDANCE%20SYSTEM/database/migrations/add_mfa_and_reset_tables.sql), and click **Run**. The migration is idempotent and creates the MFA tickets, password-reset tokens, rate-limit, and session-revocation tables/functions. Enable the service-role key only in the server environment; browser code must not access these tables.

The `/health` endpoint performs a minimal read against `users` and reports unhealthy if Supabase is unreachable or the expected table is unavailable. Check it after deploy, then test teacher and administrator login plus OTP, Teacher-only password recovery, a role-restricted API request, and the kiosk/device flow using real credentials and configured devices. The app persists MFA state and revocations in Supabase, so a process restart does not discard outstanding OTP tickets.

Render Free is suitable for the requested demo, but its service may sleep and cold-start. Avoid relying on timely OTP delivery or availability for production attendance operations.

## Post-deployment verification checklist

Run these checks only after the migration is applied and Render has the required environment variables. Use a dedicated active Teacher test account and a mailbox you can access. Do not copy OTPs, reset tokens, passwords, or session tokens into logs, terminal output, screenshots, or chat.

- Sign in as both Administrator and Teacher: password acceptance should show the OTP challenge, and the dashboard should open only after the correct code is verified. Confirm the OTP is in the email body, not its subject.
- Enter a wrong OTP five times: the fifth attempt should lock that ticket. Request a new ticket to continue other checks.
- Request a resend before 60 seconds: it should be rejected with the remaining cooldown; after the cooldown, a new code should work and invalidate the prior code.
- Wait more than five minutes before verifying an OTP: the expired-code message should appear; a still-valid ticket should be able to request a fresh code.
- Start a login, restart the local app before entering the OTP, then enter it: verification should still work because the ticket is stored in Supabase.
- Submit Teacher forgot-password requests once for an active test email and once for an address with no account. Both responses must have the same status and generic message; only the active Teacher should receive a link.
- Complete a reset once, then reopen the same link: the second attempt must be rejected. To check expiry, use a separate reset link and wait 30 minutes before opening it.
- Keep a Teacher session open, reset that Teacher's password in a second session, then use the old session on a protected API request: it must be rejected. Confirm the password-changed notification arrives.
- Check the app redirect and health exemptions with `curl.exe`. The app-level HTTP probe should return `308` with a `Location` under `PUBLIC_BASE_URL`; `/health` and `/api/health` must not return `308`. On the deployed service, also probe the HTTP Render URL to confirm the public HTTPS redirect:

```powershell
curl.exe -I --max-time 10 http://YOUR-SERVICE.onrender.com/login
curl.exe -I --max-time 10 https://YOUR-SERVICE.onrender.com/health
```

`/health` should return its normal health status, not a redirect. Render Free may sleep before responding.

## Local setup

Copy `.env.example` to `.env` locally, fill in local Supabase and mail values, then run `npm ci` and `npm start`. Never commit `.env`; configure deployment values in the Render dashboard under **Environment** instead. The application is served from the same origin at `http://localhost:3000`.
