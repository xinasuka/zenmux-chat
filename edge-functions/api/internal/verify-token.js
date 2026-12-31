// edge-functions/api/internal/verify-token.js
// Internal EdgeOne KV verifier for out-of-band user-token authentication from Agents Runtime.
// Protected by X-Internal-Secret so external clients cannot probe KV directly.

import { CORS, getInternalSecret, json, timingSafeEqual, verifyUserTokenValue } from '../_auth.js';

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

    const auth = await verifyUserTokenValue(body && body.token, env, context);
    if (!auth.ok) {
      return json({
        ok: false,
        error: auth.error,
        ...(auth.detail ? { detail: auth.detail } : {}),
      }, auth.status);
    }

    return json({
      ok: true,
      user: {
        name: auth.user.name,
        status: auth.user.status,
      },
    }, 200);
  } catch (fatalErr) {
    return json({
      ok: false,
      error: 'Internal user token verification failed',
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
