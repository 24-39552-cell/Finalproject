/**
 * server/routes/apiRoutes.js
 * Central router connecting Express controllers with full backward compatibility.
 * Secured with Rate Limiting, Authentication Guards, and Role-Based Access Control (RBAC).
 */
const express = require('express');
const router = express.Router();
const rateLimit = require('express-rate-limit');

const {
  authenticateToken,
  requireAuth,
  requireAdmin,
  requireTeacher,
  requireTeacherOnly,
} = require('../middleware/auth');

const authController = require('../controllers/authController');
const attendanceController = require('../controllers/attendanceController');
const dashboardController = require('../controllers/dashboardController');
const studentController = require('../controllers/studentController');
const sectionController = require('../controllers/sectionController');
const userController = require('../controllers/userController');
const scheduleController = require('../controllers/scheduleController');
const reportController = require('../controllers/reportController');
const logController = require('../controllers/logController');
const archiveController = require('../controllers/archiveController');
const fingerprintController = require('../controllers/fingerprintController');
const deviceController = require('../controllers/deviceController');
const cameraController = require('../controllers/cameraController');
const fingerprintDeviceAuth = require('../middleware/fingerprintDeviceAuth');

// Rate limiters for critical endpoints
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: {
    error: 'Too many authentication attempts. Account temporarily locked. Please try again after 15 minutes.',
    locked: true,
    retryAfter: 900
  },
});

const scanLimiter = rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 240,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: { error: 'Scan rate limit exceeded. Please wait a moment.' },
});

// Apply token authentication across all API routes to extract identity
router.use(authenticateToken);

// --- 1. AUTHENTICATION (Public + Lockout Protected) ---
const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
  message: {
    error: 'Too many password reset requests from this network. Please try again later.',
  },
});

router.post(['/auth/login', '/auth.php'], (req, res, next) => {
  const action = req.query.action;
  if (action === 'logout') return authController.logout(req, res, next);
  if (action === 'mfa_status') return authController.mfaStatus(req, res, next);
  if (action === 'forgot_password') {
    return forgotPasswordLimiter(req, res, () => authController.forgotPassword(req, res, next));
  }
  return authLimiter(req, res, () => {
    if (action === 'reset_password') return authController.resetPassword(req, res, next);
    if (action === 'verify_otp') return authController.verifyOtp(req, res, next);
    if (action === 'resend_otp') return authController.resendOtp(req, res, next);
    return authController.login(req, res, next);
  });
});
router.get(['/auth/lockout-status'], (req, res) => {
  return authController.lockoutStatus(req, res);
});
router.get(['/auth/mfa-status'], (req, res, next) => {
  return authController.mfaStatus(req, res, next);
});
router.post('/auth/verify-otp', authLimiter, authController.verifyOtp);
router.post('/auth/resend-otp', authLimiter, authController.resendOtp);
router.get(['/auth/me', '/auth.php'], requireAuth, (req, res, next) => {
  return authController.me(req, res, next);
});
router.post('/auth/logout', requireAuth, authController.logout);

router.post('/auth/forgot-password', forgotPasswordLimiter, authController.forgotPassword);
router.post('/auth/reset-password', authLimiter, authController.resetPassword);

// --- 2. DASHBOARD (Authenticated Staff) ---
router.get(['/dashboard', '/dashboard.php'], requireAuth, dashboardController.getSummary);

// --- 3. ATTENDANCE & IOT SCAN (ESP32 / ESP32-CAM) ---
// IoT scan validated via device_key and rate-limited
router.post('/attendance/scan', scanLimiter, attendanceController.deviceScan);

