// agents/v1/chat/completions.js
// EdgeOne Makers Agents Runtime (Node.js 22, up to 1800s single-turn timeout, session-sticky warm container).
// Exposes an OpenAI-compatible POST /v1/chat/completions proxy for external BYOK clients,
// delegating API key verification out-of-band to /api/internal/verify-apikey.

const UPSTREAM = 'https://zenmux.ai/api/v1/chat/completions';
const API_KEY_PATTERN = /^zm_sk_[a-zA-Z0-9_-]{16,96}$/;
const VALID_CACHE_TTL_MS = 30 * 1000;
const INVALID_CACHE_TTL_MS = 5 * 1000;
const MAX_AUTH_CACHE_SIZE = 500;
const AUTH_FETCH_TIMEOUT_MS = 10000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, x-api-key, Content-Type, Accept, Makers-Conversation-Id',
  'Access-Control-Max-Age': '86400',
};

const SAFE_PASSTHROUGH_HEADERS = new Set([
  'content-type',
  'x-request-id',
  'openai-organization',
  'openai-processing-ms',
  'openai-version',
  'retry-after',
]);

const LOCAL_AUTH_CACHE = new Map();

function setAuthCache(key, entry) {
  const now = Date.now();
  if (LOCAL_AUTH_CACHE.size >= MAX_AUTH_CACHE_SIZE) {
    for (const [k, v] of LOCAL_AUTH_CACHE) {
      if (v.exp <= now) LOCAL_AUTH_CACHE.delete(k);
    }
    if (LOCAL_AUTH_CACHE.size >= MAX_AUTH_CACHE_SIZE) {
      const oldestKey = LOCAL_AUTH_CACHE.keys().next().value;
      if (oldestKey !== undefined) LOCAL_AUTH_CACHE.delete(oldestKey);
    }
  }
  LOCAL_AUTH_CACHE.set(key, entry);
}

function openaiError(message, type, code, status) {
  return new Response(JSON.stringify({ error: { message, type, code } }), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function getInternalSecret(env) {
  return (env && env.ADMIN_TOKEN ? String(env.ADMIN_TOKEN).trim() : '')
    || (env && env.ZENMUX_API_KEY ? String(env.ZENMUX_API_KEY).trim() : 'zenmux-internal-gatekeeper');
}

const CANONICAL_ORIGIN = 'https://zenchat.cc.cd';

function getHeader(request, name) {
  if (!request || !request.headers) return '';
  if (typeof request.headers.get === 'function') {
    return request.headers.get(name) || request.headers.get(name.toLowerCase()) || '';
  }
  const lower = name.toLowerCase();
  const key = Object.keys(request.headers).find((k) => k.toLowerCase() === lower);
  return key ? request.headers[key] || '' : '';
}

/**
 * Normalize Web Fetch Request or synthetic EdgeOne Agents Runtime request bodies
 * into a Uint8Array for transparent upstream forwarding.
 */
async function readRequestBodyBytes(request) {
  if (!request) return new Uint8Array(0);
  if (typeof request.arrayBuffer === 'function') {
    return new Uint8Array(await request.arrayBuffer());
  }
  if (typeof request.text === 'function') {
    return new TextEncoder().encode(await request.text());
  }
  const b = request.body;
  if (b == null) return new Uint8Array(0);
  if (b instanceof ArrayBuffer) return new Uint8Array(b);
  if (ArrayBuffer.isView(b)) return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  if (typeof b === 'string') return new TextEncoder().encode(b);
  if (typeof b.getReader === 'function') {
    const reader = b.getReader();
    const chunks = [];
    const encoder = new TextEncoder();
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value == null) continue;
      const chunk =
        value instanceof Uint8Array
          ? value
          : typeof value === 'string'
            ? encoder.encode(value)
            : ArrayBuffer.isView(value)
              ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
              : new Uint8Array(value);
      chunks.push(chunk);
      total += chunk.byteLength;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return merged;
  }
  if (typeof b === 'object') return new TextEncoder().encode(JSON.stringify(b));
  return new TextEncoder().encode(String(b));
}

function isInternalOrLocalHost(host) {
  if (!host) return true;
  const hostname = String(host).split(',')[0].trim().split(':')[0].toLowerCase();
  if (!hostname) return true;
  return hostname === 'localhost'
    || hostname === '127.0.0.1'
    || hostname === '0.0.0.0'
    || hostname === '::1'
    || hostname.endsWith('.tencentcs.com')
    || hostname.endsWith('.internal');
}

function resolveEdgeOriginCandidates(env) {
  const candidates = [];
  const pushOrigin = (raw) => {
    if (!raw || typeof raw !== 'string') return;
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(trimmed)) return;
    try {
      const parsed = new URL(trimmed);
      if (!isInternalOrLocalHost(parsed.host) && !candidates.includes(parsed.origin)) {
        candidates.push(parsed.origin);
      }
    } catch (_) {}
  };

  if (env) {
    pushOrigin(env.PUBLIC_ORIGIN);
    pushOrigin(env.SITE_URL);
  }

  if (!candidates.includes(CANONICAL_ORIGIN)) {
    candidates.push(CANONICAL_ORIGIN);
  }

  return candidates;
}

function extractClientApiKey(request) {
  const authHeader = getHeader(request, 'Authorization');
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (bearerMatch) return bearerMatch[1].trim();
  const xApiKey = getHeader(request, 'x-api-key');
  return xApiKey ? xApiKey.trim() : '';
}

