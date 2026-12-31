// agents/api/plugins/sandbox.js
// EdgeOne Makers Agents Runtime endpoint for isolated Linux Sandbox VM probing and execution.
// Supports:
//   - action: "probe" (default): read-only VM diagnostics (OS, CPU/RAM/disk, binaries, Python packages, CJK fonts, optional pip/browser checks).
//   - action: "exec": Python or Bash execution with base64 script transport and lossless binary /workspace/out artifact extraction.

const CANONICAL_ORIGIN = 'https://zenchat.cc.cd';
const VALID_CACHE_TTL_MS = 30 * 1000;
const INVALID_CACHE_TTL_MS = 5 * 1000;
const MAX_AUTH_CACHE_SIZE = 500;
const AUTH_FETCH_TIMEOUT_MS = 10000;

const MAX_CODE_BYTES = 131072; // 128 KiB
const MAX_OUTPUT_CHARS = 16384;
const MAX_FILES = 10;
const MAX_FILE_BYTES = 4 * 1024 * 1024; // 4 MiB
const MAX_TOTAL_FILE_BYTES = 6 * 1024 * 1024; // 6 MiB
const MAX_OUTPUT_FILE_ARGS = 10;
const DEFAULT_EXEC_TIMEOUT_SEC = 60;
const MIN_EXEC_TIMEOUT_SEC = 5;
const MAX_EXEC_TIMEOUT_SEC = 120;

const PROBE_START_MARKER = '___ZEN_PROBE_START___';
const PROBE_END_MARKER = '___ZEN_PROBE_END___';
const SNAP_START_MARKER = '___ZEN_SNAP_START___';
const SNAP_END_MARKER = '___ZEN_SNAP_END___';
const FILES_START_MARKER = '___ZEN_FILES_START___';
const FILES_END_MARKER = '___ZEN_FILES_END___';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, x-api-key, X-Access-Token, X-Admin-Token, Content-Type, Accept, Makers-Conversation-Id',
  'Access-Control-Max-Age': '86400',
};

const MIME_MAP = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.csv': 'text/csv',
  '.md': 'text/markdown',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.json': 'application/json',
  '.zip': 'application/zip',
  '.txt': 'text/plain',
};

const LOCAL_AUTH_CACHE = new Map();

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) {
    out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return out === 0;
}

function setAuthCache(key, entry) {
  const now = Date.now();
  if (LOCAL_AUTH_CACHE.size >= MAX_AUTH_CACHE_SIZE) {
    for (const [k, v] of LOCAL_AUTH_CACHE) {
      if (v.exp <= now) LOCAL_AUTH_CACHE.delete(k);
    }
    if (LOCAL_AUTH_CACHE.size >= MAX_AUTH_CACHE_SIZE) {
      const oldestKey = LOCAL_AUTH_CACHE.keys().next().value;
      if (oldestKey !== undefined) LOCAL_AUTH_CACHE.delete(oldestKey);
    }
  }
  LOCAL_AUTH_CACHE.set(key, entry);
}

function getHeader(request, name) {
  if (!request || !request.headers) return '';
  if (typeof request.headers.get === 'function') {
    return request.headers.get(name) || request.headers.get(name.toLowerCase()) || '';
  }
  const lower = name.toLowerCase();
  const key = Object.keys(request.headers).find((k) => k.toLowerCase() === lower);
  return key ? request.headers[key] || '' : '';
}

function getInternalSecret(env) {
  return (env && env.ADMIN_TOKEN ? String(env.ADMIN_TOKEN).trim() : '')
    || (env && env.ZENMUX_API_KEY ? String(env.ZENMUX_API_KEY).trim() : 'zenmux-internal-gatekeeper');
}

function isInternalOrLocalHost(host) {
  if (!host) return true;
  const hostname = String(host).split(',')[0].trim().split(':')[0].toLowerCase();
  if (!hostname) return true;
  return hostname === 'localhost'
    || hostname === '127.0.0.1'
    || hostname === '0.0.0.0'
    || hostname === '::1'
    || hostname.endsWith('.tencentcs.com')
    || hostname.endsWith('.internal');
}

