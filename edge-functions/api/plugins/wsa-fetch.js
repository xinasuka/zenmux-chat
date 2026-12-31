// edge-functions/api/plugins/wsa-fetch.js
// Tencent Cloud Yuanbao Web Fetch (WSA FetchBasic) edge gateway.
// Reuses WSA_API_KEY (EdgeOne Secret) and enforces verifyUserToken().
// Official API doc: https://cloud.tencent.com/document/product/1806/142702

import { CORS, EDGE_TIMEOUTS, json, upstreamFetch, verifyUserToken } from '../_auth.js';

const WSA_FETCH_ENDPOINT = 'https://api.wsa.cloud.tencent.com/FetchBasic';
const MAX_URL_LENGTH = 2048;
const DEFAULT_PAGE_TIMEOUT_MS = 25000;
const MAX_PAGE_TIMEOUT_MS = 25000;

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

function mapErrorStatus(code) {
  switch (code) {
    case 'InvalidParameter': return 400;
    case 'UnauthorizedOperation': return 401;
    case 'RequestLimitExceeded': return 429;
    case 'ResourceNotFound':
    case 'ResourceUnavailable': return 503;
    case 'FailedOperation': return 422;
    default: return 502;
  }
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

    const targetUrl = (payload && payload.url) ? String(payload.url).trim() : '';
    if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
      return json({ error: '缺少有效的目标网页 url 参数（必须以 http:// 或 https:// 开头）' }, 400);
    }
    if (targetUrl.length > MAX_URL_LENGTH) {
      return json({ error: `目标网页 URL 长度超过上限（最多 ${MAX_URL_LENGTH} 字符）` }, 400);
    }

    const rawTimeout = payload && payload.page_timeout !== undefined ? parseInt(payload.page_timeout, 10) : NaN;
    const pageTimeout = Number.isFinite(rawTimeout)
      ? Math.min(Math.max(rawTimeout, 0), MAX_PAGE_TIMEOUT_MS)
      : DEFAULT_PAGE_TIMEOUT_MS;
    const needImages = Boolean(payload && payload.need_images);
    const needLinks = Boolean(payload && payload.need_links);

    const upstreamBody = {
      Url: targetUrl,
      PageTimeout: pageTimeout,
      NeedImages: needImages,
      NeedLinks: needLinks,
    };

    let upstreamRes;
    try {
      upstreamRes = await upstreamFetch(WSA_FETCH_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'Accept-Encoding': 'gzip',
          Authorization: `Bearer ${apiKey}`,
          'User-Agent': 'ZenMux-Chat-WSA-Fetch/1.0 (contact@zenmux.ai)',
        },
        body: JSON.stringify(upstreamBody),
      }, EDGE_TIMEOUTS.long);
    } catch (e) {
      return json({ error: '连接腾讯云元宝网页解析服务失败', detail: String(e && e.message) }, 502);
    }

    if (!upstreamRes.ok) {
      const detail = await upstreamRes.text().catch(() => '');
      return json(
        { error: `元宝网页解析接口返回 HTTP ${upstreamRes.status}`, detail: detail.slice(0, 500) },
        upstreamRes.status || 502
      );
    }

    const data = await upstreamRes.json().catch(() => null);
    const resp = data && (data.Response || data);
    if (!resp || typeof resp !== 'object') {
      return json({ error: '解析元宝网页解析响应数据失败' }, 502);
    }

    if (resp.Error) {
      const code = resp.Error.Code || 'UnknownError';
      const baseMsg = resp.Error.Message || '未知错误';
      const extraHint = code === 'ResourceNotFound'
        ? '（请在腾讯云元宝搜索控制台开通「网页解析-基础版」服务，无需更换 WSA_API_KEY）'
        : '';
      return json({
        error: `元宝网页解析接口错误 (${code}): ${baseMsg}${extraHint}`,
        code,
        requestId: resp.RequestId || '',
      }, mapErrorStatus(code));
    }

    if (resp.Code && resp.Code !== 'OK') {
      return json({
        error: `元宝网页解析失败 (${resp.Code}): ${resp.Message || '未知错误'}`,
        code: resp.Code,
        requestId: resp.RequestId || '',
      }, mapErrorStatus(resp.Code));
    }

    const main = (resp.Data && resp.Data.Main) || resp.Data || {};
    const httpResp = (resp.Data && resp.Data.HttpResponse) || {};
    const content = typeof main.Content === 'string' ? main.Content : '';
    const pics = Array.isArray(main.Pics) ? main.Pics.filter((u) => typeof u === 'string' && u.trim()) : [];
    const links = Array.isArray(main.Links) ? main.Links.filter((u) => typeof u === 'string' && u.trim()) : [];

    return json({
      success: true,
      url: resp.Url || targetUrl,
      title: main.Title || targetUrl,
      site: main.Site || '',
      publishTime: main.PublishTime || '',
      content,
      length: content.length,
      pics,
      links,
      httpStatusCode: typeof httpResp.HttpStatusCode === 'number' ? httpResp.HttpStatusCode : 200,
      httpStatusMessage: httpResp.HttpStatusMessage || '',
      requestId: resp.RequestId || '',
    }, 200);
  } catch (fatalErr) {
    return json({
      error: '元宝网页解析插件网关异常',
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
