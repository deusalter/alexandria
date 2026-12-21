import { API_SECURITY_HEADERS } from './security.mjs';

export const MAX_JSON_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_CHAPTER_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_URL_LENGTH = 8192;

export function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(statusCode, {
    ...API_SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

export function readRawBody(req, maxBytes = MAX_UPLOAD_BYTES) {
  const contentLengthHeader = req.headers['content-length'];
  if (contentLengthHeader !== undefined) {
    const declared = Number(contentLengthHeader);
    if (Number.isFinite(declared) && declared > maxBytes) {
      req.resume();
      return Promise.reject(httpError(413, 'Request body is too large.'));
    }
  }

  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let rejected = false;

    req.on('data', (chunk) => {
      if (rejected) return;
      total += chunk.length;
      if (total > maxBytes) {
        rejected = true;
        reject(httpError(413, 'Request body is too large.'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (rejected) return;
      resolve(Buffer.concat(chunks, total));
    });

    req.on('error', (err) => {
      if (rejected) return;
      rejected = true;
      reject(err);
    });

    req.on('aborted', () => {
      if (rejected) return;
      rejected = true;
      reject(httpError(400, 'Request was aborted.'));
    });
  });
}

export async function readJsonBody(req, maxBytes = MAX_JSON_BYTES) {
  const buf = await readRawBody(req, maxBytes);
  const text = buf.toString('utf8').trim();
  if (!text) {
    throw httpError(400, 'Request body must be valid JSON.');
  }
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw httpError(400, 'Invalid JSON in request body.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw httpError(400, 'Request body must be a JSON object.');
  }
  return parsed;
}

export function decodeParam(segment, label = 'parameter') {
  let decoded;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    throw httpError(400, `Malformed ${label} in URL.`);
  }
  if (
    !decoded ||
    decoded.includes('\0') ||
    decoded.includes('/') ||
    decoded.includes('\\') ||
    decoded === '..' ||
    decoded === '.'
  ) {
    throw httpError(400, `Invalid ${label} in URL.`);
  }
  return decoded;
}

export function wrapSingle(result, key, entityKey = 'id') {
  if (result && typeof result === 'object' && key in result && !(entityKey in result)) {
    return result;
  }
  return { [key]: result };
}

export function wrapState(result) {
  if (
    result &&
    typeof result === 'object' &&
    !Array.isArray(result) &&
    Object.keys(result).length === 1 &&
    'state' in result &&
    result.state &&
    typeof result.state === 'object'
  ) {
    return result;
  }
  return { state: result };
}