function resolveEdgeOriginCandidates(env) {
  const candidates = [];
  const pushOrigin = (raw) => {
    if (!raw || typeof raw !== 'string') return;
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(trimmed)) return;
    try {
      const parsed = new URL(trimmed);
      if (!isInternalOrLocalHost(parsed.host) && !candidates.includes(parsed.origin)) {
        candidates.push(parsed.origin);
      }
    } catch (_) {}
  };

  if (env) {
    pushOrigin(env.PUBLIC_ORIGIN);
    pushOrigin(env.SITE_URL);
  }

  if (!candidates.includes(CANONICAL_ORIGIN)) {
    candidates.push(CANONICAL_ORIGIN);
  }

  return candidates;
}

async function readRequestBodyBytes(request) {
  if (!request) return new Uint8Array(0);
  if (typeof request.arrayBuffer === 'function') {
    return new Uint8Array(await request.arrayBuffer());
  }
  if (typeof request.text === 'function') {
    return new TextEncoder().encode(await request.text());
  }
  const b = request.body;
  if (b == null) return new Uint8Array(0);
  if (b instanceof ArrayBuffer) return new Uint8Array(b);
  if (ArrayBuffer.isView(b)) return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  if (typeof b === 'string') return new TextEncoder().encode(b);
  if (typeof b.getReader === 'function') {
    const reader = b.getReader();
    const chunks = [];
    const encoder = new TextEncoder();
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value == null) continue;
      const chunk =
        value instanceof Uint8Array
          ? value
          : typeof value === 'string'
            ? encoder.encode(value)
            : ArrayBuffer.isView(value)
              ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
              : new Uint8Array(value);
      chunks.push(chunk);
      total += chunk.byteLength;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return merged;
  }
  if (typeof b === 'object') return new TextEncoder().encode(JSON.stringify(b));
  return new TextEncoder().encode(String(b));
}

function toBase64(str) {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(str, 'utf8').toString('base64');
  }
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function truncateText(text, maxChars = MAX_OUTPUT_CHARS) {
  const s = text == null ? '' : String(text);
  if (s.length <= maxChars) return { text: s, truncated: false };
  return { text: s.slice(0, maxChars), truncated: true };
}

