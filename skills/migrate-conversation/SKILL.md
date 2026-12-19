---
name: migrate-conversation
description: >-
  Move, migrate, or transfer an Antigravity conversation (including the current
  one) into another project, or list available projects and recent conversations
  for migration. Use when the user asks to move/migrate a conversation to a
  project (e.g. "把当前对话迁移到 XXX 项目", "move this chat to project Y").
---

# Migrate Conversation

Antigravity treats `metadata.projectId` as immutable after creation, so moving a
conversation into another project is performed via the official
`ConversationService` API:

1. Extract context (summary / recent turns + artifact paths) from the source conversation.
2. Call `CreateConversation` in the target project with a structured handoff prompt pointing back to `[原对话](conversation://<source-id>)`.
3. Call `UpdateConversation` to archive the original conversation (unless the user asks to keep it unarchived).

Helper script:

```text
~/.gemini/config/plugins/conversation-migrator/scripts/migrate_conversation.py
```

## GUI Panel (MCP App)

The plugin also provides an interactive **迁移对话** GUI panel:
- Side pane `+` menu → **迁移对话**
- Left global sidebar → **迁移对话**

Or call the `open_migrator` MCP tool to open the panel directly for the user. **Always pass `conversationId` = `$ANTIGRAVITY_CONVERSATION_ID`** (the current conversation) so the panel pre-selects it; without it the panel defaults to the most recently active conversation. Users can also paste a conversation ID or `conversation://` link into the panel's locate box.

## Workflow

### 1. List projects (if the target is unknown or ambiguous)

```bash
~/.gemini/config/plugins/conversation-migrator/scripts/migrate_conversation.py list-projects
```

To inspect recent conversations:

```bash
~/.gemini/config/plugins/conversation-migrator/scripts/migrate_conversation.py list-conversations --limit 20
```

### 2. Inspect a different source conversation (optional)

When migrating a conversation other than the current one:

```bash
~/.gemini/config/plugins/conversation-migrator/scripts/migrate_conversation.py inspect --conversation-id <id> --max-turns 12
```

### 3. Prepare summary & run migration

When migrating the **current** conversation, write a concise high-signal summary
(goal, settled decisions, created/modified file paths, and next steps) to
`/tmp/migration-summary.md`, then pass `--summary-file`:

```bash
~/.gemini/config/plugins/conversation-migrator/scripts/migrate_conversation.py migrate \
  --target-project "<project name or id>" \
  --summary-file /tmp/migration-summary.md
```

Optional flags:
- `--conversation-id <id>`: migrate another conversation (defaults to `$ANTIGRAVITY_CONVERSATION_ID`).
- `--title "<title>"`: override the new conversation's title.
- `--model flash|flash_lite|pro`: model tier for the new conversation (default `flash`).
- `--keep-original`: skip archiving the source conversation.
- `--dry-run`: preview the exact `CreateConversation` payload without mutating anything.

After the migration succeeds, remove `/tmp/migration-summary.md` (`rm -f /tmp/migration-summary.md`).

### 4. Report back

Return the clickable link printed in `newConversationLink` (`[<title>](conversation://<new-id>)`), confirm the target project name, and note whether the original conversation was archived.
