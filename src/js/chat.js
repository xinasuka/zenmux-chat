import { el, state, isConvBusy, uid, esc, hasReasoning } from './state.js';
import { ZenMuxDB } from './db.js';
import { PluginRegistry } from './plugins.js';
import { MemoryStore } from './memory.js';
import {
  evaluateCompactionNeed,
  planCompactionSplit,
  sliceConversationForPayload,
  formatCompactionContextBlock,
  requestContextCompaction,
  estimateTextTokens,
} from './compaction.js';
import { renderMd } from './markdown.js';
import { appendBubble, createActivityTraceElement, updateActivityTraceElement, createArtifactsElement, createActionsToolbar, createImageCard, TitleExtractor, toast, updateSidebarFooter, registerThreadObjectUrl } from './ui.js';
import { t } from './i18n.js';

const NETWORK_ERR_RE = /failed to fetch|load failed|networkerror|network error|err_incomplete_chunked_encoding|err_http2_protocol_error/i;

export function formatStreamError(err, hasPartial = false) {
  const raw = (err && err.message) ? String(err.message) : String(err || '');
  if (NETWORK_ERR_RE.test(raw)) {
    return hasPartial ? t('errors.streamInterruptedSaved') : t('errors.networkInterrupted');
  }
  return raw;
}

export function explainError(raw, status) {
  let outer = {}, inner = {};
  try { outer = JSON.parse(raw) || {}; } catch (e) { }
  try { inner = (JSON.parse(outer.detail || '{}') || {}).error || {}; } catch (e) { }
  const upMsg = inner.message || '';
  const type = inner.type || '';

  if (status === 402 || type === 'reject_no_credit') {
    return t('errors.noCredit');
  }
  if (status === 429 || type === 'rate_limit') {
    return t('errors.rateLimit');
  }
  if (status === 401) return t('errors.unauthorized');
  if (status === 400) return t('errors.rejected', { message: upMsg || t('errors.unsupportedFormat') });
  if (status === 504 || (typeof raw === 'string' && (raw.includes('CLOUD_FUNCTION_INVOCATION_TIMEOUT') || raw.includes('504')))) {
    return t('errors.imageTimeout');
  }
  if (status === 502) {
    if (outer.error) return t('errors.gateway502', { error: outer.error });
    return t('errors.edgeFail');
  }
  if (status === 500 && /ZENMUX_API_KEY/.test(raw)) {
    return t('errors.missingApiKey');
  }
  if (typeof raw === 'string' && (raw.includes('<html') || raw.includes('<!doctype html'))) {
    return t('errors.serviceUnavailable', { status: status || 500 });
  }
}

export function getToolCallFingerprint(name, args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return name + '::' + JSON.stringify(args || '');
  }
  const sorted = Object.keys(args).sort().reduce((acc, k) => {
    acc[k] = args[k];
    return acc;
  }, {});
  return name + '::' + JSON.stringify(sorted);
}

export function compileTemporalAnchor(now = new Date()) {
  try {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, '0');
    const day = String(now.getDate()).padStart(2, '0');
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');

    const weekdaysEn = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const weekdaysZh = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    const dayIdx = now.getDay();
    const weekday = `${weekdaysEn[dayIdx]} / ${weekdaysZh[dayIdx]}`;

    const offsetMin = -now.getTimezoneOffset();
    const sign = offsetMin >= 0 ? '+' : '-';
    const absMin = Math.abs(offsetMin);
    const offsetHrs = Math.floor(absMin / 60);
    const offsetRemMin = absMin % 60;
    const gmtOffset = `UTC${sign}${offsetHrs}${offsetRemMin ? ':' + String(offsetRemMin).padStart(2, '0') : ''}`;

    return `[Current Time Context: ${year}-${month}-${day} ${hours}:${minutes} (${weekday}), Timezone: ${timeZone} (${gmtOffset})]`;
  } catch (e) {
    return `[Current Time Context: ${now.toISOString()}]`;
  }
}

export function pump(res, onChunk) {
  const reader = res.body.getReader();
  const dec = new TextDecoder('utf-8');
  let buf = '';
  let lastUsage = null;
  const accumulatedToolCalls = [];

  return reader.read().then(function step(part) {
    if (part.done) {
      onChunk('', '', true, lastUsage, accumulatedToolCalls.length ? accumulatedToolCalls : null);
      return {
        toolCalls: accumulatedToolCalls.length ? accumulatedToolCalls : null,
        usage: lastUsage
      };
    }
    buf += dec.decode(part.value, { stream: true });

    const lines = buf.split('\n');
    buf = lines.pop();

    let c = '';
    let r = '';
    let hasToolDelta = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.indexOf('data:') !== 0) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try {
        const j = JSON.parse(data);
        if (j.usage) {
          lastUsage = {
            prompt_tokens: j.usage.prompt_tokens || 0,
            completion_tokens: j.usage.completion_tokens || 0,
            total_tokens: j.usage.total_tokens || 0
          };
        }
        const ch = j.choices && j.choices[0];
        if (!ch) continue;
        const d = ch.delta || {};
        if (d.reasoning) r += d.reasoning;
        if (d.reasoning_content) r += d.reasoning_content;
        if (d.content) c += d.content;

        if (Array.isArray(d.tool_calls) && d.tool_calls.length > 0) {
          hasToolDelta = true;
          d.tool_calls.forEach((tc) => {
            const idx = tc.index !== undefined ? tc.index : accumulatedToolCalls.length;
            if (!accumulatedToolCalls[idx]) {
              accumulatedToolCalls[idx] = {
                id: tc.id || '',
                type: tc.type || 'function',
                function: {
                  name: (tc.function && tc.function.name) || '',
                  arguments: (tc.function && tc.function.arguments) || ''
                }
              };
            } else {
              if (tc.id) accumulatedToolCalls[idx].id = tc.id;
              if (tc.type) accumulatedToolCalls[idx].type = tc.type;
              if (tc.function) {
                if (tc.function.name) accumulatedToolCalls[idx].function.name += tc.function.name;
                if (tc.function.arguments) accumulatedToolCalls[idx].function.arguments += tc.function.arguments;
              }
            }
          });
        }
      } catch (e) { }
    }
    if (c || r || hasToolDelta) onChunk(c, r, false, lastUsage, accumulatedToolCalls.length ? accumulatedToolCalls : null);
    return reader.read().then(step);
  });
}