function extractMarkedJson(output, startMarker, endMarker) {
  if (!output) return null;
  const sIdx = output.indexOf(startMarker);
  if (sIdx === -1) return null;
  const eIdx = output.indexOf(endMarker, sIdx + startMarker.length);
  if (eIdx === -1) return null;
  const raw = output.slice(sIdx + startMarker.length, eIdx).trim();
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

function normalizeCmdResult(res) {
  if (!res || typeof res !== 'object') {
    return { exitCode: -1, stdout: '', stderr: 'Empty command result' };
  }
  const rawExit = res.exitCode !== undefined ? res.exitCode : res.exit_code;
  return {
    exitCode: typeof rawExit === 'number' ? rawExit : 0,
    stdout: res.stdout == null ? '' : String(res.stdout),
    stderr: res.stderr == null ? '' : String(res.stderr),
  };
}

function listObjectKeys(obj) {
  if (!obj || (typeof obj !== 'object' && typeof obj !== 'function')) return [];
  const keys = new Set();
  try {
    for (const k of Object.keys(obj)) keys.add(k);
    const proto = Object.getPrototypeOf(obj);
    if (proto && proto !== Object.prototype && proto !== Function.prototype) {
      for (const k of Object.getOwnPropertyNames(proto)) {
        if (k !== 'constructor') keys.add(k);
      }
    }
  } catch (_) {}
  return Array.from(keys).sort();
}

function inspectRuntimeShape(context) {
  try {
    const sandbox = context && context.sandbox;
    const tools = context && context.tools;
    return {
      contextKeys: listObjectKeys(context),
      conversation_id: (context && context.conversation_id) || null,
      hasSandbox: Boolean(sandbox),
      sandboxKeys: sandbox ? listObjectKeys(sandbox) : [],
      commandsKeys: sandbox && sandbox.commands ? listObjectKeys(sandbox.commands) : [],
      filesKeys: sandbox && sandbox.files ? listObjectKeys(sandbox.files) : [],
      runCodeKeys: sandbox && sandbox.runCode ? listObjectKeys(sandbox.runCode) : [],
      browserKeys: sandbox && sandbox.browser ? listObjectKeys(sandbox.browser) : [],
      toolsKeys: tools ? listObjectKeys(tools) : [],
    };
  } catch (_) {
    return {
      contextKeys: [],
      conversation_id: null,
      hasSandbox: false,
      sandboxKeys: [],
      commandsKeys: [],
      filesKeys: [],
      runCodeKeys: [],
      browserKeys: [],
      toolsKeys: [],
    };
  }
}

async function verifyUserTokenOutOfBand(token, env) {
  const cached = LOCAL_AUTH_CACHE.get(token);
  if (cached && cached.exp > Date.now()) {
    return cached.result;
  }

  const origins = resolveEdgeOriginCandidates(env);
  const internalSecret = getInternalSecret(env);
  let lastFailureDetail = 'No reachable auth endpoint';

  for (const origin of origins) {
    const verifyUrl = `${origin}/api/internal/verify-token`;
    let res;
    try {
      const signal =
        typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(AUTH_FETCH_TIMEOUT_MS)
          : undefined;
      res = await fetch(verifyUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Internal-Secret': internalSecret,
        },
        body: JSON.stringify({ token }),
        ...(signal ? { signal } : {}),
      });
    } catch (err) {
      lastFailureDetail = `network error contacting auth endpoint (${String(err && err.message ? err.message : err)})`;
      continue;
    }

    const rawText = await res.text().catch(() => '');
    let data = null;
    try {
      data = rawText ? JSON.parse(rawText) : null;
    } catch (_) {
      data = null;
    }

    if (data && typeof data === 'object' && (res.status === 401 || (res.status === 200 && data.ok === false))) {
      const failRes = {
        ok: false,
        status: 401,
        error: data.error || 'Access token is invalid or revoked.',
      };
      setAuthCache(token, { result: failRes, exp: Date.now() + INVALID_CACHE_TTL_MS });
      return failRes;
    }

    if (res.ok && data && data.ok === true) {
      const okRes = { ok: true, user: data.user || null };
      setAuthCache(token, { result: okRes, exp: Date.now() + VALID_CACHE_TTL_MS });
      return okRes;
    }

    lastFailureDetail = `auth endpoint returned HTTP ${res.status}`;
  }

  return {
    ok: false,
    status: 503,
    error: `Authentication service error (${lastFailureDetail}).`,
  };
}

async function authenticateRequest(request, env) {
  const adminToken = getHeader(request, 'X-Admin-Token').trim();
  if (adminToken) {
    const expectedAdmin = env && env.ADMIN_TOKEN ? String(env.ADMIN_TOKEN).trim() : '';
    if (!expectedAdmin) {
      return { ok: false, status: 500, error: 'Server ADMIN_TOKEN is not configured.' };
    }
    if (!timingSafeEqual(adminToken, expectedAdmin)) {
      return { ok: false, status: 401, error: 'Invalid admin token.' };
    }
    return { ok: true, role: 'admin' };
  }

  const accessToken = getHeader(request, 'X-Access-Token').trim();
  if (accessToken) {
    const auth = await verifyUserTokenOutOfBand(accessToken, env);
    if (!auth.ok) {
      return { ok: false, status: auth.status, error: auth.error };
    }
    return { ok: true, role: 'user', user: auth.user };
  }

  return { ok: false, status: 401, error: 'Missing X-Access-Token or X-Admin-Token header.' };
}

