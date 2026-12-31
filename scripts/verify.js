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

const makeClassList = () => {
  const set = new Set();
  return {
    add: (...ns) => ns.forEach((n) => set.add(n)),
    remove: (...ns) => ns.forEach((n) => set.delete(n)),
    toggle: (n, force) => {
      const next = force === undefined ? !set.has(n) : !!force;
      if (next) set.add(n); else set.delete(n);
      return next;
    },
    contains: (n) => set.has(n),
  };
};
const makeNode = (tag = 'div') => ({
  tagName: String(tag).toUpperCase(),
  children: [],
  style: {},
  dataset: {},
  className: '',
  value: '',
  title: '',
  textContent: '',
  innerHTML: '',
  classList: makeClassList(),
  setAttribute() {},
  removeAttribute() {},
  getAttribute() { return ''; },
  addEventListener() {},
  appendChild(ch) { this.children.push(ch); return ch; },
  querySelector() { return null; },
  querySelectorAll() { return []; },
  focus() {},
});

globalThis.document = {
  head: makeNode('head'),
  body: makeNode('body'),
  documentElement: makeNode('html'),
  getElementById: () => null,
  createElement: (tag) => makeNode(tag),
  createElementNS: (_ns, tag) => makeNode(tag),
  querySelector: () => null,
  querySelectorAll: () => [],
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
// Spec-accurate MutationObserver loop guard: writing an observed attribute (even identical value)
// queues a microtask callback; catching self-mutating observer feedback loops during boot.
const _moListeners = new WeakMap();
let _moTotalFires = 0;
globalThis.MutationObserver = class MockMutationObserver {
  constructor(cb) { this._cb = cb; }
  observe(target, opts = {}) {
    if (!target || typeof target !== 'object') return;
    const filter = Array.isArray(opts.attributeFilter) ? opts.attributeFilter : ['disabled', 'title'];
    for (const attr of filter) {
      let store = _moListeners.get(target);
      if (!store) {
        store = {};
        _moListeners.set(target, store);
      }
      if (!store[attr]) {
        let cur = target[attr];
        store[attr] = { cbs: [] };
        Object.defineProperty(target, attr, {
          configurable: true,
          enumerable: true,
          get: () => cur,
          set: (val) => {
            cur = val;
            for (const fn of store[attr].cbs) {
              queueMicrotask(() => {
                _moTotalFires++;
                assert.ok(_moTotalFires <= 20, `MutationObserver infinite loop detected on attribute "${attr}"`);
                fn([{ type: 'attributes', attributeName: attr, target }]);
              });
            }
          },
        });
      }
      store[attr].cbs.push(this._cb);
    }
  }
  disconnect() {}
};

globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({}) });

const appMod = await import(pathToFileURL(path.join(rootDir, 'src/js/app.js')).href);
for (const fnName of ['initApp', 'syncLangPillsUI', 'syncModalOpenState', 'openPluginsPage', 'closePluginsPage', 'renderConvList']) {
  assert.equal(typeof appMod[fnName], 'function', `Expected exported function app.js:${fnName}`);
}
await appMod.initApp();
await new Promise((r) => setTimeout(r, 0));
console.log('PASS [5/6]: esbuild (0 errors, 0 warnings) and initApp() boot smoke test passed.');

// 6. Zero emojis in tracked markdown docs
for (const doc of ['README.md', 'design/arch.md', 'design/design.md', 'AGENTS.md']) {
  const txt = fs.readFileSync(path.join(rootDir, doc), 'utf8');
  assert.equal(/\p{Extended_Pictographic}/u.test(txt), false, `Emoji found in ${doc}`);
}
console.log('PASS [6/6]: Zero emojis verified across README.md, design/arch.md, design/design.md, and AGENTS.md.');

process.exit(0);
