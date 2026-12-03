/**
 * server/services/faceRecognitionService.js
 *
 * Real facial detection, 128-D descriptor extraction, and descriptor matching
 * backed by @vladmandic/face-api (WASM backend) + jpeg-js (pure-JS JPEG decode).
 */

'use strict';

const path = require('path');
const jpeg = require('jpeg-js');
const {
  encodeJpegToBase64,
  decodeBase64ToJpeg,
  resolveJpegBuffer,
} = require('../utils/imageEncoding');

const DEFAULT_MATCH_THRESHOLD = 0.56;
const MIN_DETECTION_CONFIDENCE = 0.42;

let initPromise = null;
let faceapi = null;

async function ensureModelsLoaded() {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    const wasm = require('@tensorflow/tfjs-backend-wasm');
    // Load tfjs first so WASM backend registers cleanly, then load WASM face-api bundle
    require('@tensorflow/tfjs');
    faceapi = require('@vladmandic/face-api/dist/face-api.node-wasm.js');

    const wasmDistPath = path.join(
      path.dirname(require.resolve('@tensorflow/tfjs-backend-wasm/package.json')),
      'dist'
    ) + path.sep;
    wasm.setWasmPaths(wasmDistPath);

    await faceapi.tf.setBackend('wasm');
    await faceapi.tf.ready();

    const modelDir = path.join(
      path.dirname(require.resolve('@vladmandic/face-api/package.json')),
      'model'
    );

    await Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromDisk(modelDir),
      faceapi.nets.faceLandmark68Net.loadFromDisk(modelDir),
      faceapi.nets.faceRecognitionNet.loadFromDisk(modelDir),
    ]);

    return faceapi;
  })().catch((err) => {
    initPromise = null;
    throw err;
  });

  return initPromise;
}

/**
 * Decodes a JPEG Buffer into an RGB int32 3D tensor [height, width, 3].
 * Caller must dispose the returned tensor.
 */
function decodeJpegToRgbTensor(api, jpegBuffer) {
  const decoded = jpeg.decode(jpegBuffer, { useTArray: true, formatAsRGBA: true });
  if (!decoded || !decoded.width || !decoded.height || !decoded.data) {
    throw new Error('Could not decode JPEG image from ESP32-CAM.');
  }

  const pixelCount = decoded.width * decoded.height;
  const rgb = new Int32Array(pixelCount * 3);
  const rgba = decoded.data;
  let lumaSum = 0;
  for (let i = 0, j = 0; i < pixelCount; i++, j += 4) {
    const offset = i * 3;
    const r = rgba[j];
    const g = rgba[j + 1];
    const b = rgba[j + 2];
    rgb[offset] = r;
    rgb[offset + 1] = g;
    rgb[offset + 2] = b;
    lumaSum += 0.299 * r + 0.587 * g + 0.114 * b;
  }

  return {
    tensor: api.tf.tensor3d(rgb, [decoded.height, decoded.width, 3], 'int32'),
    meanLuma: pixelCount > 0 ? lumaSum / pixelCount : 0,
  };
}

function getLandmarkCenter(points) {
  if (!Array.isArray(points) || points.length === 0) return null;
  let sumX = 0;
  let sumY = 0;
  for (const pt of points) {
    sumX += Number(pt.x) || 0;
    sumY += Number(pt.y) || 0;
  }
  return { x: sumX / points.length, y: sumY / points.length };
}

/**
 * Validates that detected facial landmarks represent a straight-ahead frontal face
 * (minimal yaw, roll, and pitch) suitable for biometric registration.
 */
