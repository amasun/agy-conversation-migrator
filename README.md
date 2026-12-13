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
