// edge-functions/api/compact.js
// EdgeOne Edge Function: Automatic non-destructive context compaction endpoint.
// Merges an optional previous summary with a transcript slice into a dense working-memory summary.

const UPSTREAM = 'https://zenmux.ai/api/v1/chat/completions';

import { CORS, EDGE_TIMEOUTS, json, readJsonBodyStream, upstreamFetch, verifyUserToken } from './_auth.js';

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

function stripReasoningTags(raw) {
  if (!raw || typeof raw !== 'string') return '';
  let text = raw.trim();
  text = text.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, '').trim();
  text = text.replace(/<thought>[\s\S]*?(?:<\/thought>|$)/gi, '').trim();
  return text.trim();
}

export async function onRequestPost(context) {
  try {
    const { request, env } = context;

    const apiKey = env && env.ZENMUX_API_KEY ? String(env.ZENMUX_API_KEY).trim() : '';
    if (!apiKey) {
      return json({ error: 'ZENMUX_API_KEY is not configured' }, 500);
    }

    const auth = await verifyUserToken(request, env, context);
    if (!auth.ok) {
      return json({ error: auth.error }, auth.status);
    }

    let payload;
    try {
      payload = await readJsonBodyStream(request, 12 * 1024 * 1024);
    } catch (e) {
      if (e && e.status === 413) {
        return json({ error: 'Compaction payload exceeds 12MB limit' }, 413);
      }
      return json({ error: 'Request body is not valid JSON' }, 400);
    }

    const { model, prevSummary, transcript, lang } = payload || {};
    if (!model || typeof model !== 'string' || !model.trim()) {
      return json({ error: 'Missing valid model parameter' }, 400);
    }
    if (!transcript || typeof transcript !== 'string' || !transcript.trim()) {
      return json({ error: 'Missing valid transcript parameter' }, 400);
    }

    const hasPrev = typeof prevSummary === 'string' && prevSummary.trim().length > 0;
    const langHint = lang === 'zh'
      ? 'Write the summary primarily in Chinese while preserving exact code, identifiers, paths, and commands verbatim.'
      : 'Write the summary in the primary language of the conversation while preserving exact code, identifiers, paths, and commands verbatim.';

    const systemPrompt =
      'You are a precision conversation-state compactor. Distill the provided conversation history into a dense, factual, lossless working-memory summary so a future assistant can continue seamlessly.\n' +
      'Structure the output strictly using these four markdown headings:\n' +
      '### User Goals & Constraints\n' +
      '### Key Facts, Decisions & Conclusions\n' +
      '### Technical Artifacts & Exact Identifiers\n' +
      '### Open Questions & Next Steps\n' +
      'Rules:\n' +
      '1. Preserve exact file paths, function/variable names, CLI commands, API endpoints, URLs, error messages, numbers, and user preferences verbatim.\n' +
      '2. If a previous summary is provided, merge it seamlessly with the new conversation segment without losing still-relevant prior facts.\n' +
      '3. Omit pleasantries, meta-commentary, filler, and references to the summarization process.\n' +
      '4. Do not invent facts or omit unresolved caveats or corrections.\n' +
      `5. ${langHint}\n` +
      '6. Return ONLY the summary markdown, nothing else.';

    const userContent = hasPrev
      ? `<previous_summary>\n${prevSummary.trim()}\n</previous_summary>\n\n<new_conversation_segment>\n${transcript.trim()}\n</new_conversation_segment>`
      : `<conversation_segment>\n${transcript.trim()}\n</conversation_segment>`;

    const upstreamPayload = {
      model: model.trim(),
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userContent },
      ],
      stream: false,
      max_tokens: 4096,
      temperature: 0.2,
      reasoning: { enabled: false },
    };

    const headers = {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'User-Agent': 'ZenMux-Chat-Compact/2.32 (contact@zenmux.ai)',
    };

    let upstream;
    try {
      upstream = await upstreamFetch(UPSTREAM, {
        method: 'POST',
        headers,
        body: JSON.stringify(upstreamPayload),
      }, EDGE_TIMEOUTS.long);
    } catch (e) {
      return json({ error: 'Failed to reach upstream compaction service', detail: String(e && e.message) }, 502);
    }

    if (upstream.status === 400 || upstream.status === 422) {
      const detail = await upstream.text().catch(() => '');
      let modified = false;

      if (/temperature/i.test(detail) && /(?:deprecated|unsupported|not supported|invalid|disallowed|extra fields|cannot be disabled|unrecognized)/i.test(detail)) {
        delete upstreamPayload.temperature;
        modified = true;
      }
      if (/reasoning/i.test(detail) && /(?:deprecated|unsupported|not supported|invalid|disallowed|extra fields|cannot be disabled|unrecognized)/i.test(detail)) {
        delete upstreamPayload.reasoning;
        delete upstreamPayload.reasoning_effort;
        modified = true;
      }
      if (/max_tokens/i.test(detail) && /(?:deprecated|unsupported|not supported|invalid|disallowed|extra fields|unrecognized)/i.test(detail)) {
        delete upstreamPayload.max_tokens;
        modified = true;
      }

      if (modified) {
        try {
          upstream = await upstreamFetch(UPSTREAM, {
            method: 'POST',
            headers,
            body: JSON.stringify(upstreamPayload),
          }, EDGE_TIMEOUTS.long);
        } catch (retryErr) {
          return json({ error: 'Upstream compaction retry failed', detail: String(retryErr && retryErr.message) }, 502);
        }
      } else {
        return json({ error: 'Upstream compaction rejected request', detail }, upstream.status);
      }
    }

    if (!upstream.ok) {
      const detail = await upstream.text().catch(() => '');
      return json({ error: `Upstream compaction failed (${upstream.status})`, detail }, upstream.status === 429 ? 429 : 502);
    }

    let data;
    try {
      data = await upstream.json();
    } catch (e) {
      return json({ error: 'Invalid JSON returned from upstream compaction service', detail: String(e && e.message) }, 502);
    }

    const choice = data && Array.isArray(data.choices) ? data.choices[0] : null;
    const rawContent = choice && choice.message ? choice.message.content : '';
    const summary = stripReasoningTags(typeof rawContent === 'string' ? rawContent : '');
    if (!summary) {
      return json({ error: 'Upstream compaction returned an empty summary' }, 502);
    }

    return json({
      summary,
      model: (data && data.model) || model.trim(),
      usage: (data && data.usage) || null,
    }, 200);
  } catch (fatalErr) {
    return json({
      error: 'Compaction worker error',
      detail: String(fatalErr && fatalErr.message),
    }, 500);
  }
}