function assessFrontalFacePose(landmarks, box) {
  if (!landmarks || typeof landmarks.getLeftEye !== 'function' || typeof landmarks.getRightEye !== 'function') {
    return { ok: true };
  }

  const leftEye = getLandmarkCenter(landmarks.getLeftEye());
  const rightEye = getLandmarkCenter(landmarks.getRightEye());
  const nosePts = typeof landmarks.getNose === 'function' ? landmarks.getNose() : null;
  const noseTip = Array.isArray(nosePts) && nosePts.length >= 4
    ? nosePts[3]
    : (Array.isArray(nosePts) && nosePts.length ? nosePts[nosePts.length - 1] : null);

  if (!leftEye || !rightEye || !noseTip || !box || !box.height) {
    return { ok: true };
  }

  const interOcular = rightEye.x - leftEye.x;
  if (interOcular <= 8) {
    return {
      ok: false,
      reason: 'non_frontal_face',
      message: 'Please look straight ahead at the camera (front face only) and keep your face upright.',
    };
  }

  const eyeMidX = (leftEye.x + rightEye.x) / 2;
  const eyeMidY = (leftEye.y + rightEye.y) / 2;

  // Roll: eyes should be roughly horizontal
  const rollRatio = Math.abs(rightEye.y - leftEye.y) / interOcular;
  if (rollRatio > 0.25) {
    return {
      ok: false,
      reason: 'head_tilted',
      message: 'Please keep your head straight and level — look straight ahead at the camera (front face only).',
    };
  }

  // Yaw: nose tip should stay centered horizontally between the eyes
  const yawRatio = Math.abs(noseTip.x - eyeMidX) / interOcular;
  if (yawRatio > 0.26) {
    return {
      ok: false,
      reason: 'non_frontal_face',
      message: 'Please look straight ahead at the camera (front face only). Avoid turning your head left or right.',
    };
  }

  // Pitch: nose tip vertical offset relative to eyes & bounding box height (tolerant for near-camera framing)
  const pitchRatio = (noseTip.y - eyeMidY) / box.height;
  if (pitchRatio < 0.04 || pitchRatio > 0.52) {
    return {
      ok: false,
      reason: 'non_frontal_face',
      message: 'Please look straight ahead at the camera (front face only). Avoid tilting your head up or down.',
    };
  }

  return { ok: true };
}

/**
 * Detects faces in a JPEG frame and extracts the 128-D face descriptor
 * for the primary (largest) detected face.
 */
async function extractFaceDescriptor(imageInput, options = {}) {
  const jpegBuffer = resolveJpegBuffer(imageInput, options);
  const api = await ensureModelsLoaded();
  const frontalOnly = Boolean(options.frontalOnly);
  const minConfidence = Number(options.minConfidence) || (frontalOnly ? 0.38 : MIN_DETECTION_CONFIDENCE);
  const { tensor, meanLuma } = decodeJpegToRgbTensor(api, jpegBuffer);

  try {
    const detections = await api
      .detectAllFaces(tensor, new api.SsdMobilenetv1Options({ minConfidence }))
      .withFaceLandmarks()
      .withFaceDescriptors();

    if (!detections || detections.length === 0) {
      if (meanLuma < 24) {
        return {
          ok: false,
          reason: 'too_dark',
          message: 'Frame is too dark for face detection. Please improve lighting in front of the ESP32-CAM.',
        };
      }
      if (meanLuma > 240) {
        return {
          ok: false,
          reason: 'overexposed',
          message: 'Frame is overexposed. Reduce direct glare/backlight and face the ESP32-CAM clearly.',
        };
      }
      return {
        ok: false,
        reason: 'no_face',
        message: frontalOnly
          ? 'No frontal face detected. Look straight ahead at the camera (front face only) in good lighting.'
          : 'No face detected in frame. Ensure the student faces the ESP32-CAM clearly in good lighting.',
      };
    }

    if (frontalOnly && detections.length > 1) {
      return {
        ok: false,
        reason: 'multiple_faces',
        message: 'Multiple faces detected. Ensure only one student is centered in front of the ESP32-CAM.',
      };
    }

    // Pick the most prominent face by bounding-box area
    let best = detections[0];
    let bestArea = best.detection.box.width * best.detection.box.height;
    for (let i = 1; i < detections.length; i++) {
      const area = detections[i].detection.box.width * detections[i].detection.box.height;
      if (area > bestArea) {
        best = detections[i];
        bestArea = area;
      }
    }

    const minBoxPx = frontalOnly ? 36 : 32;
    if (best.detection.box.width < minBoxPx || best.detection.box.height < minBoxPx) {
      return {
        ok: false,
        reason: 'face_too_small',
        message: 'Face is too far from the ESP32-CAM. Please move slightly closer and center your face.',
      };
    }

    if (frontalOnly) {
      const poseCheck = assessFrontalFacePose(best.landmarks, best.detection.box);
      if (!poseCheck.ok) {
        return poseCheck;
      }
    }

    return {
      ok: true,
      descriptor: Array.from(best.descriptor, (v) => Number(v.toFixed(6))),
      score: Number(best.detection.score.toFixed(4)),
      faceCount: detections.length,
    };
  } finally {
    tensor.dispose();
  }
}

