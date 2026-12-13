#!/usr/bin/env python3
"""Migrate an Antigravity conversation to another project via ConversationService."""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

PROJECTS_DIR = Path.home() / ".gemini" / "config" / "projects"
BRAIN_DIR = Path.home() / ".gemini" / "antigravity" / "brain"


def ls_address() -> str:
    return os.environ.get("ANTIGRAVITY_LS_ADDRESS", "localhost:5387")


def csrf_token() -> str:
    return os.environ.get("ANTIGRAVITY_CSRF_TOKEN", "")


def current_conversation_id() -> str:
    return os.environ.get("ANTIGRAVITY_CONVERSATION_ID", "")


def rpc(method: str, payload: dict[str, Any]) -> dict[str, Any]:
    url = f"http://{ls_address()}/product.v1.ConversationService/{method}"
    data = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Connect-Protocol-Version": "1",
            "x-antigravity-csrf-token": csrf_token(),
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            body = resp.read().decode("utf-8")
            return json.loads(body) if body.strip() else {}
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")
        raise RuntimeError(f"ConversationService.{method} failed (HTTP {exc.code}): {detail}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"Cannot reach ConversationService at {url}: {exc}") from exc


def load_projects() -> list[dict[str, Any]]:
    projects: list[dict[str, Any]] = []
    if not PROJECTS_DIR.is_dir():
        return projects

    for path in sorted(PROJECTS_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True):
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        pid = raw.get("id") or path.stem
        name = raw.get("name") or pid
        resources = (raw.get("projectResources") or {}).get("resources") or []
        folders = [r.get("folderUri") for r in resources if isinstance(r, dict) and r.get("folderUri")]
        mtime = datetime.fromtimestamp(path.stat().st_mtime, tz=timezone.utc).isoformat()
        projects.append(
            {
                "id": pid,
                "name": name,
                "folders": folders,
                "updatedAt": mtime,
            }
        )
    return projects


def project_name_map(projects: list[dict[str, Any]]) -> dict[str, str]:
    mapping = {p["id"]: p["name"] for p in projects}
    mapping["outside-of-project"] = "Outside of project"
    return mapping


def resolve_project(query: str, projects: list[dict[str, Any]]) -> dict[str, Any]:
    q = query.strip()
    q_low = q.lower()

    for p in projects:
        if p["id"] == q:
            return p
    for p in projects:
        if p["name"].lower() == q_low:
            return p
    matches = [p for p in projects if q_low in p["name"].lower()]
    if len(matches) == 1:
        return matches[0]

    available = "\n".join(f"  - {p['name']} ({p['id']})" for p in projects) or "  (none)"
    if len(matches) > 1:
        matched = ", ".join(f"{m['name']} ({m['id']})" for m in matches)
        raise SystemExit(
            f"Ambiguous project '{query}': matches [{matched}]. Specify exact name or id.\nAvailable:\n{available}"
        )
    raise SystemExit(f"Project '{query}' not found.\nAvailable projects:\n{available}")


def list_artifacts(conv_id: str) -> list[str]:
    root = BRAIN_DIR / conv_id
    if not root.is_dir():
        return []
    artifacts: list[str] = []
    for entry in sorted(root.iterdir()):
        if entry.name.startswith("."):
            continue
        if entry.is_file():
            artifacts.append(str(entry))
    return artifacts


def _extract_text(value: Any) -> str:
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, list):
        parts: list[str] = []
        for item in value:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict):
                txt = item.get("text") or item.get("content") or ""
                if isinstance(txt, str):
                    parts.append(txt)
        return "\n".join(p.strip() for p in parts if p.strip())
    if isinstance(value, dict):
        for key in ("text", "content", "message"):
            if key in value:
                txt = _extract_text(value[key])
                if txt:
                    return txt
    return ""


def extract_recent_turns(conv_id: str, max_turns: int = 12, max_chars_per_turn: int = 500) -> list[dict[str, str]]:
    transcript = BRAIN_DIR / conv_id / ".system_generated" / "logs" / "transcript.jsonl"
    if not transcript.is_file():
        return []

    turns: list[dict[str, str]] = []
    try:
        with transcript.open("r", encoding="utf-8", errors="replace") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                try:
                    event = json.loads(line)
                except Exception:
                    continue
                if not isinstance(event, dict):
                    continue

                role = str(event.get("role") or event.get("speaker") or event.get("type") or "").lower()
                text = ""
                if role in ("user", "human", "user_message", "user_request", "user_input"):
                    role_label = "user"
                    text = _extract_text(event.get("content") or event.get("text") or event.get("message"))
                elif role in ("assistant", "model", "agent", "assistant_message", "response", "planner_response"):
                    role_label = "assistant"
                    text = _extract_text(event.get("content") or event.get("text") or event.get("message"))
                else:
                    # Handle nested message wrappers if present
                    msg = event.get("message")
                    if isinstance(msg, dict):
                        mrole = str(msg.get("role") or "").lower()
                        if mrole in ("user", "assistant", "model"):
                            role_label = "user" if mrole == "user" else "assistant"
                            text = _extract_text(msg.get("content") or msg.get("text"))
                        else:
                            continue
                    else:
                        continue

                if not text:
                    continue
                if len(text) > max_chars_per_turn:
                    text = text[:max_chars_per_turn].rstrip() + "…"
                turns.append({"role": role_label, "text": text})
    except Exception:
        return []

    return turns[-max_turns:] if max_turns > 0 else turns


