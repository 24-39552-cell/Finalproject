/**
 * server/middleware/errorHandler.js
 * Centralized error handler and 404 handler for Express.
 */
function redactUrlForLog(rawUrl) {
  return String(rawUrl || '').replace(
    /([?&](?:token|stream_token|device_key|ticket|key|password)=)[^&]*/gi,
    '$1[REDACTED]'
  );
}

function notFoundHandler(req, res, next) {
  // If request is looking for an API route
  if (req.path.startsWith('/api')) {
    return res.status(404).json({
      error: `API route not found: ${req.method} ${req.path}`,
    });
  }
  // Otherwise redirect to root / login
  res.redirect('/login');
}

function errorHandler(err, req, res, next) {
  console.error('[Server Error]', {
    message: err.message,
    stack: process.env.NODE_ENV === 'development' ? err.stack : undefined,
    url: redactUrlForLog(req.originalUrl),
    method: req.method,
  });

  const statusCode = err.status || err.statusCode || 500;
  const isServerError = statusCode >= 500;
  const publicMessage = isServerError && process.env.NODE_ENV === 'production'
    ? 'Internal server error occurred.'
    : (err.message || 'Internal server error occurred.');
  res.status(statusCode).json({
    error: publicMessage,
  });
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