function buildProbePythonScript() {
  return `
import importlib, importlib.metadata, json, os, platform, shutil, subprocess, sys

def run_sh(cmd):
    try:
        p = subprocess.run(cmd, shell=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=8)
        return (p.stdout or p.stderr or '').strip()
    except Exception as e:
        return f'ERR: {e}'

def check_writable(path):
    try:
        os.makedirs(path, exist_ok=True)
        probe = os.path.join(path, '.zen_write_test')
        with open(probe, 'w') as f:
            f.write('ok')
        os.remove(probe)
        return True
    except Exception as e:
        return f'ERR: {e}'

bin_names = [
    'python3', 'pip3', 'pip', 'node', 'npm',
    'libreoffice', 'soffice', 'pandoc', 'pdftoppm', 'gs',
    'ffmpeg', 'chromium', 'google-chrome', 'wkhtmltopdf',
]
binaries = {}
for name in bin_names:
    p = shutil.which(name)
    if p:
        ver_flag = '-version' if name == 'ffmpeg' else '--version'
        ver = run_sh(f'{p} {ver_flag} | head -n 1')
        binaries[name] = {'path': p, 'version': ver[:160]}
    else:
        binaries[name] = None

pkg_names = [
    'numpy', 'pandas', 'matplotlib', 'PIL', 'openpyxl',
    'docx', 'pptx', 'reportlab', 'pypdf', 'fitz',
    'weasyprint', 'playwright', 'scipy', 'requests', 'xlrd',
]
packages = {}
for name in pkg_names:
    try:
        mod = importlib.import_module(name)
        ver = getattr(mod, '__version__', None) or getattr(mod, 'Version', None) or 'installed'
        packages[name] = str(ver)
    except Exception:
        packages[name] = None

try:
    total_dists = len(list(importlib.metadata.distributions()))
except Exception:
    total_dists = None

cjk_fonts_raw = run_sh('fc-list :lang=zh family 2>/dev/null | sort -u | head -n 40')
cjk_fonts = [line.strip() for line in cjk_fonts_raw.splitlines() if line.strip() and not line.startswith('ERR:')]

info = {
    'uname': run_sh('uname -a'),
    'platform': platform.platform(),
    'pythonVersion': sys.version.split()[0],
    'whoami': run_sh('whoami'),
    'id': run_sh('id'),
    'pwd': os.getcwd(),
    'cpuCount': os.cpu_count(),
    'freeM': run_sh('free -m'),
    'df': run_sh('df -h / /tmp'),
    'workspaceWritable': check_writable('/workspace'),
    'workspaceOutWritable': check_writable('/workspace/out'),
    'binaries': binaries,
    'pythonPackages': packages,
    'pythonDistCount': total_dists,
    'cjkFonts': cjk_fonts,
}
print('${PROBE_START_MARKER}')
print(json.dumps(info, ensure_ascii=False))
print('${PROBE_END_MARKER}')
`.trim();
}

function buildExecPrePythonScript(scriptPath, codeB64) {
  return `
import base64, json, os
os.makedirs('/workspace/out', exist_ok=True)
snap = {}
for root, _, files in os.walk('/workspace/out'):
    for fn in files:
        fp = os.path.join(root, fn)
        try:
            st = os.stat(fp)
            snap[os.path.realpath(fp)] = [st.st_size, st.st_mtime_ns]
        except Exception:
            pass
with open(${JSON.stringify(scriptPath)}, 'wb') as f:
    f.write(base64.b64decode(${JSON.stringify(codeB64)}))
print('${SNAP_START_MARKER}')
print(json.dumps(snap))
print('${SNAP_END_MARKER}')
`.trim();
}

