import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

interface ProjectItem {
  id: string;
  name: string;
  folders: string[];
  updatedAt?: string;
}

interface ConversationItem {
  id: string;
  title: string;
  projectId: string;
  projectName: string;
  archived?: boolean;
  updateTime?: string;
}

interface AppStatePayload {
  projects?: ProjectItem[];
  conversations?: ConversationItem[];
  currentConversationId?: string;
}

interface ToolCallResultLike {
  isError?: boolean;
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
}

const state = {
  projects: [] as ProjectItem[],
  conversations: [] as ConversationItem[],
  currentConversationId: '',
  selectedConvId: '',
  targetProjectId: '',
  customTitle: '',
  summary: '',
  model: 'flash' as 'flash' | 'flash_lite' | 'pro',
  archiveOriginal: true,
  includeArchived: false,
  searchQuery: '',
  showFolderPanel: false,
  parentDir: '~/Documents/Xcoding',
  folderName: '',
  loading: false,
  migrating: false,
  creatingFolder: false,
  notice: null as null | { kind: 'success' | 'error' | 'info'; title: string; detail?: string },
};

const app = new App({ name: 'Conversation Migrator', version: '1.1.0' }, {});

function parseStructured<T>(result: ToolCallResultLike | undefined): T | null {
  if (!result) return null;
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent as T;
  }
  const textBlock = result.content?.find((c) => c.type === 'text' && typeof c.text === 'string');
  if (textBlock?.text) {
    try {
      return JSON.parse(textBlock.text) as T;
    } catch {
      return null;
    }
  }
  return null;
}

