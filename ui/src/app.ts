import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

interface ProjectItem {
  id: string;
  name: string;
  folders: string[];
}
interface ConversationItem {
  id: string;
  title: string;
  projectId: string;
  projectName: string;
  archived?: boolean;
}
interface AppStatePayload {
  projects?: ProjectItem[];
  conversations?: ConversationItem[];
  currentConversationId?: string;
  focusSource?: string;
  focusRequested?: boolean;
  focusFound?: boolean;
}
interface ToolResultLike {
  isError?: boolean;
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
}

const state = {
  projects: [] as ProjectItem[],
  conversations: [] as ConversationItem[],
  currentConversationId: '',
  selectedConvId: '',
  search: '',
  locateInput: '',
  focusSource: 'recent',
  confirmProjectId: '',
  busy: false,
  loading: true,
  // advanced
  customTitle: '',
  summary: '',
  model: 'flash',
  keepOriginal: false,
  includeArchived: false,
  parentDir: '~/Documents/Xcoding',
  folderName: '',
  notice: null as null | { kind: 'success' | 'error' | 'info'; title: string; detail?: string },
};

const app = new App({ name: 'Conversation Migrator', version: '1.2.0' }, {});

function parse<T>(r: ToolResultLike | undefined): T | null {
  if (!r) return null;
  if (r.structuredContent && typeof r.structuredContent === 'object') return r.structuredContent as T;
  const t = r.content?.find((c) => c.type === 'text' && c.text)?.text;
  if (t) {
    try {
      return JSON.parse(t) as T;
    } catch {
      return null;
    }
  }
  return null;
}

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function folderOf(p: ProjectItem): string {
  const f = p.folders?.[0];
  if (!f) return '';
  try {
    return decodeURIComponent(f.replace(/^file:\/\//, '')).replace(/^\/Users\/[^/]+/, '~');
  } catch {
    return f;
  }
}

function source(): ConversationItem | undefined {
  return state.conversations.find((c) => c.id === state.selectedConvId);
}

function applyPayload(p: AppStatePayload | null, keep = false): void {
  if (!p) return;
  if (p.projects) state.projects = p.projects;
  if (p.conversations) state.conversations = p.conversations;
  if (typeof p.currentConversationId === 'string') state.currentConversationId = p.currentConversationId;
  if (p.focusSource) state.focusSource = p.focusSource;
  if (p.focusRequested && p.focusFound) {
    state.selectedConvId = state.currentConversationId;
    state.customTitle = '';
  } else if (!(keep && state.conversations.some((c) => c.id === state.selectedConvId))) {
    const cur = state.conversations.find((c) => c.id === state.currentConversationId) ?? state.conversations[0];
    state.selectedConvId = cur?.id ?? '';
    state.customTitle = '';
  }
  render();
}

async function call<T>(name: string, args: Record<string, unknown>): Promise<T | null> {
  const r = (await app.callServerTool({ name, arguments: args })) as ToolResultLike;
  const parsed = parse<T>(r);
  if (!parsed) {
    const raw = r?.content?.find((c) => c.type === 'text')?.text ?? JSON.stringify(r);
    throw new Error(`${name} 返回无法解析: ${String(raw).slice(0, 300)}`);
  }
  return parsed;
}

async function refresh(keep = true, focusId = ''): Promise<void> {
  state.loading = true;
  render();
  try {
    const p = await call<AppStatePayload & { error?: string }>('app_refresh_state', {
      includeArchived: state.includeArchived,
      ...(focusId ? { focusId } : {}),
    });
    if (focusId && p && p.focusRequested && !p.focusFound) {
      state.notice = { kind: 'error', title: '未找到该对话 ID', detail: focusId };
    } else if (!p || p.error) {
      state.notice = { kind: 'error', title: '加载失败', detail: p?.error ?? '服务端未返回数据，请点「更多选项 → 刷新列表」重试' };
    } else {
      state.notice = null;
      applyPayload(p, keep);
    }
  } catch (e) {
    state.notice = { kind: 'error', title: '加载失败', detail: e instanceof Error ? e.message : String(e) };
  } finally {
    state.loading = false;
    render();
  }
}

async function migrate(projectId: string): Promise<void> {
  if (state.busy || !state.selectedConvId) return;
  state.busy = true;
  state.notice = null;
  render();
  try {
    const args: Record<string, unknown> = {
      conversationId: state.selectedConvId,
      targetProject: projectId,
      model: state.model,
      keepOriginal: state.keepOriginal,
    };
    if (state.customTitle.trim()) args.title = state.customTitle.trim();
    if (state.summary.trim()) args.summary = state.summary.trim();
    const p = await call<{
      ok?: boolean;
      error?: string;
      result?: { targetProjectName?: string; sourceArchived?: boolean };
    }>('app_migrate_conversation', args);
    if (!p?.ok || !p.result) {
      state.notice = { kind: 'error', title: '迁移失败', detail: p?.error ?? '未知错误' };
    } else {
      state.notice = {
        kind: 'success',
        title: `已迁移到「${p.result.targetProjectName ?? ''}」`,
        detail: `在目标项目中查看新对话。原对话${p.result.sourceArchived ? '已归档' : '已保留'}。`,
      };
      state.summary = '';
      state.customTitle = '';
      await refresh(false);
    }
  } catch (e) {
    state.notice = { kind: 'error', title: '迁移失败', detail: String(e) };
  } finally {
    state.busy = false;
    state.confirmProjectId = '';
    render();
  }
}

async function createFolder(): Promise<void> {
  const name = state.folderName.trim();
  if (!name) return;
  try {
    const p = await call<{ ok?: boolean; path?: string; error?: string }>('app_create_folder', {
      parentDir: state.parentDir.trim() || '~/Documents/Xcoding',
      folderName: name,
    });
    state.notice = p?.ok
      ? {
          kind: 'info',
          title: '目录已创建',
          detail: `${p.path}\n请在左侧项目栏点「+」添加该目录，然后点「刷新」。`,
        }
      : { kind: 'error', title: '创建失败', detail: p?.error };
    if (p?.ok) state.folderName = '';
  } catch (e) {
    state.notice = { kind: 'error', title: '创建失败', detail: String(e) };
  }
  render();
}

function render(): void {
  const root = document.getElementById('app');
  if (!root) return;
  const src = source();
  const q = state.search.trim().toLowerCase();
  const targets = state.projects.filter(
    (p) => p.id !== src?.projectId && (!q || p.name.toLowerCase().includes(q) || folderOf(p).toLowerCase().includes(q)),
  );

  const rows = targets
    .map((p) => {
      const confirming = state.confirmProjectId === p.id;
      return `<div class="row ${confirming ? 'confirming' : ''}">
        <button type="button" class="row-main" data-pick="${esc(p.id)}" ${state.busy ? 'disabled' : ''}>
          <span class="row-name">${esc(p.name)}</span>
          <span class="row-path">${esc(folderOf(p))}</span>
        </button>
        ${
          confirming
            ? `<div class="row-actions">
                 <button type="button" class="btn btn-primary" data-go="${esc(p.id)}" ${state.busy ? 'disabled' : ''}>${state.busy ? '迁移中…' : '确认迁移'}</button>
                 <button type="button" class="btn" data-cancel="1" ${state.busy ? 'disabled' : ''}>取消</button>
               </div>`
            : ''
        }
      </div>`;
    })
    .join('');

  const convOptions = state.conversations
    .map(
      (c) =>
        `<option value="${esc(c.id)}" ${c.id === state.selectedConvId ? 'selected' : ''}>${esc(
          (c.id === state.currentConversationId ? '（当前）' : '') + c.title + ' · ' + c.projectName,
        )}</option>`,
    )
    .join('');

  const n = state.notice;
  root.innerHTML = `
  <div class="shell">
    <div class="head">
      <div class="head-label">将对话迁移到</div>
      <div class="head-title">${esc(src?.title ?? (state.loading ? '加载中…' : state.conversations.length ? '请在「更多选项」选择对话' : '暂无对话（点「更多选项 → 刷新列表」）'))}</div>
      ${
        src
          ? `<div class="head-sub">当前所在：${esc(src.projectName)} · ${
              state.focusSource === 'id' ? '已按 ID 定位' : '默认选中最近活跃对话'
            } · ${esc(src.id.slice(0, 8))}</div>`
          : ''
      }
      <div class="inline locate">
        <input id="locate" class="input grow" placeholder="粘贴对话 ID 或 conversation:// 链接定位" value="${esc(state.locateInput)}" />
        <button type="button" class="btn" id="locate-go">定位</button>
      </div>
    </div>
    ${
      n
        ? `<div class="notice notice-${n.kind}"><b>${esc(n.title)}</b>${
            n.detail ? `<div class="notice-detail">${esc(n.detail).replace(/\n/g, '<br>')}</div>` : ''
          }</div>`
        : ''
    }
    ${
      state.projects.length > 6
        ? `<input id="search" class="input" type="search" placeholder="搜索项目…" value="${esc(state.search)}" />`
        : ''
    }
    <div class="list">${rows || `<div class="empty">${state.loading ? '加载中…' : '没有其他可迁移的项目'}</div>`}</div>
    <details class="more">
      <summary>更多选项</summary>
      <div class="more-body">
        <label class="field"><span>要迁移的对话</span><select id="sel-conv">${convOptions}</select></label>
        <label class="field"><span>新对话标题（默认沿用）</span><input id="title" class="input" value="${esc(state.customTitle)}" /></label>
        <label class="field"><span>交接摘要（默认自动提取）</span><textarea id="summary" class="input" rows="2">${esc(state.summary)}</textarea></label>
        <div class="inline">
          <label class="field grow"><span>模型</span>
            <select id="model">${['flash', 'flash_lite', 'pro']
              .map((m) => `<option ${m === state.model ? 'selected' : ''}>${m}</option>`)
              .join('')}</select></label>
          <label class="chk"><input id="keep" type="checkbox" ${state.keepOriginal ? 'checked' : ''}/> 保留原对话</label>
          <label class="chk"><input id="arch" type="checkbox" ${state.includeArchived ? 'checked' : ''}/> 含已归档</label>
        </div>
        <div class="field"><span>新建本地目录</span>
          <div class="inline">
            <input id="parent" class="input grow" value="${esc(state.parentDir)}" />
            <input id="fname" class="input grow" placeholder="目录名" value="${esc(state.folderName)}" />
            <button type="button" class="btn" id="mk">创建</button>
          </div>
        </div>
        <button type="button" class="btn" id="refresh">${state.loading ? '刷新中…' : '刷新列表'}</button>
      </div>
    </details>
  </div>`;
  bind();
}

function bind(): void {
  const $ = (id: string) => document.getElementById(id);
  document.querySelectorAll<HTMLButtonElement>('[data-pick]').forEach((b) =>
    b.addEventListener('click', () => {
      state.confirmProjectId = b.dataset.pick ?? '';
      render();
    }),
  );
  document.querySelectorAll<HTMLButtonElement>('[data-go]').forEach((b) =>
    b.addEventListener('click', () => void migrate(b.dataset.go ?? '')),
  );
  document.querySelector('[data-cancel]')?.addEventListener('click', () => {
    state.confirmProjectId = '';
    render();
  });
  $('search')?.addEventListener('input', (e) => {
    state.search = (e.target as HTMLInputElement).value;
    render();
    const el = $('search') as HTMLInputElement | null;
    el?.focus();
    el?.setSelectionRange(state.search.length, state.search.length);
  });
  $('sel-conv')?.addEventListener('change', (e) => {
    state.selectedConvId = (e.target as HTMLSelectElement).value;
    state.confirmProjectId = '';
    render();
    ($('sel-conv')?.closest('details') as HTMLDetailsElement | null)?.setAttribute('open', '');
  });
  $('title')?.addEventListener('input', (e) => (state.customTitle = (e.target as HTMLInputElement).value));
  $('summary')?.addEventListener('input', (e) => (state.summary = (e.target as HTMLTextAreaElement).value));
  $('model')?.addEventListener('change', (e) => (state.model = (e.target as HTMLSelectElement).value));
  $('keep')?.addEventListener('change', (e) => (state.keepOriginal = (e.target as HTMLInputElement).checked));
  $('arch')?.addEventListener('change', (e) => {
    state.includeArchived = (e.target as HTMLInputElement).checked;
    void refresh(true);
  });
  $('parent')?.addEventListener('input', (e) => (state.parentDir = (e.target as HTMLInputElement).value));
  $('fname')?.addEventListener('input', (e) => (state.folderName = (e.target as HTMLInputElement).value));
  const doLocate = () => {
    const v = state.locateInput.trim();
    if (v) void refresh(true, v);
  };
  $('locate')?.addEventListener('input', (e) => (state.locateInput = (e.target as HTMLInputElement).value));
  $('locate')?.addEventListener('keydown', (e) => {
    if ((e as KeyboardEvent).key === 'Enter') doLocate();
  });
  $('locate')?.addEventListener('paste', () => setTimeout(doLocate, 0));
  $('locate-go')?.addEventListener('click', doLocate);
  $('mk')?.addEventListener('click', () => void createFolder());
  $('refresh')?.addEventListener('click', () => void refresh(true));
}

app.ontoolresult = (r) => applyPayload(parse<AppStatePayload>(r as ToolResultLike));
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
    if (state.projects.length === 0) await refresh(false);
  } catch (e) {
    state.notice = { kind: 'error', title: '无法连接宿主', detail: String(e) };
    render();
  }
}
void init();
