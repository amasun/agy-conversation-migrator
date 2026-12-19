# Conversation Migrator

将任意 Antigravity 对话迁移到指定项目的全局插件。

## 工作原理

由于 Antigravity 官方 `ConversationService` API 中 `metadata.projectId` 在对话创建后不可变，本插件通过官方支持的无损方式实现“一键迁移”：

1. 读取 `~/.gemini/config/projects/*.json` 解析所有本地项目（名称、ID、目录）。
2. 提取源对话的标题、产物文件列表与上下文摘要（或 `transcript.jsonl` 最近轮次）。
3. 调用 `CreateConversation` 在目标项目下创建延续对话，并附上指向原对话的 `[原对话](conversation://<id>)` 链接。
4. 默认调用 `UpdateConversation` 将原对话归档（标记 `archived: true` 与 `migrated-out` 标签），可用 `--keep-original` 保留。

## 安装方式

```bash
git clone https://github.com/amasun/agy-conversation-migrator.git ~/.gemini/config/plugins/conversation-migrator
```

## GUI 面板（MCP App）

插件内置原生交互面板，无需记忆命令即可可视化迁移：

- **右侧边栏**：点击面板右上角 `+` → **迁移对话**
- **左侧全局导航栏**：点击 **迁移对话**

**v1.2 极简流程**：打开面板 → 点目标项目 → 点「确认迁移」，默认迁移当前对话并归档原对话；其余选项均收在「更多选项」中。

面板支持搜索筛选对话、显示/隐藏已归档对话、选择目标项目、修改新对话标题与交接摘要、选择模型档位、勾选是否归档原对话，并提供「新建本地目录」快捷入口（由于官方暂未开放新建项目 API，创建目录后请在 Antigravity 左侧项目栏点 `+` 添加，再点面板「刷新」即可）。

如需修改 `ui/src/app.ts` 后重新构建单文件 HTML（构建依赖外置到 `~/Library/Caches/dev-builds/conversation-migrator-ui`，不污染仓库）：

```bash
node ~/.gemini/config/plugins/conversation-migrator/scripts/build_ui.mjs
```

## 对话内触发示例

- “把当前对话迁移到 `<项目名>` 项目”
- “列出所有项目和最近的对话”
- “把某条历史对话迁移到 `<项目名>` 项目并保留原对话”

## 命令行直接使用

```bash
SCRIPT=~/.gemini/config/plugins/conversation-migrator/scripts/migrate_conversation.py

# 列出所有项目
$SCRIPT list-projects

# 列出最近对话
$SCRIPT list-conversations --limit 20

# 预览迁移（不实际创建或归档）
$SCRIPT migrate --target-project MyProject --dry-run

# 正式迁移当前对话（并自动归档原对话）
$SCRIPT migrate --target-project MyProject --summary-file /tmp/migration-summary.md
```
