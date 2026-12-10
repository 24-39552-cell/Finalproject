'use strict';

/**
 * In-memory feedback bridge so facial recognition events from the ESP32-CAM
 * (and server-side registration/attendance outcomes) can be delivered to the
 * ESP32 terminal driving the I2C 1602 LCD and passive buzzer.
 */

const FEEDBACK_TTL_MS = 30000;
const MAX_QUEUE_SIZE = 30;

let nextSeq = 0;
const feedbackQueue = [];
const lastDeliveredSeqByDevice = new Map();

function pruneExpired(now = Date.now()) {
  while (feedbackQueue.length > 0 && now - feedbackQueue[0].createdAt > FEEDBACK_TTL_MS) {
    feedbackQueue.shift();
  }
}

function pushFeedback({
  source = 'face',
  event,
  status = '',
  message = '',
  student_name = '',
  already_recorded = false,
} = {}) {
  if (!event) return null;
  const now = Date.now();
  pruneExpired(now);

  nextSeq += 1;
  const entry = {
    seq: nextSeq,
    source: String(source || 'face'),
    event: String(event),
    status: status ? String(status) : '',
    message: message ? String(message).slice(0, 64) : '',
    student_name: student_name ? String(student_name).slice(0, 48) : '',
    already_recorded: Boolean(already_recorded),
    createdAt: now,
  };

  feedbackQueue.push(entry);
  if (feedbackQueue.length > MAX_QUEUE_SIZE) {
    feedbackQueue.splice(0, feedbackQueue.length - MAX_QUEUE_SIZE);
  }
  return entry;
}

function consumeFeedback(deviceId) {
  const key = String(deviceId || '').trim() || 'default';
  pruneExpired();
  if (feedbackQueue.length === 0) return null;

  const lastSeq = lastDeliveredSeqByDevice.get(key) || 0;
  const nextItem = feedbackQueue.find((item) => item.seq > lastSeq);
  if (!nextItem) return null;

  lastDeliveredSeqByDevice.set(key, nextItem.seq);
  return {
    seq: nextItem.seq,
    source: nextItem.source,
    event: nextItem.event,
    status: nextItem.status,
    message: nextItem.message,
    student_name: nextItem.student_name,
    already_recorded: nextItem.already_recorded,
  };
}

module.exports = {
  pushFeedback,
  consumeFeedback,
};