function buildExecCollectPythonScript(scriptPath, preSnap, explicitOutputFiles) {
  const payload = JSON.stringify({
    scriptPath,
    preSnap: preSnap && typeof preSnap === 'object' ? preSnap : {},
    outputFiles: Array.isArray(explicitOutputFiles) ? explicitOutputFiles : [],
    maxFiles: MAX_FILES,
    maxFileBytes: MAX_FILE_BYTES,
    maxTotalBytes: MAX_TOTAL_FILE_BYTES,
    mimeMap: MIME_MAP,
  });
  return `
import base64, json, os
cfg = json.loads(${JSON.stringify(payload)})
script_path = cfg['scriptPath']
pre_snap = cfg['preSnap']
explicit = cfg['outputFiles']
max_files = cfg['maxFiles']
max_file_bytes = cfg['maxFileBytes']
max_total_bytes = cfg['maxTotalBytes']
mime_map = cfg['mimeMap']

try:
    if os.path.exists(script_path):
        os.remove(script_path)
except Exception:
    pass

allowed_roots = (os.path.realpath('/workspace') + os.sep, os.path.realpath('/tmp') + os.sep)
candidates = []
seen = set()

def add_candidate(raw_path, check_snap):
    if not isinstance(raw_path, str) or not raw_path.strip():
        return
    rp = os.path.realpath(raw_path)
    if not rp.startswith(allowed_roots):
        skipped.append({'name': os.path.basename(raw_path) or raw_path, 'path': raw_path, 'reason': 'path_outside_allowed_roots'})
        return
    if rp in seen:
        return
    if not os.path.isfile(rp):
        if not check_snap:
            skipped.append({'name': os.path.basename(raw_path) or raw_path, 'path': raw_path, 'reason': 'not_found'})
        return
    try:
        st = os.stat(rp)
    except Exception:
        return
    if check_snap:
        prev = pre_snap.get(rp)
        if prev is not None and prev[0] == st.st_size and prev[1] == st.st_mtime_ns:
            return
    seen.add(rp)
    candidates.append((rp, st.st_size))

skipped = []
if os.path.isdir('/workspace/out'):
    for root, _, fns in os.walk('/workspace/out'):
        for fn in sorted(fns):
            add_candidate(os.path.join(root, fn), True)

for raw in explicit:
    add_candidate(raw, False)

out_files = []
total_bytes = 0
for rp, size in candidates:
    name = os.path.basename(rp)
    if len(out_files) >= max_files:
        skipped.append({'name': name, 'path': rp, 'size': size, 'reason': 'max_files_exceeded'})
        continue
    if size > max_file_bytes:
        skipped.append({'name': name, 'path': rp, 'size': size, 'reason': 'file_too_large'})
        continue
    if total_bytes + size > max_total_bytes:
        skipped.append({'name': name, 'path': rp, 'size': size, 'reason': 'total_size_exceeded'})
        continue
    try:
        with open(rp, 'rb') as f:
            raw_bytes = f.read()
        ext = os.path.splitext(name)[1].lower()
        mime = mime_map.get(ext, 'application/octet-stream')
        out_files.append({
            'name': name,
            'path': rp,
            'mime': mime,
            'size': len(raw_bytes),
            'base64': base64.b64encode(raw_bytes).decode('ascii'),
        })
        total_bytes += len(raw_bytes)
    except Exception as e:
        skipped.append({'name': name, 'path': rp, 'size': size, 'reason': f'read_error:{e}'})

print('${FILES_START_MARKER}')
print(json.dumps({'files': out_files, 'skippedFiles': skipped}))
print('${FILES_END_MARKER}')
`.trim();
}

