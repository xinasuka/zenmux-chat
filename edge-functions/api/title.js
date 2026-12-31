// edge-functions/api/title.js
// 边缘端高阶会话标题合成服务：基于第一轮精炼对话内容与免费文本模型候选队列，
// 执行带冷却 demotion、单次超时与严格无 CoT 泄漏的多模型故障转移合成。
// 鉴权保护：通过 EdgeOne KV 校验用户访问口令；上游密钥只驻留在平台环境变量 ZENMUX_API_KEY。

import { EDGE_TIMEOUTS, upstreamFetch, verifyUserToken } from './_auth.js';

const UPSTREAM = 'https://zenmux.ai/api/v1/chat/completions';
const MAX_CANDIDATES = 6;
const PER_ATTEMPT_TIMEOUT_MS = 9000;
const TOTAL_BUDGET_MS = 20000;
const COOLDOWN_TTL_MS = 5 * 60 * 1000;

const failedModelCooldowns = new Map();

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

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

function clampTitle(title, maxLen = 64) {
  if (!title || typeof title !== 'string') return '';
  const t = title.trim();
  if (t.length <= maxLen) return t;

  const sliced = t.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  if (lastSpace > 16) {
    return sliced.slice(0, lastSpace).replace(/[。？！?!.,;:：；、\s\-—]+$/, '').trim();
  }
  return sliced.replace(/[。？！?!.,;:：；、\s\-—]+$/, '').trim();
}

