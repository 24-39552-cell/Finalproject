# Gmail HTTPS Relay setup

The application can send mail through a Google Apps Script web app using HTTPS. The relay uses the Gmail account that owns the script; no SMTP port is required.

## Create and deploy the relay

1. Open [script.google.com](https://script.google.com/) and create a standalone Apps Script project.
2. Copy `docs/gmail-relay.gs` into the script editor and save it.
3. Open **Project Settings** → **Script Properties** and add:
   - Property: `RELAY_SECRET`
   - Value: a long, random secret that is not used anywhere else
4. Open **Deploy** → **New deployment**, select **Web app**, choose **Execute as: Me**, and set access to **Anyone**. Approve the Gmail permission prompt.
5. Copy the deployed `/exec` URL. Set it as `GMAIL_RELAY_URL` in the application environment. Set the same secret as `GMAIL_RELAY_SECRET`.
6. After every script edit, create a **new version** and update the web-app deployment to that version. Confirm the application still has the correct `/exec` URL. The styled OTP email requires this updated relay version; an older deployed version will continue sending only the plain-text body.

Anyone can reach the web-app endpoint, so keep `RELAY_SECRET` private and rotate it if exposed. The relay does not log the request or the secret.

## Test with PowerShell

Use your own test inbox and replace the placeholders locally. `-L` follows Google's HTTPS redirect.

```powershell
curl.exe -L -X POST "https://script.google.com/macros/s/DEPLOYMENT_ID/exec" `
  -H "Content-Type: application/json" `
  --data-raw '{"secret":"REPLACE_WITH_RELAY_SECRET","to":"you@example.com","subject":"Relay test","body":"Test message"}'
```

Expected response:

```json
{"ok":true}
```

Do not commit the real secret, include it in screenshots, or paste it into chat or issue trackers.

## Rotate the shared secret

1. Generate a new random value.
2. Update the Apps Script `RELAY_SECRET` Script Property.
3. Update `GMAIL_RELAY_SECRET` in the application environment immediately after.
4. Redeploy a new Apps Script version and send a test message with `node scripts/test-email.js`.

The relay rejects requests until both sides use the same value.

## Gmail sending quotas

Google changes Apps Script and Gmail sending quotas over time. Check Google's current [Apps Script quotas](https://developers.google.com/apps-script/guides/services/quotas) and the sending limits for the Gmail account before the demo. A relay response of `{ "ok": true }` means the script accepted the Gmail send request; also verify the message arrived in the test inbox.
