/**
 * server/controllers/cameraController.js
 *
 * Handles live preview streaming, real 5-pose facial registration (JPEG + 128-D
 * face descriptor stored in Supabase), commands, and live facial recognition
 * attendance scans from the physical ESP32-CAM (RHYX M21-45 / GC2145).
 */

'use strict';

const crypto = require('crypto');
const supabaseService = require('../backend/services/supabaseService');
const attendanceService = require('../backend/services/attendanceService');
const attendanceSessionService = require('../backend/services/attendanceSessionService');
const faceRecognitionService = require('../backend/services/faceRecognitionService');
const deviceFeedbackService = require('../backend/services/deviceFeedbackService');
const { signStreamToken, verifyStreamToken } = require('../backend/middleware/auth');
const {
  MIN_JPEG_BYTES,
  isValidJpegBuffer,
  encodeJpegToBase64,
  resolveJpegBuffer,
} = require('../backend/utils/imageEncoding');

// ---------------------------------------------------------------------------
// Configuration & In-Memory Device / Stream / Registration State
// ---------------------------------------------------------------------------

const DEFAULT_DEVICE_ID = 'ESP32-CAM-01';
const CAMERA_ONLINE_TIMEOUT_MS = 5000;
const HEARTBEAT_ONLINE_TIMEOUT_MS = 10000;
const DEVICE_SYNC_THROTTLE_MS = 30000;
const PREVIEW_COMMAND_TTL_MS = 30000;
const ATTENDANCE_COMMAND_TTL_MS = 120000;
const REQUIRED_POSES = 1; // Front-facing capture only
const MATCH_COOLDOWN_MS = 8000;        // Per-student cooldown (8 seconds)
const UNRECOGNIZED_COOLDOWN_MS = 3000; // Unrecognized warning throttle (3 seconds)
const MAX_RECENT_EVENTS = 40;
const MJPEG_FRAME_HEADER = Buffer.from('--frame\r\nContent-Type: image/jpeg\r\nContent-Length: ', 'ascii');
const MJPEG_FRAME_TAIL = Buffer.from('\r\n', 'ascii');

const IOT_DEVICE_KEYS = (process.env.IOT_DEVICE_KEYS || '')
  .split(',')
  .map((k) => k.trim())
  .filter(Boolean);

function isValidDeviceKey(req) {
  const key = String(
    req.headers['x-device-key'] ||
    (req.body && !Buffer.isBuffer(req.body) ? req.body.device_key : '') ||
    ''
  ).trim();
  if (!key) return false;
  const keyBuf = Buffer.from(key);
  return IOT_DEVICE_KEYS.some((configuredKey) => {
    const expectedBuf = Buffer.from(configuredKey);
    return keyBuf.length === expectedBuf.length && crypto.timingSafeEqual(keyBuf, expectedBuf);
  });
}

function normalizeDeviceId(rawId) {
  const trimmed = String(rawId || DEFAULT_DEVICE_ID).trim();
  return trimmed || DEFAULT_DEVICE_ID;
}

const deviceCommands = new Map();        // deviceId -> { command, student_id, enrollment_id, assignment_id, expiresAt? }
const cameraFlashStates = new Map();     // deviceId -> desired onboard flash LED state
const deviceLastSeen = new Map();        // deviceId -> timestampMs
const deviceTelemetry = new Map();       // deviceId -> { ip, rssi, camera_ready, free_heap, psram_free, mode, updatedAt }
const lastDeviceDbSync = new Map();      // deviceId -> timestampMs
const latestFrames = new Map();          // deviceId -> { buffer, updatedAt, bytes }
const streamSubscribers = new Map();     // deviceId -> Set<res>
const blockedStreamSubscribers = new Set();
const legacyFrameCounts = new Map();     // `frames:${deviceId}:${studentId}` -> count
const registrationSessions = new Map();  // `${studentId}` -> { deviceId, teacherId, frames: Map<step, ...> }
const scanInFlight = new Map();          // deviceId -> boolean
const lastMatchedAtByStudent = new Map();// `${studentId}` -> timestampMs
const lastUnrecognizedAt = new Map();    // deviceId -> timestampMs
const recentCameraEvents = new Map();    // deviceId -> Array<event>
let cameraEventSeq = 0;

function extractDeviceKey(req) {
  return String(
    req.headers['x-device-key'] ||
    (req.body && !Buffer.isBuffer(req.body) ? req.body.device_key : '') ||
    ''
  ).trim();
}

function touchDeviceSeen(deviceId, deviceKey = '', telemetry = null) {
  const now = Date.now();
  deviceLastSeen.set(deviceId, now);
  if (telemetry && typeof telemetry === 'object') {
    deviceTelemetry.set(deviceId, {
      ip: telemetry.ip || null,
      rssi: telemetry.rssi ?? null,
      camera_ready: telemetry.camera_ready !== undefined ? Boolean(telemetry.camera_ready) : null,
      free_heap: telemetry.free_heap ?? null,
      psram_free: telemetry.psram_free ?? null,
      mode: telemetry.mode || null,
      uptime_ms: telemetry.uptime_ms ?? null,
      updatedAt: now,
    });
  }

  // Periodically update the Supabase `devices` table so Admin Devices view shows Online
  const prevSync = lastDeviceDbSync.get(deviceId) || 0;
  if (deviceKey && now - prevSync >= DEVICE_SYNC_THROTTLE_MS && typeof supabaseService.getDeviceByKey === 'function') {
    lastDeviceDbSync.set(deviceId, now);
    supabaseService.getDeviceByKey(deviceKey).then((dev) => {
      if (!dev || !dev.id) return;
      const { supabase } = require('../backend/config/supabase');
      return supabase
        .from('devices')
        .update({ status: 'Online', last_seen: new Date(now).toISOString() })
        .eq('id', dev.id);
    }).catch(() => {});
  }
}