def get_conv_title(conv: dict[str, Any]) -> str:
    annotations = conv.get("annotations") or {}
    state = conv.get("state") or {}
    return (annotations.get("title") or state.get("summary") or conv.get("id") or "Untitled").strip()


def merge_tags(existing: Any, additions: list[str]) -> list[str]:
    result: list[str] = []
    if isinstance(existing, list):
        for t in existing:
            if isinstance(t, str) and t and t not in result:
                result.append(t)
    for t in additions:
        if t and t not in result:
            result.append(t)
    return result


def build_handoff_prompt(
    source_conv: dict[str, Any],
    source_project_name: str,
    target_project_name: str,
    artifacts: list[str],
    summary: str | None,
    turns: list[dict[str, str]],
) -> str:
    source_id = source_conv.get("id", "")
    source_title = get_conv_title(source_conv)

    lines = [
        f"本对话是由插件 `conversation-migrator` 从项目 **{source_project_name}** 迁移至 **{target_project_name}** 的延续对话。",
        "",
        f"- **原对话**：[{source_title}](conversation://{source_id})",
        f"- **原对话 ID**：`{source_id}`",
    ]

    if artifacts:
        lines.append("- **原对话产物文件**：")
        for path in artifacts:
            lines.append(f"  - `{path}`")

    lines.append("")
    if summary and summary.strip():
        lines.append("## 迁移摘要")
        lines.append(summary.strip())
    elif turns:
        lines.append("## 最近对话摘录")
        for t in turns:
            label = "用户" if t["role"] == "user" else "助手"
            lines.append(f"- **{label}**：{t['text']}")
    else:
        lines.append("## 迁移说明")
        lines.append("未能自动提取到文本摘录，如需完整历史请查阅原对话链接。")

    lines.extend(
        [
            "",
            "---",
            "请简短确认你已了解上述上下文与相关文件路径，并等待用户的下一步指令（不要主动执行未请求的修改或构建）。",
        ]
    )
    return "\n".join(lines)


def cmd_list_projects(_args: argparse.Namespace) -> None:
    print(json.dumps(load_projects(), ensure_ascii=False, indent=2))


def cmd_list_conversations(args: argparse.Namespace) -> None:
    projects = load_projects()
    names = project_name_map(projects)
    resp = rpc(
        "ListConversations",
        {"pageSize": args.limit, "includeArchived": bool(args.include_archived)},
    )
    items = []
    for c in resp.get("conversations") or []:
        meta = c.get("metadata") or {}
        ann = c.get("annotations") or {}
        pid = meta.get("projectId") or "outside-of-project"
        items.append(
            {
                "id": c.get("id"),
                "title": get_conv_title(c),
                "projectId": pid,
                "projectName": names.get(pid, pid),
                "archived": bool(ann.get("archived", False)),
                "updateTime": (c.get("state") or {}).get("updateTime"),
            }
        )
    print(json.dumps(items, ensure_ascii=False, indent=2))


def cmd_inspect(args: argparse.Namespace) -> None:
    conv_id = args.conversation_id or current_conversation_id()
    if not conv_id:
        raise SystemExit("Missing --conversation-id and ANTIGRAVITY_CONVERSATION_ID is not set.")

    projects = load_projects()
    names = project_name_map(projects)
    conv = rpc("GetConversation", {"conversationId": conv_id})
    if "conversation" in conv and isinstance(conv["conversation"], dict):
        conv = conv["conversation"]

    pid = (conv.get("metadata") or {}).get("projectId") or "outside-of-project"
    result = {
        "id": conv.get("id", conv_id),
        "title": get_conv_title(conv),
        "projectId": pid,
        "projectName": names.get(pid, pid),
        "tags": (conv.get("annotations") or {}).get("tags") or [],
        "artifacts": list_artifacts(conv_id),
        "recentTurns": extract_recent_turns(conv_id, max_turns=args.max_turns),
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))