function isSessionVisible(session) {
  return Boolean(session && !session.deleted && state.currentId === session.convId);
}

function isBodyConnected(node) {
  return Boolean(node && node.isConnected !== false);
}

function splitStreamingMarkdownBlocks(src) {
  const normalized = String(src || '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const stableBlocks = [];
  let current = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      current.push(line);
      continue;
    }
    if (!inFence && line.trim() === '' && current.length > 0) {
      stableBlocks.push(current.join('\n'));
      current = [];
      continue;
    }
    current.push(line);
  }
  const activeTail = current.join('\n');
  return { stableBlocks, activeTail };
}

function createInlineRetryButton(onClick) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn-retry-inline';
  btn.textContent = t('chat.retryBtn') || 'Retry';
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (typeof onClick === 'function') onClick();
  });
  return btn;
}

function scrollThreadIfFollowing(session) {
  if (!isSessionVisible(session) || !el.thread) return;
  if (state.userScrolledUp) {
    if (el.scrollToBottomBtn) {
      el.scrollToBottomBtn.classList.add('is-visible', 'has-new');
    }
    return;
  }
  el.thread.scrollTop = el.thread.scrollHeight;
}

function renderStreamingMarkdownInto(textNode, session, isFinal) {
  if (!textNode) return;
  const textKey = `${isFinal ? '1' : '0'}:${session.acc}`;
  if (session.lastRenderedTextKey === textKey) return;
  session.lastRenderedTextKey = textKey;

  if (isFinal) {
    textNode._streamStableWrap = null;
    textNode._streamActiveWrap = null;
    textNode._streamStableTexts = [];
    textNode.innerHTML = renderMd(session.acc);
    return;
  }

  const { stableBlocks, activeTail } = splitStreamingMarkdownBlocks(session.acc);
  if (!textNode._streamStableWrap || textNode._streamStableWrap.parentNode !== textNode) {
    textNode.replaceChildren();
    const stableWrap = document.createElement('div');
    stableWrap.className = 'md-stream-stable';
    const activeWrap = document.createElement('div');
    activeWrap.className = 'md-stream-active';
    textNode.appendChild(stableWrap);
    textNode.appendChild(activeWrap);
    textNode._streamStableWrap = stableWrap;
    textNode._streamActiveWrap = activeWrap;
    textNode._streamStableTexts = [];
  }

  const stableWrap = textNode._streamStableWrap;
  const activeWrap = textNode._streamActiveWrap;
  const prevTexts = textNode._streamStableTexts || [];

  let commonLen = 0;
  while (commonLen < prevTexts.length && commonLen < stableBlocks.length && prevTexts[commonLen] === stableBlocks[commonLen]) {
    commonLen++;
  }
  if (commonLen < prevTexts.length) {
    while (stableWrap.children.length > commonLen) {
      stableWrap.removeChild(stableWrap.children[stableWrap.children.length - 1]);
    }
    prevTexts.length = commonLen;
  }

  for (let i = prevTexts.length; i < stableBlocks.length; i++) {
    const blockEl = document.createElement('div');
    blockEl.className = 'md-stream-block';
    blockEl.innerHTML = renderMd(stableBlocks[i]);
    stableWrap.appendChild(blockEl);
    prevTexts.push(stableBlocks[i]);
  }
  textNode._streamStableTexts = prevTexts;
  activeWrap.innerHTML = (activeTail ? renderMd(activeTail) : '') + '<span class="caret"></span>';
}

export function renderSessionBody(session, isFinal = false) {
  const col = session && session.mountedBodyEl;
  if (!session || !isSessionVisible(session) || !isBodyConnected(col)) return;

  // Persistent in-place DOM patching (never wipes col.innerHTML during streaming,
  // eliminating outer header flicker and preserving click responsiveness on <summary>).
  const hasTraceContent = (Array.isArray(session.trace) && session.trace.length > 0)
    || (typeof session.reasonAcc === 'string' && session.reasonAcc.trim().length > 0);
  const hasRunningTool = Array.isArray(session.trace) && session.trace.some((s) => s && s.kind === 'tool' && s.status === 'running');
  const isActivelyTracing = !isFinal && (!session.acc || hasRunningTool);
  const liveEnd = (!isActivelyTracing && session.firstContentAt) ? session.firstContentAt : Date.now();
  const displayMs = session.thinkingMs || (session.thinkStartAt ? Math.max(100, liveEnd - session.thinkStartAt) : 0);

  if (hasTraceContent) {
    if (!session.mountedTraceEl || session.mountedTraceEl.parentNode !== col) {
      const traceEl = createActivityTraceElement({
        trace: session.trace,
        reasoning: session.reasonAcc,
        thinkingMs: displayMs,
        isLive: isActivelyTracing,
        isOpen: !!session.traceExpanded,
        expandedThoughts: session.expandedThoughts,
        onToggle: (open) => {
          session.traceExpanded = open;
        },
      });
      if (traceEl) {
        if (session.mountedTextEl && session.mountedTextEl.parentNode === col && typeof col.insertBefore === 'function') {
          col.insertBefore(traceEl, session.mountedTextEl);
        } else {
          col.appendChild(traceEl);
        }
        session.mountedTraceEl = traceEl;
      }
    } else {
      updateActivityTraceElement(session.mountedTraceEl, {
        trace: session.trace,
        reasoning: session.reasonAcc,
        thinkingMs: displayMs,
        isLive: isActivelyTracing,
        expandedThoughts: session.expandedThoughts,
      });
    }
  }

  if (session.acc || !isFinal) {
    if (!session.mountedTextEl || session.mountedTextEl.parentNode !== col) {
      const textNode = document.createElement('div');
      textNode.className = 'msg-text';
      col.appendChild(textNode);
      session.mountedTextEl = textNode;
      session.lastRenderedTextKey = '';
    }
    renderStreamingMarkdownInto(session.mountedTextEl, session, isFinal);
  } else if (session.mountedTextEl && session.mountedTextEl.parentNode === col) {
    if (typeof col.removeChild === 'function') {
      col.removeChild(session.mountedTextEl);
    }
    session.mountedTextEl = null;
    session.lastRenderedTextKey = '';
  }

  if (Array.isArray(session.activeArtifacts) && session.activeArtifacts.length > 0) {
    const artKey = session.activeArtifacts.map((a) => a.id).join(',');
    if (!session.mountedArtifactsEl || session.mountedArtifactsEl.parentNode !== col || session.lastRenderedArtifactsKey !== artKey) {
      const nextArtEl = createArtifactsElement(session.activeArtifacts);
      if (nextArtEl) {
        if (session.mountedArtifactsEl && session.mountedArtifactsEl.parentNode === col && typeof col.replaceChild === 'function') {
          col.replaceChild(nextArtEl, session.mountedArtifactsEl);
        } else {
          col.appendChild(nextArtEl);
        }
        session.mountedArtifactsEl = nextArtEl;
        session.lastRenderedArtifactsKey = artKey;
      }
    }
  }
}

