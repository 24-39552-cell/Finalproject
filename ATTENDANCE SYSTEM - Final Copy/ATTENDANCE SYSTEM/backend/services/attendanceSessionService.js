/**
 * server/backend/services/attendanceSessionService.js
 * Tracks active teacher-started attendance sessions per class assignment.
 */

const activeSessions = new Map();

function normalizeId(value) {
  const num = Number(value);
  return Number.isSafeInteger(num) && num > 0 ? String(num) : null;
}

const attendanceSessionService = {
  startSession({ assignment_id, teacher_id, section_id = null }) {
    const key = normalizeId(assignment_id);
    const teacherKey = normalizeId(teacher_id);
    if (!key || !teacherKey) {
      throw new Error('assignment_id and teacher_id must be positive integers.');
    }

    const session = {
      assignment_id: Number(key),
      teacher_id: Number(teacherKey),
      section_id: section_id ? Number(section_id) : null,
      started_at: new Date().toISOString(),
    };
    activeSessions.set(key, session);
    return session;
  },

  endSession({ assignment_id }) {
    const key = normalizeId(assignment_id);
    if (!key) return false;
    return activeSessions.delete(key);
  },

  endSessionsForTeacher(teacher_id) {
    const teacherKey = normalizeId(teacher_id);
    if (!teacherKey) return 0;
    let ended = 0;
    for (const [key, session] of activeSessions.entries()) {
      if (String(session.teacher_id) === teacherKey) {
        activeSessions.delete(key);
        ended += 1;
      }
    }
    return ended;
  },

  getSession(assignment_id) {
    const key = normalizeId(assignment_id);
    if (!key) return null;
    return activeSessions.get(key) || null;
  },

  isSessionActive(assignment_id, assignmentRecord = null) {
    const session = this.getSession(assignment_id);
    if (!session) return false;
    if (assignmentRecord && assignmentRecord.user_id !== undefined && assignmentRecord.user_id !== null) {
      return String(session.teacher_id) === String(assignmentRecord.user_id);
    }
    return true;
  },

  clearAllSessions() {
    activeSessions.clear();
  },
};

module.exports = attendanceSessionService;