function generateExecId() {
  const ts = Date.now().toString(36);
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${ts}_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`;
  }
  return `${ts}_${Math.random().toString(16).slice(2, 10)}`;
}

async function handleProbe(context, body, runtimeShape) {
  const conversationId = (context && context.conversation_id) || getHeader(context.request, 'Makers-Conversation-Id') || null;
  const commands = context && context.sandbox && context.sandbox.commands;
  if (!commands || typeof commands.run !== 'function') {
    return json({
      ok: true,
      action: 'probe',
      conversation_id: conversationId,
      sandboxAvailable: false,
      runtimeShape,
    }, 200);
  }

  const probePyB64 = toBase64(buildProbePythonScript());
  const cmd = `python3 -c "import base64; exec(base64.b64decode('${probePyB64}').decode('utf-8'))"`;

  const t0 = Date.now();
  const rawRes = await commands.run(cmd, { timeout: 45 });
  const durationMs = Date.now() - t0;
  const norm = normalizeCmdResult(rawRes);
  const parsed = extractMarkedJson(norm.stdout, PROBE_START_MARKER, PROBE_END_MARKER);
  const outTrunc = truncateText(norm.stdout);
  const errTrunc = truncateText(norm.stderr);

  const response = {
    ok: true,
    action: 'probe',
    conversation_id: conversationId,
    sandboxAvailable: true,
    durationMs,
    runtimeShape,
    probe: {
      exitCode: norm.exitCode,
      parsed,
      stdout: outTrunc.text,
      stderr: errTrunc.text,
    },
  };

  if (body && body.pip_test === true) {
    const p0 = Date.now();
    let pipRaw = await commands.run('python3 -m pip install --no-cache-dir --dry-run openpyxl', { timeout: 45 });
    let pipNorm = normalizeCmdResult(pipRaw);
    if (pipNorm.exitCode !== 0 && /no such option:\s*--dry-run/i.test(pipNorm.stderr + pipNorm.stdout)) {
      pipRaw = await commands.run('python3 -m pip index versions openpyxl', { timeout: 45 });
      pipNorm = normalizeCmdResult(pipRaw);
    }
    response.pipTest = {
      exitCode: pipNorm.exitCode,
      durationMs: Date.now() - p0,
      stdout: truncateText(pipNorm.stdout, 4096).text,
      stderr: truncateText(pipNorm.stderr, 4096).text,
    };
  }

  if (body && body.browser_test === true) {
    const browser = context && context.sandbox && context.sandbox.browser;
    response.browserTest = {
      available: Boolean(browser),
      methods: browser ? listObjectKeys(browser) : [],
    };
  }

  return json(response, 200);
}

async function handleExec(context, body, runtimeShape) {
  const conversationId = (context && context.conversation_id) || getHeader(context.request, 'Makers-Conversation-Id') || null;
  const commands = context && context.sandbox && context.sandbox.commands;
  if (!commands || typeof commands.run !== 'function') {
    return json({
      ok: false,
      error: 'Sandbox runtime is not available on this deployment.',
      runtimeShape,
    }, 503);
  }

  const language = body && typeof body.language === 'string' ? body.language.trim().toLowerCase() : '';
  if (language !== 'python' && language !== 'bash') {
    return json({ ok: false, error: 'Invalid "language": must be "python" or "bash".' }, 400);
  }

  const code = body && typeof body.code === 'string' ? body.code : '';
  if (!code.trim()) {
    return json({ ok: false, error: 'Field "code" must be a non-empty string.' }, 400);
  }
  const codeBytes = new TextEncoder().encode(code).byteLength;
  if (codeBytes > MAX_CODE_BYTES) {
    return json({ ok: false, error: `Field "code" exceeds ${MAX_CODE_BYTES} byte limit.` }, 400);
  }

  const rawTimeout = Number(body && body.timeout);
  const timeoutSec = Number.isFinite(rawTimeout)
    ? Math.max(MIN_EXEC_TIMEOUT_SEC, Math.min(MAX_EXEC_TIMEOUT_SEC, Math.round(rawTimeout)))
    : DEFAULT_EXEC_TIMEOUT_SEC;

  const rawOutputFiles = body && body.output_files;
  let outputFiles = [];
  if (rawOutputFiles !== undefined) {
    if (!Array.isArray(rawOutputFiles) || rawOutputFiles.some((p) => typeof p !== 'string')) {
      return json({ ok: false, error: 'Field "output_files" must be an array of strings.' }, 400);
    }
    outputFiles = rawOutputFiles.slice(0, MAX_OUTPUT_FILE_ARGS);
  }

  const execId = generateExecId();
  const ext = language === 'python' ? '.py' : '.sh';
  const scriptPath = `/tmp/_zen_exec_${execId}${ext}`;
  const codeB64 = toBase64(code);

  // 1. Ensure /workspace/out exists, capture pre-execution snapshot, and write script losslessly via base64.
  const prePyB64 = toBase64(buildExecPrePythonScript(scriptPath, codeB64));
  const preRaw = await commands.run(
    `python3 -c "import base64; exec(base64.b64decode('${prePyB64}').decode('utf-8'))"`,
    { timeout: 15 }
  );
  const preNorm = normalizeCmdResult(preRaw);
  const preSnap = extractMarkedJson(preNorm.stdout, SNAP_START_MARKER, SNAP_END_MARKER) || {};
  if (preNorm.exitCode !== 0) {
    return json({
      ok: false,
      error: 'Failed to prepare sandbox workspace for execution.',
      detail: truncateText(preNorm.stderr || preNorm.stdout, 2048).text,
    }, 500);
  }

  // 2. Execute script in /workspace with bounded timeout.
  const runCmd = language === 'python' ? `python3 ${scriptPath}` : `bash ${scriptPath}`;
  const t0 = Date.now();
  const execRaw = await commands.run(runCmd, { cwd: '/workspace', timeout: timeoutSec });
  const durationMs = Date.now() - t0;
  const execNorm = normalizeCmdResult(execRaw);
  const outTrunc = truncateText(execNorm.stdout);
  const errTrunc = truncateText(execNorm.stderr);

  // 3. Collect newly created/modified /workspace/out files plus explicit output_files (binary-safe base64), and clean up script.
  const collectPyB64 = toBase64(buildExecCollectPythonScript(scriptPath, preSnap, outputFiles));
  const collectRaw = await commands.run(
    `python3 -c "import base64; exec(base64.b64decode('${collectPyB64}').decode('utf-8'))"`,
    { timeout: 30 }
  );
  const collectNorm = normalizeCmdResult(collectRaw);
  const collected = extractMarkedJson(collectNorm.stdout, FILES_START_MARKER, FILES_END_MARKER) || {
    files: [],
    skippedFiles: [],
  };

  return json({
    ok: true,
    action: 'exec',
    conversation_id: conversationId,
    exitCode: execNorm.exitCode,
    durationMs,
    stdout: outTrunc.text,
    stderr: errTrunc.text,
    stdoutTruncated: outTrunc.truncated,
    stderrTruncated: errTrunc.truncated,
    files: Array.isArray(collected.files) ? collected.files : [],
    skippedFiles: Array.isArray(collected.skippedFiles) ? collected.skippedFiles : [],
  }, 200);
}

export function onRequestOptions() {
  return new Response(null, { status: 204, headers: CORS });
}

export async function onRequestPost(context) {
  try {
    const { request, env } = context;

    const auth = await authenticateRequest(request, env);
    if (!auth.ok) {
      return json({ ok: false, error: auth.error }, auth.status);
    }

    const bodyBuf = await readRequestBodyBytes(request);
    if (!bodyBuf || bodyBuf.byteLength === 0) {
      return json({ ok: false, error: 'Request body must not be empty.' }, 400);
    }

    let body;
    try {
      const rawText = new TextDecoder('utf-8').decode(bodyBuf);
      body = JSON.parse(rawText);
    } catch (_) {
      return json({ ok: false, error: 'Invalid JSON payload.' }, 400);
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return json({ ok: false, error: 'JSON body must be an object.' }, 400);
    }

    const runtimeShape = inspectRuntimeShape(context);
    const action = body.action === undefined || body.action === null || body.action === ''
      ? 'probe'
      : String(body.action).trim().toLowerCase();

    if (action === 'probe') {
      return await handleProbe(context, body, runtimeShape);
    }
    if (action === 'exec') {
      return await handleExec(context, body, runtimeShape);
    }
    return json({ ok: false, error: `Unsupported action "${action}". Expected "probe" or "exec".` }, 400);
  } catch (fatalErr) {
    return json({
      ok: false,
      error: 'Sandbox endpoint internal error.',
      detail: String(fatalErr && fatalErr.message ? fatalErr.message : fatalErr),
    }, 500);
  }
}

export async function onRequest(context) {
  const method = (context.request.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') return onRequestOptions(context);
  if (method === 'POST') return onRequestPost(context);
  return json({ ok: false, error: `Method ${method} not allowed.` }, 405);
}
