// edge-functions/v1/models.js
// EdgeOne Edge Function (V8 Isolate, <5ms cold start, zero Agents Runtime GB-s cost).
// Exposes OpenAI-compatible GET /v1/models authenticated directly against EdgeOne KV (apikey:*).

import { EDGE_TIMEOUTS, upstreamFetch, verifyApiKeyValue } from '../api/_auth.js';

const UPSTREAM_V1_MODELS = 'https://zenmux.ai/api/v1/models';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, x-api-key, Content-Type, Accept',
  'Access-Control-Max-Age': '86400',
};

function openaiError(message, type, code, status) {
  return new Response(JSON.stringify({ error: { message, type, code } }), {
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

function extractClientApiKey(request) {
  const authHeader = getHeader(request, 'Authorization');
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  if (bearerMatch) return bearerMatch[1].trim();
  const xApiKey = getHeader(request, 'x-api-key');
  return xApiKey ? xApiKey.trim() : '';
}

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestGet(context) {
  try {
    const { request, env } = context;

    // 1. Extract API key from Authorization Bearer or x-api-key
    const clientKey = extractClientApiKey(request);
    if (!clientKey) {
      return openaiError(
        'Missing API key in Authorization Bearer or x-api-key header.',
        'authentication_error',
        'invalid_api_key',
        401
      );
    }

    // 2. Verify against isolated EdgeOne KV (apikey:*) in-process with 60s isolate cache
    const auth = await verifyApiKeyValue(clientKey, env, context);
    if (!auth.ok) {
      if (auth.status >= 500) {
        return openaiError(
          auth.error || 'Authentication service error.',
          'server_error',
          'auth_service_error',
          503
        );
      }
      return openaiError(
        auth.error || 'API key is invalid or revoked.',
        'authentication_error',
        'invalid_api_key',
        401
      );
    }

    // 3. Ensure upstream ZenMux API key is configured
    const zenmuxApiKey = env && env.ZENMUX_API_KEY ? String(env.ZENMUX_API_KEY).trim() : '';
    if (!zenmuxApiKey) {
      return openaiError(
        'Server upstream API key is not configured.',
        'server_error',
        'missing_upstream_key',
        500
      );
    }

    // 4. Query upstream OpenAI-compatible model catalog with short timeout profile
    let upstreamRes;
    try {
      upstreamRes = await upstreamFetch(
        UPSTREAM_V1_MODELS,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${zenmuxApiKey}`,
            Accept: 'application/json',
            'User-Agent': 'ZenMux-Chat-API-Gateway/1.0 (contact@zenmux.ai)',
          },
        },
        EDGE_TIMEOUTS.short
      );
    } catch (err) {
      return openaiError(
        `Failed to reach upstream provider: ${String(err && err.message ? err.message : err)}`,
        'server_error',
        'upstream_unreachable',
        502
      );
    }

    if (!upstreamRes.ok) {
      const detail = (await upstreamRes.text().catch(() => '')).slice(0, 800);
      try {
        const parsedErr = detail ? JSON.parse(detail) : null;
        if (parsedErr && typeof parsedErr === 'object' && parsedErr.error) {
          return new Response(JSON.stringify(parsedErr), {
            status: upstreamRes.status || 502,
            headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
          });
        }
      } catch (_) {}
      return openaiError(
        `Upstream models endpoint returned HTTP ${upstreamRes.status}`,
        'server_error',
        'upstream_error',
        upstreamRes.status || 502
      );
    }

    const parsed = await upstreamRes.json().catch(() => null);
    if (!parsed || !Array.isArray(parsed.data)) {
      return openaiError(
        'Invalid response from upstream models endpoint.',
        'server_error',
        'invalid_upstream_response',
        502
      );
    }

    const data = parsed.data.map((m) => (m && typeof m === 'object' ? { object: 'model', ...m } : m));
    return new Response(JSON.stringify({ object: 'list', data }), {
      status: 200,
      headers: {
        ...CORS,
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'private, max-age=60',
      },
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
  if (method === 'GET') return onRequestGet(context);
  return openaiError(`Method ${method} not allowed.`, 'invalid_request_error', 'method_not_allowed', 405);
}
