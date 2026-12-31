// middleware.js
// EdgeOne Edge Middleware for /v1/chat/completions and /api/plugins/sandbox.
// Performs fast edge pre-validation (401 on missing/malformed credentials) and
// deterministically injects Makers-Conversation-Id so clients reuse a warm sticky
// Agents Runtime container (and isolated Sandbox VM) without burning GB-s on unauth calls.

const API_KEY_PATTERN = /^zm_sk_[a-zA-Z0-9_-]{16,96}$/;
const CONV_ID_PATTERN = /^[0-9a-zA-Z._-]{6,36}$/;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, x-api-key, X-Access-Token, X-Admin-Token, Content-Type, Accept, Makers-Conversation-Id',
  'Access-Control-Max-Age': '86400',
};

export const config = {
  matcher: ['/v1/chat/completions', '/api/plugins/sandbox'],
};

function openaiError(message, type, code, status) {
  return new Response(JSON.stringify({ error: { message, type, code } }), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function jsonError(error, status) {
  return new Response(JSON.stringify({ ok: false, error }), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function getHeader(request, name) {
  if (!request || !request.headers) return '';
  if (typeof request.headers.get === 'function') {
    return request.headers.get(name) || request.headers.get(name.toLowerCase()) || '';
  }
  const lower = name.toLowerCase();
  const key = Object.keys(request.headers).find((k) => k.toLowerCase() === lower);
  return key ? request.headers[key] || '' : '';
}

function getPathname(request) {
  const raw = request && request.url ? String(request.url) : '';
  if (!raw) return '';
  try {
    return new URL(raw).pathname;
  } catch (_) {
    try {
      return new URL(raw, 'https://zenchat.local').pathname;
    } catch (__) {
      return raw.split('?')[0];
    }
  }
}

function extractClientApiKey(request) {
  const authHeader = getHeader(request, 'Authorization');
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (bearerMatch) return bearerMatch[1].trim();
  const xApiKey = getHeader(request, 'x-api-key');
  return xApiKey ? xApiKey.trim() : '';
}

async function deriveConversationId(secret, prefix = 'api') {
  const bytes = new TextEncoder().encode(secret);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${prefix}_${hex.slice(0, 16)}`;
}

export async function middleware(context) {
  const pathname = getPathname(context && context.request);
  const isSandbox = pathname === '/api/plugins/sandbox';

  try {
    const { request, next } = context;
    const method = (request.method || 'GET').toUpperCase();

    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }

    if (isSandbox) {
      if (method !== 'POST') {
        return jsonError(`Method ${method} not allowed.`, 405);
      }

      const adminToken = getHeader(request, 'X-Admin-Token').trim();
      const accessToken = getHeader(request, 'X-Access-Token').trim();
      const authSecret = adminToken || accessToken;
      if (!authSecret) {
        return jsonError('Missing X-Access-Token or X-Admin-Token header.', 401);
      }

      const incomingConvId = getHeader(request, 'Makers-Conversation-Id').trim();
      const convId = CONV_ID_PATTERN.test(incomingConvId)
        ? incomingConvId
        : await deriveConversationId(authSecret, 'sbx');

      return next({
        headers: {
          'Makers-Conversation-Id': convId,
        },
      });
    }

    if (method !== 'POST') {
      return openaiError(`Method ${method} not allowed.`, 'invalid_request_error', 'method_not_allowed', 405);
    }

    const clientKey = extractClientApiKey(request);
    if (!clientKey) {
      return openaiError('Missing API key in Authorization Bearer or x-api-key header.', 'authentication_error', 'invalid_api_key', 401);
    }
    if (!API_KEY_PATTERN.test(clientKey)) {
      return openaiError('Invalid API key format.', 'authentication_error', 'invalid_api_key', 401);
    }

    const incomingConvId = getHeader(request, 'Makers-Conversation-Id').trim();
    const convId = CONV_ID_PATTERN.test(incomingConvId)
      ? incomingConvId
      : await deriveConversationId(clientKey, 'api');

    return next({
      headers: {
        'Makers-Conversation-Id': convId,
      },
    });
  } catch (err) {
    const msg = `Middleware internal error: ${String(err && err.message ? err.message : err)}`;
    return isSandbox
      ? jsonError(msg, 500)
      : openaiError(msg, 'server_error', 'middleware_error', 500);
  }
}
