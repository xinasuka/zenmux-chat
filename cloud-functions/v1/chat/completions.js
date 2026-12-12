// cloud-functions/v1/chat/completions.js
// EdgeOne Cloud Function (Node.js 22, 6 MB payload ceiling, zero direct KV dependency).
// Exposes an OpenAI-compatible POST /v1/chat/completions proxy for external BYOK clients,
// delegating API key verification out-of-band to /api/internal/verify-apikey.

const UPSTREAM = 'https://zenmux.ai/api/v1/chat/completions';
const API_KEY_PATTERN = /^zm_sk_[a-zA-Z0-9_-]{16,96}$/;
const VALID_CACHE_TTL_MS = 30 * 1000;
const INVALID_CACHE_TTL_MS = 5 * 1000;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, x-api-key, Content-Type, Accept',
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

function extractClientApiKey(request) {
  const authHeader = request.headers.get('authorization') || '';
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (bearerMatch) return bearerMatch[1].trim();
  const xApiKey = request.headers.get('x-api-key');
  return xApiKey ? xApiKey.trim() : '';
}

async function verifyClientKeyOutOfBand(clientKey, requestUrl, env) {
  const cached = LOCAL_AUTH_CACHE.get(clientKey);
  if (cached && cached.exp > Date.now()) {
    return cached.result;
  }

  const verifyUrl = new URL('/api/internal/verify-apikey', requestUrl);
  let res;
  try {
    res = await fetch(verifyUrl.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Secret': getInternalSecret(env),
      },
      body: JSON.stringify({ apiKey: clientKey }),
    });
  } catch (err) {
    return { ok: false, status: 503, message: 'Authentication service unavailable' };
  }

  const data = await res.json().catch(() => null);
  if (res.status >= 500) {
    return {
      ok: false,
      status: 503,
      message: (data && data.error) || 'Authentication service error',
    };
  }

  if (!res.ok || !data || !data.ok) {
    const failRes = {
      ok: false,
      status: 401,
      message: (data && data.error) || 'Invalid API key provided.',
    };
    LOCAL_AUTH_CACHE.set(clientKey, { result: failRes, exp: Date.now() + INVALID_CACHE_TTL_MS });
    return failRes;
  }

  const okRes = { ok: true, keyMeta: data.keyMeta };
  LOCAL_AUTH_CACHE.set(clientKey, { result: okRes, exp: Date.now() + VALID_CACHE_TTL_MS });
  return okRes;
}

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestPost(context) {
  try {
    const { request, env } = context;

    // 1. Validate client API key format before invoking Edge auth RPC
    const clientKey = extractClientApiKey(request);
    if (!clientKey || !API_KEY_PATTERN.test(clientKey)) {
      return openaiError('Invalid API key provided.', 'authentication_error', 'invalid_api_key', 401);
    }

    // 2. Out-of-band Edge Function KV verification
    const auth = await verifyClientKeyOutOfBand(clientKey, request.url, env);
    if (!auth.ok) {
      if (auth.status === 503) {
        return openaiError(auth.message, 'server_error', 'auth_unavailable', 503);
      }
      return openaiError(auth.message, 'authentication_error', 'invalid_api_key', 401);
    }

    // 3. Ensure upstream ZenMux API key is configured
    const zenmuxApiKey = env && env.ZENMUX_API_KEY ? String(env.ZENMUX_API_KEY).trim() : '';
    if (!zenmuxApiKey) {
      return openaiError('Server upstream API key is not configured.', 'server_error', 'missing_upstream_key', 500);
    }

    // 4. Read raw request body verbatim (supports up to 6 MB multimodal/context payloads)
    const bodyBuf = await request.arrayBuffer();
    if (!bodyBuf || bodyBuf.byteLength === 0) {
      return openaiError('Request body must not be empty.', 'invalid_request_error', 'empty_body', 400);
    }

    // 5. Forward transparently to ZenMux OpenAI Chat Completions endpoint
    const upstreamHeaders = {
      Authorization: `Bearer ${zenmuxApiKey}`,
      'Content-Type': request.headers.get('content-type') || 'application/json',
      Accept: request.headers.get('accept') || '*/*',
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
