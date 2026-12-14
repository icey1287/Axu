"""Create a persistent thread; only Codex Desktop runs its turns.

Inspired by sssn-tech/codex-bridge desktop_live. The stdio app-server is
closed before delivery. We never call turn/start, resume a daemon, change
project trust or fall back to an unattended CLI execution.
"""
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from uuid import UUID

from codex_bridge.config import find_codex_bin, thread_deep_link
from codex_bridge.rollout import (
    read_thread_db_metadata, tail_rollout_for_completion, has_pending_queue_items,
)
from codex_bridge.rpc import StdioAppServerClient, RPCError


def emit(event, **values):
    print(json.dumps(dict(event=event, **values), ensure_ascii=False), flush=True)


def new_thread(request):
    rpc = StdioAppServerClient(client_name="axu_desktop", client_title="Axu")
    try:
        rpc.initialize()
        opts = {
            "cwd": request["cwd"], "threadSource": "user", "ephemeral": False,
            "approvalPolicy": "on-request", "approvalsReviewer": "user",
            "sandbox": "read-only" if request.get("plugin") else "workspace-write",
        }
        thread = rpc.request("thread/start", opts, timeout=20)["thread"]
        tid = thread["id"]
        rpc.request("thread/name/set", {"threadId": tid, "name": request["title"]})
        try:
            rpc.request("thread/settings/update", {
                "threadId": tid, "approvalPolicy": "on-request", "approvalsReviewer": "user",
                "permissions": ":read-only" if request.get("plugin") else ":workspace",
            })
        except RPCError:
            # Older app-server versions already received the policy in thread/start.
            pass
        return tid, thread.get("path")
    finally:
        rpc.close()


def stream(path, cursor, marker):
    deadline = time.monotonic() + 6 * 3600
    match = False

    def observe(payload):
        nonlocal match
        legacy = payload.get("type") == "user_message" and marker in payload.get("message", "")
        item = payload.get("item") or {}
        modern = (payload.get("type") == "item_completed" and
                  item.get("type") == "UserMessage" and marker in json.dumps(item, ensure_ascii=False))
        if legacy or modern:
            match = True
            emit("started")

    while time.monotonic() < deadline:
        status, last, cursor = tail_rollout_for_completion(
            path, start_offset=cursor, timeout=10, poll_interval=0.8,
            on_event=observe, ignore_aborted_before_started=False)
        if status == "timeout" or not match:
            continue
        if status != "completed":
            emit("aborted")
        else:
            emit("completed", result=str(last.get("last_agent_message") or "")[-128000:])
        return
    emit("detached")


def main(request):
    tid = request.get("threadId")
    if tid:
        tid = str(UUID(tid))
        meta = read_thread_db_metadata(tid)
        if not meta or meta.get("archived") or Path(meta["cwd"]).resolve() != Path(request["cwd"]).resolve():
            emit("error", code="missing")
            return
        path = meta.get("rollout_path")
    else:
        tid, path = new_thread(request)
    tid = str(UUID(tid))
    if not path:
        path = (read_thread_db_metadata(tid) or {}).get("rollout_path")
    if not path:
        emit("error", code="history")
        return
    if request.get("observe"):
        stream(path, request["cursor"], request["marker"])
        return
    if has_pending_queue_items(tid):
        emit("error", code="busy")
        return
    cursor = os.path.getsize(path) if os.path.exists(path) else 0
    emit("prepared", threadId=tid, cursor=cursor)
    msg = request["marker"] + "\n" + request["prompt"]
    queued = subprocess.run(
        [find_codex_bin(), "queue", "--thread", tid, "--message", msg],
        capture_output=True, timeout=20, check=False)
    if queued.returncode:
        emit("error", code="queue")
        return
    emit("queued")
    subprocess.run(["/usr/bin/open", "-g", thread_deep_link(tid)],
                   capture_output=True, timeout=12, check=True)
    emit("opened")
    stream(path, cursor, request["marker"])


if __name__ == "__main__":
    try:
        main(json.load(sys.stdin))
    except RPCError as e:
        emit("error", code="rpc", method=e.method)
    except (OSError, ValueError, KeyError, RuntimeError, subprocess.SubprocessError) as e:
        emit("error", code="bridge", reason=type(e).__name__)
