// js/search.js
// Zero-dependency bilingual (Latin prefix + CJK bigram) hybrid inverted-index conversation search.

const BASE64_URI_RE = /data:[a-z0-9/+.-]+;base64,[A-Za-z0-9+/=]+/gi;
const LATIN_WORD_RE = /[a-z0-9_]+/g;
const CJK_RUN_RE = /[\u4e00-\u9fff\u3400-\u4dbf\u3040-\u30ff\uac00-\ud7af]+/g;
const MAX_PREFIX_LEN = 8;
const MAX_QUERY_BIGRAMS = 6;
const SINGLE_CHAR_SCAN_CAP = 50;
const DAY_MS = 86400000;

function cleanMessageText(m) {
  if (!m) return '';
  let text = typeof m.displayContent === 'string' && m.displayContent
    ? m.displayContent
    : (typeof m.content === 'string' ? m.content : '');
  if (text && text.indexOf(';base64,') !== -1) {
    text = text.replace(BASE64_URI_RE, ' ');
  }
  if (Array.isArray(m.files) && m.files.length) {
    const names = m.files.map((f) => (f && f.name ? String(f.name) : '')).filter(Boolean).join(' ');
    if (names) text = text ? `${text} ${names}` : names;
  }
  return text ? text.replace(/\s+/g, ' ').trim() : '';
}

function extractIndexTokens(lowerText) {
  const tokens = new Set();
  if (!lowerText) return tokens;

  LATIN_WORD_RE.lastIndex = 0;
  let match;
  while ((match = LATIN_WORD_RE.exec(lowerText)) !== null) {
    const word = match[0];
    if (word.length < 2) continue;
    const maxP = word.length < MAX_PREFIX_LEN ? word.length : MAX_PREFIX_LEN;
    for (let len = 2; len <= maxP; len++) {
      tokens.add(word.slice(0, len));
    }
    if (word.length > MAX_PREFIX_LEN) {
      tokens.add(word);
    }
  }

  CJK_RUN_RE.lastIndex = 0;
  while ((match = CJK_RUN_RE.exec(lowerText)) !== null) {
    const run = match[0];
    if (run.length < 2) continue;
    for (let i = 0; i <= run.length - 2; i++) {
      tokens.add(run.slice(i, i + 2));
    }
  }

  return tokens;
}

function parseQuery(raw) {
  const fullLower = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!fullLower) return { fullLower: '', terms: [], indexTokens: [] };

  const terms = fullLower.split(' ').filter(Boolean);
  const indexTokenSet = new Set();

  for (const term of terms) {
    LATIN_WORD_RE.lastIndex = 0;
    let m;
    while ((m = LATIN_WORD_RE.exec(term)) !== null) {
      const w = m[0];
      if (w.length >= 2) {
        indexTokenSet.add(w.length > MAX_PREFIX_LEN ? w.slice(0, MAX_PREFIX_LEN) : w);
      }
    }

    CJK_RUN_RE.lastIndex = 0;
    let bigramsAdded = 0;
    while ((m = CJK_RUN_RE.exec(term)) !== null && bigramsAdded < MAX_QUERY_BIGRAMS) {
      const run = m[0];
      for (let i = 0; i <= run.length - 2 && bigramsAdded < MAX_QUERY_BIGRAMS; i++) {
        indexTokenSet.add(run.slice(i, i + 2));
        bigramsAdded++;
      }
    }
  }

  return { fullLower, terms, indexTokens: Array.from(indexTokenSet) };
}

function countOccurrences(haystack, needle) {
  if (!haystack || !needle) return 0;
  let count = 0;
  let pos = 0;
  while (count < 5) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    count++;
    pos = idx + needle.length;
  }
  return count;
}

