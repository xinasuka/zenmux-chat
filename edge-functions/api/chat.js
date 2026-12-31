// edge-functions/api/chat.js
// 在 EdgeOne Pages 边缘节点上反向代理 ZenMux 的 chat/completions，并原样透传 SSE 流。
// API Key 只存在于平台环境变量（Secret），永远不会下发到浏览器。

const UPSTREAM = 'https://zenmux.ai/api/v1/chat/completions';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, X-Access-Token, Content-Type',
  'Access-Control-Max-Age': '86400',
};

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

import { readJsonBodyStream, upstreamFetch, verifyUserToken } from './_auth.js';

const HEARTBEAT_BYTES = new TextEncoder().encode(': keepalive\n\n');
const DEFAULT_HEARTBEAT_MS = 12000;

/**
 * Wrap an upstream SSE ReadableStream with line-safe W3C comment heartbeats
 * (`: keepalive\n\n`) so EdgeOne front-door proxies and mobile NATs never drop
 * quiet connections while reasoning models think or pause mid-turn.
 */
export function createHeartbeatStream(upstreamBody, intervalMs = DEFAULT_HEARTBEAT_MS) {
  let reader = null;
  let timer = null;
  let closed = false;
  let lastActivityAt = Date.now();
  let lastByteWasNewline = true;

  const stopTimer = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };

  return new ReadableStream({
    start(controller) {
      reader = upstreamBody.getReader();

      timer = setInterval(() => {
        if (closed || !lastByteWasNewline) return;
        if (Date.now() - lastActivityAt < intervalMs) return;
        try {
          controller.enqueue(HEARTBEAT_BYTES);
          lastActivityAt = Date.now();
        } catch (_) {
          closed = true;
          stopTimer();
        }
      }, intervalMs);

      const pump = () => {
        reader.read().then(({ done, value }) => {
          if (closed) return;
          if (done) {
            closed = true;
            stopTimer();
            try { controller.close(); } catch (_) {}
            return;
          }
          if (value && value.byteLength > 0) {
            lastActivityAt = Date.now();
            lastByteWasNewline = value[value.byteLength - 1] === 0x0a;
            try {
              controller.enqueue(value);
            } catch (_) {
              closed = true;
              stopTimer();
              try { reader.cancel().catch(() => {}); } catch (__) {}
              return;
            }
          }
          pump();
        }).catch((err) => {
          if (closed) return;
          closed = true;
          stopTimer();
          try { controller.error(err); } catch (_) {}
        });
      };

      pump();
    },
    cancel(reason) {
      closed = true;
      stopTimer();
      if (reader) {
        return reader.cancel(reason).catch(() => {});
      }
      return undefined;
    },
  });
}

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestPost(context) {
  try {
    const { request, env } = context;

    const apiKey = env.ZENMUX_API_KEY ? String(env.ZENMUX_API_KEY).trim() : '';
    if (!apiKey) {
      return json({ error: '服务端未配置环境变量 ZENMUX_API_KEY' }, 500);
    }

    // 统一门禁鉴权：通过 EdgeOne KV (ZENMUX_CHAT) 校验 8 位用户口令
    const auth = await verifyUserToken(request, env, context);
    if (!auth.ok) {
      return json({ error: auth.error }, auth.status);
    }

    let payload;
    try {
      payload = await readJsonBodyStream(request, 12 * 1024 * 1024);
    } catch (e) {
      if (e && e.status === 413) {
        return json({ error: '请求体过大（超过 12MB 上限），请减少单次图片数量或压缩附件' }, 413);
      }
      return json({ error: '请求体不是合法 JSON' }, 400);
    }

    if (!payload || !Array.isArray(payload.messages)) {
      return json({ error: '缺少 messages 字段' }, 400);
    }

    // 强制流式与 Token 消耗审计
    payload.stream = true;
    payload.stream_options = { include_usage: true };

    let upstream;
    try {
      upstream = await upstreamFetch(UPSTREAM, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
        },
        body: JSON.stringify(payload),
      });
    } catch (e) {
      return json({ error: '连接上游失败', detail: String(e && e.message) }, 502);
    }

    // 边缘自愈重试：若上游因模型不支持特定参数（如 temperature / reasoning_effort / reasoning / stream_options）返回 400 或 422，自动剔除并就地重试
    if (upstream.status === 400 || upstream.status === 422) {
      const detail = await upstream.text().catch(() => '');
      let modified = false;

      if (/temperature/i.test(detail) && /(?:deprecated|unsupported|not supported|invalid|disallowed|extra fields|cannot be disabled|unrecognized)/i.test(detail)) {
        delete payload.temperature;
        modified = true;
      }
      if (payload.reasoning_effort === 'xhigh' && /(?:xhigh|reasoning_effort|enum|invalid|unsupported|not supported|must be one of)/i.test(detail)) {
        payload.reasoning_effort = 'high';
        modified = true;
      } else if (/reasoning/i.test(detail) && /(?:deprecated|unsupported|not supported|invalid|disallowed|extra fields|cannot be disabled|unrecognized)/i.test(detail)) {
        delete payload.reasoning;
        delete payload.reasoning_effort;
        modified = true;
      }
      if (/(?:tools|tool_choice|function)/i.test(detail) && /(?:deprecated|unsupported|not supported|invalid|disallowed|extra fields)/i.test(detail)) {
        delete payload.tools;
        delete payload.tool_choice;
        modified = true;
      }
      if (/stream_options/i.test(detail) && /(?:deprecated|unsupported|not supported|invalid|disallowed|extra fields)/i.test(detail)) {
        delete payload.stream_options;
        modified = true;
      }

      if (modified) {
        try {
          const retryRes = await upstreamFetch(UPSTREAM, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              Accept: 'text/event-stream',
            },
            body: JSON.stringify(payload),
          });
          if (retryRes.ok && retryRes.body) {
            return new Response(createHeartbeatStream(retryRes.body), {
              status: 200,
              headers: {
                ...CORS,
                'Content-Type': 'text/event-stream; charset=utf-8',
                'Cache-Control': 'no-cache, no-transform',
                Connection: 'keep-alive',
                'X-Accel-Buffering': 'no',
              },
            });
          }
        } catch (retryErr) { }
      }

      return json(
        { error: '上游返回 400', detail: detail.slice(0, 800) },
        400
      );
    }

    if (!upstream.ok || !upstream.body) {
      const detail = await upstream.text().catch(() => '');
      return json(
        { error: `上游返回 ${upstream.status}`, detail: detail.slice(0, 800) },
        upstream.status || 502
      );
    }

    // 通过带心跳保活的 ReadableStream 透传上游 SSE 流，防止静默思考期间连接被中间件中断
    return new Response(createHeartbeatStream(upstream.body), {
      status: 200,
      headers: {
        ...CORS,
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        // 关键：禁止 Nginx / 网关层缓冲 SSE，否则会攒成一坨一次吐出
        'X-Accel-Buffering': 'no',
      },
    });
  } catch (fatalErr) {
    return json({
      error: '网关内部异常',
      detail: String(fatalErr && fatalErr.message)
    }, 500);
  }
}