function scheduleSessionRender(session, isFinal = false) {
  if (!session || !isSessionVisible(session) || !isBodyConnected(session.mountedBodyEl)) return;

  const toBottom = () => { if (el.thread) el.thread.scrollTop = el.thread.scrollHeight; };
  const nearBottom = () => el.thread ? (el.thread.scrollHeight - el.thread.scrollTop - el.thread.clientHeight < 120) : true;

  if (isFinal) {
    if (session.rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(session.rafId);
    }
    session.rafId = null;
    const stick = nearBottom();
    renderSessionBody(session, true);
    if (stick) toBottom();
    return;
  }

  if (typeof requestAnimationFrame !== 'function') {
    const stick = nearBottom();
    renderSessionBody(session, false);
    if (stick) toBottom();
    return;
  }

  if (session.rafId !== null) return;
  session.rafId = requestAnimationFrame(() => {
    session.rafId = null;
    if (!isSessionVisible(session) || !isBodyConnected(session.mountedBodyEl)) return;
    const stick = nearBottom();
    renderSessionBody(session, false);
    if (stick) toBottom();
  });
}

export function detachSessionDom(convId) {
  const session = convId ? state.activeSessions.get(convId) : null;
  if (!session) return;
  if (session.rafId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(session.rafId);
  }
  session.rafId = null;
  session.mountedBodyEl = null;
  session.mountedTraceEl = null;
  session.mountedTextEl = null;
  session.lastRenderedTextKey = '';
  session.mountedArtifactsEl = null;
  session.lastRenderedArtifactsKey = '';
  session.mountedSkeletonEl = null;
}

export function mountActiveSession(convId) {
  const session = convId ? state.activeSessions.get(convId) : null;
  if (!session || session.deleted || state.currentId !== convId) return false;

  const col = appendBubble('assistant', null, session.conversation.messages.length);
  if (!col) return false;
  session.mountedBodyEl = col;

  if (session.kind === 'chat') {
    renderSessionBody(session, false);
  } else if (session.kind === 'image') {
    const skeletonCard = createImageCard({ loading: true });
    if (session.imageElapsed > 0) {
      const tipEl = skeletonCard.querySelector('.img-card-skeleton-text') || skeletonCard.querySelector('.image-card-tip');
      if (tipEl) {
        tipEl.textContent = t('chat.imageRenderingProgress', { elapsed: session.imageElapsed });
      }
    }
    col.appendChild(skeletonCard);
    session.mountedSkeletonEl = skeletonCard;
  }

  if (el.thread) el.thread.scrollTop = el.thread.scrollHeight;
  return true;
}

export function abortSession(convId, { markDeleted = false } = {}) {
  const session = convId ? state.activeSessions.get(convId) : null;
  if (!session) return false;
  if (markDeleted) {
    session.deleted = true;
    detachSessionDom(convId);
    state.activeSessions.delete(convId);
  }
  try {
    session.controller.abort();
  } catch (_) {}
  return true;
}

export function abortAllSessions() {
  for (const id of Array.from(state.activeSessions.keys())) {
    abortSession(id);
  }
}

export function flushActiveSessionsToDB() {
  const promises = [];
  for (const session of state.activeSessions.values()) {
    if (session.deleted || session.kind !== 'chat') continue;
    if (!session.acc && !session.reasonAcc) continue;

    const usage = session.capturedUsage
      ? (session.basePromptTokens > 0
          ? { ...session.capturedUsage, base_prompt_tokens: session.basePromptTokens }
          : session.capturedUsage)
      : undefined;

    const elapsedMs = session.thinkingMs || (session.thinkStartAt ? Math.max(100, Date.now() - session.thinkStartAt) : 0);
    const draftMsg = {
      id: session.draftMsgId,
      role: 'assistant',
      content: session.acc,
      reasoning: session.reasonAcc || undefined,
      trace: (session.trace && session.trace.length) ? session.trace.slice() : undefined,
      thinkingMs: elapsedMs || undefined,
      sources: (session.activeSources && session.activeSources.length) ? session.activeSources.slice() : undefined,
      artifacts: (session.activeArtifacts && session.activeArtifacts.length) ? session.activeArtifacts.slice() : undefined,
      usage,
      model: session.config.model || undefined,
      partial: true,
      createdAt: session.startedAt,
    };
    const snapshotConv = {
      ...session.conversation,
      messages: session.conversation.messages.concat([draftMsg]),
      updatedAt: Date.now(),
    };
    promises.push(ZenMuxDB.putConversation(snapshotConv).catch(() => {}));
  }
  return Promise.all(promises);
}

