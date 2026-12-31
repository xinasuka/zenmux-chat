// edge-functions/api/_auth.js
// 统一鉴权模块：基于腾讯云 EdgeOne 边缘键值存储 (KV: ZENMUX_CHAT) 与 V8 隔离区内存缓存
// 提供 8 位用户访问口令验证、管理员口令安全校验与高频只读缓存加速。

export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, X-Access-Token, X-Admin-Token, Content-Type',
  'Access-Control-Max-Age': '86400',
};

// EdgeOne fetch() defaults to 3s connect / 15s read; tiered profiles prevent premature timeouts.
export const EDGE_TIMEOUTS = {
  long: { connectTimeout: 30000, readTimeout: 300000, writeTimeout: 300000 },
  short: { connectTimeout: 15000, readTimeout: 30000, writeTimeout: 30000 },
};

/**
 * Execute an upstream fetch with EdgeOne eo.timeoutSetting applied while preserving caller options.
 */
export function upstreamFetch(url, init = {}, timeoutProfile = EDGE_TIMEOUTS.long) {
  const existingEo = (init && init.eo) || {};
  const existingTimeout = existingEo.timeoutSetting || {};
  return fetch(url, {
    ...init,
    eo: {
      ...existingEo,
      timeoutSetting: {
        ...timeoutProfile,
        ...existingTimeout,
      },
    },
  });
}

export function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

/**
 * Stream-parse a JSON request body via request.body.getReader() to bypass
 * EdgeOne Edge Function's 1 MB direct-read cap on request.json()/arrayBuffer().
 */
export async function readJsonBodyStream(request, maxBytes = 12 * 1024 * 1024) {
  if (request && request.body && typeof request.body.getReader === 'function') {
    const reader = request.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let totalBytes = 0;
    let text = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        try { await reader.cancel(); } catch (_) {}
        const err = new Error(`Payload exceeds ${Math.round(maxBytes / (1024 * 1024))}MB limit`);
        err.status = 413;
        throw err;
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  }
  return request.json();
}

// V8 Isolate 内存缓存：60 秒极速放行，避免高频请求击穿 EdgeOne KV 读配额
const TOKEN_CACHE = new Map();
const APIKEY_CACHE = new Map();
const CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_SIZE = 1000;

function setBoundedCache(cache, key, entry) {
  const now = Date.now();
  if (cache.size >= MAX_CACHE_SIZE) {
    for (const [k, v] of cache) {
      if (v.exp <= now) cache.delete(k);
    }
    if (cache.size >= MAX_CACHE_SIZE) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
  }
  cache.set(key, entry);
}

export const API_KEY_PATTERN = /^zm_sk_[a-zA-Z0-9_-]{16,96}$/;

export function getInternalSecret(env) {
  return (env && env.ADMIN_TOKEN ? String(env.ADMIN_TOKEN).trim() : '')
    || (env && env.ZENMUX_API_KEY ? String(env.ZENMUX_API_KEY).trim() : 'zenmux-internal-gatekeeper');
}

// 常量时间字符串比较（防御侧信道时序攻击）
export function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) {
    out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return out === 0;
}

// 生成无歧义易读的 8 位随机访问口令
export function generateToken(length = 8) {
  const chars = '23456789abcdefghijkmnpqrstuvwxyz';
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let result = '';
  for (let i = 0; i < length; i++) {
    result += chars[bytes[i] % chars.length];
  }
  return result;
}

// 生成高熵外部 API 密钥 (zm_sk_<40 chars>, 使用无偏拒绝采样避免模偏差)
export function generateApiKey(randomLen = 40) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const maxUnbiased = 248; // 62 * 4 = 248
  let out = '';
  const buf = new Uint8Array(64);
  while (out.length < randomLen) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && out.length < randomLen; i++) {
      if (buf[i] < maxUnbiased) {
        out += chars[buf[i] % chars.length];
      }
    }
  }
  return `zm_sk_${out}`;
}

// 缓存主动失效（管理员禁用或删除口令时触发）
export function invalidateTokenCache(token) {
  if (token) {
    TOKEN_CACHE.delete(String(token).trim());
  } else {
    TOKEN_CACHE.clear();
  }
}

export function invalidateApiKeyCache(key) {
  if (key) {
    APIKEY_CACHE.delete(String(key).trim());
  } else {
    APIKEY_CACHE.clear();
  }
}

// 管理员身份鉴权：必须提供 X-Admin-Token 且严格匹配环境变量 ADMIN_TOKEN
export function verifyAdminToken(request, env) {
  const adminToken = env && env.ADMIN_TOKEN ? String(env.ADMIN_TOKEN).trim() : '';
  if (!adminToken) {
    return { ok: false, status: 500, error: '服务端未配置 ADMIN_TOKEN 环境变量' };
  }
  const auth = request.headers.get('X-Admin-Token') || '';
  if (!timingSafeEqual(auth.trim(), adminToken)) {
    return { ok: false, status: 401, error: '管理员身份认证失败，口令无效' };
  }
  return { ok: true };
}

