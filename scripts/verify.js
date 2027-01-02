#!/usr/bin/env node
// scripts/verify.js
// Permanent pre-commit static integrity, i18n parity, bundle, and boot smoke gate.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function walkJs(roots) {
  const out = [];
  for (const r of roots) {
    const abs = path.join(rootDir, r);
    if (!fs.existsSync(abs)) continue;
    const st = fs.statSync(abs);
    if (st.isFile() && abs.endsWith('.js')) out.push(abs);
    else if (st.isDirectory()) {
      for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
        if (e.name === 'node_modules' || e.name === 'dist' || e.name === '.git' || e.name === 'onnx') continue;
        const rel = path.join(r, e.name);
        out.push(...walkJs([rel]));
      }
    }
  }
  return out;
}

const jsFiles = walkJs(['middleware.js', 'agents', 'cloud-functions', 'edge-functions', 'scripts', 'src']);

// 1. Syntax gate (node --check)
for (const file of jsFiles) {
  execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
}
console.log(`PASS [1/6]: Syntax check passed for ${jsFiles.length} JS files.`);

// 2. Relative named import/export integrity
const exportsMap = new Map();
for (const file of jsFiles) {
  const src = fs.readFileSync(file, 'utf8');
  const exps = new Set();
  for (const m of src.matchAll(/export\s+(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) {
    exps.add(m[1]);
  }
  for (const m of src.matchAll(/export\s*\{([^}]+)\}/g)) {
    m[1].split(',').forEach((part) => {
      const alias = part.trim().split(/\s+as\s+/).pop().trim();
      if (alias) exps.add(alias);
    });
  }
  exportsMap.set(path.resolve(file), exps);
}
const missingImports = [];
for (const file of jsFiles) {
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*['"](\.[^'"]+)['"]/g)) {
    const target = path.resolve(path.dirname(file), m[2]);
    const exps = exportsMap.get(target);
    if (!exps) {
      missingImports.push(`${path.relative(rootDir, file)}: missing module ${m[2]}`);
      continue;
    }
    m[1].split(',').forEach((part) => {
      const orig = part.trim().split(/\s+as\s+/)[0].trim();
      if (orig && !exps.has(orig)) {
        missingImports.push(`${path.relative(rootDir, file)}: missing export "${orig}" from ${m[2]}`);
      }
    });
  }
}
assert.deepEqual(missingImports, [], `Import/export errors:\n${missingImports.join('\n')}`);
console.log('PASS [2/6]: Relative import/export integrity verified.');

// 3. DOM ID integrity (src/js/state.js vs src/index.html)
const indexHtml = fs.readFileSync(path.join(rootDir, 'src/index.html'), 'utf8');
const htmlIds = new Set([...indexHtml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]));
const stateJs = fs.readFileSync(path.join(rootDir, 'src/js/state.js'), 'utf8');
const missingStateIds = [];
for (const m of stateJs.matchAll(/\$\('([^']+)'\)/g)) {
  if (!htmlIds.has(m[1])) missingStateIds.push(m[1]);
}
assert.deepEqual(missingStateIds, [], `Orphaned state.js DOM IDs missing in src/index.html: ${missingStateIds.join(', ')}`);
console.log('PASS [3/6]: All state.js DOM IDs match src/index.html.');

// 4. Hydrate mock DOM from src/index.html first so state.js binds real element nodes
const makeClassList = () => {
  const set = new Set();
  return {
    add: (...ns) => ns.forEach((n) => n && set.add(n)),
    remove: (...ns) => ns.forEach((n) => set.delete(n)),
    toggle: (n, force) => {
      const next = force === undefined ? !set.has(n) : !!force;
      if (next) set.add(n); else set.delete(n);
      return next;
    },
    contains: (n) => set.has(n),
  };
};

// Spec-accurate MutationObserver loop guard: writing an observed attribute (even identical value)
// queues a microtask callback, catching self-mutating observer feedback loops during boot and sync.
const _moListeners = new WeakMap();
let _moTotalFires = 0;
let _moObservedTargets = 0;
function notifyObservedAttr(target, attr) {
  const store = _moListeners.get(target);
  if (!store || !store[attr]) return;
  for (const fn of store[attr].cbs) {
    queueMicrotask(() => {
      _moTotalFires++;
      if (_moTotalFires > 20) {
        console.error(`FAIL [5/6]: MutationObserver infinite loop detected on <${target.tagName}#${target.id || ''}> attribute "${attr}" (${_moTotalFires} fires)`);
        process.exit(1);
      }
      fn([{ type: 'attributes', attributeName: attr, target }]);
    });
  }
}