function buildSnippet(text, terms, focusOffset = 0, maxLen = 96) {
  if (!text) return '';
  const stripped = text
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[^\n]*\n?|```/g, ' '))
    .replace(/[#*_`~>|]+/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return '';
  if (stripped.length <= maxLen) return stripped;

  const lower = stripped.toLowerCase();
  let anchor = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx !== -1 && (anchor === -1 || idx < anchor)) {
      anchor = idx;
    }
  }
  if (anchor === -1) {
    anchor = Math.min(Math.max(0, focusOffset), Math.max(0, stripped.length - 1));
  }

  const lead = Math.floor(maxLen * 0.34);
  let start = Math.max(0, anchor - lead);
  let end = Math.min(stripped.length, start + maxLen);
  if (end - start < maxLen) {
    start = Math.max(0, end - maxLen);
  }

  // Snap lightly to spaces for cleaner Latin excerpts
  if (start > 0) {
    const nextSpace = stripped.indexOf(' ', start);
    if (nextSpace !== -1 && nextSpace - start < 14 && nextSpace < anchor) {
      start = nextSpace + 1;
    }
  }
  if (end < stripped.length) {
    const prevSpace = stripped.lastIndexOf(' ', end);
    if (prevSpace > anchor + 8 && end - prevSpace < 14) {
      end = prevSpace;
    }
  }

  const prefix = start > 0 ? '…' : '';
  const suffix = end < stripped.length ? '…' : '';
  return `${prefix}${stripped.slice(start, end).trim()}${suffix}`;
}

function getRevisionSignature(c) {
  const msgs = Array.isArray(c.messages) ? c.messages : [];
  const last = msgs.length ? msgs[msgs.length - 1] : null;
  const lastLen = last
    ? ((typeof last.displayContent === 'string' ? last.displayContent.length : 0) +
       (typeof last.content === 'string' ? last.content.length : 0))
    : 0;
  return `${c.updatedAt || c.createdAt || 0}:${c.title || ''}:${c.pinned ? 1 : 0}:${msgs.length}:${lastLen}`;
}

export class ConversationSearchIndex {
  constructor() {
    this.docs = new Map();
    this.postings = new Map();
  }

  clear() {
    this.docs.clear();
    this.postings.clear();
  }

  _removeDoc(id) {
    const doc = this.docs.get(id);
    if (!doc) return;
    for (const tok of doc.tokens) {
      const set = this.postings.get(tok);
      if (!set) continue;
      set.delete(id);
      if (set.size === 0) {
        this.postings.delete(tok);
      }
    }
    this.docs.delete(id);
  }

  _indexConv(c, signature) {
    const title = c.title || '';
    const titleLower = title.toLowerCase();
    const rawMsgs = Array.isArray(c.messages) ? c.messages : [];
    const messages = [];
    const tokenChunks = [titleLower];

    for (let i = 0; i < rawMsgs.length; i++) {
      const m = rawMsgs[i];
      if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
      const text = cleanMessageText(m);
      if (!text) continue;
      const lower = text.toLowerCase();
      messages.push({ idx: i, role: m.role, text, lower });
      tokenChunks.push(lower);
    }

    const tokens = extractIndexTokens(tokenChunks.join(' '));
    const doc = {
      id: c.id,
      signature,
      title,
      titleLower,
      updatedAt: c.updatedAt || c.createdAt || 0,
      pinned: Boolean(c.pinned),
      messages,
      tokens,
    };

    this.docs.set(c.id, doc);
    for (const tok of tokens) {
      let set = this.postings.get(tok);
      if (!set) {
        set = new Set();
        this.postings.set(tok, set);
      }
      set.add(c.id);
    }
  }

  sync(convs) {
    const list = Array.isArray(convs) ? convs : [];
    const liveIds = new Set();

    for (let i = 0; i < list.length; i++) {
      const c = list[i];
      if (!c || !c.id) continue;
      liveIds.add(c.id);
      const sig = getRevisionSignature(c);
      const existing = this.docs.get(c.id);
      if (existing && existing.signature === sig) continue;
      if (existing) this._removeDoc(c.id);
      this._indexConv(c, sig);
    }

    for (const id of this.docs.keys()) {
      if (!liveIds.has(id)) {
        this._removeDoc(id);
      }
    }
  }

