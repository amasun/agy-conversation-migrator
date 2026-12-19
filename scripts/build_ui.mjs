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
:root{color-scheme:light dark;
--bg-1:var(--color-background-primary,#14161a);--bg-2:var(--color-background-secondary,#1d2026);--bg-3:var(--color-background-tertiary,#262a33);
--fg-1:var(--color-text-primary,#f3f4f6);--fg-2:var(--color-text-secondary,#9ca3af);--border:var(--color-border-primary,rgba(255,255,255,.12));
--accent:var(--color-background-info,#2563eb);--accent-text:var(--color-text-inverse,#fff);--danger:var(--color-text-danger,#ef4444);--success:var(--color-text-success,#22c55e);
--font:var(--font-sans,-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",system-ui,sans-serif)}
*{box-sizing:border-box}
html,body{margin:0;height:100%;background:var(--bg-1);color:var(--fg-1);font-family:var(--font);font-size:13px;line-height:1.45}
.shell{display:flex;flex-direction:column;gap:10px;padding:14px;height:100%;overflow-y:auto}
.head-label{font-size:11px;color:var(--fg-2)}
.head-title{font-size:15px;font-weight:600;margin-top:2px;word-break:break-word}
.head-sub{font-size:11px;color:var(--fg-2);margin-top:2px}
.locate{margin-top:8px;align-items:center}
.list{display:flex;flex-direction:column;gap:6px}
.row{border:1px solid var(--border);border-radius:9px;background:var(--bg-2);overflow:hidden}
.row.confirming{border-color:var(--accent)}
.row-main{width:100%;display:flex;flex-direction:column;align-items:flex-start;gap:1px;text-align:left;background:transparent;color:var(--fg-1);border:0;padding:10px 12px;cursor:pointer;font:inherit}
.row-main:hover{background:var(--bg-3)}
.row-name{font-weight:600}
.row-path{font-size:11px;color:var(--fg-2);word-break:break-all}
.row-actions{display:flex;gap:6px;padding:0 12px 10px}
.btn{border:1px solid var(--border);border-radius:7px;padding:6px 12px;font:inherit;font-size:12px;font-weight:500;cursor:pointer;background:var(--bg-3);color:var(--fg-1)}
.btn:disabled{opacity:.55;cursor:not-allowed}
.btn-primary{background:var(--accent);color:var(--accent-text);border-color:transparent;font-weight:600}
.input,select,textarea{width:100%;border:1px solid var(--border);border-radius:7px;background:var(--bg-1);color:var(--fg-1);padding:7px 9px;font:inherit;outline:none}
.input:focus,select:focus,textarea:focus{border-color:var(--accent)}
textarea{resize:vertical}
.empty{text-align:center;color:var(--fg-2);padding:18px 8px}
.notice{border:1px solid var(--border);border-radius:8px;padding:9px 11px;background:var(--bg-2)}
.notice-success{border-color:var(--success)}.notice-error{border-color:var(--danger)}.notice-info{border-color:var(--accent)}
.notice-detail{margin-top:3px;color:var(--fg-2);font-size:11.5px;word-break:break-all}
.more{border-top:1px solid var(--border);padding-top:8px}
.more summary{cursor:pointer;color:var(--fg-2);font-size:12px;user-select:none}
.more-body{display:flex;flex-direction:column;gap:9px;margin-top:10px}
.field{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--fg-2)}
.inline{display:flex;gap:8px;align-items:flex-end;flex-wrap:wrap}
.grow{flex:1;min-width:90px}
.chk{display:inline-flex;align-items:center;gap:5px;font-size:12px;color:var(--fg-2);white-space:nowrap}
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
