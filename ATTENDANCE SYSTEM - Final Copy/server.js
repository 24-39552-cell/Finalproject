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
const fs = require('fs');
const APP_DIR = path.join(__dirname, 'ATTENDANCE SYSTEM');
const BACKEND_DIR = path.join(APP_DIR, 'backend');
const ROOT_ENV_PATH = path.join(__dirname, '.env');
const FRONTEND_DIR = path.join(APP_DIR, 'frontend');
const PAGES_DIR = __dirname;
require('dotenv').config({ path: ROOT_ENV_PATH });
const { formatPHT } = require(path.join(BACKEND_DIR, 'utils', 'time'));
const express = require('express');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const apiRoutes = require(path.join(BACKEND_DIR, 'routes', 'apiRoutes'));
const { supabase, getPublicSupabaseConfig } = require(path.join(BACKEND_DIR, 'config', 'supabase'));
const { notFoundHandler, errorHandler } = require(path.join(BACKEND_DIR, 'middleware', 'errorHandler'));

function validateProductionEnvironment() {
  if (process.env.NODE_ENV !== 'production') return;

  const jwtSecret = String(process.env.JWT_SECRET || '');
  if (Buffer.byteLength(jwtSecret, 'utf8') < 32) {
    throw new Error('[Auth Config Error] JWT_SECRET must contain at least 32 characters in production.');
  }
}

validateProductionEnvironment();

const app = express();
const PORT = process.env.PORT || 3000;
app.disable('x-powered-by');
app.set('trust proxy', 1);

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

app.use((req, res, next) => {
  if (
    process.env.NODE_ENV !== 'production' ||
    req.secure ||
    req.path === '/health' ||
    req.path === '/api/health'
  ) {
    return next();
  }

  let origin;
  try {
    if (process.env.PUBLIC_BASE_URL) {
      const publicUrl = new URL(process.env.PUBLIC_BASE_URL);
      publicUrl.protocol = 'https:';
      origin = publicUrl.origin;
    } else {
      origin = `https://${req.get('host')}`;
    }
  } catch (error) {
    return next(new Error('PUBLIC_BASE_URL must be a valid URL in production.'));
  }
  return res.redirect(308, `${origin}${req.originalUrl}`);
});

// ==========================================
// 1. CORS CONFIGURATION
// ==========================================
const allowedOrigins = (process.env.ALLOWED_ORIGINS || 'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5500,http://127.0.0.1:5500')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

if (allowedOrigins.includes('*')) {
  throw new Error('[CORS Config Error] Wildcard "*" is not allowed in ALLOWED_ORIGINS when credentials are enabled.');
}

app.use((req, res, next) => {
  const requestOrigin = `${req.protocol}://${req.get('host')}`;
  cors({
    origin: (origin, callback) => {
      // Allow same-origin browser requests and non-browser device/server requests.
      if (!origin || origin === requestOrigin || allowedOrigins.indexOf(origin) !== -1) {
        return callback(null, true);
      }
      return callback(new Error(`CORS blocked: Origin ${origin} is not allowed.`));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'apikey', 'x-access-token', 'x-session-token', 'x-device-key', 'x-device-id'],
  })(req, res, next);
});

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
    req.path === '/camera/frame' ||
    (req.path.startsWith('/fingerprint/devices/') && (
      req.path.endsWith('/command') ||
      req.path.endsWith('/result')
    )) ||
    (req.path.startsWith('/fingerprint/enrollments/') && (
      req.path.endsWith('/progress') ||
      req.path.endsWith('/result')
    )) ||
    req.path === '/fingerprint/attendance/scan',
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
app.use('/css', express.static(path.join(FRONTEND_DIR, 'css')));
app.get('/js/supabase-config.js', (req, res, next) => {
  fs.readFile(path.join(FRONTEND_DIR, 'js', 'supabase-config.js'), 'utf8', (err, clientScript) => {
    if (err) return next(err);
    let publicConfig;
    try {
      publicConfig = JSON.stringify(getPublicSupabaseConfig());
    } catch (configErr) {
      return res.status(500).type('application/javascript').set('Cache-Control', 'no-store')
        .send('console.error("[Supabase Config Error] Public Supabase configuration is unavailable.");');
    }
    res
      .type('application/javascript')
      .set('Cache-Control', 'no-store')
      .send(`window.SUPABASE_CONFIG = ${publicConfig};\n${clientScript}`);
  });
});
app.use('/js', express.static(path.join(FRONTEND_DIR, 'js')));
app.use('/images', express.static(path.join(FRONTEND_DIR, 'images')));