  _scoreDoc(doc, fullLower, terms, now) {
    let titleHits = 0;
    const unmatchedTitleTerms = [];
    for (const term of terms) {
      if (doc.titleLower.indexOf(term) !== -1) {
        titleHits++;
      } else {
        unmatchedTitleTerms.push(term);
      }
    }

    let score = 0;
    if (doc.titleLower === fullLower) {
      score += 100;
    } else if (doc.titleLower.startsWith(fullLower)) {
      score += 80;
    } else if (titleHits === terms.length) {
      score += 60;
    } else if (titleHits > 0) {
      score += 20 * (titleHits / terms.length);
    }

    let bestMsgIdx = -1;
    let bestRole = null;
    let bestText = '';
    let bestOffset = 0;
    let foundAllInOneMsg = false;
    let bestMsgScore = -1;

    const coveredAcrossMsgs = new Set();
    let fallbackMsg = null;

    for (let i = 0; i < doc.messages.length; i++) {
      const m = doc.messages[i];
      const lower = m.lower;

      let msgTermHits = 0;
      let totalOcc = 0;
      let firstPos = -1;

      for (const term of terms) {
        const pos = lower.indexOf(term);
        if (pos !== -1) {
          msgTermHits++;
          coveredAcrossMsgs.add(term);
          if (firstPos === -1 || pos < firstPos) firstPos = pos;
          if (unmatchedTitleTerms.indexOf(term) !== -1 && !fallbackMsg) {
            fallbackMsg = { idx: m.idx, role: m.role, text: m.text, offset: pos };
          }
          totalOcc += countOccurrences(lower, term);
        }
      }

      if (msgTermHits === terms.length) {
        const mScore = 30 + Math.min(10, totalOcc * 2);
        if (!foundAllInOneMsg || mScore > bestMsgScore) {
          foundAllInOneMsg = true;
          bestMsgScore = mScore;
          bestMsgIdx = m.idx;
          bestRole = m.role;
          bestText = m.text;
          bestOffset = firstPos >= 0 ? firstPos : 0;
        }
      } else if (!foundAllInOneMsg && msgTermHits > 0 && !fallbackMsg) {
        fallbackMsg = { idx: m.idx, role: m.role, text: m.text, offset: firstPos >= 0 ? firstPos : 0 };
      }
    }

    // Verify every query term matched either the title or at least one message
    if (titleHits < terms.length) {
      for (const term of unmatchedTitleTerms) {
        if (!coveredAcrossMsgs.has(term)) return null;
      }
    }

    if (foundAllInOneMsg) {
      score += bestMsgScore;
    } else if (titleHits < terms.length) {
      score += 15;
      if (fallbackMsg) {
        bestMsgIdx = fallbackMsg.idx;
        bestRole = fallbackMsg.role;
        bestText = fallbackMsg.text;
        bestOffset = fallbackMsg.offset;
      }
    } else if (fallbackMsg && bestMsgIdx === -1) {
      // Title matched everything, keep body snippet if a message also contained query terms
      bestMsgIdx = fallbackMsg.idx;
      bestRole = fallbackMsg.role;
      bestText = fallbackMsg.text;
      bestOffset = fallbackMsg.offset;
    }

    const ageDays = Math.max(0, (now - doc.updatedAt) / DAY_MS);
    score += 10 / (1 + ageDays / 14);
    if (doc.pinned) score += 2;

    return {
      convId: doc.id,
      title: doc.title,
      updatedAt: doc.updatedAt,
      pinned: doc.pinned,
      score,
      matchedMsgIndex: bestMsgIdx,
      matchedRole: bestRole,
      matchedText: bestText,
      matchedOffset: bestOffset,
    };
  }

