// js/compaction.js
// Watermark-based automatic 80% non-destructive context compaction engine.
// Conversation history remains append-only in IndexedDB; compaction stores a summary watermark.

import { uid } from './state.js';

export const COMPACTION_THRESHOLD_RATIO = 0.80;
export const DEFAULT_CONTEXT_LENGTH = 128000;
export const MIN_CONTEXT_LENGTH = 8192;
export const KEEP_RECENT_MESSAGES = 8;
export const TAIL_TOKEN_BUDGET_RATIO = 0.25;
export const MAX_SUMMARY_INPUT_CHARS = 180000;
export const MAX_SINGLE_MSG_SUMMARY_CHARS = 24000;

export function resolveModelContextLength(meta) {
  const raw = Number(
    (meta && (meta.context_length || meta.inputTokenLimit || meta.max_context_length)) || 0
  );
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_CONTEXT_LENGTH;
  return Math.max(MIN_CONTEXT_LENGTH, raw);
}

export function estimateTextTokens(text) {
  if (!text || typeof text !== 'string') return 0;
  let nonAscii = 0;
  let ascii = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) > 127) nonAscii++;
    else ascii++;
  }
  return Math.ceil(nonAscii * 0.85 + ascii / 3.8);
}

export function estimateMessageTokens(msg) {
  if (!msg) return 0;
  const textTokens = estimateTextTokens(typeof msg.content === 'string' ? msg.content : '');
  const imageTokens = Array.isArray(msg.images) ? msg.images.length * 1024 : 0;
  return 8 + textTokens + imageTokens;
}

export function estimateMessagesTokens(messages) {
  if (!Array.isArray(messages) || !messages.length) return 0;
  let total = 0;
  for (let i = 0; i < messages.length; i++) {
    total += estimateMessageTokens(messages[i]);
  }
  return total;
}

export function ensureMessageIds(messages) {
  if (!Array.isArray(messages)) return;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m && !m.id) m.id = uid();
  }
}

export function findCompactionWatermarkIndex(conv) {
  if (!conv || !conv.compaction || !conv.compaction.summarizedUpToId) return -1;
  if (!Array.isArray(conv.messages) || !conv.messages.length) return -1;
  const targetId = conv.compaction.summarizedUpToId;
  return conv.messages.findIndex((m) => m && m.id === targetId);
}

function filterValidMessages(list) {
  return list.filter((m) => m && (m.content || (Array.isArray(m.images) && m.images.length)));
}

export function sliceConversationForPayload(conv) {
  const all = (conv && Array.isArray(conv.messages)) ? conv.messages : [];
  const wIdx = findCompactionWatermarkIndex(conv);
  const summaryText = (wIdx >= 0 && conv.compaction && typeof conv.compaction.summaryText === 'string')
    ? conv.compaction.summaryText.trim()
    : '';
  if (wIdx >= 0 && summaryText) {
    return {
      summaryText,
      messages: filterValidMessages(all.slice(wIdx + 1)),
      watermarkIndex: wIdx,
      compactedCount: conv.compaction.summarizedCount || (wIdx + 1),
    };
  }
  return {
    summaryText: '',
    messages: filterValidMessages(all),
    watermarkIndex: -1,
    compactedCount: 0,
  };
}

export function formatCompactionContextBlock(summaryText, compactedCount) {
  if (!summaryText || !summaryText.trim()) return '';
  const countNote = compactedCount > 0 ? `covering earlier messages 1-${compactedCount}` : 'covering earlier messages';
  return (
    `<conversation_compaction_summary note="Non-destructive working-memory summary ${countNote}; later messages follow verbatim.">\n` +
    `${summaryText.trim()}\n` +
    `</conversation_compaction_summary>`
  );
}

export function evaluateCompactionNeed(conv, modelMeta, systemPromptTokens = 0) {
  const contextLength = resolveModelContextLength(modelMeta);
  const thresholdTokens = Math.floor(contextLength * COMPACTION_THRESHOLD_RATIO);
  const all = (conv && Array.isArray(conv.messages)) ? conv.messages : [];
  const wIdx = findCompactionWatermarkIndex(conv);
  const summaryText = (wIdx >= 0 && conv.compaction && typeof conv.compaction.summaryText === 'string')
    ? conv.compaction.summaryText.trim()
    : '';
  const uncompacted = all.slice(wIdx + 1);

  const summaryOverhead = summaryText ? (estimateTextTokens(summaryText) + 40) : 0;
  const heuristicTokens = systemPromptTokens + summaryOverhead + estimateMessagesTokens(uncompacted);

  let usageTokens = 0;
  for (let i = uncompacted.length - 1; i >= 0; i--) {
    const m = uncompacted[i];
    if (!m || m.role !== 'assistant' || !m.usage) continue;
    const isAfterWatermark = !conv.compaction || wIdx < 0 || (m.createdAt || 0) >= (conv.compaction.updatedAt || 0);
    if (!isAfterWatermark) continue;

    const u = m.usage;
    const basePrompt = u.base_prompt_tokens > 0
      ? u.base_prompt_tokens
      : (!(m.sources && m.sources.length) && u.prompt_tokens > 0 ? u.prompt_tokens : 0);
    if (basePrompt > 0) {
      const trailing = estimateMessagesTokens(uncompacted.slice(i + 1));
      usageTokens = basePrompt + (u.completion_tokens || 0) + trailing;
      break;
    }
  }

  const effectiveTokens = Math.max(usageTokens, heuristicTokens);
  const source = usageTokens > 0 && usageTokens >= heuristicTokens ? 'usage' : 'heuristic';

  return {
    shouldCompact: effectiveTokens >= thresholdTokens,
    effectiveTokens,
    thresholdTokens,
    contextLength,
    ratio: contextLength > 0 ? effectiveTokens / contextLength : 0,
    source,
  };
}