async function assertTeacherCanAccessStudent(req, student) {
  if (!req.user) {
    const err = new Error('Unauthorized: Authentication required.');
    err.status = 401;
    throw err;
  }
  if (req.user.role === 'Administrator') return;
  if (req.user.role !== 'Teacher') {
    const err = new Error('Forbidden: Teacher privileges required.');
    err.status = 403;
    throw err;
  }
  const assignments = await supabaseService.getTeacherAssignments(req.user.id);
  const inScope = assignments.some(
    (a) => String(a.section_id) === String(student.section_id)
  );
  if (!inScope) {
    const err = new Error('You do not have access to this student.');
    err.status = 403;
    throw err;
  }
}

function getActiveCommand(deviceId) {
  const entry = deviceCommands.get(deviceId);
  if (!entry) return null;
  if (entry.expiresAt && Date.now() > entry.expiresAt) {
    deviceCommands.delete(deviceId);
    cameraFlashStates.set(deviceId, false);
    return null;
  }
  return entry;
}

function getFlashState(deviceId) {
  return cameraFlashStates.get(deviceId) === true;
}

function broadcastMjpegFrame(deviceId, jpegBuf) {
  const clients = streamSubscribers.get(deviceId);
  if (!clients || clients.size === 0) return;

  for (const clientRes of clients) {
    if (clientRes.writableEnded || clientRes.destroyed) {
      clients.delete(clientRes);
      blockedStreamSubscribers.delete(clientRes);
      continue;
    }
    if (!writeMjpegFrame(clientRes, jpegBuf)) {
      clients.delete(clientRes);
      blockedStreamSubscribers.delete(clientRes);
    }
  }
}

function writeMjpegFrame(clientRes, jpegBuf) {
  if (
    clientRes.writableEnded ||
    clientRes.destroyed ||
    blockedStreamSubscribers.has(clientRes)
  ) {
    return !clientRes.writableEnded && !clientRes.destroyed;
  }

  let canContinue = true;
  try {
    if (!clientRes.write(MJPEG_FRAME_HEADER)) canContinue = false;
    if (!clientRes.write(Buffer.from(String(jpegBuf.length) + '\r\n\r\n', 'ascii'))) {
      canContinue = false;
    }
    if (!clientRes.write(jpegBuf)) canContinue = false;
    if (!clientRes.write(MJPEG_FRAME_TAIL)) canContinue = false;
  } catch (_err) {
    return false;
  }

  if (!canContinue) {
    blockedStreamSubscribers.add(clientRes);
    clientRes.once('drain', () => blockedStreamSubscribers.delete(clientRes));
  }
  return true;
}

function recordIncomingFrame(deviceId, jpegBuf) {
  const now = Date.now();
  deviceLastSeen.set(deviceId, now);
  latestFrames.set(deviceId, {
    buffer: jpegBuf,
    updatedAt: now,
    bytes: jpegBuf.length,
  });
  broadcastMjpegFrame(deviceId, jpegBuf);
}

function pushCameraEvent(deviceId, event) {
  const list = recentCameraEvents.get(deviceId) || [];
  cameraEventSeq += 1;
  const fullEvent = {
    seq: cameraEventSeq,
    event_id: `cam-${deviceId}-${cameraEventSeq}-${Date.now()}`,
    created_at: new Date().toISOString(),
    ...event,
  };
  list.push(fullEvent);
  if (list.length > MAX_RECENT_EVENTS) {
    list.splice(0, list.length - MAX_RECENT_EVENTS);
  }
  recentCameraEvents.set(deviceId, list);
  return fullEvent;
}

function getFreshFrame(deviceId) {
  const frame = latestFrames.get(deviceId);
  if (!frame || !isValidJpegBuffer(frame.buffer)) return null;
  const ageMs = Date.now() - frame.updatedAt;
  if (ageMs > CAMERA_ONLINE_TIMEOUT_MS) return null;
  return { ...frame, ageMs };
}

