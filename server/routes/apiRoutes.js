/**
 * server/routes/apiRoutes.js
 * Central router connecting Express controllers with full backward compatibility.
 */
const express = require('express');
const router = express.Router();

const { authenticateToken, requireAuth } = require('../middleware/auth');
const authController = require('../controllers/authController');
const attendanceController = require('../controllers/attendanceController');
const dashboardController = require('../controllers/dashboardController');
const studentController = require('../controllers/studentController');
const sectionController = require('../controllers/sectionController');
const userController = require('../controllers/userController');
const scheduleController = require('../controllers/scheduleController');
const reportController = require('../controllers/reportController');
const logController = require('../controllers/logController');

// Apply token authentication middleware across API routes
router.use(authenticateToken);

// --- 1. AUTHENTICATION ---
router.post(['/auth/login', '/auth.php'], (req, res, next) => {
  if (req.query.action === 'logout') return authController.logout(req, res, next);
  if (req.query.action === 'forgot_password') return authController.forgotPassword(req, res, next);
  return authController.login(req, res, next);
});
router.get(['/auth/me', '/auth.php'], (req, res, next) => {
  if (req.query.action === 'me') return authController.me(req, res, next);
  return authController.me(req, res, next);
});
router.post('/auth/logout', authController.logout);
router.post('/auth/forgot-password', authController.forgotPassword);

// --- 2. DASHBOARD ---
router.get(['/dashboard', '/dashboard.php'], dashboardController.getSummary);

// --- 3. ATTENDANCE & IOT SCAN (ESP32 / ESP32-CAM) ---
// Note: ESP32 can send to /api/attendance/scan OR /api/attendance.php?action=device_scan
router.post('/attendance/scan', attendanceController.deviceScan);
router.all(['/attendance', '/attendance.php'], (req, res, next) => {
  if (req.method === 'POST') {
    if (req.query.action === 'device_scan') {
      return attendanceController.deviceScan(req, res, next);
    }
    return attendanceController.create(req, res, next);
  }
  if (req.method === 'PATCH') {
    return attendanceController.update(req, res, next);
  }
  if (req.method === 'DELETE') {
    return attendanceController.delete(req, res, next);
  }
  return attendanceController.list(req, res, next);
});
router.patch('/attendance/:id', attendanceController.update);
router.delete('/attendance/:id', attendanceController.delete);

// --- 4. STUDENTS ---
router.get(['/students', '/students.php'], studentController.list);
router.get('/students/:id', studentController.getById);
router.post(['/students', '/students.php'], studentController.create);
router.patch(['/students/:id', '/students.php'], studentController.update);
router.delete(['/students/:id', '/students.php'], studentController.delete);
router.post('/students/:id/biometrics', studentController.updateBiometrics);

// --- 5. SECTIONS & SUBJECTS ---
router.get(['/sections', '/sections.php'], sectionController.listSections);
router.post(['/sections', '/sections.php'], sectionController.createSection);
router.patch('/sections/:id', sectionController.updateSection);
router.delete('/sections/:id', sectionController.deleteSection);

router.get(['/subjects', '/subjects.php'], sectionController.listSubjects);
router.post(['/subjects', '/subjects.php'], sectionController.createSubject);

// --- 6. USERS / TEACHERS ---
router.get(['/users', '/users.php'], userController.list);
router.post(['/users', '/users.php'], userController.create);
router.patch(['/users/:id', '/users.php'], userController.update);
router.delete(['/users/:id', '/users.php'], userController.delete);

// --- 7. SCHEDULES ---
router.get(['/schedule', '/schedule.php'], scheduleController.list);
router.post(['/schedule', '/schedule.php'], scheduleController.update);

// --- 8. REPORTS ---
router.get(['/reports', '/reports.php'], reportController.generate);

// --- 9. ACTIVITY LOGS ---
router.get(['/logs', '/logs.php'], logController.list);
router.post(['/logs', '/logs.php'], logController.create);

// --- 10. DEVICES / HEALTH CHECK ---
router.get(['/devices', '/devices.php', '/health'], (req, res) => {
  res.json({
    status: 'online',
    server: 'Node.js Express',
    timestamp: new Date().toISOString(),
    database: 'Supabase PostgreSQL',
  });
});

module.exports = router;
