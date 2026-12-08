// Error reporting (contrib/plugins/iplweb-error-reporting): uncaught errors and
// unhandled promise rejections of this page go to this server, which scrubs,
// samples, rate-limits and forwards them to Sentry/GlitchTip. The DSN never
// reaches the browser. At most 5 different errors per page view.
(function () {
  var sent = 0;
  var seen = {};
  function report(kind, error, message, file, line, col) {
    var e = error && typeof error === 'object' ? error : null;
    var body = {
      kind: kind,
      type: (e && e.name) || 'Error',
      message: String((e && e.message) || message || (e ? '' : error) || ''),
      stack: e && e.stack ? String(e.stack) : (file ? '    at ' + file + ':' + (line || 0) + ':' + (col || 0) : ''),
      url: location.href,
    };
    var key = body.type + ': ' + body.message;
    if (sent >= 5 || seen[key]) {
      return;
    }
    seen[key] = 1;
    sent += 1;
    fetch('/_plain/errors', {
      method: 'POST', keepalive: true, credentials: 'omit',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }).catch(function (failure) {
      console.debug('error report not sent:', failure); // offline or leaving the page; nothing else to do
    });
  }
  window.addEventListener('error', function (event) {
    if (event.error || event.message) {
      report('error', event.error, event.message, event.filename, event.lineno, event.colno);
    }
  });
  window.addEventListener('unhandledrejection', function (event) {
    report('unhandledrejection', event.reason, 'Unhandled promise rejection');
  });
}());