// --- 3b. ESP32-CAM CAMERA DEVICE ROUTES ---
// Device command polling & authenticated heartbeat (called by ESP32-CAM firmware)
router.get(
  '/camera/devices/:deviceId/command',
  cameraController.getDeviceCommand
);
router.post(
  '/camera/devices/:deviceId/heartbeat',
  cameraController.heartbeat
);
// Live preview JPEG push from ESP32-CAM
router.post(
  '/camera/devices/:deviceId/preview',
  express.raw({ type: 'image/jpeg', limit: '500kb' }),
  cameraController.uploadPreviewFrame
);
// Teacher UI sets the active camera command (preview / register_face / attendance / idle)
router.post(
  '/camera/devices/:deviceId/commands',
  requireTeacher,
  cameraController.setDeviceCommand
);
router.post(
  '/camera/devices/:deviceId/flash',
  requireTeacher,
  cameraController.setDeviceFlash
);
// Teacher UI polls ESP32-CAM live sensor connection status
router.get(
  '/camera/devices/:deviceId/status',
  requireTeacher,
  cameraController.getDeviceStatus
);
// Teacher Kiosk polls live facial recognition events (recognized / unrecognized)
router.get(
  '/camera/devices/:deviceId/events',
  requireTeacher,
  cameraController.getDeviceEvents
);
// Low-latency live MJPEG stream & latest-frame endpoints for Teacher UI
router.post(
  '/camera/stream-token',
  requireTeacher,
  cameraController.issueStreamToken
);
router.post(
  '/camera/devices/:deviceId/stream-token',
  requireTeacher,
  cameraController.issueStreamToken
);
router.get(
  '/camera/stream',
  cameraController.requireStreamAccess,
  cameraController.streamLiveFrames
);
router.get(
  '/camera/devices/:deviceId/stream',
  cameraController.requireStreamAccess,
  cameraController.streamLiveFrames
);
router.get(
  '/camera/frame',
  cameraController.requireStreamAccess,
  cameraController.getLatestFrame
);
router.get(
  '/camera/devices/:deviceId/frame',
  cameraController.requireStreamAccess,
  cameraController.getLatestFrame
);
// 5-step real sensor frame capture & verified completion
router.post(
  '/camera/devices/:deviceId/registrations/:studentId/capture',
  requireTeacherOnly,
  cameraController.captureRegistrationPose
);
router.post(
  '/camera/devices/:deviceId/registrations/:studentId/complete',
  requireTeacherOnly,
  cameraController.completeRegistration
);
router.delete(
  '/camera/devices/:deviceId/registrations/:studentId',
  requireTeacherOnly,
  cameraController.cancelRegistration
);
// Registration frame upload (raw JPEG body from ESP32-CAM)
router.post(
  '/camera/devices/:deviceId/frames',
  express.raw({ type: 'image/jpeg', limit: '500kb' }),
  cameraController.uploadRegistrationFrame
);
// Live attendance face-scan frame (raw JPEG body from ESP32-CAM)
router.post(
  '/camera/devices/:deviceId/scan',
  scanLimiter,
  express.raw({ type: 'image/jpeg', limit: '500kb' }),
  cameraController.attendanceScan
);

// --- 3a. FINGERPRINT SENSOR INTEGRATION ---
router.get('/fingerprint/devices', requireTeacher, fingerprintController.listDevices);
router.get('/fingerprint/device-status', requireTeacher, fingerprintController.listDeviceStatuses);
router.get('/fingerprint/roster', requireTeacher, fingerprintController.listFingerprintRoster);
router.post('/fingerprint/enrollments', requireTeacherOnly, fingerprintController.createEnrollment);
router.get('/fingerprint/enrollments/:enrollmentId', requireTeacher, fingerprintController.getEnrollmentStatus);
router.delete('/fingerprint/enrollments/:enrollmentId', requireTeacherOnly, fingerprintController.cancelEnrollment);
router.get('/fingerprint/scan-events', requireTeacher, fingerprintController.listScanEvents);
router.get(
  '/fingerprint/devices/:deviceId/command',
  fingerprintDeviceAuth,
  fingerprintController.getDeviceCommand
);
router.post(
  '/fingerprint/enrollments/:enrollmentId/progress',
  fingerprintDeviceAuth,
  fingerprintController.updateEnrollmentProgress
);
router.post(
  '/fingerprint/enrollments/:enrollmentId/result',
  fingerprintDeviceAuth,
  fingerprintController.completeEnrollment
);
router.post(
  '/fingerprint/devices/:deviceId/commands/:commandId/result',
  fingerprintDeviceAuth,
  fingerprintController.completeDeviceCommand
);
router.post(
  '/fingerprint/attendance/scan',
  scanLimiter,
  fingerprintDeviceAuth,
  fingerprintController.attendanceScan
);

router.all(['/attendance', '/attendance.php'], (req, res, next) => {
  if (req.method === 'POST') {
    if (req.query.action === 'device_scan') {
      return scanLimiter(req, res, () => attendanceController.deviceScan(req, res, next));
    }
    return requireAuth(req, res, () => attendanceController.create(req, res, next));
  }
  if (req.method === 'PATCH') {
    return requireAuth(req, res, () => attendanceController.update(req, res, next));
  }
  if (req.method === 'DELETE') {
    return requireAdmin(req, res, () => attendanceController.delete(req, res, next));
  }
  return requireAuth(req, res, () => attendanceController.list(req, res, next));
});