globalThis.MutationObserver = class MockMutationObserver {
  constructor(cb) { this._cb = cb; }
  observe(target, opts = {}) {
    if (!target || typeof target !== 'object') return;
    const filter = Array.isArray(opts.attributeFilter) ? opts.attributeFilter : ['disabled', 'title'];
    let store = _moListeners.get(target);
    if (!store) {
      store = {};
      _moListeners.set(target, store);
      _moObservedTargets++;
    }
    for (const attr of filter) {
      if (!store[attr]) {
        let cur = target[attr];
        store[attr] = { cbs: [] };
        Object.defineProperty(target, attr, {
          configurable: true,
          enumerable: true,
          get: () => cur,
          set: (val) => {
            cur = val;
            notifyObservedAttr(target, attr);
          },
        });
      }
      store[attr].cbs.push(this._cb);
    }
  }
  disconnect() {}
};

const makeNode = (tag = 'div', id = '', className = '') => {
  const attrs = {};
  const listeners = {};
  const classList = makeClassList();
  String(className || '').split(/\s+/).filter(Boolean).forEach((c) => classList.add(c));
  const node = {
    tagName: String(tag).toUpperCase(),
    id,
    className: String(className || ''),
    parentNode: null,
    children: [],
    options: [],
    style: {
      setProperty() {},
      removeProperty() {},
    },
    dataset: {},
    value: '',
    title: '',
    disabled: false,
    textContent: '',
    innerHTML: '',
    open: false,
    returnValue: '',
    _popoverOpen: false,
    classList,
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx >= 0 && idx < this.parentNode.children.length - 1 ? this.parentNode.children[idx + 1] : null;
    },
    setAttribute(k, v) {
      attrs[k] = String(v);
      if (k === 'class') {
        this.className = String(v);
        String(v).split(/\s+/).filter(Boolean).forEach((c) => classList.add(c));
      } else if (k === 'id') {
        this.id = String(v);
      } else if (k === 'open') {
        this.open = true;
      }
      if (k === 'title' || k === 'disabled') notifyObservedAttr(this, k);
    },
    removeAttribute(k) {
      delete attrs[k];
      if (k === 'open') this.open = false;
      if (k === 'title' || k === 'disabled') notifyObservedAttr(this, k);
    },
    replaceChildren(...nodes) {
      this.children = [];
      this.options = [];
      for (const n of nodes) {
        if (n && typeof n === 'object') {
          n.parentNode = this;
          this.children.push(n);
          if (n.tagName === 'OPTION') this.options.push(n);
        } else if (n !== undefined && n !== null) {
          this.textContent = String(n);
        }
      }
    },
    showModal() {
      this.open = true;
      attrs.open = '';
    },
    close(val) {
      this.open = false;
      delete attrs.open;
      if (val !== undefined) this.returnValue = String(val);
      this.dispatchEvent({ type: 'close', target: this });
    },
    showPopover() {
      this._popoverOpen = true;
      this.dispatchEvent({ type: 'toggle', newState: 'open', oldState: 'closed', target: this });
    },
    hidePopover() {
      this._popoverOpen = false;
      this.dispatchEvent({ type: 'toggle', newState: 'closed', oldState: 'open', target: this });
    },
    togglePopover(force) {
      const next = force === undefined ? !this._popoverOpen : !!force;
      if (next) this.showPopover(); else this.hidePopover();
      return next;
    },
    matches(sel) {
      if (!sel) return false;
      if (sel === ':popover-open') return !!this._popoverOpen;
      if (sel.startsWith('.')) return this.classList.contains(sel.slice(1));
      if (sel.startsWith('#')) return this.id === sel.slice(1);
      return this.tagName === sel.toUpperCase();
    },
    getAttribute(k) {
      if (k === 'class') return this.className;
      return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
    },
    addEventListener(type, fn) {
      (listeners[type] = listeners[type] || []).push(fn);
    },
    removeEventListener(type, fn) {
      if (!listeners[type]) return;
      listeners[type] = listeners[type].filter((f) => f !== fn);
    },
    dispatchEvent(evt) {
      const type = evt && evt.type;
      (listeners[type] || []).forEach((fn) => fn(evt));
      return true;
    },
    appendChild(ch) {
      if (ch && typeof ch === 'object') {
        if (ch.nodeType === 11 && Array.isArray(ch.children)) {
          const kids = ch.children.splice(0);
          for (const k of kids) this.appendChild(k);
          return ch;
        }
        ch.parentNode = this;
        this.children.push(ch);
        if (ch.tagName === 'OPTION') this.options.push(ch);
      }
      return ch;
    },
    insertBefore(ch, ref) {
      if (!ch || typeof ch !== 'object') return ch;
      ch.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, ch);
      else this.children.push(ch);
      return ch;
    },
    removeChild(ch) {
      const idx = this.children.indexOf(ch);
      if (idx >= 0) this.children.splice(idx, 1);
      return ch;
    },
    contains(other) {
      if (other === this) return true;
      return this.children.some((c) => c === other || (typeof c.contains === 'function' && c.contains(other)));
    },
    closest() { return null; },
    getBoundingClientRect() { return { top: 0, left: 0, right: 120, bottom: 34, width: 120, height: 34 }; },
    querySelector(sel) {
      if (sel && sel.startsWith('.')) {
        const cls = sel.slice(1);
        for (const ch of this.children) {
          if (ch.classList && ch.classList.contains(cls)) return ch;
          const nested = ch.querySelector ? ch.querySelector(sel) : null;
          if (nested) return nested;
        }
      }
      return null;
    },
    querySelectorAll(sel) {
      const out = [];
      if (sel && sel.startsWith('.')) {
        const cls = sel.slice(1);
        const walk = (n) => {
          for (const ch of n.children || []) {
            if (ch.classList && ch.classList.contains(cls)) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
      }
      return out;
    },
    focus() {},
    blur() {},
  };
  return node;
};