export async function executeAssistantStream(userMsg, options = {}) {
  const c = options.conversation || state.currentConv;
  if (!c || isConvBusy(c.id)) return;

  const config = {
    model: state.model,
    meta: state.modelMeta[state.model],
    effort: state.effort,
    searchDepth: state.searchDepth,
    instructions: state.instructions,
    instructionsEnabled: state.instructionsEnabled,
    memoryEnabled: state.memoryEnabled,
    lang: state.lang,
    token: state.token,
  };

  const session = {
    convId: c.id,
    conversation: c,
    kind: 'chat',
    controller: new AbortController(),
    draftMsgId: uid(),
    deleted: false,
    startedAt: Date.now(),
    config,
    acc: '',
    reasonAcc: '',
    trace: [],
    traceExpanded: false,
    expandedThoughts: new Set(),
    thinkStartAt: null,
    firstContentAt: null,
    thinkingMs: 0,
    activeSources: [],
    activeArtifacts: [],
    sandboxInputsMounted: false,
    preparingToolStep: null,
    isSearching: false,
    searchStatusText: '',
    capturedUsage: null,
    basePromptTokens: null,
    imageElapsed: 0,
    mountedBodyEl: null,
    mountedTraceEl: null,
    mountedTextEl: null,
    lastRenderedTextKey: '',
    mountedArtifactsEl: null,
    lastRenderedArtifactsKey: '',
    mountedSkeletonEl: null,
    rafId: null,
  };

  state.activeSessions.set(c.id, session);
  state.unreadDoneIds.delete(c.id);

  if (state.currentId === c.id) {
    mountActiveSession(c.id);
  }
  if (typeof options.onUpdateConvList === 'function') options.onUpdateConvList();
  if (typeof options.onSyncSend === 'function') options.onSyncSend();

  const toBottomIfVisible = () => {
    scrollThreadIfFollowing(session);
  };

  const canReason = hasReasoning(config.meta || { id: config.model });

  function compileBaseSystemParts() {
    const parts = [];
    const temporalAnchor = compileTemporalAnchor();
    if (temporalAnchor) parts.push(temporalAnchor);
    if (config.instructions && config.instructions.trim() && config.instructionsEnabled) {
      parts.push(config.instructions.trim());
    }
    if (config.memoryEnabled !== false) {
      const memoryBlock = MemoryStore.compileSystemPrompt();
      if (memoryBlock) parts.push(memoryBlock);
    }
    return parts;
  }

  let activeSummaryText = '';
  let activeCompactedCount = 0;

  function buildPayload(msgs, allowTools) {
    const systemParts = compileBaseSystemParts();
    if (activeSummaryText) {
      const compactionBlock = formatCompactionContextBlock(activeSummaryText, activeCompactedCount);
      if (compactionBlock) systemParts.push(compactionBlock);
    }

    let finalMsgs = msgs;
    if (systemParts.length > 0) {
      const systemInstruction = {
        role: 'system',
        content: systemParts.join('\n\n')
      };
      if (!finalMsgs.length || finalMsgs[0].role !== 'system') {
        finalMsgs = [systemInstruction, ...finalMsgs];
      } else {
        finalMsgs = [systemInstruction, ...finalMsgs.slice(1)];
      }
    }

    const p = { model: config.model, messages: finalMsgs };
    if (canReason && config.effort) {
      if (config.effort === 'off') p.reasoning = { enabled: false };
      else p.reasoning_effort = config.effort;
    }
    if (allowTools) {
      const activePlugins = PluginRegistry.getActivePlugins();
      const tools = activePlugins.map((pl) => pl.toolSchema);
      if (config.memoryEnabled) {
        tools.push(MemoryStore.getToolSchema());
      }
      if (tools.length) {
        p.tools = tools;
      }
    }
    return p;
  }

  const ensureThinkClock = () => {
    if (!session.thinkStartAt) session.thinkStartAt = Date.now();
  };
  const freezeThinkingClock = () => {
    if (session.thinkStartAt && !session.thinkingMs) {
      const endAt = session.firstContentAt || Date.now();
      session.thinkingMs = Math.max(100, endAt - session.thinkStartAt);
    }
  };
  const appendThoughtDelta = (text) => {
    if (!text) return;
    ensureThinkClock();
    const last = session.trace[session.trace.length - 1];
    if (last && last.kind === 'thought') {
      last.text += text;
    } else {
      session.trace.push({ kind: 'thought', text });
    }
  };
  const pushToolStep = (step) => {
    ensureThinkClock();
    const entry = { kind: 'tool', ...step };
    session.trace.push(entry);
    return entry;
  };
  const clearPreparingToolStep = () => {
    if (!session.preparingToolStep) return;
    const idx = session.trace.indexOf(session.preparingToolStep);
    if (idx >= 0) session.trace.splice(idx, 1);
    session.preparingToolStep = null;
  };

  async function runStream(payload) {
    let attempt = 0;
    while (true) {
      let hasReceivedAnyChunk = false;
      try {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Access-Token': config.token },
          body: JSON.stringify(payload),
          signal: session.controller.signal,
        });
        if (!res.ok) {
          const errTxt = await res.text();
          throw new Error(explainError(errTxt, res.status));
        }
        if (!res.body) throw new Error(t('errors.noStreamBody'));

        return await pump(res, (cDelta, rDelta, done, lastUsage, toolCalls) => {
          if (session.deleted) return;
          if (cDelta || rDelta || (toolCalls && toolCalls.length)) {
            hasReceivedAnyChunk = true;
          }
          if (rDelta) {
            session.reasonAcc += rDelta;
            appendThoughtDelta(rDelta);
          }
          if (cDelta) {
            if (!session.firstContentAt) session.firstContentAt = Date.now();
            session.acc += cDelta;
          }
          if (!done && toolCalls && toolCalls.length && toolCalls[0] && toolCalls[0].function && toolCalls[0].function.name) {
            const fnName = toolCalls[0].function.name;
            const pluginObj = PluginRegistry.getByToolName(fnName);
            const pLabel = pluginObj ? (PluginRegistry.getPluginName(pluginObj) || fnName) : fnName;
            const activeLabel = fnName === 'code_sandbox'
              ? (config.lang === 'en' ? 'Writing script…' : '正在编写脚本…')
              : (config.lang === 'en' ? `Preparing ${pLabel}…` : `正在准备 ${pLabel}…`);
            ensureThinkClock();
            if (!session.preparingToolStep) {
              session.preparingToolStep = pushToolStep({
                iconKey: fnName === 'code_sandbox' ? 'sandbox' : 'tool',
                activeLabel,
                doneLabel: activeLabel,
                query: '',
                status: 'running',
                meta: '',
                _preparing: true,
              });
            } else {
              session.preparingToolStep.activeLabel = activeLabel;
              session.preparingToolStep.doneLabel = activeLabel;
              session.preparingToolStep.query = '';
            }
          }
          if (lastUsage) session.capturedUsage = lastUsage;
          scheduleSessionRender(session, done);
        });
      } catch (err) {
        const isRetryable = attempt === 0
          && !hasReceivedAnyChunk
          && !session.deleted
          && (!err || err.name !== 'AbortError')
          && NETWORK_ERR_RE.test((err && err.message) ? String(err.message) : String(err || ''));
        if (isRetryable) {
          attempt++;
          clearPreparingToolStep();
          await new Promise((r) => setTimeout(r, 400));
          if (session.deleted) return null;
          continue;
        }
        throw err;
      }
    }
  }

  let currentHistory = [];

  try {
    const preSystemTokens = estimateTextTokens(compileBaseSystemParts().join('\n\n'));
    const evalResult = evaluateCompactionNeed(c, config.meta, preSystemTokens);
    if (evalResult.shouldCompact) {
      const plan = planCompactionSplit(c, evalResult.contextLength);
      if (plan) {
        const compactStep = pushToolStep({
          iconKey: 'compact',
          activeLabel: t('chat.compactingStatus', { pct: Math.min(99, Math.round(evalResult.ratio * 100)) }),
          doneLabel: t('chat.compactingStepDone'),
          query: '',
          status: 'running',
          meta: '',
        });
        session.isSearching = true;
        scheduleSessionRender(session, false);
        toBottomIfVisible();

        try {
          const compactRes = await requestContextCompaction({
            model: config.model,
            prevSummary: plan.prevSummaryText,
            messages: plan.messagesToCompact,
            lang: config.lang,
            token: config.token,
            signal: session.controller.signal,
            contextLength: evalResult.contextLength,
          });
          if (session.deleted) return;
          if (compactRes && compactRes.summary) {
            c.compaction = {
              summarizedUpToId: plan.watermarkMsgId,
              summarizedCount: plan.totalCompactedCount,
              summaryText: compactRes.summary,
              promptTokensBefore: Math.round(evalResult.effectiveTokens),
              contextLength: evalResult.contextLength,
              compactionCount: ((c.compaction && c.compaction.compactionCount) || 0) + 1,
              model: compactRes.model || config.model,
              updatedAt: Date.now(),
            };
            compactStep.status = 'done';
            compactStep.meta = t('chat.compactingStepMeta', { count: plan.totalCompactedCount });
            await ZenMuxDB.putConversation(c);
            if (isSessionVisible(session) && typeof options.onCompactionUpdated === 'function') {
              options.onCompactionUpdated(c);
            }
          }
        } catch (compactErr) {
          if (compactErr && compactErr.name === 'AbortError') throw compactErr;
          const idx = session.trace.indexOf(compactStep);
          if (idx >= 0) session.trace.splice(idx, 1);
          console.warn('[Compaction] Failed, continuing with existing context:', compactErr);
          toast(t('chat.compactionSkipped'), 'info');
        } finally {
          session.isSearching = false;
          session.searchStatusText = '';
        }
      }
    }

    if (session.deleted) return;
    const slicedCtx = sliceConversationForPayload(c);
    activeSummaryText = slicedCtx.summaryText;
    activeCompactedCount = slicedCtx.compactedCount;

    currentHistory = slicedCtx.messages.map((m) => {
      if (m.role === 'user' && m.images && m.images.length) {
        const parts = [];
        if (m.content && m.content.trim()) {
          parts.push({ type: 'text', text: m.content });
        } else {
          parts.push({ type: 'text', text: config.lang === 'en' ? 'Please analyze the uploaded content.' : '请分析上述内容' });
        }
        m.images.forEach((img) => {
          parts.push({
            type: 'image_url',
            image_url: { url: img.dataUrl, detail: 'auto' }
          });
        });
        return { role: 'user', content: parts };
      }
      return { role: m.role, content: m.content || '' };
    });

    let lastCallSignature = '';
    let duplicateCallCount = 0;
    let isTerminatedEarly = false;

    while (true) {
      if (session.deleted) return;
      const payload = buildPayload(currentHistory, true);
      const streamResult = await runStream(payload);
      if (session.deleted) return;
      clearPreparingToolStep();
      if (session.basePromptTokens === null && streamResult && streamResult.usage && streamResult.usage.prompt_tokens > 0) {
        session.basePromptTokens = streamResult.usage.prompt_tokens;
      }

      const toolCalls = streamResult && streamResult.toolCalls;
      const activeCall = (toolCalls && toolCalls.length) ? toolCalls[0] : null;

      if (!activeCall || !activeCall.function) {
        break;
      }

      const fnName = activeCall.function.name;
      let fnArgs = {};
      try {
        fnArgs = JSON.parse(activeCall.function.arguments || '{}');
      } catch (e) {
        fnArgs = {};
      }

      const currentSignature = getToolCallFingerprint(fnName, fnArgs);
      if (currentSignature === lastCallSignature) {
        duplicateCallCount++;
        if (duplicateCallCount >= 3) {
          toast(config.lang === 'en' ? `Repetitive tool calls detected for [${fnName}], terminating to generate final response.` : `检测到工具【${fnName}】连续重复尝试超过上限，已自动终止并综合生成回答`, 'info');
          isTerminatedEarly = true;
          break;
        }
      } else {
        duplicateCallCount = 0;
        lastCallSignature = currentSignature;
      }

      if (session.acc && session.acc.trim()) {
        const intermediate = session.acc.trim();
        session.reasonAcc = (session.reasonAcc ? session.reasonAcc + '\n\n' : '') + intermediate;
        appendThoughtDelta(intermediate);
        session.acc = '';
        session.firstContentAt = null;
      }

      const toolCallId = activeCall.id || ('call_' + uid());
      let toolResultContent = '';

      const plugin = PluginRegistry.getByToolName(fnName);
      if (plugin) {
        const pName = PluginRegistry.getPluginName(plugin);
        const stepMeta = PluginRegistry.describeToolStep(plugin, fnName, fnArgs, config.lang);
        const cacheKey = PluginRegistry.buildCacheKey(plugin, fnName, fnArgs, config.searchDepth);
        let pluginResult = null;
        let fromCache = false;
        let failed = false;

        if (cacheKey) {
          const cachedEntry = await ZenMuxDB.getToolCache(cacheKey);
          if (cachedEntry && cachedEntry.result) {
            pluginResult = cachedEntry.result;
            fromCache = true;
          }
        }
        if (session.deleted) return;

        const toolStep = pushToolStep({
          ...stepMeta,
          tool: fnName,
          status: fromCache ? 'done' : 'running',
          cached: fromCache,
          meta: '',
        });

        if (!fromCache) {
          session.isSearching = true;
          scheduleSessionRender(session, false);
          toBottomIfVisible();

          let succeeded = false;
          try {
            pluginResult = await plugin.execute(fnArgs, config.token, {
              searchDepth: config.searchDepth,
              convId: c.id,
              signal: session.controller ? session.controller.signal : undefined,
              pendingSandboxInputs: !session.sandboxInputsMounted ? (options.sandboxInputFiles || []) : [],
              markSandboxInputsMounted: () => { session.sandboxInputsMounted = true; },
            });
            succeeded = true;
          } catch (err) {
            failed = true;
            console.warn('[Plugin Error]', fnName, err);
            if (!plugin.silentErrorToast) {
              toast(config.lang === 'en' ? `Plugin [${pName}] notice: ${err.message || 'Execution failed'}` : `插件【${pName}】提示: ${err.message || '调用失败'}`, 'info');
            }
            pluginResult = { error: err.message };
          }
          if (session.deleted) return;

          session.isSearching = false;

          if (succeeded && cacheKey && PluginRegistry.isResultCacheable(plugin, pluginResult)) {
            ZenMuxDB.putToolCache(cacheKey, fnName, pluginResult, plugin.cachePolicy.ttlMs).catch(() => {});
          }
        }

        toolStep.status = (failed || (pluginResult && pluginResult.error)) ? 'error' : 'done';
        toolStep.cached = fromCache;
        toolStep.meta = PluginRegistry.summarizeToolOutcome(plugin, fnName, pluginResult, {
          fromCache,
          failed,
          lang: config.lang,
        });
        scheduleSessionRender(session, false);

        if (typeof plugin.formatCoTMarker === 'function') {
          let cotMarker = plugin.formatCoTMarker(fnArgs, pluginResult);
          if (cotMarker && fromCache) {
            const tag = config.lang === 'en' ? ' *(cached)*' : ' *(命中缓存)*';
            cotMarker = cotMarker.replace(/(\s*)$/, `${tag}$1`);
          }
          if (cotMarker) session.reasonAcc += cotMarker;
        }

        if (typeof plugin.getSources === 'function') {
          const sources = plugin.getSources(pluginResult) || [];
          sources.forEach((s) => {
            if (s && s.url && !session.activeSources.some((existing) => existing.url === s.url)) {
              session.activeSources.push(s);
            }
          });
        }

        if (typeof plugin.getArtifacts === 'function') {
          const newArtifacts = plugin.getArtifacts(pluginResult) || [];
          let addedArt = false;
          newArtifacts.forEach((art) => {
            if (art && art.id && !session.activeArtifacts.some((existing) => existing.id === art.id)) {
              session.activeArtifacts.push(art);
              addedArt = true;
            }
          });
          if (addedArt) scheduleSessionRender(session, false);
        }

        toolResultContent = plugin.formatToolResult(pluginResult);
      } else {
        toolResultContent = `Unknown tool or plugin disabled: ${fnName}`;
      }

      const asstToolMsg = {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: toolCallId,
            type: 'function',
            function: {
              name: fnName,
              arguments: JSON.stringify(fnArgs)
            }
          }
        ]
      };
      const toolResultMsg = {
        role: 'tool',
        tool_call_id: toolCallId,
        content: toolResultContent
      };

      currentHistory = currentHistory.concat([asstToolMsg, toolResultMsg]);
      session.acc = '';
    }

    if (!session.acc && isTerminatedEarly) {
      const synthStep = pushToolStep({
        iconKey: 'brain',
        activeLabel: t('chat.synthesizingLive'),
        doneLabel: t('chat.synthesizingLive'),
        query: '',
        status: 'running',
        meta: '',
      });
      session.isSearching = true;
      scheduleSessionRender(session, false);
      toBottomIfVisible();

      const finalPayload = buildPayload(currentHistory, false);
      session.isSearching = false;
      await runStream(finalPayload);
      synthStep.status = 'done';
      if (session.deleted) return;
    }

    if (session.deleted) return;
    freezeThinkingClock();
    scheduleSessionRender(session, true);
    if (session.acc || session.reasonAcc || session.trace.length || session.activeArtifacts.length) {
      const finalUsage = session.capturedUsage
        ? (session.basePromptTokens > 0
            ? { ...session.capturedUsage, base_prompt_tokens: session.basePromptTokens }
            : session.capturedUsage)
        : undefined;
      const asstMsg = {
        id: session.draftMsgId,
        role: 'assistant',
        content: session.acc,
        reasoning: session.reasonAcc || undefined,
        trace: session.trace.length ? session.trace : undefined,
        thinkingMs: session.thinkingMs || undefined,
        sources: (session.activeSources && session.activeSources.length) ? session.activeSources : undefined,
        artifacts: (session.activeArtifacts && session.activeArtifacts.length) ? session.activeArtifacts : undefined,
        usage: finalUsage,
        model: config.model || undefined,
        createdAt: Date.now()
      };
      c.messages.push(asstMsg);
      c.updatedAt = Date.now();
      const finalIndex = c.messages.length - 1;

      await ZenMuxDB.putConversation(c);
      if (session.deleted) return;

      if (!c.customTitle && !c.titleGenerated) {
        const firstUserMsg = c.messages.find((m) => m.role === 'user');
        const userPrompt = firstUserMsg ? (firstUserMsg.displayContent || firstUserMsg.content || '') : '';
        if (userPrompt) {
          TitleExtractor.generateDynamicTitle({
            conversation: c,
            promptText: userPrompt,
            responseText: session.acc,
            modelsList: state.rawModelList,
            token: config.token,
            onUpdate: options.onUpdateConvList
          });
        }
      }

      if (isSessionVisible(session) && isBodyConnected(session.mountedBodyEl)) {
        const col = session.mountedBodyEl;
        const wrap = col.closest ? col.closest('.msg') : col.parentElement;
        if (wrap) wrap.setAttribute('data-msg-index', String(finalIndex));
        const actionsBar = createActionsToolbar(asstMsg, finalIndex, options.onRegenerate);
        col.appendChild(actionsBar);
        updateSidebarFooter();
        toBottomIfVisible();
      } else {
        state.unreadDoneIds.add(c.id);
      }
    }
  } catch (e) {
    if (session.deleted) return;
    if (e && e.name !== 'AbortError') {
      console.error('[ZenChat stream error]', e);
    }
    clearPreparingToolStep();
    if (Array.isArray(session.trace)) {
      session.trace.forEach((step) => {
        if (step && step.kind === 'tool' && step.status === 'running') {
          step.status = 'error';
        }
      });
    }
    session.isSearching = false;
    freezeThinkingClock();
    scheduleSessionRender(session, true);

    const hasPartial = Boolean(session.acc || session.reasonAcc || session.trace.length || session.activeArtifacts.length);
    const persistPartialMessage = async (markPartial) => {
      const partialUsage = session.capturedUsage
        ? (session.basePromptTokens > 0
            ? { ...session.capturedUsage, base_prompt_tokens: session.basePromptTokens }
            : session.capturedUsage)
        : undefined;
      const partialMsg = {
        id: session.draftMsgId,
        role: 'assistant',
        content: session.acc,
        reasoning: session.reasonAcc || undefined,
        trace: session.trace.length ? session.trace : undefined,
        thinkingMs: session.thinkingMs || undefined,
        sources: (session.activeSources && session.activeSources.length) ? session.activeSources : undefined,
        artifacts: (session.activeArtifacts && session.activeArtifacts.length) ? session.activeArtifacts : undefined,
        usage: partialUsage,
        model: config.model || undefined,
        partial: markPartial ? true : undefined,
        createdAt: Date.now()
      };
      c.messages.push(partialMsg);
      c.updatedAt = Date.now();
      const finalIndex = c.messages.length - 1;
      await ZenMuxDB.putConversation(c);
      if (!session.deleted && isSessionVisible(session) && isBodyConnected(session.mountedBodyEl)) {
        const col = session.mountedBodyEl;
        const wrap = col.closest ? col.closest('.msg') : col.parentElement;
        if (wrap) wrap.setAttribute('data-msg-index', String(finalIndex));
        const actionsBar = createActionsToolbar(partialMsg, finalIndex, options.onRegenerate);
        col.appendChild(actionsBar);
        if (markPartial && typeof options.onRegenerate === 'function') {
          col.appendChild(createInlineRetryButton(() => options.onRegenerate(finalIndex)));
        }
        updateSidebarFooter();
      }
    };

    if (e.name === 'AbortError') {
      if (hasPartial) {
        await persistPartialMessage(false);
      }
      return;
    }

    const errText = formatStreamError(e, hasPartial);
    if (hasPartial) {
      await persistPartialMessage(true);
    } else if (isSessionVisible(session) && isBodyConnected(session.mountedBodyEl)) {
      const col = session.mountedBodyEl;
      col.replaceChildren();
      const errDiv = document.createElement('div');
      errDiv.className = 'msg-text msg-error-text';
      errDiv.textContent = errText;
      col.appendChild(errDiv);
      if (typeof options.onRegenerate === 'function') {
        col.appendChild(createInlineRetryButton(() => options.onRegenerate(c.messages.length)));
      }
    }

    toast(isSessionVisible(session) ? errText : `[${c.title || 'Chat'}] ${errText}`, 'error');
  } finally {
    detachSessionDom(c.id);
    if (state.activeSessions.get(c.id) === session) {
      state.activeSessions.delete(c.id);
    }
    if (typeof options.onUpdateConvList === 'function') options.onUpdateConvList();
    if (typeof options.onSyncSend === 'function') options.onSyncSend();
    toBottomIfVisible();
  }
}

