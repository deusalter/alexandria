import { StringDecoder } from 'node:string_decoder';
import { gzipSync } from 'node:zlib';
import { API_SECURITY_HEADERS } from './security.mjs';

const GZIP_MIN_BYTES = 8192;

export const MAX_JSON_BYTES = 2 * 1024 * 1024; // 2 MB
export const MAX_CHAPTER_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_DRAFT_BYTES = 64 * 1024 * 1024; // 64 MB
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB
export const MAX_URL_LENGTH = 8192;

export function httpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function sendJson(res, statusCode, payload, extraHeaders = {}) {
  sendJsonBytes(res, statusCode, Buffer.from(JSON.stringify(payload), 'utf8'), extraHeaders);
}

export function sendJsonBytes(res, statusCode, body, extraHeaders = {}) {
  const req = res.req;
  const acceptsGzip = typeof req?.headers?.['accept-encoding'] === 'string' && /\bgzip\b/i.test(req.headers['accept-encoding']);
  const alreadyEncoded = Object.keys(extraHeaders).some(k => k.toLowerCase() === 'content-encoding');
  const headers = {
    ...API_SECURITY_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  };
  let out = body;
  if (acceptsGzip && !alreadyEncoded && body.length >= GZIP_MIN_BYTES) {
    out = gzipSync(body, { level: 4 });
    headers['Content-Encoding'] = 'gzip';
    headers.Vary = headers.Vary ? `${headers.Vary}, Accept-Encoding` : 'Accept-Encoding';
  }
  headers['Content-Length'] = String(out.length);
  res.writeHead(statusCode, headers);
  res.end(out);
}

/**
 * Aborts when whoever asked goes away before the answer is finished, also when they had already gone. Take it before
 * the first thing you wait for: 'close' is said once, and what is asked of an agent after it is asked for nobody.
 */
export function untilGone(res) {
  const controller = new AbortController();
  const gone = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on('close', gone);
  if (res.destroyed) gone();
  return controller;
}

/**
 * The whole body, when it had all arrived before the sender went and nobody has read any of it: a save made as
 * the window closes is still a save, however late it is read.
 */
function arrivedWhole(req) {
  const declared = Number(req.headers['content-length']);
  if (!req.complete || !(declared > 0) || req.readableLength !== declared) return null;
  const all = req.read();
  return all?.length === declared ? all : null;
}

export function readRawBody(req, maxBytes = MAX_UPLOAD_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    let tooLarge = false;

    const contentLengthHeader = req.headers['content-length'];
    if (contentLengthHeader !== undefined) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > maxBytes) {
        tooLarge = true;
      }
    }

    const finishEnd = () => {
      if (settled) return;
      settled = true;
      if (tooLarge) {
        reject(httpError(413, 'Request body is too large.'));
        return;
      }
      resolve(Buffer.concat(chunks, total));
    };

    const finishAbort = () => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      reject(httpError(400, 'Request was aborted.'));
    };

    if (req.aborted || (req.destroyed && !req.readableEnded)) {
      const all = tooLarge ? null : arrivedWhole(req);
      if (!all || all.length > maxBytes) {
        finishAbort();
        return;
      }
      chunks.push(all);
      total = all.length;
      finishEnd();
      return;
    }
    if (req.readableEnded) {
      finishEnd();
      return;
    }

    req.on('data', (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (tooLarge || total > maxBytes) {
        tooLarge = true;
        // Stop buffering in memory immediately; finish draining so browsers read the 413 response cleanly.
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', finishEnd);

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      chunks.length = 0;
      reject(err);
    });

    req.on('aborted', finishAbort);

    req.on('close', () => {
      if (settled) return;
      if (req.readableEnded) finishEnd();
      else finishAbort();
    });
  });
}

export async function readJsonBody(req, maxBytes = MAX_JSON_BYTES) {
  const rawText = await new Promise((resolve, reject) => {
    const decoder = new StringDecoder('utf8');
    const parts = [];
    let total = 0;
    let settled = false;
    let tooLarge = false;

    const contentLengthHeader = req.headers['content-length'];
    if (contentLengthHeader !== undefined) {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > maxBytes) {
        tooLarge = true;
      }
    }

    const finishEnd = () => {
      if (settled) return;
      settled = true;
      if (tooLarge) {
        parts.length = 0;
        reject(httpError(413, 'Request body is too large.'));
        return;
      }
      const tail = decoder.end();
      if (tail) parts.push(tail);
      const joined = parts.join('');
      parts.length = 0;
      resolve(joined);
    };

    const finishAbort = () => {
      if (settled) return;
      settled = true;
      parts.length = 0;
      reject(httpError(400, 'Request was aborted.'));
    };

    if (req.aborted || (req.destroyed && !req.readableEnded)) {
      const all = tooLarge ? null : arrivedWhole(req);
      if (!all || all.length > maxBytes) {
        finishAbort();
        return;
      }
      parts.push(decoder.write(all));
      finishEnd();
      return;
    }
    if (req.readableEnded) {
      finishEnd();
      return;
    }

    req.on('data', (chunk) => {
      if (settled) return;
      const chunkBytes = typeof chunk === 'string' ? Buffer.byteLength(chunk, 'utf8') : chunk.length;
      total += chunkBytes;
      if (tooLarge || total > maxBytes) {
        tooLarge = true;
        parts.length = 0;
        return;
      }
      parts.push(typeof chunk === 'string' ? chunk : decoder.write(chunk));
    });

    req.on('end', finishEnd);

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      parts.length = 0;
      reject(err);
    });

    req.on('aborted', finishAbort);

    req.on('close', () => {
      if (settled) return;
      if (req.readableEnded) finishEnd();
      else finishAbort();
    });
  });

  const text = rawText.trim();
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