const byId = new Map();
const settingsSelects = [];
const tagWithIdRe = /<([a-zA-Z0-9-]+)\b([^>]*?\bid="([^"]+)"[^>]*)>/g;
let tagMatch;
while ((tagMatch = tagWithIdRe.exec(indexHtml)) !== null) {
  const [, tag, rawAttrs, id] = tagMatch;
  if (byId.has(id)) continue;
  const clsMatch = rawAttrs.match(/\bclass="([^"]*)"/);
  const node = makeNode(tag, id, clsMatch ? clsMatch[1] : '');
  const parent = makeNode('div');
  parent.appendChild(node);
  byId.set(id, node);
  if (node.tagName === 'SELECT' && node.classList.contains('settings-select')) {
    settingsSelects.push(node);
  }
}
const selectBlockRe = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
let selMatch;
while ((selMatch = selectBlockRe.exec(indexHtml)) !== null) {
  const [, rawAttrs, inner] = selMatch;
  const idMatch = rawAttrs.match(/\bid="([^"]+)"/);
  if (!idMatch) continue;
  const selNode = byId.get(idMatch[1]);
  if (!selNode) continue;
  const optRe = /<option\b([^>]*)>([\s\S]*?)<\/option>/gi;
  let optMatch;
  while ((optMatch = optRe.exec(inner)) !== null) {
    const [, optAttrs, optLabel] = optMatch;
    const valMatch = optAttrs.match(/\bvalue="([^"]*)"/);
    const optNode = makeNode('option');
    optNode.value = valMatch ? valMatch[1] : optLabel.trim();
    optNode.textContent = optLabel.trim();
    selNode.appendChild(optNode);
  }
  if (selNode.options.length > 0) {
    selNode.value = selNode.options[0].value;
  }
}

globalThis.document = {
  head: makeNode('head'),
  body: makeNode('body'),
  documentElement: makeNode('html'),
  getElementById: (id) => byId.get(id) || null,
  createElement: (tag) => makeNode(tag),
  createElementNS: (_ns, tag) => makeNode(tag),
  createDocumentFragment: () => {
    const frag = makeNode('#document-fragment');
    frag.nodeType = 11;
    return frag;
  },
  querySelector: () => null,
  querySelectorAll: (sel) => (sel === '.settings-select' ? settingsSelects : []),
  addEventListener: () => {},
};
globalThis.window = {
  innerWidth: 1280,
  innerHeight: 800,
  indexedDB: null,
  addEventListener: () => {},
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
};
globalThis.localStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};
globalThis.CSS = { supports: () => false, escape: (s) => String(s) };
globalThis.HTMLDialogElement = class {};
globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });

// 4. i18n parity & reference resolution (zh <-> en, HTML data-i18n*, JS t())
const i18nSrc = fs.readFileSync(path.join(rootDir, 'src/js/i18n.js'), 'utf8');
const { state } = await import(pathToFileURL(path.join(rootDir, 'src/js/state.js')).href);
const i18n = await import(pathToFileURL(path.join(rootDir, 'src/js/i18n.js')).href);

function keyExists(key) {
  const prev = state.lang;
  state.lang = 'zh';
  const zh = i18n.t(key);
  state.lang = 'en';
  const en = i18n.t(key);
  state.lang = prev;
  return zh !== key && en !== key;
}

const missingI18n = [];
for (const m of indexHtml.matchAll(/data-i18n(?:-[a-z]+)?="([^"]+)"/g)) {
  if (!keyExists(m[1])) missingI18n.push(`index.html: ${m[1]}`);
}
for (const file of walkJs(['src/js'])) {
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(/\bt\(\s*['"]([a-zA-Z0-9_]+\.[a-zA-Z0-9_.]+)['"]/g)) {
    if (!keyExists(m[1])) missingI18n.push(`${path.relative(rootDir, file)}: ${m[1]}`);
  }
}
assert.ok(i18nSrc.includes('pinnedSection') && i18nSrc.includes('recentsSection'), 'expected sidebar section keys');
assert.deepEqual([...new Set(missingI18n)], [], `Unresolved i18n keys:\n${missingI18n.join('\n')}`);
console.log('PASS [4/6]: All HTML data-i18n* and JS t() keys resolve in zh and en.');

// 5. esbuild bundle check (0 errors, 0 warnings) + initApp() boot smoke test
const buildRes = await esbuild.build({
  entryPoints: [path.join(rootDir, 'src/js/app.js'), path.join(rootDir, 'src/js/admin.js')],
  bundle: true,
  write: false,
  format: 'esm',
  outdir: path.join(rootDir, 'dist-verify-noop'),
  logLevel: 'silent',
});
assert.equal(buildRes.errors.length, 0, `esbuild errors: ${JSON.stringify(buildRes.errors)}`);
assert.equal(buildRes.warnings.length, 0, `esbuild warnings: ${JSON.stringify(buildRes.warnings)}`);

const appMod = await import(pathToFileURL(path.join(rootDir, 'src/js/app.js')).href);
const stateMod = await import(pathToFileURL(path.join(rootDir, 'src/js/state.js')).href);
for (const fnName of ['initApp', 'syncLangPillsUI', 'syncModalOpenState', 'openPluginsPage', 'closePluginsPage', 'renderConvList', 'syncEffort']) {
  assert.equal(typeof appMod[fnName], 'function', `Expected exported function app.js:${fnName}`);
}
await appMod.initApp();

// Exercise real hydrated pickers & syncEffort() under MutationObserver loop guard
const effortEl = stateMod.el.effort;
assert.ok(effortEl && typeof effortEl._syncParamPicker === 'function', 'initParamPickers() must mount #effort');
stateMod.state.model = 'test/reasoning-model';
stateMod.state.modelMeta[stateMod.state.model] = { id: stateMod.state.model, capabilities: { reasoning: true } };
effortEl.value = 'high';
appMod.syncEffort();
effortEl._syncParamPicker();

for (let i = 0; i < 4; i++) {
  await new Promise((r) => setTimeout(r, 0));
}
assert.ok(_moObservedTargets >= 5, `Expected >= 5 MutationObserver targets attached during boot, got ${_moObservedTargets}`);
assert.ok(_moTotalFires <= 20, `MutationObserver fired ${_moTotalFires} times (> 20)`);
console.log(`PASS [5/6]: esbuild (0 errors, 0 warnings), initApp() boot, ${_moObservedTargets} real picker observers, and syncEffort() passed (${_moTotalFires} observer fires).`);

// 6. Zero emojis in tracked markdown docs
for (const doc of ['README.md', 'design/arch.md', 'design/design.md', 'AGENTS.md']) {
  const txt = fs.readFileSync(path.join(rootDir, doc), 'utf8');
  assert.equal(/\p{Extended_Pictographic}/u.test(txt), false, `Emoji found in ${doc}`);
}
console.log('PASS [6/6]: Zero emojis verified across README.md, design/arch.md, design/design.md, and AGENTS.md.');

process.exit(0);
