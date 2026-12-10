function jsonResponse(payload) {
  return ContentService
    .createTextOutput(JSON.stringify(payload))
    .setMimeType(ContentService.MimeType.JSON);
}

function constantTimeEquals(left, right) {
  var a = String(left || '');
  var b = String(right || '');
  var difference = a.length ^ b.length;
  var length = Math.max(a.length, b.length);
  for (var index = 0; index < length; index += 1) {
    difference |= (index < a.length ? a.charCodeAt(index) : 0) ^
      (index < b.length ? b.charCodeAt(index) : 0);
  }
  return difference === 0;
}

function doGet() {
  return jsonResponse({ ok: true, message: 'Gmail HTTPS Relay is online.' });
}

function doPost(event) {
  try {
    var secret = PropertiesService.getScriptProperties().getProperty('RELAY_SECRET');
    var rawBody = event && event.postData && event.postData.contents;
    var request = rawBody ? JSON.parse(rawBody) : {};
    if (!secret || !constantTimeEquals(request.secret, secret)) {
      return jsonResponse({ ok: false, error: 'Unauthorized.' });
    }

    var recipient = String(request.to || '').trim();
    var subject = String(request.subject || '').trim();
    var body = String(request.body || '').trim();
    var html = String(request.html || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) ||
        !subject || subject.length > 200 ||
        !body || body.length > 10000 ||
        html.length > 20000) {
      return jsonResponse({ ok: false, error: 'Invalid email message.' });
    }

    var options = { name: 'BINHS Attendance Portal' };
    if (html) options.htmlBody = html;
    GmailApp.sendEmail(recipient, subject, body, options);
    return jsonResponse({ ok: true });
  } catch (_error) {
    return jsonResponse({ ok: false, error: 'Email delivery failed.' });
  }
}
