#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = dirname(SCRIPT_DIR);
const PY_SCRIPT = join(PLUGIN_ROOT, 'scripts', 'migrate_conversation.py');
const UI_HTML_PATH = join(PLUGIN_ROOT, 'ui', 'dist', 'app.html');
const APP_URI = 'ui://conversation-migrator/app.html';
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function sendError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function jsonToolResponse(payload, textOverride, isError = false) {
  return {
    content: [{ type: 'text', text: textOverride ?? JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
    ...(isError ? { isError: true } : {}),
  };
}

async function runMigrator(args) {
  const { stdout } = await execFileAsync('python3', [PY_SCRIPT, ...args], {
    env: process.env,
    maxBuffer: 4 * 1024 * 1024,
  });
  return JSON.parse(stdout);
}

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function extractId(raw) {
  const m = String(raw || '').match(UUID_RE);
  return m ? m[0].toLowerCase() : '';
}

async function loadState(includeArchived = false, focusRaw = '') {
  const [projects, conversations] = await Promise.all([
    runMigrator(['list-projects']),
    runMigrator([
      'list-conversations',
      '--limit',
      '30',
      ...(includeArchived ? ['--include-archived'] : []),
    ]),
  ]);
  const focusId = extractId(focusRaw);
  let focusFound = false;
  let currentConversationId = '';
  let focusSource = 'recent';
  if (focusId) {
    if (!conversations.some((c) => c.id === focusId)) {
      try {
        const info = await runMigrator(['inspect', '--conversation-id', focusId, '--max-turns', '1']);
        conversations.unshift({
          id: info.id,
          title: info.title,
          projectId: info.projectId,
          projectName: info.projectName,
          archived: false,
        });
        focusFound = true;
      } catch {
        focusFound = false;
      }
    } else {
      focusFound = true;
    }
    if (focusFound) {
      currentConversationId = focusId;
      focusSource = 'id';
    }
  }
  if (!currentConversationId) {
    // The server process may hold a stale conversation id in its env, so prefer the most
    // recently updated non-archived conversation (list is ordered most-recent first).
    currentConversationId = conversations.find((c) => !c.archived)?.id || conversations[0]?.id || '';
  }
  return {
    projects,
    conversations,
    currentConversationId,
    focusSource,
    focusRequested: Boolean(focusId),
    focusFound,
  };
}

function expandHome(rawPath) {
  if (!rawPath) return homedir();
  if (rawPath === '~') return homedir();
  if (rawPath.startsWith('~/')) return join(homedir(), rawPath.slice(2));
  return rawPath;
}

const TOOLS = [
  {
    name: 'open_migrator',
    title: '迁移对话',
    description: '打开对话迁移交互面板，浏览所有项目与最近对话，并将对话迁移到目标项目。',
    inputSchema: {
      type: 'object',
      properties: {
        includeArchived: { type: 'boolean', description: '是否包含已归档对话' },
        conversationId: {
          type: 'string',
          description: '要预选的对话 ID（或 conversation:// 链接）。代理打开面板时应传入当前对话 ID。',
        },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { resourceUri: APP_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: '迁移对话', hideFloatingComposer: true },
          { type: 'global', title: '迁移对话' },
        ],
      },
    },
  },
  {
    name: 'app_refresh_state',
    title: '刷新对话与项目列表',
    description: 'App 内部调用：重新拉取项目列表与对话列表。',
    inputSchema: {
      type: 'object',
      properties: {
        includeArchived: { type: 'boolean' },
        focusId: { type: 'string' },
      },
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_migrate_conversation',
    title: '执行对话迁移',
    description: 'App 内部调用：将指定对话迁移到目标项目。',
    inputSchema: {
      type: 'object',
      properties: {
        conversationId: { type: 'string' },
        targetProject: { type: 'string' },
        title: { type: 'string' },
        summary: { type: 'string' },
        model: { type: 'string', enum: ['flash', 'flash_lite', 'pro'] },
        keepOriginal: { type: 'boolean' },
      },
      required: ['conversationId', 'targetProject'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'app_create_folder',
    title: '新建本地项目目录',
    description: 'App 内部调用：在指定父目录下创建一个新的空文件夹，便于随后添加到 Antigravity 项目。',
    inputSchema: {
      type: 'object',
      properties: {
        parentDir: { type: 'string' },
        folderName: { type: 'string' },
      },
      required: ['folderName'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['app'] } },
  },
];

async function handleToolCall(name, args = {}) {
  try {
    if (name === 'open_migrator') {
      const state = await loadState(Boolean(args.includeArchived), args.conversationId);
      const text = `已加载 ${state.projects.length} 个项目与 ${state.conversations.length} 条对话，请在「迁移对话」面板中操作。`;
      return jsonToolResponse(state, text);
    }

    if (name === 'app_refresh_state') {
      const state = await loadState(Boolean(args.includeArchived), args.focusId);
      return jsonToolResponse(state);
    }

    if (name === 'app_migrate_conversation') {
      const cliArgs = [
        'migrate',
        '--target-project',
        String(args.targetProject || ''),
        '--conversation-id',
        String(args.conversationId || ''),
        '--model',
        String(args.model || 'flash'),
      ];
      if (args.title) cliArgs.push('--title', String(args.title));
      if (args.summary) cliArgs.push('--summary', String(args.summary));
      if (args.keepOriginal) cliArgs.push('--keep-original');

      const result = await runMigrator(cliArgs);
      return jsonToolResponse({ ok: true, result });
    }

    if (name === 'app_create_folder') {
      const rawName = String(args.folderName || '').trim();
      if (
        !rawName ||
        rawName === '.' ||
        rawName === '..' ||
        rawName.includes('/') ||
        rawName.includes('\\') ||
        basename(rawName) !== rawName
      ) {
        return jsonToolResponse({ ok: false, error: '无效的文件夹名称（不能包含路径分隔符或 ..）' }, undefined, true);
      }
      const parent = resolve(expandHome(String(args.parentDir || '~/Documents/Xcoding')));
      const target = join(parent, rawName);
      mkdirSync(target, { recursive: true });
      return jsonToolResponse({ ok: true, path: target });
    }

    return jsonToolResponse({ ok: false, error: `Unknown tool: ${name}` }, undefined, true);
  } catch (err) {
    let message = err instanceof Error ? err.message : String(err);
    const detail = `${message}\n${err?.stderr ?? ''}`;
    if (/Connection refused|Cannot reach|URLError|ConnectionRefused/i.test(detail)) {
      message =
        '无法连接 Antigravity 语言服务（插件进程持有过期的连接信息，通常发生在应用/语言服务重启之后）。请完全退出并重新打开 Antigravity 后再试。';
    }
    return jsonToolResponse({ ok: false, error: message }, message, true);
  }
}

async function handleMessage(msg) {
  const { id, method, params } = msg;

  if (method === 'notifications/initialized' || id === undefined || id === null) {
    return;
  }

  if (method === 'initialize') {
    const protocolVersion =
      typeof params?.protocolVersion === 'string' && params.protocolVersion
        ? params.protocolVersion
        : DEFAULT_PROTOCOL_VERSION;
    sendResult(id, {
      protocolVersion,
      capabilities: {
        tools: {},
        resources: {},
      },
      serverInfo: {
        name: 'conversation-migrator',
        version: '1.2.0',
      },
    });
    return;
  }

  if (method === 'ping') {
    sendResult(id, {});
    return;
  }

  if (method === 'resources/list') {
    sendResult(id, {
      resources: [
        {
          uri: APP_URI,
          name: 'Conversation Migrator GUI',
          description: 'Interactive panel to migrate Antigravity conversations between projects.',
          mimeType: 'text/html;profile=mcp-app',
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    });
    return;
  }

  if (method === 'resources/read') {
    if (params?.uri !== APP_URI) {
      sendError(id, -32002, `Resource not found: ${params?.uri}`);
      return;
    }
    try {
      const html = readFileSync(UI_HTML_PATH, 'utf-8');
      sendResult(id, {
        contents: [
          {
            uri: APP_URI,
            mimeType: 'text/html;profile=mcp-app',
            text: html,
            _meta: { ui: { prefersBorder: false } },
          },
        ],
      });
    } catch (err) {
      sendError(id, -32603, `Failed to read UI HTML: ${err instanceof Error ? err.message : String(err)}`);
    }
    return;
  }

  if (method === 'tools/list') {
    sendResult(id, { tools: TOOLS });
    return;
  }

  if (method === 'tools/call') {
    const result = await handleToolCall(params?.name, params?.arguments || {});
    sendResult(id, result);
    return;
  }

  sendError(id, -32601, `Method not found: ${method}`);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const msg = JSON.parse(trimmed);
    void handleMessage(msg);
  } catch (err) {
    process.stderr.write(`Invalid JSON-RPC input: ${err instanceof Error ? err.message : String(err)}\n`);
  }
});
