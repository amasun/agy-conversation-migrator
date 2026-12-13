#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = dirname(SCRIPT_DIR);
const ENTRY_TS = join(PLUGIN_ROOT, 'ui', 'src', 'app.ts');
const OUT_DIR = join(PLUGIN_ROOT, 'ui', 'dist');
const OUT_HTML = join(OUT_DIR, 'app.html');
const CACHE_DIR = join(homedir(), 'Library', 'Caches', 'dev-builds', 'conversation-migrator-ui');
const BUNDLE_JS = join(CACHE_DIR, 'bundle.js');

function ensureDeps() {
  mkdirSync(CACHE_DIR, { recursive: true });
  const extAppsDir = join(CACHE_DIR, 'node_modules', '@modelcontextprotocol', 'ext-apps');
  const esbuildBin = join(CACHE_DIR, 'node_modules', '.bin', 'esbuild');
  if (!existsSync(extAppsDir) || !existsSync(esbuildBin)) {
    console.log(`Installing build deps into ${CACHE_DIR} ...`);
    execFileSync(
      'npm',
      ['install', '--no-audit', '--no-fund', '@modelcontextprotocol/ext-apps', 'esbuild'],
      { cwd: CACHE_DIR, stdio: 'inherit' },
    );
  }
  return esbuildBin;
}

const esbuildBin = ensureDeps();
execFileSync(
  esbuildBin,
  [
    ENTRY_TS,
    '--bundle',
    '--format=iife',
    '--target=es2022',
    '--minify',
    `--outfile=${BUNDLE_JS}`,
  ],
  {
    cwd: CACHE_DIR,
    env: { ...process.env, NODE_PATH: join(CACHE_DIR, 'node_modules') },
    stdio: 'inherit',
  },
);

const jsCode = readFileSync(BUNDLE_JS, 'utf-8');

const css = `
:root {
  color-scheme: light dark;
  --bg-1: var(--color-background-primary, #14161a);
  --bg-2: var(--color-background-secondary, #1d2026);
  --bg-3: var(--color-background-tertiary, #262a33);
  --fg-1: var(--color-text-primary, #f3f4f6);
  --fg-2: var(--color-text-secondary, #9ca3af);
  --border: var(--color-border-primary, rgba(255, 255, 255, 0.12));
  --accent: var(--color-background-info, #2563eb);
  --accent-text: var(--color-text-inverse, #ffffff);
  --danger: var(--color-text-danger, #ef4444);
  --success: var(--color-text-success, #22c55e);
  --warning: var(--color-text-warning, #f59e0b);
  --font: var(--font-sans, -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", system-ui, sans-serif);
}
* { box-sizing: border-box; }
html, body {
  margin: 0;
  padding: 0;
  height: 100%;
  background: var(--bg-1);
  color: var(--fg-1);
  font-family: var(--font);
  font-size: 13px;
  line-height: 1.45;
}
.shell {
  display: flex;
  flex-direction: column;
  height: 100vh;
  max-height: 100%;
}
.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-2);
  flex-shrink: 0;
}
.brand-title { font-size: 14px; font-weight: 600; }
.brand-sub { font-size: 11px; color: var(--fg-2); margin-top: 1px; }
.topbar-actions { display: flex; gap: 6px; }
.content {
  flex: 1;
  overflow-y: auto;
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.panel {
  background: var(--bg-2);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.section-title { font-size: 12px; font-weight: 600; color: var(--fg-1); }
.search-input, input[type="text"], select, textarea {
  width: 100%;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--bg-1);
  color: var(--fg-1);
  padding: 7px 9px;
  font: inherit;
  outline: none;
}
input:focus, select:focus, textarea:focus {
  border-color: var(--accent);
}
textarea { resize: vertical; min-height: 60px; }
.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--fg-2); }
.field-row { display: flex; gap: 8px; }
.flex-1 { flex: 1; }
.flex-2 { flex: 2; }
.conv-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
  padding-right: 2px;
}
.conv-card {
  width: 100%;
  text-align: left;
  background: var(--bg-1);
  color: var(--fg-1);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 10px;
  cursor: pointer;
  transition: border-color 0.12s, background 0.12s;
}
.conv-card:hover { background: var(--bg-3); }
.conv-card.selected {
  border-color: var(--accent);
  background: var(--bg-3);
}
.conv-title {
  font-size: 12.5px;
  font-weight: 500;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.conv-meta { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 4px; }
.badge {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--bg-3);
  color: var(--fg-2);
  border: 1px solid var(--border);
}
.badge-accent { color: var(--accent-text); background: var(--accent); border-color: transparent; }
.badge-muted { opacity: 0.75; }
.checkbox-inline {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--fg-2);
  cursor: pointer;
  user-select: none;
}
.folder-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.hint { font-size: 11px; color: var(--fg-2); }
.empty { text-align: center; color: var(--fg-2); padding: 18px 8px; font-size: 12px; }
.btn {
  border: 1px solid var(--border);
  border-radius: 7px;
  padding: 6px 11px;
  font: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}
.btn:disabled { opacity: 0.55; cursor: not-allowed; }
.btn-secondary { background: var(--bg-3); color: var(--fg-1); }
.btn-primary-soft { background: var(--bg-3); color: var(--fg-1); border-color: var(--accent); }
.btn-primary {
  background: var(--accent);
  color: var(--accent-text);
  border-color: transparent;
  padding: 8px 16px;
  font-weight: 600;
}
.bottom-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border-top: 1px solid var(--border);
  background: var(--bg-2);
  flex-shrink: 0;
}
.bottom-meta {
  font-size: 11.5px;
  color: var(--fg-2);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.notice {
  border-radius: 8px;
  padding: 9px 11px;
  border: 1px solid var(--border);
  background: var(--bg-2);
  font-size: 12px;
}
.notice-success { border-color: var(--success); }
.notice-error { border-color: var(--danger); }
.notice-info { border-color: var(--accent); }
.notice-title { font-weight: 600; }
.notice-detail { margin-top: 3px; color: var(--fg-2); font-size: 11.5px; word-break: break-all; }
.spinner {
  width: 12px;
  height: 12px;
  border: 2px solid rgba(255, 255, 255, 0.35);
  border-top-color: #ffffff;
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }
`.trim();

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>对话迁移</title>
  <style>${css}</style>
</head>
<body>
  <div id="app"></div>
  <script>${jsCode.replace(/<\/script>/gi, '<\\/script>')}</script>
</body>
</html>
`;

mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(OUT_HTML, html, 'utf-8');
console.log(`Built ${OUT_HTML} (${Buffer.byteLength(html, 'utf-8')} bytes)`);