export async function executeImageGeneration(userMsg, options = {}) {
  const c = options.conversation || state.currentConv;
  if (!c || isConvBusy(c.id)) return;

  const config = {
    model: state.model,
    imageSize: state.imageSize || 'auto',
    imageQuality: state.imageQuality || 'auto',
    imageBackground: state.imageBackground || 'auto',
    token: state.token || '',
  };

  const session = {
    convId: c.id,
    conversation: c,
    kind: 'image',
    controller: new AbortController(),
    draftMsgId: uid(),
    deleted: false,
    startedAt: Date.now(),
    config,
    acc: '',
    reasonAcc: '',
    trace: [],
    traceExpanded: false,
    expandedThoughts: new Set(),
    thinkStartAt: null,
    firstContentAt: null,
    thinkingMs: 0,
    activeSources: [],
    activeArtifacts: [],
    sandboxInputsMounted: false,
    preparingToolStep: null,
    isSearching: false,
    searchStatusText: '',
    capturedUsage: null,
    basePromptTokens: null,
    imageElapsed: 0,
    mountedBodyEl: null,
    mountedTraceEl: null,
    mountedTextEl: null,
    lastRenderedTextKey: '',
    mountedArtifactsEl: null,
    lastRenderedArtifactsKey: '',
    mountedSkeletonEl: null,
    rafId: null,
  };

  state.activeSessions.set(c.id, session);
  state.unreadDoneIds.delete(c.id);

  if (state.currentId === c.id) {
    mountActiveSession(c.id);
  }
  if (typeof options.onUpdateConvList === 'function') options.onUpdateConvList();
  if (typeof options.onSyncSend === 'function') options.onSyncSend();

  const toBottomIfVisible = () => {
    scrollThreadIfFollowing(session);
  };

  const prompt = userMsg.content;
  const payload = {
    model: config.model,
    prompt: prompt,
    size: config.imageSize,
    quality: config.imageQuality,
    background: config.imageBackground,
    output_format: 'png',
    n: 1
  };

  try {
    const res = await fetch('/api/images', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'text/event-stream, application/json',
        'X-Access-Token': config.token
      },
      body: JSON.stringify(payload),
      signal: session.controller.signal
    });

    if (!res.ok) {
      const errText = await res.text();
      let msg = explainError(errText, res.status) || t('errors.imageGenFailed', { status: res.status, detail: errText });
      throw new Error(msg);
    }

    let data = null;
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('text/event-stream') && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const startTime = Date.now();

      while (true) {
        const { done, value } = await reader.read();
        if (done || session.deleted) break;
        buffer += decoder.decode(value, { stream: true });

        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() || '';

        for (const block of blocks) {
          if (!block.trim()) continue;
          if (block.startsWith(':')) {
            const elapsed = Math.max(1, Math.round((Date.now() - startTime) / 1000));
            session.imageElapsed = elapsed;
            if (isSessionVisible(session) && isBodyConnected(session.mountedSkeletonEl)) {
              const tipEl = session.mountedSkeletonEl.querySelector('.img-card-skeleton-text') || session.mountedSkeletonEl.querySelector('.image-card-tip');
              if (tipEl) {
                tipEl.textContent = t('chat.imageRenderingProgress', { elapsed });
              }
            }
            continue;
          }

          const eventMatch = block.match(/event:\s*([^\n]+)/);
          const dataMatch = block.match(/data:\s*([\s\S]+)/);
          const eventType = eventMatch ? eventMatch[1].trim() : 'message';
          const rawData = dataMatch ? dataMatch[1].trim() : '';

          if (eventType === 'result') {
            try {
              data = JSON.parse(rawData);
            } catch (_) {
              data = rawData;
            }
          } else if (eventType === 'error') {
            let parsedErr;
            try {
              parsedErr = JSON.parse(rawData);
            } catch (_) {
              parsedErr = { error: rawData };
            }
            const errDetail = parsedErr.error || parsedErr.message || t('errors.imageServiceError');
            const status = parsedErr.status || 500;
            const explained = explainError(errDetail, status) || t('errors.imageGenFailed', { status, detail: errDetail });
            throw new Error(explained);
          }
        }
      }
    } else {
      data = await res.json();
    }

    if (session.deleted) return;

    let item = data && data.data && data.data[0];
    if (!item && data && typeof data === 'object') {
      if (Array.isArray(data.predictions) && data.predictions[0]) {
        const p = data.predictions[0];
        item = typeof p === 'string' ? { b64_json: p } : { b64_json: p.bytesBase64Encoded || p.imageBytes || p.b64_json, url: p.url };
      } else if (Array.isArray(data.generatedImages || data.generated_images)) {
        const g = (data.generatedImages || data.generated_images)[0];
        item = g && g.image ? { b64_json: g.image.imageBytes || g.image.b64_json, url: g.image.url } : null;
      } else if (Array.isArray(data.candidates) && data.candidates[0]) {
        const parts = (data.candidates[0].content && data.candidates[0].content.parts) || [];
        for (const pt of parts) {
          if (pt.inlineData && pt.inlineData.data) {
            item = { b64_json: pt.inlineData.data };
            break;
          } else if (pt.inline_data && pt.inline_data.data) {
            item = { b64_json: pt.inline_data.data };
            break;
          }
        }
      }
    }

    const rawB64 = item && (item.b64_json || item.bytesBase64Encoded || item.imageBytes);
    const b64Data = rawB64 ? String(rawB64).replace(/^data:image\/[a-z]+;base64,/i, '').replace(/\s+/g, '') : '';
    if (!item || (!b64Data && !item.url)) {
      throw new Error((data && data.error) || t('errors.noValidImageData'));
    }

    let blob = null;
    let src = '';
    if (b64Data) {
      const binaryString = atob(b64Data);
      const len = binaryString.length;
      const bytes = new Uint8Array(len);
      for (let i = 0; i < len; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      blob = new Blob([bytes], { type: 'image/png' });
      src = registerThreadObjectUrl(URL.createObjectURL(blob));
    } else {
      src = item.url;
    }

    const imageId = 'img_' + uid();
    const revisedPrompt = item.revised_prompt || '';

    await ZenMuxDB.putImage(imageId, blob, {
      prompt,
      revisedPrompt,
      model: config.model,
      size: config.imageSize,
      quality: config.imageQuality,
      url: src && src.startsWith('http') ? src : '',
      createdAt: Date.now()
    }).catch(() => {});

    if (!blob && src && src.startsWith('http')) {
      const streamUrl = `/api/image-stream?url=${encodeURIComponent(src)}`;
      const tokenHeader = config.token ? { 'X-Access-Token': config.token } : {};
      fetch(streamUrl, { headers: tokenHeader })
        .then((r) => (r.ok ? r.blob() : null))
        .catch(() => fetch(src).then((r) => (r.ok ? r.blob() : null)).catch(() => null))
        .then((fetchedBlob) => {
          if (fetchedBlob) {
            ZenMuxDB.putImage(imageId, fetchedBlob, {
              prompt,
              revisedPrompt,
              model: config.model,
              size: config.imageSize,
              quality: config.imageQuality,
              url: src,
              createdAt: Date.now()
            }).catch(() => {});
          }
        })
        .catch(() => {});
    }

    if (session.deleted) return;

    const assistantMsg = {
      id: session.draftMsgId,
      role: 'assistant',
      type: 'image',
      imageId,
      url: src && src.startsWith('http') ? src : undefined,
      content: prompt,
      revisedPrompt,
      model: config.model,
      size: config.imageSize,
      quality: config.imageQuality,
      createdAt: Date.now()
    };
    c.messages.push(assistantMsg);
    c.updatedAt = Date.now();
    const finalIndex = c.messages.length - 1;

    await ZenMuxDB.putConversation(c);
    if (session.deleted) return;

    if (isSessionVisible(session) && isBodyConnected(session.mountedSkeletonEl)) {
      const card = createImageCard({
        src,
        blob,
        prompt,
        revisedPrompt,
        model: config.model,
        size: config.imageSize,
        quality: config.imageQuality
      }, options.onRegenerate);
      session.mountedSkeletonEl.replaceWith(card);
      const wrap = session.mountedBodyEl && (session.mountedBodyEl.closest ? session.mountedBodyEl.closest('.msg') : session.mountedBodyEl.parentElement);
      if (wrap) wrap.setAttribute('data-msg-index', String(finalIndex));
    } else {
      state.unreadDoneIds.add(c.id);
    }
  } catch (err) {
    if (session.deleted) return;
    if (err.name === 'AbortError') {
      if (isSessionVisible(session) && isBodyConnected(session.mountedSkeletonEl)) {
        session.mountedSkeletonEl.replaceChildren();
        const notice = document.createElement('div');
        notice.className = 'msg-text';
        notice.style.cssText = 'color:var(--fg-dim);padding:8px';
        notice.textContent = t('chat.imageCancelled');
        session.mountedSkeletonEl.appendChild(notice);
        if (typeof options.onRegenerate === 'function') {
          session.mountedSkeletonEl.appendChild(createInlineRetryButton(() => options.onRegenerate(c.messages.length)));
        }
      }
    } else {
      const errText = err.message || String(err);
      toast(isSessionVisible(session) ? errText : `[${c.title || 'Image'}] ${errText}`, 'error');
      if (isSessionVisible(session) && isBodyConnected(session.mountedSkeletonEl)) {
        session.mountedSkeletonEl.replaceChildren();
        const notice = document.createElement('div');
        notice.className = 'msg-text';
        notice.style.cssText = 'color:var(--danger);padding:8px';
        notice.textContent = t('chat.imageFailed', { message: errText });
        session.mountedSkeletonEl.appendChild(notice);
        if (typeof options.onRegenerate === 'function') {
          session.mountedSkeletonEl.appendChild(createInlineRetryButton(() => options.onRegenerate(c.messages.length)));
        }
      }
    }
  } finally {
    detachSessionDom(c.id);
    if (state.activeSessions.get(c.id) === session) {
      state.activeSessions.delete(c.id);
    }
    if (typeof options.onUpdateConvList === 'function') options.onUpdateConvList();
    if (typeof options.onSyncSend === 'function') options.onSyncSend();
    toBottomIfVisible();
  }
}

