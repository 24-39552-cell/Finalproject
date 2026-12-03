/**
 * server.js — Main Backend Server Entrypoint
 * Bulacnin Integrated National High School
 * IoT-Based Automated Attendance Monitoring System
 * 
 * Framework: Express.js on Node.js runtime
 * Database: Supabase PostgreSQL (Cloud)
 * Security: Strict CORS, Rate Limiting, Signed Session Tokens, RBAC
 */
const path = require('path');
const { formatPHT } = require('./server/utils/time');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const apiRoutes = require('./server/routes/apiRoutes');
const { notFoundHandler, errorHandler } = require('./server/middleware/errorHandler');

function resolveTrustProxy(rawValue) {
  const value = String(rawValue || '').trim();
  if (!value) {
    return process.env.VERCEL === '1' ? 1 : false;
  }
  if (value.toLowerCase() === 'false' || value === '0') {
    return false;
  }
  if (value.toLowerCase() === 'true') {
    return true;
  }
  if (/^\d+$/.test(value)) {
    return Number.parseInt(value, 10);
  }
  if (value.includes(',')) {
    return value.split(',').map((entry) => entry.trim()).filter(Boolean);
  }
  return value;
}

const app = express();
const PORT = process.env.PORT || 3000;
app.disable('x-powered-by');
app.set('trust proxy', resolveTrustProxy(process.env.TRUST_PROXY));

function redactUrlForLog(rawUrl) {
  return String(rawUrl || '').replace(
    /([?&](?:token|stream_token|device_key|ticket|key|password)=)[^&]*/gi,
    '$1[REDACTED]'
  );
}

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.secure || req.headers['x-forwarded-proto'] === 'https') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
});

// ==========================================
// 1. CORS CONFIGURATION
// ==========================================
const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5500,http://127.0.0.1:5500')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

[process.env.PUBLIC_APP_URL, process.env.APP_ORIGIN,
  process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '',
  process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : '']
  .filter(Boolean)
  .forEach((origin) => {
    const clean = String(origin).trim().replace(/\/+$/, '');
    if (clean && !allowedOrigins.includes(clean)) {
      allowedOrigins.push(clean);
    }
  });

if (allowedOrigins.includes('*')) {
  throw new Error('[CORS Config Error] Wildcard "*" is not allowed in ALLOWED_ORIGINS when credentials are enabled.');
}

app.use(cors({
  origin: (origin, callback) => {
    // Allow non-browser requests (ESP32 / ESP32-CAM devices, cURL, server-side tests)
    if (!origin) return callback(null, true);
    if (allowedOrigins.indexOf(origin) !== -1) {
      return callback(null, true);
    }
    return callback(new Error(`CORS blocked: Origin ${origin} is not allowed.`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'apikey', 'x-access-token', 'x-session-token', 'x-device-key', 'x-device-id'],
}));

// ==========================================
// 2. RATE LIMITING MIDDLEWARE
// ==========================================
// General API Rate Limiter
const apiLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => process.env.NODE_ENV === 'test' ||
    (req.path.startsWith('/camera/devices/') && (
      req.path.endsWith('/preview') ||
      req.path.endsWith('/scan') ||
      req.path.endsWith('/command') ||
      req.path.endsWith('/heartbeat') ||
      req.path.endsWith('/status') ||
      req.path.endsWith('/events') ||
      req.path.endsWith('/frames') ||
      req.path.endsWith('/stream') ||
      req.path.endsWith('/frame')
    )) ||
    req.path === '/camera/stream' ||
    req.path === '/camera/frame',
  message: { error: 'Too many requests. Please slow down and try again shortly.' },
});

// Strict Login / Auth Rate Limiter
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5, // Max 5 attempts per 15 minutes per IP
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => process.env.NODE_ENV === 'test',
  message: {
    error: 'Too many authentication attempts. Account temporarily locked. Please try again after 15 minutes.',
    locked: true,
    retryAfter: 900
  },
});

// IoT Device Scan Rate Limiter
const scanLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 120, // 2 scans per second max per IP/device
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => process.env.NODE_ENV === 'test',
  message: { error: 'Scan rate limit exceeded. Please wait a moment.' },
});

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Request logger for debugging in development
if (process.env.NODE_ENV !== 'production' && process.env.NODE_ENV !== 'test') {
  app.use((req, res, next) => {
    console.log(`[${formatPHT(new Date(), { hour: 'numeric', minute: '2-digit', second: '2-digit' })} PHT] ${req.method} ${redactUrlForLog(req.originalUrl)}`);
    next();
  });
}

// Serve static frontend assets (css, js, images)
app.use('/css', express.static(path.join(__dirname, 'css')));
app.use('/js', express.static(path.join(__dirname, 'js')));
app.use('/images', express.static(path.join(__dirname, 'images')));

// ==========================================
// 3. FRAMEWORK PAGE ROUTING
// ==========================================
// Root route: Redirect to login
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'login.html'));
});

// Authentication and Portal Routes
app.get(['/login', '/login.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'login.html'));
});

app.get(['/admin', '/admin.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'admin.html'));
});

app.get(['/teacher', '/teacher.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'teacher.html'));
});

app.get(['/kiosk', '/kiosk.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'kiosk.html'));
});

app.get(['/reset-password', '/reset-password.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'reset-password.html'));
});

app.get(['/otp-verification', '/otp-verification.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'otp-verification.html'));
});

// ==========================================
// 4. BACKEND API ROUTES
// ==========================================
// Pass rate limiters to API routes router
app.use('/api', (req, res, next) => {
  req.rateLimiters = { authLimiter, scanLimiter, apiLimiter };
  next();
});
app.use('/api', apiLimiter, apiRoutes);

// Server status / Health Check
app.get('/health', (req, res) => {
  const now = new Date();
  res.json({
    status: 'healthy',
    time: now.toISOString(),
    time_zone: 'Asia/Manila',
  });
});

// ==========================================
// 5. ERROR HANDLING
// ==========================================
app.use(notFoundHandler);
app.use(errorHandler);

// ==========================================
// 6. SERVER START
// ==========================================
let server = null;
if (require.main === module) {
  server = app.listen(PORT, () => {
    console.log('====================================================');
    console.log(' BULACNIN INTEGRATED NATIONAL HIGH SCHOOL');
    console.log(' IoT Attendance Monitoring System — Backend Server');
    console.log('====================================================');
    console.log(`✓ Framework:   Express.js`);
    console.log(`✓ Runtime:     Node.js ${process.version}`);
    console.log(`✓ Database:    Supabase PostgreSQL Cloud`);
    console.log(`✓ Security:    Bcrypt, HMAC Tokens, RBAC, Rate-Limited`);
    console.log(`✓ Server URL:  http://localhost:${PORT}`);
    console.log(`✓ Login Page:  http://localhost:${PORT}/login`);
    console.log(`✓ Admin Page:  http://localhost:${PORT}/admin`);
    console.log(`✓ Teacher Page:http://localhost:${PORT}/teacher`);
    console.log(`✓ Kiosk Page:  http://localhost:${PORT}/kiosk`);
    console.log(`✓ IoT Endpoint:POST http://localhost:${PORT}/api/attendance/scan`);
    console.log('====================================================');
  });
}

app.app = app;
app.server = server;
module.exports = app;