export function planCompactionSplit(conv, contextLength = DEFAULT_CONTEXT_LENGTH) {
  if (!conv || !Array.isArray(conv.messages) || !conv.messages.length) return null;
  ensureMessageIds(conv.messages);

  const prevIdx = findCompactionWatermarkIndex(conv);
  const prevSummaryText = (prevIdx >= 0 && conv.compaction && typeof conv.compaction.summaryText === 'string')
    ? conv.compaction.summaryText.trim()
    : '';
  const startIdx = prevIdx + 1;
  const len = conv.messages.length;
  if (len - startIdx < 3) return null;

  const minKeep = Math.min(2, len - startIdx);
  const tailBudget = Math.floor(Math.max(MIN_CONTEXT_LENGTH, contextLength) * TAIL_TOKEN_BUDGET_RATIO);

  let tailTokens = 0;
  let keptCount = 0;
  let tailStartIdx = len;

  for (let i = len - 1; i >= startIdx; i--) {
    const msgTokens = estimateMessageTokens(conv.messages[i]);
    if (keptCount < minKeep) {
      tailTokens += msgTokens;
      keptCount++;
      tailStartIdx = i;
      continue;
    }
    if (keptCount >= KEEP_RECENT_MESSAGES) break;
    if (tailTokens + msgTokens > tailBudget) break;
    tailTokens += msgTokens;
    keptCount++;
    tailStartIdx = i;
  }

  let splitIdx = tailStartIdx - 1;
  if (splitIdx >= startIdx && conv.messages[splitIdx].role === 'user' && splitIdx - 1 >= startIdx) {
    splitIdx--;
  }

  const messagesToCompact = conv.messages.slice(startIdx, splitIdx + 1);
  if (messagesToCompact.length < 2) return null;

  return {
    splitIdx,
    watermarkMsgId: conv.messages[splitIdx].id,
    prevSummaryText,
    messagesToCompact,
    totalCompactedCount: splitIdx + 1,
    contextLength,
  };
}

function clipMiddle(text, maxChars) {
  if (!text || text.length <= maxChars) return text || '';
  const half = Math.max(120, Math.floor((maxChars - 32) / 2));
  return `${text.slice(0, half)}\n...[omitted ${text.length - half * 2} chars]...\n${text.slice(-half)}`;
}

export function serializeMessagesForCompaction(messages, maxTotalChars = MAX_SUMMARY_INPUT_CHARS) {
  if (!Array.isArray(messages) || !messages.length) return '';
  const blocks = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m) continue;
    const roleTag = m.role === 'user' ? '[USER]' : '[ASSISTANT]';
    const parts = [];
    if (Array.isArray(m.images) && m.images.length) {
      m.images.forEach((img, idx) => {
        const label = (img && (img.name || img.label)) ? img.name || img.label : `image ${idx + 1}`;
        parts.push(`[Attached image: ${label}]`);
      });
    }
    const body = typeof m.content === 'string' ? m.content.trim() : '';
    if (body) {
      parts.push(clipMiddle(body, MAX_SINGLE_MSG_SUMMARY_CHARS));
    }
    if (!parts.length) continue;
    blocks.push(`${roleTag}\n${parts.join('\n')}`);
  }

  let transcript = blocks.join('\n\n---\n\n');
  if (transcript.length > maxTotalChars) {
    transcript = clipMiddle(transcript, maxTotalChars);
  }
  return transcript;
}

export function reconcileCompactionAfterTruncation(conv) {
  if (!conv || !conv.compaction) return false;
  if (findCompactionWatermarkIndex(conv) === -1) {
    conv.compaction = null;
    return true;
  }
  return false;
}

export async function requestContextCompaction({ model, prevSummary, messages, lang, token, signal, contextLength }) {
  const maxChars = Math.min(
    MAX_SUMMARY_INPUT_CHARS,
    Math.floor((contextLength || DEFAULT_CONTEXT_LENGTH) * 2.4)
  );
  const transcript = serializeMessagesForCompaction(messages, maxChars);
  if (!transcript) {
    throw new Error('No serializable content for context compaction');
  }

  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['X-Access-Token'] = token;

  const res = await fetch('/api/compact', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      prevSummary: prevSummary || '',
      transcript,
      lang: lang || 'en',
    }),
    signal,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Compaction request failed (HTTP ${res.status}): ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const summary = data && typeof data.summary === 'string' ? data.summary.trim() : '';
  if (!summary) {
    throw new Error('Compaction response contained an empty summary');
  }
  return {
    summary,
    model: (data && data.model) || model,
    usage: (data && data.usage) || null,
  };
}