  search(rawQuery, { limit = 30, now = Date.now() } = {}) {
    const { fullLower, terms, indexTokens } = parseQuery(rawQuery);
    if (!terms.length) {
      return { results: [], totalMatches: 0, terms: [] };
    }

    const matches = [];

    if (indexTokens.length > 0) {
      const lists = [];
      for (const tok of indexTokens) {
        const set = this.postings.get(tok);
        if (!set || set.size === 0) {
          return { results: [], totalMatches: 0, terms };
        }
        lists.push(set);
      }
      lists.sort((a, b) => a.size - b.size);
      const smallest = lists[0];

      for (const id of smallest) {
        let inAll = true;
        for (let i = 1; i < lists.length; i++) {
          if (!lists[i].has(id)) {
            inAll = false;
            break;
          }
        }
        if (!inAll) continue;
        const doc = this.docs.get(id);
        if (!doc) continue;
        const scored = this._scoreDoc(doc, fullLower, terms, now);
        if (scored) matches.push(scored);
      }
    } else {
      // 1-character query fast path: titles first, then recent conversations, capped at SINGLE_CHAR_SCAN_CAP
      const ordered = Array.from(this.docs.values()).sort((a, b) => b.updatedAt - a.updatedAt);
      const seen = new Set();

      for (let i = 0; i < ordered.length && matches.length < SINGLE_CHAR_SCAN_CAP; i++) {
        const doc = ordered[i];
        if (terms.every((t) => doc.titleLower.indexOf(t) !== -1)) {
          const scored = this._scoreDoc(doc, fullLower, terms, now);
          if (scored) {
            matches.push(scored);
            seen.add(doc.id);
          }
        }
      }
      for (let i = 0; i < ordered.length && matches.length < SINGLE_CHAR_SCAN_CAP; i++) {
        const doc = ordered[i];
        if (seen.has(doc.id)) continue;
        const scored = this._scoreDoc(doc, fullLower, terms, now);
        if (scored) matches.push(scored);
      }
    }

    matches.sort((a, b) => (b.score - a.score) || (b.updatedAt - a.updatedAt));
    const totalMatches = matches.length;
    const top = matches.slice(0, limit).map((item) => ({
      convId: item.convId,
      title: item.title,
      updatedAt: item.updatedAt,
      pinned: item.pinned,
      score: item.score,
      matchedMsgIndex: item.matchedMsgIndex,
      matchedRole: item.matchedRole,
      snippet: item.matchedText
        ? buildSnippet(item.matchedText, terms, item.matchedOffset, 96)
        : '',
    }));

    return { results: top, totalMatches, terms };
  }
}

export function getRecentGrouped(convs, { limit = 30, now = Date.now() } = {}) {
  const groups = { today: [], yesterday: [], prev7Days: [], earlier: [] };
  if (!Array.isArray(convs) || !convs.length) return groups;

  const ref = new Date(now);
  const startOfToday = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate()).getTime();
  const startOfYesterday = startOfToday - DAY_MS;
  const startOfPrev7 = startOfToday - DAY_MS * 6;

  const sorted = convs
    .filter((c) => c && c.id)
    .slice()
    .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
    .slice(0, limit);

  for (const c of sorted) {
    const ts = c.updatedAt || c.createdAt || 0;
    if (ts >= startOfToday) groups.today.push(c);
    else if (ts >= startOfYesterday) groups.yesterday.push(c);
    else if (ts >= startOfPrev7) groups.prev7Days.push(c);
    else groups.earlier.push(c);
  }

  return groups;
}

export function highlightSearchText(text, terms, escFn) {
  const escape = typeof escFn === 'function' ? escFn : (s) => String(s || '');
  const raw = String(text || '');
  if (!raw || !Array.isArray(terms) || !terms.length) return escape(raw);

  const lower = raw.toLowerCase();
  const spans = [];

  for (const rawTerm of terms) {
    const term = String(rawTerm || '').toLowerCase();
    if (!term) continue;
    let pos = 0;
    while (pos < lower.length) {
      const idx = lower.indexOf(term, pos);
      if (idx === -1) break;
      spans.push([idx, idx + term.length]);
      pos = idx + term.length;
    }
  }

  if (!spans.length) return escape(raw);
  spans.sort((a, b) => (a[0] - b[0]) || (b[1] - a[1]));

  const merged = [spans[0]];
  for (let i = 1; i < spans.length; i++) {
    const cur = spans[i];
    const last = merged[merged.length - 1];
    if (cur[0] <= last[1]) {
      if (cur[1] > last[1]) last[1] = cur[1];
    } else {
      merged.push(cur);
    }
  }

  let out = '';
  let cursor = 0;
  for (const [start, end] of merged) {
    if (start > cursor) out += escape(raw.slice(cursor, start));
    out += `<mark class="search-mark">${escape(raw.slice(start, end))}</mark>`;
    cursor = end;
  }
  if (cursor < raw.length) out += escape(raw.slice(cursor));
  return out;
}