router.patch('/attendance/:id', requireAuth, attendanceController.update);
router.delete('/attendance/:id', requireAdmin, attendanceController.delete);

// --- 4. STUDENTS (Teachers & Admins) ---
router.get(['/students', '/students.php'], requireAuth, (req, res, next) => {
  return req.query.id
    ? studentController.getById(req, res, next)
    : studentController.list(req, res, next);
});
router.get('/students/:id', requireAuth, studentController.getById);
router.post(['/students', '/students.php'], requireAuth, studentController.create);
router.patch(['/students/:id', '/students.php'], requireAuth, studentController.update);
router.put(['/students/:id', '/students.php'], requireAuth, studentController.update);
router.delete(['/students/:id', '/students.php'], requireAdmin, studentController.delete);
router.post('/students/:id/biometrics', requireTeacherOnly, studentController.updateBiometrics);

// --- 5. SECTIONS & SUBJECTS ---
router.get(['/sections', '/sections.php'], requireAuth, sectionController.listSections);
router.post(['/sections', '/sections.php'], requireAdmin, sectionController.createSection);
router.patch('/sections/:id', requireAdmin, sectionController.updateSection);
router.patch('/sections.php', requireAdmin, sectionController.updateSection);
router.put('/sections.php', requireAdmin, sectionController.updateSection);
router.delete('/sections/:id', requireAdmin, sectionController.deleteSection);
router.delete('/sections.php', requireAdmin, sectionController.deleteSection);

router.get(['/subjects', '/subjects.php'], requireAuth, sectionController.listSubjects);
router.post(['/subjects', '/subjects.php'], requireAdmin, sectionController.createSubject);
router.delete(['/subjects', '/subjects.php'], requireAdmin, sectionController.deleteSubject);

// --- 6. USERS / TEACHERS (Administrator Only) ---
router.get(['/users', '/users.php'], requireAdmin, userController.list);
router.post(['/users', '/users.php'], requireAdmin, userController.create);
router.patch(['/users/:id', '/users.php'], requireAdmin, userController.update);
router.put(['/users/:id', '/users.php'], requireAdmin, userController.update);
router.delete(['/users/:id', '/users.php'], requireAdmin, userController.delete);

// --- 7. SCHEDULES ---
router.get(['/schedule', '/schedule.php'], requireAuth, scheduleController.list);
router.post(['/schedule', '/schedule.php'], requireAdmin, scheduleController.update);
router.put(['/schedule', '/schedule.php'], requireAdmin, scheduleController.update);
router.delete(['/schedule', '/schedule.php'], requireAdmin, scheduleController.delete);

// --- 7a. DEVICES ---
router.get(['/devices', '/devices.php'], requireAdmin, deviceController.list);
router.post(['/devices', '/devices.php'], requireAdmin, deviceController.create);
router.patch(['/devices/:id', '/devices.php'], requireAdmin, deviceController.update);
router.put(['/devices/:id', '/devices.php'], requireAdmin, deviceController.update);
router.delete(['/devices/:id', '/devices.php'], requireAdmin, deviceController.delete);

// --- 8. REPORTS (Authenticated Staff) ---
router.get(['/reports', '/reports.php'], requireAuth, reportController.generate);

// --- 9. ACTIVITY LOGS ---
router.get(['/logs', '/logs.php'], requireAdmin, logController.list);
router.post(['/logs', '/logs.php'], requireAuth, logController.create);
router.post('/activity-logs/attendance-report', requireAuth, logController.createAttendanceReport);

// --- 9a. ARCHIVE & RESTORE (Administrator Only) ---
router.get(['/archive', '/archive.php'], requireAdmin, archiveController.list);
router.post('/archive/:entity/:id/restore', requireAdmin, archiveController.restore);
router.post('/archive.php', requireAdmin, (req, res, next) => {
  if (req.query.action === 'restore') return archiveController.restore(req, res, next);
  return res.status(400).json({ error: 'Unsupported archive action.' });
});
router.delete(['/archive/:entity/:id', '/archive.php'], requireAdmin, archiveController.permanentDelete);

// --- 10. DEVICES / HEALTH CHECK (Public Status) ---
router.get('/health', (req, res) => {
  res.json({
    status: 'online',
    timestamp: new Date().toISOString(),
  });
});

module.exports = router;
