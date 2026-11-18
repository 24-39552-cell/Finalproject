/**
 * server/middleware/errorHandler.js
 * Centralized error handler and 404 handler for Express.
 */
function notFoundHandler(req, res, next) {
  // If request is looking for an API route
  if (req.path.startsWith('/api')) {
    return res.status(404).json({
      error: `API route not found: ${req.method} ${req.originalUrl}`,
    });
  }
  // Otherwise redirect to root / login
  res.redirect('/login');
}

function errorHandler(err, req, res, next) {
  console.error('[Server Error]', {
    message: err.message,
    stack: process.env.NODE_ENV === 'development' ? err.stack : undefined,
    url: req.originalUrl,
    method: req.method,
  });

  const statusCode = err.status || err.statusCode || 500;
  res.status(statusCode).json({
    error: err.message || 'Internal server error occurred.',
    ...(process.env.NODE_ENV === 'development' && { details: err.stack }),
  });
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