function computeMeanDescriptor(descriptors) {
  if (!Array.isArray(descriptors) || descriptors.length === 0) return null;
  const dim = descriptors[0].length;
  const mean = new Array(dim).fill(0);
  let validCount = 0;

  for (const vec of descriptors) {
    if (!Array.isArray(vec) || vec.length !== dim) continue;
    for (let i = 0; i < dim; i++) {
      mean[i] += Number(vec[i]) || 0;
    }
    validCount++;
  }
  if (!validCount) return null;

  let normSq = 0;
  for (let i = 0; i < dim; i++) {
    mean[i] /= validCount;
    normSq += mean[i] * mean[i];
  }
  const norm = Math.sqrt(normSq) || 1;
  return mean.map((v) => Number((v / norm).toFixed(6)));
}

function euclideanDistance(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
    return Infinity;
  }
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

/**
 * Safely parses a stored `face_template_id` JSON payload from the `students` table.
 */
function parseFaceTemplateRecord(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_err) {
    return null;
  }
}

function extractFaceImageUrl(student) {
  if (!student || typeof student !== 'object') return null;
  if (student.face_image_url) return student.face_image_url;
  if (student.photo_url) return student.photo_url;
  const parsed = parseFaceTemplateRecord(student.face_template_id);
  return (parsed && parsed.photo_url) || null;
}

/**
 * Matches a query 128-D face descriptor against registered students.
 */
function matchDescriptorAgainstStudents(queryDescriptor, students, options = {}) {
  const threshold = Number(options.threshold) || DEFAULT_MATCH_THRESHOLD;
  if (!Array.isArray(queryDescriptor) || queryDescriptor.length === 0) {
    return { matched: false, reason: 'invalid_descriptor' };
  }

  let bestStudent = null;
  let bestDistance = Infinity;
  let candidateCount = 0;

  for (const student of students || []) {
    if (!student || student.is_active === false || student.is_active === 0) continue;
    const tpl = parseFaceTemplateRecord(student.face_template_id);
    if (!tpl) continue;

    const vectors = [];
    if (Array.isArray(tpl.mean_descriptor) && tpl.mean_descriptor.length === queryDescriptor.length) {
      vectors.push(tpl.mean_descriptor);
    }
    if (Array.isArray(tpl.descriptors)) {
      for (const d of tpl.descriptors) {
        if (Array.isArray(d) && d.length === queryDescriptor.length) {
          vectors.push(d);
        }
      }
    }
    if (!vectors.length) continue;

    candidateCount++;
    let minForStudent = Infinity;
    for (const vec of vectors) {
      const dist = euclideanDistance(queryDescriptor, vec);
      if (dist < minForStudent) minForStudent = dist;
    }

    if (minForStudent < bestDistance) {
      bestDistance = minForStudent;
      bestStudent = student;
    }
  }

  if (!candidateCount) {
    return { matched: false, reason: 'no_registered_faces', bestDistance: null };
  }

  if (bestStudent && bestDistance <= threshold) {
    const confidence = Number(Math.max(0, Math.min(1, 1 - bestDistance)).toFixed(4));
    return {
      matched: true,
      student: bestStudent,
      distance: Number(bestDistance.toFixed(4)),
      confidence,
    };
  }

  return {
    matched: false,
    reason: 'unrecognized',
    bestDistance: Number.isFinite(bestDistance) ? Number(bestDistance.toFixed(4)) : null,
  };
}

/**
 * End-to-end frame matching against registered students.
 */
async function matchFrameAgainstStudents(jpegBuffer, students, options = {}) {
  const extraction = await extractFaceDescriptor(jpegBuffer, options);
  if (!extraction.ok) {
    return {
      matched: false,
      reason: extraction.reason || 'no_face',
      message: extraction.message,
    };
  }

  const match = matchDescriptorAgainstStudents(extraction.descriptor, students, options);
  if (match.matched) {
    return {
      ...match,
      detectionScore: extraction.score,
    };
  }

  return {
    ...match,
    detectionScore: extraction.score,
  };
}

module.exports = {
  DEFAULT_MATCH_THRESHOLD,
  ensureModelsLoaded,
  assessFrontalFacePose,
  extractFaceDescriptor,
  computeMeanDescriptor,
  euclideanDistance,
  parseFaceTemplateRecord,
  extractFaceImageUrl,
  matchDescriptorAgainstStudents,
  matchFrameAgainstStudents,
  encodeJpegToBase64,
  decodeBase64ToJpeg,
  resolveJpegBuffer,
};
