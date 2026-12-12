// edge-functions/api/plugins/wsa.js
// Tencent Cloud Yuanbao Search (WSA SearchPro) edge gateway.
// WSA_API_KEY is stored as an EdgeOne Secret and guarded by verifyUserToken().

import { CORS, json, upstreamFetch, verifyUserToken } from '../_auth.js';

const WSA_ENDPOINT = 'https://api.wsa.cloud.tencent.com/SearchPro';

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestPost(context) {
  try {
    const { request, env } = context;

    const auth = await verifyUserToken(request, env, context);
    if (!auth.ok) {
      return json({ error: auth.error }, auth.status);
    }

    const apiKey = env && env.WSA_API_KEY ? String(env.WSA_API_KEY).trim() : '';
    if (!apiKey) {
      return json({
        error: '服务端未配置 WSA_API_KEY，请在 EdgeOne 控制台添加环境变量（类型选 Secret）并重新部署。',
        missingKey: true,
      }, 500);
    }

    let payload;
    try {
      payload = await request.json();
    } catch (_) {
      return json({ error: '请求体不是合法 JSON' }, 400);
    }

    const query = (payload && payload.query) ? String(payload.query).trim() : '';
    if (!query) {
      return json({ error: '缺少搜索 query 参数' }, 400);
    }

    // SearchPro only accepts Cnt in multiples of 10 (10, 20, 30, 40, 50)
    const maxResults = Math.min(Math.max(parseInt(payload.max_results, 10) || 5, 1), 20);
    const upstreamCnt = maxResults > 10 ? 20 : 10;

    const upstreamBody = {
      Query: query,
      Cnt: upstreamCnt,
    };

    if (payload.site && String(payload.site).trim()) {
      upstreamBody.Site = String(payload.site).trim();
    }
    if (payload.freshness && String(payload.freshness).trim()) {
      upstreamBody.Freshness = String(payload.freshness).trim();
    }
    if (payload.industry && String(payload.industry).trim()) {
      upstreamBody.Industry = String(payload.industry).trim();
    }

    let upstreamRes;
    try {
      upstreamRes = await upstreamFetch(WSA_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          Authorization: `Bearer ${apiKey}`,
          'User-Agent': 'ZenMux-Chat-WSA-Plugin/1.0 (contact@zenmux.ai)',
        },
        body: JSON.stringify(upstreamBody),
      });
    } catch (e) {
      return json({ error: '连接腾讯云元宝搜索服务失败', detail: String(e && e.message) }, 502);
    }

    if (!upstreamRes.ok) {
      const detail = await upstreamRes.text().catch(() => '');
      return json(
        { error: `元宝搜索接口返回 HTTP ${upstreamRes.status}`, detail: detail.slice(0, 500) },
        upstreamRes.status || 502
      );
    }

    const data = await upstreamRes.json().catch(() => null);
    const resp = data && data.Response;
    if (!resp || typeof resp !== 'object') {
      return json({ error: '解析元宝搜索响应数据失败' }, 502);
    }

    if (resp.Error) {
      const code = resp.Error.Code || 'UnknownError';
      const message = resp.Error.Message || '未知错误';
      const status = code === 'InvalidParameter' ? 400 : 502;
      return json({ error: `元宝搜索接口错误 (${code}): ${message}`, code }, status);
    }

    const rawPages = Array.isArray(resp.Pages) ? resp.Pages : [];
    const results = [];
    for (const entry of rawPages) {
      if (results.length >= maxResults) break;
      let page = entry;
      if (typeof entry === 'string') {
        try {
          page = JSON.parse(entry);
        } catch (_) {
          continue;
        }
      }
      if (!page || typeof page !== 'object') continue;
      results.push({
        title: page.title || 'Web Result',
        url: page.url || '',
        snippet: String(page.passage || page.content || '').trim().slice(0, 1200),
        site: page.site || '',
        date: page.date || '',
        ...(typeof page.score === 'number' ? { score: page.score } : {}),
      });
    }

    return json({
      success: true,
      query,
      requestId: resp.RequestId || '',
      results,
    }, 200);
  } catch (fatalErr) {
    return json({
      error: '元宝搜索插件网关异常',
      detail: String(fatalErr && fatalErr.message),
    }, 500);
  }
}

export async function onRequest(context) {
  const method = (context.request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return onRequestOptions(context);
  if (method === 'POST') return onRequestPost(context);
  return json({ error: `Method ${method} not allowed` }, 405);
}