// 获取 EdgeOne KV 命名空间实例
// 腾讯云 EdgeOne 官方规范：项目绑定的 KV 变量直接注入全局作用域 (globalThis)，并非仅挂载在 context.env 下
export function getKV(envOrContext) {
  // 1. 全局变量直接引用（EdgeOne 核心机制）
  try {
    if (typeof ZENMUX_CHAT !== 'undefined' && ZENMUX_CHAT && typeof ZENMUX_CHAT.get === 'function') {
      return ZENMUX_CHAT;
    }
  } catch (_) {}

  // 2. globalThis 命名空间查找
  if (typeof globalThis !== 'undefined') {
    if (globalThis.ZENMUX_CHAT && typeof globalThis.ZENMUX_CHAT.get === 'function') {
      return globalThis.ZENMUX_CHAT;
    }
    if (globalThis.ZENMUX_KV && typeof globalThis.ZENMUX_KV.get === 'function') {
      return globalThis.ZENMUX_KV;
    }
  }

  // 3. context 或 env 对象属性查找
  if (envOrContext && typeof envOrContext === 'object') {
    if (envOrContext.ZENMUX_CHAT && typeof envOrContext.ZENMUX_CHAT.get === 'function') {
      return envOrContext.ZENMUX_CHAT;
    }
    if (envOrContext.ZENMUX_KV && typeof envOrContext.ZENMUX_KV.get === 'function') {
      return envOrContext.ZENMUX_KV;
    }
    if (envOrContext.env && typeof envOrContext.env === 'object') {
      if (envOrContext.env.ZENMUX_CHAT && typeof envOrContext.env.ZENMUX_CHAT.get === 'function') {
        return envOrContext.env.ZENMUX_CHAT;
      }
      if (envOrContext.env.ZENMUX_KV && typeof envOrContext.env.ZENMUX_KV.get === 'function') {
        return envOrContext.env.ZENMUX_KV;
      }
    }
  }

  return null;
}

// 用户访问口令鉴权核心逻辑：校验 user:* 命名空间并缓存结果
export async function verifyUserTokenValue(rawToken, env, context) {
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!token) {
    return { ok: false, status: 401, error: '未提供访问口令 (X-Access-Token)' };
  }

  // 1. 优先查验 V8 Isolate 本地内存缓存（0ms 命中）
  const cached = TOKEN_CACHE.get(token);
  if (cached && cached.exp > Date.now()) {
    return cached.result;
  }

  // 2. 查验 EdgeOne 绑定的 KV 命名空间（兼容全局注入与 context/env）
  const kv = getKV(context || env);
  if (!kv) {
    return {
      ok: false,
      status: 500,
      error: '服务端未检测到 ZENMUX_CHAT KV 绑定。若刚在控制台完成绑定，请重新部署 Pages 项目使绑定生效。'
    };
  }

  try {
    const user = await kv.get(`user:${token}`, { type: 'json' });
    if (user && user.status === 'active') {
      const successRes = { ok: true, user };
      setBoundedCache(TOKEN_CACHE, token, { result: successRes, exp: Date.now() + CACHE_TTL_MS });
      return successRes;
    }

    const failRes = { ok: false, status: 401, error: '访问口令无效或已被禁用' };
    setBoundedCache(TOKEN_CACHE, token, { result: failRes, exp: Date.now() + 10000 }); // 10秒短缓存防御暴力轮询
    return failRes;
  } catch (err) {
    return { ok: false, status: 500, error: 'KV 数据库查询异常', detail: String(err && err.message) };
  }
}

// 用户访问口令鉴权：从请求头 X-Access-Token 获取，并在 EdgeOne KV 中校验状态
export async function verifyUserToken(request, env, context) {
  return verifyUserTokenValue(request.headers.get('X-Access-Token') || '', env, context);
}

// 外部 API 密钥鉴权：仅校验 apikey:* 命名空间，与网页 user:* 口令彻底隔离
export async function verifyApiKeyValue(rawKey, env, context) {
  const key = typeof rawKey === 'string' ? rawKey.trim() : '';
  if (!key || !API_KEY_PATTERN.test(key)) {
    return { ok: false, status: 401, error: 'Invalid API key format' };
  }

  const cached = APIKEY_CACHE.get(key);
  if (cached && cached.exp > Date.now()) {
    return cached.result;
  }

  const kv = getKV(context || env);
  if (!kv) {
    return {
      ok: false,
      status: 500,
      error: '服务端未检测到 ZENMUX_CHAT KV 绑定。若刚在控制台完成绑定，请重新部署 Pages 项目使绑定生效。'
    };
  }

  try {
    const record = await kv.get(`apikey:${key}`, { type: 'json' });
    if (record && record.status === 'active') {
      const successRes = {
        ok: true,
        apiKey: {
          name: record.name,
          status: record.status,
          createdAt: record.createdAt,
        }
      };
      setBoundedCache(APIKEY_CACHE, key, { result: successRes, exp: Date.now() + CACHE_TTL_MS });
      return successRes;
    }

    const failRes = { ok: false, status: 401, error: 'API key is invalid or revoked' };
    setBoundedCache(APIKEY_CACHE, key, { result: failRes, exp: Date.now() + 10000 });
    return failRes;
  } catch (err) {
    return { ok: false, status: 500, error: 'KV 数据库查询异常', detail: String(err && err.message) };
  }
}
