/**
 * server.js — Main Backend Server Entrypoint
 * Bulacnin Integrated National High School
 * IoT-Based Automated Attendance Monitoring System
 * 
 * Framework: Express.js on Node.js runtime
 * Database: Supabase PostgreSQL (Cloud)
 */
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

const apiRoutes = require('./server/routes/apiRoutes');
const { notFoundHandler, errorHandler } = require('./server/middleware/errorHandler');

const app = express();
const PORT = process.env.PORT || 3000;

// ==========================================
// 1. CORE MIDDLEWARE
// ==========================================
// Enable Cross-Origin Resource Sharing (for ESP32, kiosk, external clients)
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'apikey', 'x-access-token'],
}));

// Body parsing middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Request logger for debugging in development
if (process.env.NODE_ENV !== 'production') {
  app.use((req, res, next) => {
    console.log(`[${new Date().toLocaleTimeString()}] ${req.method} ${req.originalUrl}`);
    next();
  });
}

// Serve static frontend assets (css, js, images)
app.use('/css', express.static(path.join(__dirname, 'css')));
app.use('/js', express.static(path.join(__dirname, 'js')));
app.use('/images', express.static(path.join(__dirname, 'images')));

// ==========================================
// 2. FRAMEWORK PAGE ROUTING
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

// ==========================================
// 3. BACKEND API ROUTES
// ==========================================
// Mount all backend API operations under /api
app.use('/api', apiRoutes);

// Server status / Health Check
app.get('/health', (req, res) => {
  res.json({
    status: 'healthy',
    system: 'BINHS Attendance Monitoring System',
    runtime: 'Node.js ' + process.version,
    framework: 'Express.js',
    database: 'Supabase PostgreSQL',
    time: new Date().toISOString(),
  });
});

// ==========================================
// 4. ERROR HANDLING
// ==========================================
app.use(notFoundHandler);
app.use(errorHandler);

// ==========================================
// 5. SERVER START
// ==========================================
const server = app.listen(PORT, () => {
  console.log('====================================================');
  console.log(' BULACNIN INTEGRATED NATIONAL HIGH SCHOOL');
  console.log(' IoT Attendance Monitoring System — Backend Server');
  console.log('====================================================');
  console.log(`✓ Framework:   Express.js`);
  console.log(`✓ Runtime:     Node.js ${process.version}`);
  console.log(`✓ Database:    Supabase PostgreSQL Cloud`);
  console.log(`✓ Server URL:  http://localhost:${PORT}`);
  console.log(`✓ Login Page:  http://localhost:${PORT}/login`);
  console.log(`✓ Admin Page:  http://localhost:${PORT}/admin`);
  console.log(`✓ Teacher Page:http://localhost:${PORT}/teacher`);
  console.log(`✓ Kiosk Page:  http://localhost:${PORT}/kiosk`);
  console.log(`✓ IoT Endpoint:POST http://localhost:${PORT}/api/attendance/scan`);
  console.log('====================================================');
});

module.exports = { app, server };