// ==========================================
// 3. FRAMEWORK PAGE ROUTING
// ==========================================
// Root route: Redirect to login
app.get('/', (req, res) => {
  res.sendFile(path.join(PAGES_DIR, 'login.html'));
});

// Authentication and Portal Routes
app.get(['/login', '/login.html'], (req, res) => {
  res.sendFile(path.join(PAGES_DIR, 'login.html'));
});

app.get(['/otp-verification', '/otp-verification.html'], (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.sendFile(path.join(PAGES_DIR, 'otp-verification.html'));
});

app.get(['/admin', '/admin.html'], (req, res) => {
  res.sendFile(path.join(PAGES_DIR, 'admin.html'));
});

app.get(['/teacher', '/teacher.html'], (req, res) => {
  res.sendFile(path.join(PAGES_DIR, 'teacher.html'));
});

app.get(['/kiosk', '/kiosk.html'], (req, res) => {
  res.sendFile(path.join(PAGES_DIR, 'kiosk.html'));
});

app.get(['/reset-password', '/reset-password.html'], (req, res) => {
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  res.sendFile(path.join(PAGES_DIR, 'reset-password.html'));
});

// ==========================================
// 4. BACKEND API ROUTES
// ==========================================
// Pass rate limiters to API routes router
app.use('/api', (req, res, next) => {
  req.rateLimiters = { authLimiter, scanLimiter, apiLimiter };
  next();
});
app.get('/api/public-config', apiLimiter, (req, res) => {
  try {
    return res
      .set('Cache-Control', 'no-store')
      .json(getPublicSupabaseConfig());
  } catch (_err) {
    return res
      .status(500)
      .set('Cache-Control', 'no-store')
      .json({ error: 'Public Supabase configuration is unavailable.' });
  }
});
app.use('/api', apiLimiter, apiRoutes);

// Server status / Health Check
app.get('/health', async (req, res) => {
  const now = new Date();
  const { error } = await supabase.from('users').select('id').limit(1);
  if (error) {
    console.error('[Health] Supabase readiness check failed:', error.message);
    return res.status(503).json({
      status: 'unhealthy',
      database: 'unavailable',
      time: now.toISOString(),
      time_zone: 'Asia/Manila',
    });
  }
  res.json({
    status: 'healthy',
    database: 'connected',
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
const server = app.listen(PORT, () => {
  console.log('====================================================');
  console.log(' BULACNIN INTEGRATED NATIONAL HIGH SCHOOL');
  console.log(' IoT Attendance Monitoring System — Backend Server');
  console.log('====================================================');
  console.log(`✓ Framework:   Express.js`);
  console.log(`✓ Runtime:     Node.js ${process.version}`);
  console.log(`✓ Database:    Supabase PostgreSQL Cloud`);
  console.log(`✓ Security:    Bcrypt, HMAC Tokens, RBAC, Rate-Limited`);
  console.log(`✓ Server:      ${process.env.PUBLIC_BASE_URL || `listening on port ${PORT}`}`);
  console.log('✓ Login Page:  /login');
  console.log('✓ Admin Page:  /admin');
  console.log('✓ Teacher Page:/teacher');
  console.log('✓ Kiosk Page:  /kiosk');
  console.log('✓ IoT Endpoint:POST /api/attendance/scan');
  console.log('====================================================');

  if (process.env.NODE_ENV !== 'test') {
    setImmediate(() => {
      const warmupStartedAt = Date.now();
      require(path.join(BACKEND_DIR, 'services', 'faceRecognitionService')).ensureModelsLoaded()
        .then(() => {
          console.info(`[FACE] Recognition models warmed in ${Date.now() - warmupStartedAt} ms.`);
        })
        .catch((err) => {
          console.error('[FACE] Recognition model warmup failed; first capture may be slower:', err.message);
        });
    });
  }
});

// Keep HTTP keep-alive sockets open longer than ESP32-CAM heartbeat/preview intervals
server.keepAliveTimeout = 15000;
server.headersTimeout = 16000;

module.exports = { app, server };
