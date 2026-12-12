// edge-functions/api/admin/apikeys.js
// Admin CRUD API for external OpenAI-compatible API keys (isolated under apikey:* in EdgeOne KV).

import {
  API_KEY_PATTERN,
  CORS,
  generateApiKey,
  getKV,
  invalidateApiKeyCache,
  json,
  verifyAdminToken,
} from '../_auth.js';

const INDEX_KEY = 'apikeys:index';

function kvMissingResponse() {
  return json({
    error: '服务端未检测到 ZENMUX_CHAT KV 绑定。若刚在控制台完成绑定，请重新部署 Pages 项目使绑定生效。',
  }, 500);
}

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestGet(context) {
  try {
    const { request, env } = context;
    const auth = verifyAdminToken(request, env);
    if (!auth.ok) return json({ error: auth.error }, auth.status);

    const kv = getKV(context);
    if (!kv) return kvMissingResponse();

    const index = (await kv.get(INDEX_KEY, { type: 'json' })) || [];
    if (!Array.isArray(index) || index.length === 0) {
      return json({ success: true, apiKeys: [] });
    }

    const records = await Promise.all(
      index.map(async (key) => {
        try {
          return await kv.get(`apikey:${key}`, { type: 'json' });
        } catch (_) {
          return null;
        }
      })
    );

    const apiKeys = records
      .filter(Boolean)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    return json({ success: true, apiKeys });
  } catch (fatalErr) {
    return json({
      error: '获取 API 密钥列表失败',
      detail: String(fatalErr && fatalErr.message),
    }, 500);
  }
}

export async function onRequestPost(context) {
  try {
    const { request, env } = context;
    const auth = verifyAdminToken(request, env);
    if (!auth.ok) return json({ error: auth.error }, auth.status);

    const kv = getKV(context);
    if (!kv) return kvMissingResponse();

    let payload = {};
    try {
      payload = await request.json();
    } catch (_) {
      return json({ error: '请求体必须是合法的 JSON' }, 400);
    }

    const name = String(payload.name || '').trim();
    if (!name) return json({ error: '密钥备注名称不能为空' }, 400);
    if (name.length > 50) return json({ error: '密钥名称不能超过 50 个字符' }, 400);

    let key = '';
    const customKey = String(payload.key || '').trim();
    if (customKey) {
      if (!API_KEY_PATTERN.test(customKey)) {
        return json({ error: 'API 密钥必须以 zm_sk_ 开头，后接 16~96 位字母、数字、下划线或连字符' }, 400);
      }
      const existing = await kv.get(`apikey:${customKey}`, { type: 'json' });
      if (existing) {
        return json({ error: '该 API 密钥已存在，请更换' }, 409);
      }
      key = customKey;
    } else {
      key = generateApiKey();
    }

    const apiKey = {
      key,
      name,
      status: 'active',
      createdAt: Date.now(),
    };

    await kv.put(`apikey:${key}`, JSON.stringify(apiKey));

    const index = (await kv.get(INDEX_KEY, { type: 'json' })) || [];
    if (!index.includes(key)) {
      index.unshift(key);
      await kv.put(INDEX_KEY, JSON.stringify(index));
    }

    return json({ success: true, apiKey }, 201);
  } catch (fatalErr) {
    return json({
      error: '创建 API 密钥失败',
      detail: String(fatalErr && fatalErr.message),
    }, 500);
  }
}

export async function onRequestPatch(context) {
  try {
    const { request, env } = context;
    const auth = verifyAdminToken(request, env);
    if (!auth.ok) return json({ error: auth.error }, auth.status);

    const kv = getKV(context);
    if (!kv) return kvMissingResponse();

    let payload = {};
    try {
      payload = await request.json();
    } catch (_) {
      return json({ error: '请求体必须是合法的 JSON' }, 400);
    }

    const key = String(payload.key || '').trim();
    if (!key) return json({ error: '缺少必需的 key 参数' }, 400);

    const record = await kv.get(`apikey:${key}`, { type: 'json' });
    if (!record) return json({ error: '未找到该 API 密钥' }, 404);

    let modified = false;

    if (payload.status !== undefined) {
      const status = String(payload.status).trim();
      if (!['active', 'revoked'].includes(status)) {
        return json({ error: '状态参数必须为 active 或 revoked' }, 400);
      }
      record.status = status;
      modified = true;
    }

    if (payload.name !== undefined) {
      const name = String(payload.name).trim();
      if (!name) return json({ error: '密钥备注名称不能为空' }, 400);
      if (name.length > 50) return json({ error: '密钥名称不能超过 50 个字符' }, 400);
      record.name = name;
      modified = true;
    }

    const rawNewKey = payload.newKey !== undefined ? String(payload.newKey).trim() : '';
    if (rawNewKey && rawNewKey !== key) {
      if (!API_KEY_PATTERN.test(rawNewKey)) {
        return json({ error: '新 API 密钥必须以 zm_sk_ 开头，后接 16~96 位字母、数字、下划线或连字符' }, 400);
      }
      const existing = await kv.get(`apikey:${rawNewKey}`, { type: 'json' });
      if (existing) {
        return json({ error: '新 API 密钥已被占用，请更换' }, 409);
      }

      record.key = rawNewKey;
      record.updatedAt = Date.now();

      await kv.put(`apikey:${rawNewKey}`, JSON.stringify(record));
      await kv.delete(`apikey:${key}`);

      let index = (await kv.get(INDEX_KEY, { type: 'json' })) || [];
      if (Array.isArray(index)) {
        index = index.map((k) => (k === key ? rawNewKey : k));
        if (!index.includes(rawNewKey)) index.unshift(rawNewKey);
        await kv.put(INDEX_KEY, JSON.stringify(index));
      }

      invalidateApiKeyCache(key);
      invalidateApiKeyCache(rawNewKey);

      return json({ success: true, apiKey: record });
    }

    if (modified) {
      record.updatedAt = Date.now();
      await kv.put(`apikey:${key}`, JSON.stringify(record));
      invalidateApiKeyCache(key);
    }

    return json({ success: true, apiKey: record });
  } catch (fatalErr) {
    return json({
      error: '更新 API 密钥失败',
      detail: String(fatalErr && fatalErr.message),
    }, 500);
  }
}

export async function onRequestDelete(context) {
  try {
    const { request, env } = context;
    const auth = verifyAdminToken(request, env);
    if (!auth.ok) return json({ error: auth.error }, auth.status);

    const kv = getKV(context);
    if (!kv) return kvMissingResponse();

    const reqUrl = new URL(request.url);
    const key = (reqUrl.searchParams.get('key') || '').trim();
    if (!key) return json({ error: '缺少要删除的 key 参数' }, 400);

    await kv.delete(`apikey:${key}`);

    let index = (await kv.get(INDEX_KEY, { type: 'json' })) || [];
    if (Array.isArray(index)) {
      index = index.filter((k) => k !== key);
      await kv.put(INDEX_KEY, JSON.stringify(index));
    }

    invalidateApiKeyCache(key);

    return json({ success: true, deleted: key });
  } catch (fatalErr) {
    return json({
      error: '删除 API 密钥失败',
      detail: String(fatalErr && fatalErr.message),
    }, 500);
  }
}

export async function onRequest(context) {
  const method = (context.request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return onRequestOptions(context);
  if (method === 'GET') return onRequestGet(context);
  if (method === 'POST') return onRequestPost(context);
  if (method === 'PATCH') return onRequestPatch(context);
  if (method === 'DELETE') return onRequestDelete(context);
  return json({ error: `Method ${method} not allowed` }, 405);
}