def cmd_migrate(args: argparse.Namespace) -> None:
    conv_id = args.conversation_id or current_conversation_id()
    if not conv_id:
        raise SystemExit("Missing --conversation-id and ANTIGRAVITY_CONVERSATION_ID is not set.")

    projects = load_projects()
    names = project_name_map(projects)
    target = resolve_project(args.target_project, projects)

    conv_resp = rpc("GetConversation", {"conversationId": conv_id})
    source_conv = conv_resp.get("conversation") if isinstance(conv_resp.get("conversation"), dict) else conv_resp

    source_meta = source_conv.get("metadata") or {}
    source_ann = source_conv.get("annotations") or {}
    source_pid = source_meta.get("projectId") or "outside-of-project"
    source_project_name = names.get(source_pid, source_pid)

    summary_text = args.summary
    if args.summary_file:
        summary_text = Path(args.summary_file).read_text(encoding="utf-8")

    artifacts = list_artifacts(conv_id)
    turns = [] if (summary_text and summary_text.strip()) else extract_recent_turns(conv_id, max_turns=12)

    title = (args.title or get_conv_title(source_conv)).strip()
    handoff_prompt = build_handoff_prompt(
        source_conv=source_conv,
        source_project_name=source_project_name,
        target_project_name=target["name"],
        artifacts=artifacts,
        summary=summary_text,
        turns=turns,
    )

    create_payload = {
        "projectId": target["id"],
        "title": title,
        "model": args.model,
        "tags": merge_tags(source_meta.get("tags"), ["migrated"]),
        "prompt": [{"text": handoff_prompt}],
    }

    if args.dry_run:
        print(
            json.dumps(
                {
                    "dryRun": True,
                    "sourceConversationId": conv_id,
                    "sourceProjectId": source_pid,
                    "sourceProjectName": source_project_name,
                    "targetProjectId": target["id"],
                    "targetProjectName": target["name"],
                    "willArchiveSource": not args.keep_original,
                    "createPayload": create_payload,
                },
                ensure_ascii=False,
                indent=2,
            )
        )
        return

    created_resp = rpc("CreateConversation", create_payload)
    new_conv = created_resp.get("conversation") if isinstance(created_resp.get("conversation"), dict) else created_resp
    new_id = new_conv.get("id", "")

    source_archived = False
    if not args.keep_original:
        archive_tags = merge_tags(source_ann.get("tags"), ["migrated-out"])
        rpc(
            "UpdateConversation",
            {
                "conversationId": conv_id,
                "annotations": {
                    "archived": True,
                    "tags": archive_tags,
                },
            },
        )
        source_archived = True

    result = {
        "sourceConversationId": conv_id,
        "newConversationId": new_id,
        "newConversationLink": f"[{title}](conversation://{new_id})" if new_id else "",
        "targetProjectId": target["id"],
        "targetProjectName": target["name"],
        "sourceArchived": source_archived,
    }
    print(json.dumps(result, ensure_ascii=False, indent=2))


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Migrate Antigravity conversations between projects.")
    sub = parser.add_subparsers(dest="command", required=True)

    p_proj = sub.add_parser("list-projects", help="List known Antigravity projects.")
    p_proj.set_defaults(func=cmd_list_projects)

    p_conv = sub.add_parser("list-conversations", help="List recent conversations with project names.")
    p_conv.add_argument("--limit", type=int, default=20)
    p_conv.add_argument("--include-archived", action="store_true")
    p_conv.set_defaults(func=cmd_list_conversations)

    p_ins = sub.add_parser("inspect", help="Inspect a conversation's metadata, artifacts, and recent turns.")
    p_ins.add_argument("--conversation-id", default=None)
    p_ins.add_argument("--max-turns", type=int, default=12)
    p_ins.set_defaults(func=cmd_inspect)

    p_mig = sub.add_parser("migrate", help="Migrate a conversation into a target project.")
    p_mig.add_argument("--target-project", required=True, help="Target project name or ID.")
    p_mig.add_argument("--conversation-id", default=None, help="Defaults to current conversation ID.")
    p_mig.add_argument("--title", default=None, help="Override title for the migrated conversation.")
    p_mig.add_argument("--summary", default=None, help="Custom handoff summary text.")
    p_mig.add_argument("--summary-file", default=None, help="Path to file containing handoff summary text.")
    p_mig.add_argument("--model", choices=["flash", "flash_lite", "pro"], default="flash")
    p_mig.add_argument("--keep-original", action="store_true", help="Do not archive the source conversation.")
    p_mig.add_argument("--dry-run", action="store_true", help="Print payload without creating/archiving.")
    p_mig.set_defaults(func=cmd_migrate)

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    args.func(args)
    return 0


if __name__ == "__main__":
    sys.exit(main())