function applyPayload(payload: AppStatePayload | null, preserveSelection = false): void {
  if (!payload) return;
  if (Array.isArray(payload.projects)) {
    state.projects = payload.projects;
  }
  if (Array.isArray(payload.conversations)) {
    state.conversations = payload.conversations;
  }
  if (typeof payload.currentConversationId === 'string') {
    state.currentConversationId = payload.currentConversationId;
  }

  const hasSelected = preserveSelection && state.conversations.some((c) => c.id === state.selectedConvId);
  if (!hasSelected) {
    const current = state.conversations.find((c) => c.id === state.currentConversationId);
    const chosen = current ?? state.conversations[0];
    if (chosen) {
      state.selectedConvId = chosen.id;
      state.customTitle = chosen.title;
    } else {
      state.selectedConvId = '';
      state.customTitle = '';
    }
  }

  if (!state.projects.some((p) => p.id === state.targetProjectId)) {
    const selectedConv = state.conversations.find((c) => c.id === state.selectedConvId);
    const candidate = state.projects.find((p) => p.id !== selectedConv?.projectId) ?? state.projects[0];
    state.targetProjectId = candidate?.id ?? '';
  }

  render();
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function shortFolder(uri: string | undefined): string {
  if (!uri) return '';
  try {
    return decodeURIComponent(uri.replace(/^file:\/\//, ''));
  } catch {
    return uri.replace(/^file:\/\//, '');
  }
}

function filteredConversations(): ConversationItem[] {
  const q = state.searchQuery.trim().toLowerCase();
  if (!q) return state.conversations;
  return state.conversations.filter(
    (c) =>
      c.title.toLowerCase().includes(q) ||
      c.projectName.toLowerCase().includes(q) ||
      c.id.toLowerCase().includes(q),
  );
}

async function refreshState(): Promise<void> {
  if (state.loading) return;
  state.loading = true;
  state.notice = null;
  render();
  try {
    const result = (await app.callServerTool({
      name: 'app_refresh_state',
      arguments: { includeArchived: state.includeArchived },
    })) as ToolCallResultLike;
    const payload = parseStructured<AppStatePayload & { error?: string }>(result);
    if (result.isError || payload?.error) {
      state.notice = { kind: 'error', title: '刷新失败', detail: payload?.error ?? '未知错误' };
    } else {
      applyPayload(payload, true);
    }
  } catch (err) {
    state.notice = { kind: 'error', title: '刷新失败', detail: err instanceof Error ? err.message : String(err) };
  } finally {
    state.loading = false;
    render();
  }
}

async function createFolder(): Promise<void> {
  if (state.creatingFolder) return;
  const folderName = state.folderName.trim();
  if (!folderName) {
    state.notice = { kind: 'error', title: '请输入文件夹名称' };
    render();
    return;
  }
  state.creatingFolder = true;
  state.notice = null;
  render();
  try {
    const result = (await app.callServerTool({
      name: 'app_create_folder',
      arguments: {
        parentDir: state.parentDir.trim() || '~/Documents/Xcoding',
        folderName,
      },
    })) as ToolCallResultLike;
    const payload = parseStructured<{ ok?: boolean; path?: string; error?: string }>(result);
    if (!payload?.ok) {
      state.notice = { kind: 'error', title: '创建目录失败', detail: payload?.error ?? '未知错误' };
    } else {
      state.folderName = '';
      state.notice = {
        kind: 'info',
        title: '本地目录已创建',
        detail: `${payload.path ?? ''}\n请在 Antigravity 左侧项目栏点击「+」添加该目录，然后点击本面板「刷新」。`,
      };
    }
  } catch (err) {
    state.notice = { kind: 'error', title: '创建目录失败', detail: err instanceof Error ? err.message : String(err) };
  } finally {
    state.creatingFolder = false;
    render();
  }
}

async function runMigration(): Promise<void> {
  if (state.migrating) return;
  if (!state.selectedConvId) {
    state.notice = { kind: 'error', title: '请先选择要迁移的对话' };
    render();
    return;
  }
  if (!state.targetProjectId) {
    state.notice = { kind: 'error', title: '请先选择目标项目' };
    render();
    return;
  }

  state.migrating = true;
  state.notice = null;
  render();
  try {
    const args: Record<string, unknown> = {
      conversationId: state.selectedConvId,
      targetProject: state.targetProjectId,
      model: state.model,
      keepOriginal: !state.archiveOriginal,
    };
    if (state.customTitle.trim()) args.title = state.customTitle.trim();
    if (state.summary.trim()) args.summary = state.summary.trim();

    const result = (await app.callServerTool({
      name: 'app_migrate_conversation',
      arguments: args,
    })) as ToolCallResultLike;
    const payload = parseStructured<{
      ok?: boolean;
      error?: string;
      result?: {
        newConversationId?: string;
        targetProjectName?: string;
        sourceArchived?: boolean;
      };
    }>(result);

    if (!payload?.ok || !payload.result) {
      state.notice = { kind: 'error', title: '迁移失败', detail: payload?.error ?? '未知错误' };
    } else {
      const r = payload.result;
      state.summary = '';
      state.notice = {
        kind: 'success',
        title: `已迁移到「${r.targetProjectName ?? '目标项目'}」`,
        detail: `新对话 ID: ${r.newConversationId ?? ''}\n原对话: ${r.sourceArchived ? '已归档' : '已保留'}`,
      };
      // Refresh list silently to reflect archive/new conversation state
      try {
        const ref = (await app.callServerTool({
          name: 'app_refresh_state',
          arguments: { includeArchived: state.includeArchived },
        })) as ToolCallResultLike;
        applyPayload(parseStructured<AppStatePayload>(ref), false);
      } catch {
        // Keep success notice visible even if refresh fails
      }
    }
  } catch (err) {
    state.notice = { kind: 'error', title: '迁移失败', detail: err instanceof Error ? err.message : String(err) };
  } finally {
    state.migrating = false;
    render();
  }
}

function renderNotice(): string {
  if (!state.notice) return '';
  const cls = `notice notice-${state.notice.kind}`;
  const detail = state.notice.detail
    ? `<div class="notice-detail">${escapeHtml(state.notice.detail).replace(/\n/g, '<br>')}</div>`
    : '';
  return `<div class="${cls}"><div class="notice-title">${escapeHtml(state.notice.title)}</div>${detail}</div>`;
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;

  const activeConv = state.conversations.find((c) => c.id === state.selectedConvId);
  const convList = filteredConversations();
  const canMigrate = Boolean(state.selectedConvId && state.targetProjectId && !state.migrating);

  const projectOptions = state.projects
    .map((p) => {
      const folderHint = p.folders?.[0] ? ` — ${shortFolder(p.folders[0])}` : '';
      const selected = p.id === state.targetProjectId ? 'selected' : '';
      return `<option value="${escapeHtml(p.id)}" ${selected}>${escapeHtml(p.name + folderHint)}</option>`;
    })
    .join('');

  const convCards =
    convList.length === 0
      ? `<div class="empty">没有匹配的对话</div>`
      : convList
          .map((c) => {
            const isSelected = c.id === state.selectedConvId;
            const isCurrent = c.id === state.currentConversationId;
            return `
              <button type="button" class="conv-card ${isSelected ? 'selected' : ''}" data-conv-id="${escapeHtml(c.id)}">
                <div class="conv-title">${escapeHtml(c.title || '未命名对话')}</div>
                <div class="conv-meta">
                  <span class="badge">${escapeHtml(c.projectName || c.projectId)}</span>
                  ${isCurrent ? '<span class="badge badge-accent">当前</span>' : ''}
                  ${c.archived ? '<span class="badge badge-muted">已归档</span>' : ''}
                </div>
              </button>`;
          })
          .join('');

  root.innerHTML = `
    <div class="shell">
      <header class="topbar">
        <div class="brand">
          <div class="brand-title">对话迁移</div>
          <div class="brand-sub">${state.projects.length} 个项目 · ${state.conversations.length} 条对话</div>
        </div>
        <div class="topbar-actions">
          <button type="button" class="btn btn-secondary" id="btn-toggle-folder">${state.showFolderPanel ? '收起目录' : '新建本地目录'}</button>
          <button type="button" class="btn btn-secondary" id="btn-refresh" ${state.loading ? 'disabled' : ''}>${state.loading ? '刷新中…' : '刷新'}</button>
        </div>
      </header>

      <main class="content">
        ${renderNotice()}

        ${
          state.showFolderPanel
            ? `
          <section class="panel">
            <div class="section-title">新建本地项目目录</div>
            <div class="field-row">
              <label class="field flex-1">
                <span>父目录</span>
                <input id="input-parent-dir" type="text" value="${escapeHtml(state.parentDir)}" placeholder="~/Documents/Xcoding" />
              </label>
              <label class="field flex-1">
                <span>新目录名</span>
                <input id="input-folder-name" type="text" value="${escapeHtml(state.folderName)}" placeholder="例如 MyNewApp" />
              </label>
            </div>
            <div class="folder-footer">
              <span class="hint">官方未开放新建项目 API，创建目录后请在左侧项目栏点「+」添加并点击「刷新」。</span>
              <button type="button" class="btn btn-primary-soft" id="btn-create-folder" ${state.creatingFolder ? 'disabled' : ''}>${state.creatingFolder ? '创建中…' : '创建目录'}</button>
            </div>
          </section>`
            : ''
        }

        <section class="panel">
          <div class="section-header">
            <div class="section-title">1. 选择源对话</div>
            <label class="checkbox-inline">
              <input id="chk-include-archived" type="checkbox" ${state.includeArchived ? 'checked' : ''} />
              <span>显示已归档</span>
            </label>
          </div>
          <input id="input-search" class="search-input" type="search" value="${escapeHtml(state.searchQuery)}" placeholder="搜索标题、项目名或 ID…" />
          <div class="conv-list">${convCards}</div>
        </section>

        <section class="panel">
          <div class="section-title">2. 目标项目与选项</div>
          <label class="field">
            <span>目标项目</span>
            <select id="select-target-project">
              ${projectOptions || '<option value="">（暂无可用项目）</option>'}
            </select>
          </label>
          <div class="field-row">
            <label class="field flex-2">
              <span>新对话标题</span>
              <input id="input-title" type="text" value="${escapeHtml(state.customTitle)}" placeholder="${escapeHtml(activeConv?.title ?? '默认沿用原标题')}" />
            </label>
            <label class="field flex-1">
              <span>模型档位</span>
              <select id="select-model">
                <option value="flash" ${state.model === 'flash' ? 'selected' : ''}>flash</option>
                <option value="flash_lite" ${state.model === 'flash_lite' ? 'selected' : ''}>flash_lite</option>
                <option value="pro" ${state.model === 'pro' ? 'selected' : ''}>pro</option>
              </select>
            </label>
          </div>
          <label class="field">
            <span>交接摘要（可选，留空自动提取最近对话摘录）</span>
            <textarea id="input-summary" rows="3" placeholder="可填写关键目标、已确认决策、相关文件路径…">${escapeHtml(state.summary)}</textarea>
          </label>
          <label class="checkbox-inline">
            <input id="chk-archive" type="checkbox" ${state.archiveOriginal ? 'checked' : ''} />
            <span>迁移完成后自动归档原对话</span>
          </label>
        </section>
      </main>

      <footer class="bottom-bar">
        <div class="bottom-meta">
          ${
            activeConv
              ? `将「<strong>${escapeHtml(activeConv.title)}</strong>」迁移到「<strong>${escapeHtml(
                  state.projects.find((p) => p.id === state.targetProjectId)?.name ?? '未选择',
                )}</strong>」`
              : '请选择要迁移的源对话与目标项目'
          }
        </div>
        <button type="button" class="btn btn-primary" id="btn-migrate" ${canMigrate ? '' : 'disabled'}>
          ${state.migrating ? '<span class="spinner"></span>迁移中…' : '一键迁移对话'}
        </button>
      </footer>
    </div>
  `;

  bindEvents();
}

function bindEvents(): void {
  document.getElementById('btn-refresh')?.addEventListener('click', () => void refreshState());
  document.getElementById('btn-toggle-folder')?.addEventListener('click', () => {
    state.showFolderPanel = !state.showFolderPanel;
    render();
  });
  document.getElementById('btn-create-folder')?.addEventListener('click', () => void createFolder());
  document.getElementById('btn-migrate')?.addEventListener('click', () => void runMigration());

  document.getElementById('input-parent-dir')?.addEventListener('input', (e) => {
    state.parentDir = (e.target as HTMLInputElement).value;
  });
  document.getElementById('input-folder-name')?.addEventListener('input', (e) => {
    state.folderName = (e.target as HTMLInputElement).value;
  });

  document.getElementById('input-search')?.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    state.searchQuery = input.value;
    const pos = input.selectionStart ?? state.searchQuery.length;
    render();
    const next = document.getElementById('input-search') as HTMLInputElement | null;
    next?.focus();
    next?.setSelectionRange(pos, pos);
  });

  document.getElementById('chk-include-archived')?.addEventListener('change', (e) => {
    state.includeArchived = (e.target as HTMLInputElement).checked;
    void refreshState();
  });

  document.querySelectorAll<HTMLButtonElement>('.conv-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.convId ?? '';
      state.selectedConvId = id;
      const conv = state.conversations.find((c) => c.id === id);
      if (conv) state.customTitle = conv.title;
      state.notice = null;
      render();
    });
  });

  document.getElementById('select-target-project')?.addEventListener('change', (e) => {
    state.targetProjectId = (e.target as HTMLSelectElement).value;
    render();
  });

  document.getElementById('input-title')?.addEventListener('input', (e) => {
    state.customTitle = (e.target as HTMLInputElement).value;
  });

  document.getElementById('select-model')?.addEventListener('change', (e) => {
    state.model = (e.target as HTMLSelectElement).value as 'flash' | 'flash_lite' | 'pro';
  });

  document.getElementById('input-summary')?.addEventListener('input', (e) => {
    state.summary = (e.target as HTMLTextAreaElement).value;
  });

  document.getElementById('chk-archive')?.addEventListener('change', (e) => {
    state.archiveOriginal = (e.target as HTMLInputElement).checked;
  });
}

// Register handlers BEFORE connect() so no initial notification is missed.
app.ontoolresult = (result) => {
  applyPayload(parseStructured<AppStatePayload>(result as ToolCallResultLike));
};

app.onhostcontextchanged = (ctx) => {
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
};

async function init(): Promise<void> {
  render();
  try {
    await app.connect();
    const ctx = app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    if (state.projects.length === 0 && state.conversations.length === 0) {
      await refreshState();
    }
  } catch (err) {
    state.notice = {
      kind: 'error',
      title: '无法连接到宿主',
      detail: err instanceof Error ? err.message : String(err),
    };
    render();
  }
}

void init();