async function verifyClientKeyOutOfBand(clientKey, env) {
  const cached = LOCAL_AUTH_CACHE.get(clientKey);
  if (cached && cached.exp > Date.now()) {
    return cached.result;
  }

  const origins = resolveEdgeOriginCandidates(env);
  const internalSecret = getInternalSecret(env);
  let lastFailureDetail = 'No reachable auth endpoint';

  for (const origin of origins) {
    const verifyUrl = `${origin}/api/internal/verify-apikey`;
    let res;
    try {
      const signal =
        typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(AUTH_FETCH_TIMEOUT_MS)
          : undefined;
      res = await fetch(verifyUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Secret': internalSecret,
        },
        body: JSON.stringify({ apiKey: clientKey }),
        ...(signal ? { signal } : {}),
      });
    } catch (err) {
      lastFailureDetail = `network error contacting auth endpoint (${String(err && err.message ? err.message : err)})`;
      continue;
    }

    const rawText = await res.text().catch(() => '');
    let data = null;
    try {
      data = rawText ? JSON.parse(rawText) : null;
    } catch (_) {
      data = null;
    }

    // Definitive client auth rejection from JSON verifier
    if (data && typeof data === 'object' && (res.status === 401 || (res.status === 200 && data.ok === false))) {
      const failRes = {
        ok: false,
        status: 401,
        message: data.error || 'API key is invalid or revoked.',
      };
      setAuthCache(clientKey, { result: failRes, exp: Date.now() + INVALID_CACHE_TTL_MS });
      return failRes;
    }

    if (res.ok && data && data.ok === true) {
      const okRes = { ok: true, keyMeta: data.keyMeta };
      setAuthCache(clientKey, { result: okRes, exp: Date.now() + VALID_CACHE_TTL_MS });
      return okRes;
    }

    // Non-JSON / 404 / 403 / 5xx: record status and try next candidate origin
    lastFailureDetail = `auth endpoint returned HTTP ${res.status}`;
  }

  return {
    ok: false,
    status: 503,
    code: 'auth_service_error',
    message: `Authentication service error (${lastFailureDetail}).`,
  };
}

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestPost(context) {
  try {
    const { request, env } = context;

    // 1. Defense-in-depth validation (middleware performs early edge reject)
    const clientKey = extractClientApiKey(request);
    if (!clientKey) {
      return openaiError('Missing API key in Authorization Bearer or x-api-key header.', 'authentication_error', 'invalid_api_key', 401);
    }
    if (!API_KEY_PATTERN.test(clientKey)) {
      return openaiError('Invalid API key format.', 'authentication_error', 'invalid_api_key', 401);
    }

    // 2. Out-of-band Edge Function KV verification
    const auth = await verifyClientKeyOutOfBand(clientKey, env);
    if (!auth.ok) {
      if (auth.status === 503) {
        return openaiError(auth.message, 'server_error', auth.code || 'auth_service_error', 503);
      }
      return openaiError(auth.message, 'authentication_error', 'invalid_api_key', 401);
    }

    // 3. Ensure upstream ZenMux API key is configured
    const zenmuxApiKey = env && env.ZENMUX_API_KEY ? String(env.ZENMUX_API_KEY).trim() : '';
    if (!zenmuxApiKey) {
      return openaiError('Server upstream API key is not configured.', 'server_error', 'missing_upstream_key', 500);
    }

    // 4. Read raw request body verbatim (supports both Web Request and synthetic Agents Runtime request)
    const bodyBuf = await readRequestBodyBytes(request);
    if (!bodyBuf || bodyBuf.byteLength === 0) {
      return openaiError('Request body must not be empty.', 'invalid_request_error', 'empty_body', 400);
    }

    // 5. Forward transparently to ZenMux OpenAI Chat Completions endpoint
    const upstreamHeaders = {
      Authorization: `Bearer ${zenmuxApiKey}`,
      'Content-Type': getHeader(request, 'content-type') || 'application/json',
      Accept: getHeader(request, 'accept') || '*/*',
      'User-Agent': 'ZenMux-Chat-API-Gateway/1.0 (contact@zenmux.ai)',
    };

    let upstreamRes;
    try {
      upstreamRes = await fetch(UPSTREAM, {
        method: 'POST',
        headers: upstreamHeaders,
        body: bodyBuf,
      });
    } catch (err) {
      return openaiError(
        `Failed to reach upstream provider: ${String(err && err.message ? err.message : err)}`,
        'server_error',
        'upstream_unreachable',
        502
      );
    }

    // 6. Preserve safe upstream headers and stream body back zero-copy
    const responseHeaders = new Headers(CORS);
    upstreamRes.headers.forEach((value, name) => {
      const lower = name.toLowerCase();
      if (SAFE_PASSTHROUGH_HEADERS.has(lower) || lower.startsWith('x-ratelimit-')) {
        responseHeaders.set(name, value);
      }
    });

    const contentType = responseHeaders.get('content-type') || '';
    if (contentType.toLowerCase().includes('text/event-stream')) {
      responseHeaders.set('Cache-Control', 'no-cache, no-transform');
      responseHeaders.set('Connection', 'keep-alive');
      responseHeaders.set('X-Accel-Buffering', 'no');
    }

    return new Response(upstreamRes.body, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: responseHeaders,
    });
  } catch (fatalErr) {
    return openaiError(
      `Gateway internal error: ${String(fatalErr && fatalErr.message ? fatalErr.message : fatalErr)}`,
      'server_error',
      'internal_error',
      500
    );
  }
}

export async function onRequest(context) {
  const method = (context.request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return onRequestOptions(context);
  if (method === 'POST') return onRequestPost(context);
  return openaiError(`Method ${method} not allowed.`, 'invalid_request_error', 'method_not_allowed', 405);
}
