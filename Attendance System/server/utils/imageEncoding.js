'use strict';

const MIN_JPEG_BYTES = 500;
const DEFAULT_MAX_JPEG_BYTES = 500 * 1024; // 500 KB, matching Express raw JPEG limit

/**
 * Checks whether a Buffer has valid JPEG Start-Of-Image (FF D8) and minimum length.
 * Optionally requires End-Of-Image (FF D9) when strictEoi is enabled.
 */
function isValidJpegBuffer(buf, options = {}) {
  const minBytes = options.minBytes !== undefined ? options.minBytes : MIN_JPEG_BYTES;
  const maxBytes = options.maxBytes !== undefined ? options.maxBytes : DEFAULT_MAX_JPEG_BYTES;
  if (!Buffer.isBuffer(buf)) return false;
  if (buf.length < minBytes || buf.length > maxBytes) return false;
  if (buf[0] !== 0xFF || buf[1] !== 0xD8) return false;
  if (options.strictEoi) {
    if (buf[buf.length - 2] !== 0xFF || buf[buf.length - 1] !== 0xD9) return false;
  }
  return true;
}

/**
 * Losslessly encodes a validated JPEG Buffer into a Base64 string (or data URL).
 * Does not re-compress, resize, or alter image bytes.
 */
function encodeJpegToBase64(jpegBuffer, options = {}) {
  const maxBytes = options.maxBytes !== undefined ? options.maxBytes : DEFAULT_MAX_JPEG_BYTES;
  const minBytes = options.minBytes !== undefined ? options.minBytes : MIN_JPEG_BYTES;

  if (!Buffer.isBuffer(jpegBuffer) || jpegBuffer.length === 0) {
    const err = new Error('JPEG image buffer is required and must not be empty.');
    err.status = 400;
    throw err;
  }
  if (jpegBuffer.length > maxBytes) {
    const err = new Error(`JPEG image exceeds maximum allowed size of ${maxBytes} bytes.`);
    err.status = 413;
    throw err;
  }
  if (!isValidJpegBuffer(jpegBuffer, { minBytes, maxBytes, strictEoi: options.strictEoi })) {
    const err = new Error('Invalid or unsupported JPEG image data.');
    err.status = 400;
    throw err;
  }

  const base64 = jpegBuffer.toString('base64');
  if (options.dataUrl) {
    return `data:image/jpeg;base64,${base64}`;
  }
  return base64;
}

/**
 * Decodes a Base64 string or `data:image/jpeg;base64,...` data URL back into
 * the exact original binary JPEG Buffer, validating format and size limits.
 */
function decodeBase64ToJpeg(input, options = {}) {
  const maxBytes = options.maxBytes !== undefined ? options.maxBytes : DEFAULT_MAX_JPEG_BYTES;
  const minBytes = options.minBytes !== undefined ? options.minBytes : MIN_JPEG_BYTES;

  if (typeof input !== 'string' || !input.trim()) {
    const err = new Error('Base64-encoded JPEG image string is required.');
    err.status = 400;
    throw err;
  }

  let rawBase64 = input.trim();
  const dataUrlMatch = /^data:([^;]+);base64,(.*)$/i.exec(rawBase64);
  if (dataUrlMatch) {
    const mimeType = dataUrlMatch[1].trim().toLowerCase();
    if (mimeType !== 'image/jpeg' && mimeType !== 'image/jpg') {
      const err = new Error('Unsupported image format. Only image/jpeg Base64 payloads are accepted.');
      err.status = 400;
      throw err;
    }
    rawBase64 = dataUrlMatch[2].trim();
  } else if (/^data:/i.test(rawBase64)) {
    const err = new Error('Malformed data URL. Expected data:image/jpeg;base64,...');
    err.status = 400;
    throw err;
  }

  // Strip optional whitespace/newlines inside Base64 without altering valid characters
  const normalized = rawBase64.replace(/\s+/g, '');
  if (!normalized || normalized.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(normalized)) {
    const err = new Error('Invalid Base64 image encoding.');
    err.status = 400;
    throw err;
  }

  // Estimate decoded byte length before allocating buffer
  const padding = normalized.endsWith('==') ? 2 : normalized.endsWith('=') ? 1 : 0;
  const estimatedBytes = (normalized.length * 3) / 4 - padding;
  if (estimatedBytes > maxBytes) {
    const err = new Error(`Decoded JPEG image exceeds maximum allowed size of ${maxBytes} bytes.`);
    err.status = 413;
    throw err;
  }

  const decoded = Buffer.from(normalized, 'base64');
  if (!isValidJpegBuffer(decoded, { minBytes, maxBytes, strictEoi: options.strictEoi })) {
    const err = new Error('Decoded payload is not a valid JPEG image.');
    err.status = 400;
    throw err;
  }

  return decoded;
}

/**
 * Normalizes either a raw JPEG Buffer or a Base64/data-URL string into a validated JPEG Buffer.
 */
function resolveJpegBuffer(imageInput, options = {}) {
  if (Buffer.isBuffer(imageInput)) {
    if (imageInput.length > (options.maxBytes ?? DEFAULT_MAX_JPEG_BYTES)) {
      const err = new Error(`JPEG image exceeds maximum allowed size of ${options.maxBytes ?? DEFAULT_MAX_JPEG_BYTES} bytes.`);
      err.status = 413;
      throw err;
    }
    if (!isValidJpegBuffer(imageInput, options)) {
      const err = new Error('Request body must be a valid JPEG image.');
      err.status = 400;
      throw err;
    }
    return imageInput;
  }
  if (typeof imageInput === 'string') {
    return decodeBase64ToJpeg(imageInput, options);
  }
  const err = new Error('Image input must be a JPEG Buffer or Base64 string.');
  err.status = 400;
  throw err;
}

module.exports = {
  MIN_JPEG_BYTES,
  DEFAULT_MAX_JPEG_BYTES,
  isValidJpegBuffer,
  encodeJpegToBase64,
  decodeBase64ToJpeg,
  resolveJpegBuffer,
};