function sanitizeTitle(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let t = raw.trim();

  // 1. 彻底剔除深度思考过程 (<think>...</think>, <thought>...</thought>，包含未闭合片段)
  t = t.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
  t = t.replace(/<thought>[\s\S]*?(?:<\/thought>|$)/gi, '').trim();

  // 2. 剔除元数据前缀
  t = t.replace(/^(?:[*_`~#\s"'\(\[【]*(?:title|session\s*title|conversation\s*title|topic|subject|标题|会话标题|对话标题|对话主题|主题)[*_`~#\s"'\)\]】]*[\s:：\-—–—\.]*)+/i, '').trim();

  // 3. 剔除 Markdown 标头与外层包裹修饰符
  t = t.replace(/^#{1,6}\s+/, '');
  t = t.replace(/^[*_`~"'\(\[【“‘«「『\s]+|[*_`~"'\)\]】”’»」』\s]+$/g, '').trim();

  // 4. 剔除残留冒号或分隔符
  t = t.replace(/^[\s:：\-—–—\.]+|[\s:：\-—–—\.]+$/g, '').trim();

  // 5. 剔除尾部句号与标点符号
  t = t.replace(/[。？！?!.,;:：；、\s]+$/, '').trim();

  // 6. 规整内部换行与连贯空格
  t = t.replace(/\s+/g, ' ').trim();

  return t;
}

function normalizeCandidates(payload) {
  const seen = new Set();
  const list = [];
  const push = (val) => {
    if (typeof val !== 'string') return;
    const id = val.trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    list.push(id);
  };
  if (payload && Array.isArray(payload.models)) {
    payload.models.forEach(push);
  }
  if (payload && typeof payload.model === 'string') {
    push(payload.model);
  }
  return list.slice(0, MAX_CANDIDATES);
}

function orderByCooldown(candidates, now = Date.now()) {
  for (const [id, until] of failedModelCooldowns.entries()) {
    if (until <= now) failedModelCooldowns.delete(id);
  }
  const healthy = [];
  const cooled = [];
  for (const id of candidates) {
    const until = failedModelCooldowns.get(id);
    if (until && until > now) cooled.push({ id, until });
    else healthy.push(id);
  }
  cooled.sort((a, b) => a.until - b.until);
  return [...healthy, ...cooled.map((c) => c.id)];
}

function markCooldown(modelId) {
  if (failedModelCooldowns.size > 100) {
    const firstKey = failedModelCooldowns.keys().next().value;
    if (firstKey) failedModelCooldowns.delete(firstKey);
  }
  failedModelCooldowns.set(modelId, Date.now() + COOLDOWN_TTL_MS);
}

function makeAttemptSignal(timeoutMs) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }
  return undefined;
}

export async function onRequestPost(context) {
  try {
    const { request, env } = context;

    const apiKey = env.ZENMUX_API_KEY ? String(env.ZENMUX_API_KEY).trim() : '';
    if (!apiKey) {
      return json({ error: '服务端未配置环境变量 ZENMUX_API_KEY' }, 500);
    }

    const auth = await verifyUserToken(request, env, context);
    if (!auth.ok) {
      return json({ error: auth.error }, auth.status);
    }

    let payload;
    try {
      payload = await request.json();
    } catch (_) {
      return json({ error: '请求体不是合法 JSON' }, 400);
    }

    const rawCandidates = normalizeCandidates(payload);
    if (!rawCandidates.length) {
      return json({ error: '缺少有效的 model 或 models 参数' }, 400);
    }

    const userText = (payload && payload.prompt ? String(payload.prompt) : '').trim().slice(0, 600);
    const asstText = (payload && payload.response ? String(payload.response) : '').trim().slice(0, 600);
    if (!userText) {
      return json({ error: '缺少有效的对话内容 (prompt)' }, 400);
    }

    const combinedDialogue = `User Inquiry: ${userText}\n\nAssistant Summary: ${asstText || '(No response provided)'}`;

    const systemPrompt =
      'You are a succinct conversation summarizer. Analyze the initial dialogue exchange and generate a clear, accurate session title.\n' +
      'Rules:\n' +
      '1. Length: Exactly 3 to 7 words if English (under 45 characters); exactly 4 to 10 characters if Chinese.\n' +
      '2. Do NOT use quotation marks, colons, brackets, or markdown formatting.\n' +
      '3. Do NOT include prefixes like "Title:", "Session:", "主题：", or "对话：".\n' +
      '4. Strictly match the primary language of the conversation.\n' +
      '5. Return ONLY the complete, un-truncated title text, nothing else.';

    const orderedCandidates = orderByCooldown(rawCandidates);
    const startedAt = Date.now();
    const errors = [];
    let lastStatus = 502;

    for (const model of orderedCandidates) {
      const remainingMs = TOTAL_BUDGET_MS - (Date.now() - startedAt);
      if (remainingMs < 1500 && errors.length > 0) {
        errors.push({ model, status: 504, reason: 'total budget exhausted' });
        break;
      }
      const attemptTimeoutMs = Math.min(PER_ATTEMPT_TIMEOUT_MS, Math.max(1500, remainingMs));

      const upstreamPayload = {
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: combinedDialogue },
        ],
        stream: false,
        max_tokens: 256,
        reasoning: { enabled: false },
      };

      let upstreamRes;
      try {
        upstreamRes = await upstreamFetch(UPSTREAM, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'User-Agent': 'ZenMux-Chat-Title/2.36 (contact@zenmux.ai)',
          },
          body: JSON.stringify(upstreamPayload),
          signal: makeAttemptSignal(attemptTimeoutMs),
        }, EDGE_TIMEOUTS.short);
      } catch (netErr) {
        lastStatus = 504;
        markCooldown(model);
        errors.push({ model, status: 504, reason: String(netErr && netErr.message) });
        continue;
      }

      if (!upstreamRes.ok && (upstreamRes.status === 400 || upstreamRes.status === 422)) {
        const retryLeft = TOTAL_BUDGET_MS - (Date.now() - startedAt);
        if (retryLeft >= 1500) {
          delete upstreamPayload.reasoning;
          upstreamPayload.messages = [
            { role: 'user', content: `${systemPrompt}\n\n${combinedDialogue}` },
          ];
          try {
            upstreamRes = await upstreamFetch(UPSTREAM, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'User-Agent': 'ZenMux-Chat-Title/2.36 (contact@zenmux.ai)',
              },
              body: JSON.stringify(upstreamPayload),
              signal: makeAttemptSignal(Math.min(PER_ATTEMPT_TIMEOUT_MS, retryLeft)),
            }, EDGE_TIMEOUTS.short);
          } catch (retryErr) {
            lastStatus = 504;
            markCooldown(model);
            errors.push({ model, status: 504, reason: String(retryErr && retryErr.message) });
            continue;
          }
        }
      }

      if (!upstreamRes.ok) {
        const detail = await upstreamRes.text().catch(() => '');
        lastStatus = upstreamRes.status >= 400 && upstreamRes.status < 600 ? upstreamRes.status : 502;
        markCooldown(model);
        errors.push({ model, status: lastStatus, reason: detail.slice(0, 240) });
        continue;
      }

      const resJson = await upstreamRes.json().catch(() => null);
      if (!resJson) {
        lastStatus = 502;
        markCooldown(model);
        errors.push({ model, status: 502, reason: 'invalid JSON response' });
        continue;
      }

      const choice = resJson.choices && resJson.choices[0];
      const msg = choice && choice.message;
      // 严禁回退读取 reasoning_content / reasoning，避免思维链文本泄漏为会话标题
      const rawContent = (msg && typeof msg.content === 'string' ? msg.content : '')
        || (choice && typeof choice.text === 'string' ? choice.text : '');

      const finalTitle = sanitizeTitle(rawContent);
      if (!finalTitle || finalTitle.length < 2) {
        lastStatus = 422;
        markCooldown(model);
        errors.push({ model, status: 422, reason: 'empty or unusable content' });
        continue;
      }

      failedModelCooldowns.delete(model);
      return json({
        title: clampTitle(finalTitle, 64),
        model,
        attempts: errors.length + 1,
      }, 200);
    }

    return json({
      error: '所有免费候选模型均未能生成标题',
      attempts: errors.length,
      errors,
    }, lastStatus);
  } catch (fatalErr) {
    return json({
      error: '标题合成服务内部异常',
      detail: String(fatalErr && fatalErr.message),
    }, 500);
  }
}