function hasVerifiedRegistrationFrames(studentId) {
  const session = registrationSessions.get(String(studentId));
  if (!session || !session.frames || session.frames.size < REQUIRED_POSES) {
    return false;
  }
  for (let step = 1; step <= REQUIRED_POSES; step++) {
    const entry = session.frames.get(step);
    if (
      !entry ||
      !isValidJpegBuffer(entry.buffer) ||
      !Array.isArray(entry.descriptor) ||
      entry.descriptor.length === 0
    ) {
      return false;
    }
  }
  return true;
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

const cameraController = {
  hasVerifiedRegistrationFrames,

  /**
   * GET /api/camera/devices/:deviceId/command
   * Polled by the ESP32-CAM firmware.
   */
  getDeviceCommand(req, res, next) {
    try {
      if (!isValidDeviceKey(req)) {
        return res.status(401).json({ error: 'Invalid or missing device key.' });
      }

      const deviceId = normalizeDeviceId(req.params.deviceId || req.query.deviceId);
      touchDeviceSeen(deviceId, extractDeviceKey(req));
      const pending = getActiveCommand(deviceId);

      if (!pending) {
        return res.json({ command: null, flash: getFlashState(deviceId) });
      }

      return res.json({
        command: pending.command,
        student_id: pending.student_id || null,
        enrollment_id: pending.enrollment_id || null,
        assignment_id: pending.assignment_id || null,
        flash: getFlashState(deviceId),
      });
    } catch (err) {
      next(err);
    }
  },

  /**
   * POST /api/camera/devices/:deviceId/heartbeat
   * Authenticated heartbeat pushed on boot/reconnect and every 3-5 s by ESP32-CAM.
   * Records liveness/telemetry and returns the active server operating mode.
   */
  heartbeat(req, res, next) {
    try {
      if (!isValidDeviceKey(req)) {
        return res.status(401).json({ error: 'Invalid or missing device key.' });
      }

      const deviceId = normalizeDeviceId(req.params.deviceId || (req.body && req.body.device_id));
      const telemetry = req.body && !Buffer.isBuffer(req.body) ? req.body : {};
      const previousSeenAt = deviceLastSeen.get(deviceId);
      const previousTelemetry = deviceTelemetry.get(deviceId);
      const previousUptime = previousTelemetry && Number(previousTelemetry.uptime_ms);
      const currentUptime = Number(telemetry.uptime_ms);
      const restarted = Number.isFinite(previousUptime) && Number.isFinite(currentUptime) &&
        currentUptime < previousUptime;
      if (!previousSeenAt || Date.now() - previousSeenAt > HEARTBEAT_ONLINE_TIMEOUT_MS ||
          telemetry.reconnected === true || restarted) {
        cameraFlashStates.set(deviceId, false);
      }
      touchDeviceSeen(deviceId, extractDeviceKey(req), telemetry);

      const pending = getActiveCommand(deviceId);
      return res.json({
        ok: true,
        deviceId,
        command: pending ? pending.command : null,
        student_id: pending ? pending.student_id || null : null,
        enrollment_id: pending ? pending.enrollment_id || null : null,
        assignment_id: pending ? pending.assignment_id || null : null,
        flash: getFlashState(deviceId),
        server_time: new Date().toISOString(),
      });
    } catch (err) {
      next(err);
    }
  },

  /**
   * POST /api/camera/devices/:deviceId/commands
   * Body: { command: "preview"|"register_face"|"enroll"|"attendance"|"idle"|null, student_id?, enrollment_id?, assignment_id? }
   * Called by the authenticated Teacher UI.
   */
  async setDeviceCommand(req, res, next) {
    try {
      const deviceId = normalizeDeviceId(req.params.deviceId || req.body.device_id);
      const { command: rawCommand, student_id, enrollment_id, assignment_id } = req.body || {};

      const allowed = ['preview', 'register_face', 'enroll', 'attendance', 'idle', null];
      if (!allowed.includes(rawCommand)) {
        return res.status(400).json({
          error: 'Invalid command. Use preview, register_face, enroll, attendance, idle, or null.',
        });
      }
      const command = rawCommand === 'enroll' ? 'register_face' : rawCommand;
      if (command === 'register_face' && student_id) {
        const student = await supabaseService.getStudentById(student_id);
        if (!student) {
          return res.status(404).json({ error: 'Student not found.' });
        }
        await assertTeacherCanAccessStudent(req, student);
      }
      if (assignment_id && req.user && req.user.role === 'Teacher') {
        const assignments = await supabaseService.getTeacherAssignments(req.user.id);
        if (!assignments.some((a) => String(a.id) === String(assignment_id))) {
          return res.status(403).json({ error: 'You do not have access to this assignment.' });
        }
      }
      cameraFlashStates.set(deviceId, false);

      if (command === null || command === 'idle') {
        deviceCommands.delete(deviceId);
      } else {
        deviceCommands.set(deviceId, {
          command,
          student_id: student_id || null,
          enrollment_id: enrollment_id || null,
          assignment_id: assignment_id ? Number(assignment_id) : null,
          teacher_id: req.user ? req.user.id : null,
          expiresAt: command === 'preview'
            ? Date.now() + PREVIEW_COMMAND_TTL_MS
            : command === 'attendance'
              ? Date.now() + ATTENDANCE_COMMAND_TTL_MS
              : command === 'register_face'
                ? Date.now() + 5 * 60 * 1000
                : null,
        });
      }

      return res.json({ ok: true, command, deviceId });
    } catch (err) {
      next(err);
    }
  },

  /**
   * POST /api/camera/devices/:deviceId/flash
   * Body: { enabled: boolean } or { state: "on"|"off" }
   * The ESP32-CAM applies this desired state on its next authenticated poll.
   */
  setDeviceFlash(req, res, next) {
    try {
      const deviceId = normalizeDeviceId(req.params.deviceId || (req.body && req.body.device_id));
      const body = req.body || {};
      const enabled = typeof body.enabled === 'boolean'
        ? body.enabled
        : body.state === 'on'
          ? true
          : body.state === 'off'
            ? false
            : null;

      if (enabled === null) {
        return res.status(400).json({ error: 'Provide enabled as a boolean or state as "on" or "off".' });
      }

      const lastSeenAt = deviceLastSeen.get(deviceId);
      const connected = Boolean(lastSeenAt && Date.now() - lastSeenAt <= HEARTBEAT_ONLINE_TIMEOUT_MS);
      const telemetry = deviceTelemetry.get(deviceId);
      if (!connected || (telemetry && telemetry.camera_ready === false)) {
        if (!enabled) cameraFlashStates.set(deviceId, false);
        return res.status(503).json({
          error: 'ESP32-CAM is offline or not ready. Check its connection and try again.',
          flash: getFlashState(deviceId),
        });
      }

      const activeCommand = getActiveCommand(deviceId);
      if (enabled && (!activeCommand ||
          (activeCommand.command !== 'preview' &&
           activeCommand.command !== 'register_face' &&
           activeCommand.command !== 'attendance'))) {
        return res.status(409).json({
          error: 'Flash can only be enabled during face registration or an active attendance session.',
          flash: getFlashState(deviceId),
        });
      }

      cameraFlashStates.set(deviceId, enabled);
      return res.json({ ok: true, deviceId, flash: enabled, pending: true });
    } catch (err) {
      next(err);
    }
  },

  /**
   * POST /api/camera/devices/:deviceId/preview
   * Content-Type: image/jpeg (raw JPEG body pushed continuously by ESP32-CAM in PREVIEW mode)
   */
  uploadPreviewFrame(req, res, next) {
    try {
      if (!isValidDeviceKey(req)) {
        return res.status(401).json({ error: 'Invalid or missing device key.' });
      }

      const deviceId = normalizeDeviceId(req.params.deviceId);
      const jpegBuf = req.body;
      if (!isValidJpegBuffer(jpegBuf)) {
        return res.status(400).json({ error: 'Request body must be a valid non-empty JPEG image.' });
      }

      recordIncomingFrame(deviceId, jpegBuf);
      const pending = getActiveCommand(deviceId);

      return res.json({
        ok: true,
        command: pending ? pending.command : null,
        flash: getFlashState(deviceId),
      });
    } catch (err) {
      next(err);
    }
  },

  /**
   * GET /api/camera/devices/:deviceId/status
   * Authenticated teacher poll returning live frame availability & freshness.
   */
  getDeviceStatus(req, res, next) {
    try {
      const deviceId = normalizeDeviceId(req.params.deviceId || req.query.deviceId);
      const active = getActiveCommand(deviceId);
      if (active && active.command === 'preview') {
        active.expiresAt = Date.now() + PREVIEW_COMMAND_TTL_MS;
      } else if (active && active.command === 'attendance') {
        active.expiresAt = Date.now() + ATTENDANCE_COMMAND_TTL_MS;
      }

      const frame = latestFrames.get(deviceId);
      const lastFrameAt = frame ? frame.updatedAt : null;
      const frameAgeMs = lastFrameAt ? Date.now() - lastFrameAt : null;
      const online = Boolean(
        frame &&
        isValidJpegBuffer(frame.buffer) &&
        frameAgeMs !== null &&
        frameAgeMs <= CAMERA_ONLINE_TIMEOUT_MS
      );
      const lastSeenAt = deviceLastSeen.get(deviceId) || null;
      const lastSeenAgeMs = lastSeenAt ? Date.now() - lastSeenAt : null;
      const connected = Boolean(lastSeenAgeMs !== null && lastSeenAgeMs <= HEARTBEAT_ONLINE_TIMEOUT_MS);
      if (!connected) cameraFlashStates.set(deviceId, false);

      return res.json({
        ok: true,
        deviceId,
        online,
        connected,
        lastSeenAt,
        lastSeenAgeMs,
        hasFrame: Boolean(frame && isValidJpegBuffer(frame.buffer)),
        lastFrameAt,
        frameAgeMs,
        mode: active ? active.command : 'idle',
        flash: getFlashState(deviceId),
        telemetry: deviceTelemetry.get(deviceId) || null,
      });
    } catch (err) {
      next(err);
    }
  },

  /**
   * GET /api/camera/devices/:deviceId/events?since=...
   * Polled by the Teacher Kiosk UI during live Facial Recognition attendance.
   */
  getDeviceEvents(req, res, next) {
    try {
      const deviceId = normalizeDeviceId(req.params.deviceId || req.query.deviceId);
      const active = getActiveCommand(deviceId);
      if (active && active.command === 'attendance') {
        active.expiresAt = Date.now() + ATTENDANCE_COMMAND_TTL_MS;
      }

      const since = req.query.since ? String(req.query.since) : '';
      const sinceSeq = req.query.after_seq ? Number(req.query.after_seq) : 0;
      const events = (recentCameraEvents.get(deviceId) || []).filter((evt) => {
        if (sinceSeq && evt.seq <= sinceSeq) return false;
        if (since && evt.created_at <= since) return false;
        return true;
      });

      const frame = latestFrames.get(deviceId);
      const frameAgeMs = frame ? Date.now() - frame.updatedAt : null;
      const online = Boolean(
        frame &&
        isValidJpegBuffer(frame.buffer) &&
        frameAgeMs !== null &&
        frameAgeMs <= CAMERA_ONLINE_TIMEOUT_MS * 2
      );
      const lastSeenAt = deviceLastSeen.get(deviceId) || null;
      const lastSeenAgeMs = lastSeenAt ? Date.now() - lastSeenAt : null;
      const connected = Boolean(lastSeenAgeMs !== null && lastSeenAgeMs <= HEARTBEAT_ONLINE_TIMEOUT_MS);

      return res.json({
        ok: true,
        deviceId,
        online,
        connected,
        lastSeenAt,
        lastSeenAgeMs,
        mode: active ? active.command : 'idle',
        events,
      });
    } catch (err) {
      next(err);
    }
  },

  /**
   * POST /api/camera/stream-token
   * POST /api/camera/devices/:deviceId/stream-token
   * Issues a short-lived, stream-scoped capability token for <img> MJPEG streams.
   */
  issueStreamToken(req, res, next) {
    try {
      const deviceId = normalizeDeviceId(req.params.deviceId || req.query.deviceId || (req.body && req.body.deviceId));
      const streamToken = signStreamToken({
        user_id: req.user.id || req.user.user_id,
        role: req.user.role,
        deviceId,
      }, 60 * 1000);
      return res.json({ ok: true, stream_token: streamToken, expires_in: 60, deviceId });
    } catch (err) {
      next(err);
    }
  },

  /**
   * Middleware: allows either authenticated Teacher/Admin header or a valid short-lived stream_token.
   */
  requireStreamAccess(req, res, next) {
    if (req.user && (req.user.role === 'Teacher' || req.user.role === 'Administrator')) {
      return next();
    }
    const deviceId = normalizeDeviceId(req.params.deviceId || req.query.deviceId);
    const streamToken = req.query && req.query.stream_token ? String(req.query.stream_token) : '';
    const decoded = verifyStreamToken(streamToken, deviceId);
    if (!decoded) {
      return res.status(401).json({ error: 'Unauthorized: Valid session or stream token required.' });
    }
    req.streamAuth = decoded;
    return next();
  },

  /**
   * GET /api/camera/stream
   * GET /api/camera/devices/:deviceId/stream
   * Live MJPEG stream (multipart/x-mixed-replace; boundary=frame) for the Teacher modal & Kiosk.
   */
  streamLiveFrames(req, res, next) {
    try {
      const deviceId = normalizeDeviceId(req.params.deviceId || req.query.deviceId);

      res.writeHead(200, {
        'Content-Type': 'multipart/x-mixed-replace; boundary=frame',
        'Cache-Control': 'no-store, no-cache, must-revalidate, private',
        Pragma: 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      if (typeof res.flushHeaders === 'function') res.flushHeaders();

      let clients = streamSubscribers.get(deviceId);
      if (!clients) {
        clients = new Set();
        streamSubscribers.set(deviceId, clients);
      }
      clients.add(res);

      const fresh = getFreshFrame(deviceId);
      if (fresh) {
        if (!writeMjpegFrame(res, fresh.buffer)) {
          clients.delete(res);
          blockedStreamSubscribers.delete(res);
        }
      }

      res.on('close', () => {
        clients.delete(res);
        blockedStreamSubscribers.delete(res);
      });
    } catch (err) {
      next(err);
    }
  },

  /**
   * GET /api/camera/frame
   * GET /api/camera/devices/:deviceId/frame
   */
  getLatestFrame(req, res, next) {
    try {
      const deviceId = normalizeDeviceId(req.params.deviceId || req.query.deviceId);
      const fresh = getFreshFrame(deviceId);
      if (!fresh) {
        return res.status(503).json({
          error: 'Camera sensor offline. Please check the ESP32-CAM connection.',
        });
      }

      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('X-Frame-Age-Ms', String(fresh.ageMs));

      if (String(req.query.format || '').toLowerCase() === 'base64') {
        const imageBase64 = encodeJpegToBase64(fresh.buffer);
        return res.json({
          ok: true,
          deviceId,
          mime_type: 'image/jpeg',
          bytes: fresh.buffer.length,
          age_ms: fresh.ageMs,
          image_base64: imageBase64,
          data_url: `data:image/jpeg;base64,${imageBase64}`,
        });
      }

      res.setHeader('Content-Type', 'image/jpeg');
      return res.send(fresh.buffer);
    } catch (err) {
      next(err);
    }
  },

  /**
   * POST /api/camera/devices/:deviceId/registrations/:studentId/capture
   * Body: { step: 1, pose: "Front Face" }
   * Captures a live JPEG frame from the ESP32-CAM, validates that a single
   * straight-ahead frontal face is clearly visible, and extracts a 128-D descriptor.
   */
  async captureRegistrationPose(req, res, next) {
    const requestStartedAt = Date.now();
    try {
      const deviceId = normalizeDeviceId(req.params.deviceId);
      const studentId = parseInt(req.params.studentId, 10);
      const rawStep = req.body && req.body.step !== undefined ? parseInt(req.body.step, 10) : 1;
      const step = Number.isInteger(rawStep) ? rawStep : 1;
      const pose = String((req.body && req.body.pose) || 'Front Face').trim();

      if (!studentId || !Number.isInteger(step) || step < 1 || step > REQUIRED_POSES) {
        return res.status(400).json({
          error: 'Front-facing capture only: valid studentId and step (1) are required.',
        });
      }

      const student = await supabaseService.getStudentById(studentId);
      if (!student) {
        return res.status(404).json({ error: 'Student not found.' });
      }
      await assertTeacherCanAccessStudent(req, student);

      const fresh = getFreshFrame(deviceId);
      if (!fresh) {
        return res.status(503).json({
          error: 'Camera sensor offline. Please check the ESP32-CAM connection.',
        });
      }

      const capturedBuf = Buffer.from(fresh.buffer);
      const faceStartedAt = Date.now();
      const faceResult = await faceRecognitionService.extractFaceDescriptor(capturedBuf, {
        frontalOnly: true,
      });
      const faceProcessingMs = Date.now() - faceStartedAt;
      console.info(
        `[CAM] Registration capture timing: preflight=${faceStartedAt - requestStartedAt} ms face=${faceProcessingMs} ms total=${Date.now() - requestStartedAt} ms frame_age=${fresh.ageMs} ms bytes=${capturedBuf.length} result=${faceResult && faceResult.ok ? 'accepted' : 'rejected'}`
      );
      if (!faceResult || !faceResult.ok || !Array.isArray(faceResult.descriptor)) {
        const msg = (faceResult && faceResult.message) ||
          'No straight-ahead frontal face detected. Look straight at the ESP32-CAM in good lighting and try again.';
        deviceFeedbackService.pushFeedback({
          source: 'face',
          event: 'registration_error',
          message: msg,
        });
        return res.status(422).json({
          error: msg,
        });
      }

      const key = String(studentId);
      let session = registrationSessions.get(key);
      if (!session || step === 1) {
        session = {
          deviceId,
          teacherId: req.user.id,
          frames: new Map(),
        };
        registrationSessions.set(key, session);
      }

      session.frames.set(step, {
        buffer: capturedBuf,
        descriptor: faceResult.descriptor,
        score: faceResult.score || 0,
        pose,
        bytes: capturedBuf.length,
        capturedAt: Date.now(),
      });

      const includeBase64 = Boolean(
        req.query.include_base64 === '1' ||
        (req.body && !Buffer.isBuffer(req.body) && req.body.include_base64)
      );

      return res.json({
        ok: true,
        step,
        capturedCount: session.frames.size,
        totalSteps: REQUIRED_POSES,
        bytes: capturedBuf.length,
        score: faceResult.score || 0,
        ...(includeBase64 ? {
          mime_type: 'image/jpeg',
          image_base64: encodeJpegToBase64(capturedBuf),
          preview_data_url: encodeJpegToBase64(capturedBuf, { dataUrl: true }),
        } : {}),
        capturedAt: new Date().toISOString(),
      });
    } catch (err) {
      next(err);
    }
  },

  /**
   * POST /api/camera/devices/:deviceId/registrations/:studentId/complete
   * Persists the reference face photo to Supabase Storage and stores the
   * public photo_url + 128-D descriptors in `students.face_template_id`.
   */
  async completeRegistration(req, res, next) {
    const requestStartedAt = Date.now();
    try {
      const deviceId = normalizeDeviceId(req.params.deviceId);
      const studentId = parseInt(req.params.studentId, 10);
      if (!studentId) {
        return res.status(400).json({ error: 'Student ID is required.' });
      }

      const student = await supabaseService.getStudentById(studentId);
      if (!student) {
        return res.status(404).json({ error: 'Student not found.' });
      }
      await assertTeacherCanAccessStudent(req, student);

      if (!hasVerifiedRegistrationFrames(studentId)) {
        deviceFeedbackService.pushFeedback({
          source: 'face',
          event: 'registration_error',
          message: 'No verified face capture.',
        });
        return res.status(409).json({
          error: 'A verified front-facing ESP32-CAM capture is required before completing facial registration.',
        });
      }

      const session = registrationSessions.get(String(studentId));
      const descriptors = [];
      let bestFrame = null;

      for (let s = 1; s <= REQUIRED_POSES; s++) {
        const f = session.frames.get(s);
        descriptors.push(f.descriptor);
        if (!bestFrame || (s === 1 && f.score >= 0.5) || f.score > bestFrame.score) {
          bestFrame = { step: s, ...f };
        }
      }

      const refFileName = `students/${studentId}/face_${Date.now()}.jpg`;
      const storageStartedAt = Date.now();
      const uploadResult = await supabaseService.uploadFile(
        'face-frames',
        refFileName,
        bestFrame.buffer,
        'image/jpeg'
      );
      const storageMs = Date.now() - storageStartedAt;

      const photoUrl = uploadResult && uploadResult.publicUrl ? uploadResult.publicUrl : null;
      if (!photoUrl) {
        deviceFeedbackService.pushFeedback({
          source: 'face',
          event: 'registration_error',
          message: 'Could not save face photo.',
        });
        return res.status(500).json({
          error: 'Could not obtain a public URL for the captured student face photo.',
        });
      }

      const meanDescriptor = faceRecognitionService.computeMeanDescriptor(descriptors);
      const templateRecord = {
        version: 1,
        pose_mode: 'frontal',
        source: 'ESP32-CAM',
        device_id: deviceId,
        photo_bucket: 'face-frames',
        photo_path: uploadResult && uploadResult.path ? uploadResult.path : refFileName,
        photo_url: photoUrl,
        mean_descriptor: meanDescriptor,
        descriptors,
        registered_at: new Date().toISOString(),
      };

      const updateStartedAt = Date.now();
      const updated = await supabaseService.updateStudent(studentId, {
        face_registered: true,
        face_template_id: JSON.stringify(templateRecord),
      });
      console.info(
        `[CAM] Registration save timing: storage=${storageMs} ms student_update=${Date.now() - updateStartedAt} ms total=${Date.now() - requestStartedAt} ms`
      );

      registrationSessions.delete(String(studentId));
      const active = getActiveCommand(deviceId);
      if (active && active.command === 'preview') {
        deviceCommands.delete(deviceId);
      }

      await supabaseService.createLog({
        user_id: req.user ? req.user.id : null,
        user_name: req.user ? req.user.full_name : 'Teacher',
        role: req.user ? req.user.role : 'Teacher',
        action: 'FACE_REGISTERED',
        category: 'Facial and Fingerprint Registration',
        details: `Updated a student's registered face data: ${student.full_name} (${student.student_id}).`,
        ip_address: req.ip,
      });

      deviceFeedbackService.pushFeedback({
        source: 'face',
        event: 'registration_success',
        student_name: student.full_name || '',
      });

      return res.json({
        ok: true,
        face_image_url: photoUrl,
        photo_bucket: 'face-frames',
        photo_path: uploadResult && uploadResult.path ? uploadResult.path : refFileName,
        photo_url: photoUrl,
        data: {
          ...updated,
          face_template_id: 'registered',
          face_image_url: photoUrl,
          photo_bucket: 'face-frames',
        photo_path: uploadResult && uploadResult.path ? uploadResult.path : refFileName,
        photo_url: photoUrl,
        },
      });
    } catch (err) {
      next(err);
    }
  },

  /**
   * DELETE /api/camera/devices/:deviceId/registrations/:studentId
   * Discards incomplete registration frames and stops preview mode.
   */
  cancelRegistration(req, res, next) {
    try {
      const deviceId = normalizeDeviceId(req.params.deviceId);
      const studentId = parseInt(req.params.studentId, 10);
      if (studentId) {
        registrationSessions.delete(String(studentId));
      }
      const active = getActiveCommand(deviceId);
      if (active && active.command === 'preview') {
        deviceCommands.delete(deviceId);
      }
      return res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  },

  /**
   * POST /api/camera/devices/:deviceId/frames
   * Legacy device-driven registration frame endpoint (kept for firmware compatibility).
   */
  async uploadRegistrationFrame(req, res, next) {
    try {
      if (!isValidDeviceKey(req)) {
        return res.status(401).json({ error: 'Invalid or missing device key.' });
      }

      const studentId = parseInt(req.query.student_id || '0', 10);
      if (!studentId) {
        return res.status(400).json({ error: 'student_id is required.' });
      }

      const deviceId = normalizeDeviceId(req.params.deviceId);
      const active = getActiveCommand(deviceId);
      if (!active || active.command !== 'register_face' || Number(active.student_id) !== studentId || !active.teacher_id) {
        return res.status(403).json({
          error: 'Forbidden: No active teacher-authorized face registration session for this device and student.',
        });
      }

      const student = await supabaseService.getStudentById(studentId);
      if (!student || student.is_active === false || student.is_active === 0) {
        return res.status(404).json({ error: 'Active student not found.' });
      }

      const rawInput = Buffer.isBuffer(req.body)
        ? req.body
        : (req.body && (req.body.image_base64 || req.body.image));

      let jpegBuf;
      try {
        jpegBuf = resolveJpegBuffer(rawInput);
      } catch (imgErr) {
        return res.status(imgErr.status || 400).json({
          error: imgErr.message || 'Request body must be a valid JPEG image or Base64-encoded JPEG.',
        });
      }

      recordIncomingFrame(deviceId, jpegBuf);

      const faceResult = await faceRecognitionService.extractFaceDescriptor(jpegBuf);
      if (!faceResult || !faceResult.ok) {
        const msg = (faceResult && faceResult.message) || 'No face detected in frame.';
        deviceFeedbackService.pushFeedback({
          source: 'face',
          event: 'registration_error',
          message: msg,
        });
        return res.status(422).json({
          error: msg,
        });
      }

      const stateKey = `frames:${deviceId}:${studentId}`;
      const list = legacyFrameCounts.get(stateKey) || [];
      list.push({ buffer: jpegBuf, descriptor: faceResult.descriptor });
      legacyFrameCounts.set(stateKey, list);

      if (list.length >= 3) {
        const up = await supabaseService.uploadFile(
          'face-frames',
          `students/${studentId}/face_${Date.now()}.jpg`,
          list[0].buffer,
          'image/jpeg'
        );
        const descriptors = list.map((x) => x.descriptor);
        await supabaseService.updateStudent(studentId, {
          face_registered: true,
          face_template_id: JSON.stringify({
            version: 1,
            source: 'ESP32-CAM',
            device_id: deviceId,
            photo_bucket: 'face-frames',
            photo_path: up && up.path ? up.path : null,
            photo_url: up.publicUrl,
            mean_descriptor: faceRecognitionService.computeMeanDescriptor(descriptors),
            descriptors,
            registered_at: new Date().toISOString(),
          }),
        });
        legacyFrameCounts.delete(stateKey);
        deviceCommands.delete(deviceId);
        deviceFeedbackService.pushFeedback({
          source: 'face',
          event: 'registration_success',
          student_name: student.full_name || '',
        });
        return res.json({ ok: true, registered: true, frames: list.length });
      }

      return res.json({ ok: true, registered: false, frames: list.length, needed: 3 - list.length });
    } catch (err) {
      next(err);
    }
  },

  /**
   * POST /api/camera/devices/:deviceId/scan
   * Live attendance frame scan from ESP32-CAM.
   */
  async attendanceScan(req, res, next) {
    try {
      if (!isValidDeviceKey(req)) {
        return res.status(401).json({ error: 'Invalid or missing device key.' });
      }

      const deviceId = normalizeDeviceId(req.params.deviceId);
      const active = getActiveCommand(deviceId);
      const currentCommand = active ? active.command : null;
      const assignmentId = req.query.assignment_id
        ? parseInt(req.query.assignment_id, 10)
        : (active && active.assignment_id ? Number(active.assignment_id) : null);

      if (!active || active.command !== 'attendance' ||
          (assignmentId && !attendanceSessionService.isSessionActive(assignmentId))) {
        return res.status(403).json({
          ok: false,
          allowed: false,
          buzzer: 'error',
          reason: 'session_inactive',
          error: 'Attendance session has not been started by the assigned teacher or has already ended.',
          command: currentCommand,
        });
      }

      const deviceKey =
        req.headers['x-device-key'] ||
        (req.body && !Buffer.isBuffer(req.body) ? req.body.device_key : '') ||
        '';

      const rawInput = Buffer.isBuffer(req.body)
        ? req.body
        : (req.body && (req.body.image_base64 || req.body.image));

      let jpegBuf;
      try {
        jpegBuf = resolveJpegBuffer(rawInput);
      } catch (imgErr) {
        return res.status(imgErr.status || 400).json({
          error: imgErr.message || 'Request body must be a valid JPEG image or Base64-encoded JPEG.',
        });
      }

      recordIncomingFrame(deviceId, jpegBuf);

      if (scanInFlight.get(deviceId)) {
        return res.json({ ok: false, reason: 'busy', command: currentCommand });
      }

      scanInFlight.set(deviceId, true);
      let matchResult;
      try {
        matchResult = await supabaseService.matchFaceTemplate(jpegBuf);
      } catch (matchErr) {
        console.error('[CAM] Face match error:', matchErr.message);
        return res.json({ ok: false, reason: 'error', command: currentCommand });
      } finally {
        scanInFlight.set(deviceId, false);
      }

      if (!matchResult || !matchResult.matched || !matchResult.student_id) {
        const reason = (matchResult && matchResult.reason) || 'unrecognized';
        if (reason === 'unrecognized' || reason === 'no_registered_faces') {
          const now = Date.now();
          const prevWarn = lastUnrecognizedAt.get(deviceId) || 0;
          if (now - prevWarn >= UNRECOGNIZED_COOLDOWN_MS) {
            lastUnrecognizedAt.set(deviceId, now);
            pushCameraEvent(deviceId, {
              type: 'unrecognized',
              reason,
              message: 'Warning: Unrecognized Face — Student face is not registered in the system.',
            });
            deviceFeedbackService.pushFeedback({
              source: 'face',
              event: 'attendance_unregistered',
            });
          }
        }
        return res.json({ ok: false, reason, command: currentCommand });
      }

      // Per-student cooldown (8 seconds) to prevent spamming DB while standing in front of cam
      const now = Date.now();
      const cooldownKey = `${matchResult.student_db_id || matchResult.student_id}`;
      const lastMatched = lastMatchedAtByStudent.get(cooldownKey) || 0;
      if (now - lastMatched < MATCH_COOLDOWN_MS) {
        return res.json({
          ok: true,
          cooldown: true,
          student_id: matchResult.student_id,
          student_name: matchResult.student_name,
          command: currentCommand,
        });
      }
      lastMatchedAtByStudent.set(cooldownKey, now);

      const scanPayload = {
        student_id: matchResult.student_id,
        method: 'Facial Recognition',
        device_key: deviceKey || IOT_DEVICE_KEYS.find((k) => k.includes('CAM')) || '',
        timestamp: new Date().toISOString(),
        assignment_id: assignmentId || undefined,
        preloadedStudent: matchResult.student,
      };

      try {
        const scanOutcome = await attendanceService.processDeviceScan(scanPayload);
        const matchedStudent = matchResult.student || {};
        pushCameraEvent(deviceId, {
          type: 'recognized',
          student_db_id: matchResult.student_db_id,
          student_id: scanOutcome.student_id || matchResult.student_id,
          student_name: scanOutcome.student_name || matchResult.student_name,
          gender: matchedStudent.gender || null,
          face_registered: true,
          fingerprint_registered: Boolean(matchedStudent.fingerprint_registered),
          section_name: scanOutcome.section_name || matchResult.section_name || '',
          grade_level: scanOutcome.grade_level || matchResult.grade_level || '',
          face_image_url: matchResult.face_image_url || null,
          photo_url: matchResult.face_image_url || null,
          status: scanOutcome.status || 'Present',
          time: scanOutcome.time || null,
          date: scanOutcome.date || null,
          method: 'Facial Recognition',
          device_code: scanOutcome.device_code || 'ESP32-CAM',
          assignment_id: scanOutcome.assignment_id || assignmentId || null,
          already_recorded: Boolean(scanOutcome.already_recorded),
          confidence: matchResult.confidence,
        });

        deviceFeedbackService.pushFeedback({
          source: 'face',
          event: 'attendance_success',
          status: scanOutcome.status || 'Present',
          student_name: scanOutcome.student_name || matchResult.student_name || '',
          already_recorded: Boolean(scanOutcome.already_recorded),
        });

        return res.json({
          ok: true,
          student_id: scanOutcome.student_id,
          student_name: scanOutcome.student_name,
          status: scanOutcome.status,
          already_recorded: Boolean(scanOutcome.already_recorded),
          face_image_url: matchResult.face_image_url || null,
          command: currentCommand,
        });
      } catch (scanErr) {
        if (scanErr.already_recorded) {
          deviceFeedbackService.pushFeedback({
            source: 'face',
            event: 'attendance_success',
            status: 'Present',
            student_name: matchResult.student_name || '',
            already_recorded: true,
          });
          return res.json({
            ok: true,
            already_recorded: true,
            student_id: matchResult.student_id,
            student_name: matchResult.student_name,
            command: currentCommand,
          });
        }
        pushCameraEvent(deviceId, {
          type: 'scan_error',
          student_id: matchResult.student_id,
          student_name: matchResult.student_name,
          face_image_url: matchResult.face_image_url || null,
          message: scanErr.message || 'Attendance could not be recorded for this class.',
        });
        deviceFeedbackService.pushFeedback({
          source: 'face',
          event: 'attendance_error',
          message: scanErr.message || 'Attendance denied.',
        });
        return res.json({
          ok: false,
          reason: 'attendance_rejected',
          error: scanErr.message,
          command: currentCommand,
        });
      }
    } catch (err) {
      next(err);
    }
  },
};

module.exports = cameraController;
