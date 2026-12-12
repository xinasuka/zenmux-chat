// edge-functions/api/internal/verify-apikey.js
// Internal EdgeOne KV verifier for out-of-band authentication from Cloud Functions.
// Protected by X-Internal-Secret so external clients cannot probe KV directly.

import { CORS, getInternalSecret, json, timingSafeEqual, verifyApiKeyValue } from '../_auth.js';

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestPost(context) {
  try {
    const { request, env } = context;

    const incomingSecret = (request.headers.get('X-Internal-Secret') || '').trim();
    const expectedSecret = getInternalSecret(env);
    if (!expectedSecret || !timingSafeEqual(incomingSecret, expectedSecret)) {
      return json({ ok: false, error: 'Forbidden' }, 403);
    }

    let body = null;
    try {
      body = await request.json();
    } catch (_) {
      return json({ ok: false, error: 'Invalid JSON payload' }, 400);
    }

    const auth = await verifyApiKeyValue(body && body.apiKey, env, context);
    if (!auth.ok) {
      return json({
        ok: false,
        error: auth.error,
        ...(auth.detail ? { detail: auth.detail } : {}),
      }, auth.status);
    }

    return json({ ok: true, keyMeta: auth.apiKey }, 200);
  } catch (fatalErr) {
    return json({
      ok: false,
      error: 'Internal API key verification failed',
      detail: String(fatalErr && fatalErr.message),
    }, 500);
  }
}

export async function onRequest(context) {
  const method = (context.request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return onRequestOptions(context);
  if (method === 'POST') return onRequestPost(context);
  return json({ ok: false, error: `Method ${method} not allowed` }, 405);
}
