"""Regress the app-server runner with a private HOME and a simulated v2 stdio peer."""

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
import uuid


RUNNER = Path(__file__).resolve().parents[1] / "plugin/skills/codex/scripts/run.py"
DEFAULT = "gpt-6.3-astra"
ALT = "gpt-6.2-astra"
THREAD, TURN = "test-thread", "test-turn"


def model(slug):
    return dict(id=slug, model=slug, displayName=slug, isDefault=slug == DEFAULT, hidden=False,
                defaultReasoningEffort="high", defaultServiceTier="default",
                supportedReasoningEfforts=[dict(reasoningEffort=e, description=e)
                                           for e in ("low", "medium", "high", "xhigh", "ultra")],
                serviceTiers=[dict(id="priority", name="Fast", description="Fast mode")],
                additionalSpeedTiers=["fast"])


def usage(inputs, cached, outputs, reasoning):
    return dict(inputTokens=inputs, cachedInputTokens=cached, cacheWriteInputTokens=0,
                outputTokens=outputs, reasoningOutputTokens=reasoning, totalTokens=inputs + outputs)


def send(**fields):
    print(json.dumps(fields), flush=True)


def notify(method, *, threadId=THREAD, **params):
    send(method=method, params=dict(threadId=threadId, **params))


def item(typ, *, threadId=THREAD, turnId=TURN, **fields):
    stamp = time.time_ns() // 1_000_000
    notify("item/completed", threadId=threadId, turnId=turnId, completedAtMs=stamp,
           item=dict(id=str(uuid.uuid4()), type=typ, startedAtMs=stamp-5, completedAtMs=stamp, **fields))


def turn(status, ident=TURN):
    err = (dict(message="mock-private-error", codexErrorInfo=None, additionalDetails=None,
                misalignment=None) if status == "failed" else None)
    return dict(id=ident, status=status, items=[], itemsView="notLoaded", error=err)


def mock_turn(scenario, start, text, settings):
    cwd = Path(start["cwd"])
    live = start["config"]["web_search"] == "live"
    notify("turn/started", turn=turn("inProgress"))
    item("agentMessage", phase="commentary", text="mock-private-commentary")
    for i, code in enumerate((1, 0)):
        notify("item/started", turnId=TURN, startedAtMs=1000+i,
               item=dict(id=f"cmd-{i}", type="commandExecution", command="mock-private-command",
                         status="inProgress", cwd=str(cwd), exitCode=None))
        notify("item/completed", turnId=TURN, completedAtMs=1100+i,
               item=dict(id=f"cmd-{i}", type="commandExecution", command="mock-private-command",
                         cwd=str(cwd), source="agent", commandActions=[], aggregatedOutput="raw-output",
                         status="failed" if code else "completed", exitCode=code, durationMs=100))
    if live:
        item("webSearch", query="mock-private-query",
             action=dict(type="search", query="mock-private-query", queries=None))
    if start["sandbox"] == "workspace-write":
        def change(path):
            return dict(path=path, kind={"type": "add"}, diff="mock-private-diff")
        item("fileChange", status="failed", changes=[change("ignored-file")])
        paths = [str(cwd / "file.py"), "file.py", "/etc/private", "../outside", "./a/b",
                 "bad\nname"] + [str(i) for i in range(50)]
        item("fileChange", status="completed", changes=[change(p) for p in paths])
    if scenario == "sleep":
        time.sleep(45)
    if scenario == "settings":
        notify("thread/settings/updated", threadSettings=dict(settings, effort="medium",
                                                             serviceTier="default"))
    if scenario == "rerouted":
        notify("model/rerouted", turnId=TURN, fromModel=settings["model"], toModel=ALT,
               reason="highRiskCyberActivity")
    first, last = usage(509, 75, 55, 20), usage(501, 50, 47, 12)
    for total, current in ((first, first), (usage(1010, 125, 102, 32), last)):
        notify("thread/tokenUsage/updated", turnId=TURN,
               tokenUsage=dict(total=total, last=current, modelContextWindow=180000))
    if scenario != "empty":
        result = [start["sandbox"], live, str(cwd), text.strip().splitlines()[-1]]
        item("agentMessage", phase="final_answer", text=json.dumps(result))
    if scenario == "foreign":
        notify("thread/settings/updated", threadId="other", threadSettings=dict(settings, effort="low"))
        for tid, turn_id in (("other", TURN), (THREAD, "older-turn")):
            item("commandExecution", threadId=tid, turnId=turn_id, status="failed", exitCode=7)
            item("agentMessage", threadId=tid, turnId=turn_id, phase="final_answer", text="wrong")
            notify("thread/tokenUsage/updated", threadId=tid, turnId=turn_id,
                   tokenUsage=dict(total=first, last=first, modelContextWindow=1000))
            notify("turn/completed", threadId=tid, turn=turn("failed", turn_id))
    if scenario == "nonzero":
        sys.exit(2)
    notify("turn/completed", turn=turn("failed" if scenario == "failed" else "completed"))


def mock_server():
    """Only the copy inside TemporaryDirectory is invoked as the fake executable."""
    assert sys.argv[1:] == ["app-server", "--stdio"]
    home = Path.home()
    scenario = (home / "scenario").read_text()
    print("mock-private-stderr", file=sys.stderr)
    ready = False
    for line in sys.stdin:
        rpc = json.loads(line)
        method, p = rpc.get("method"), rpc.get("params") or {}
        if method == "initialize":
            assert p["clientInfo"]["name"]
            send(id=rpc["id"], result={"userAgent": "mock"})
        elif method == "initialized":
            ready = True
        elif method == "model/list":
            send(id=rpc["id"], result=dict(data=[model(DEFAULT), model(ALT)], nextCursor=None))
        elif method == "thread/start":
            assert ready and p["approvalPolicy"] == "never" and p["ephemeral"] is True
            assert p["serviceTier"] in ("default", "priority")
            assert p["config"]["web_search"] in ("disabled", "live")
            assert Path(p["cwd"]).is_dir() and Path(p["cwd"]).is_absolute()
            start = p
            effort = p["config"]["model_reasoning_effort"]
            slug = p.get("model") or DEFAULT
            policy = {"read-only": "readOnly", "workspace-write": "workspaceWrite"}[p["sandbox"]]
            sandbox = dict(type=policy, networkAccess=False)
            if policy == "workspaceWrite":
                sandbox.update(writableRoots=[], excludeTmpdirEnvVar=False, excludeSlashTmp=False)
            thread = dict(id=THREAD, cwd=p["cwd"], ephemeral=True, model=slug,
                          reasoningEffort=effort, turns=[], status={"type": "idle"})
            settings = dict(model=slug, serviceTier=p["serviceTier"], effort=effort,
                            approvalPolicy="never", cwd=p["cwd"], sandboxPolicy=sandbox)
            result = dict(thread=thread, cwd=p["cwd"], model=slug, modelProvider="openai",
                          approvalPolicy="never", sandbox=sandbox, reasoningEffort=effort,
                          serviceTier=p["serviceTier"])
            if scenario == "bad-ephemeral":
                thread["ephemeral"] = False
            elif scenario == "bad-cwd":
                result["cwd"] = thread["cwd"] = str(home)
            elif scenario == "bad-sandbox":
                result["sandbox"] = {"type": "dangerFullAccess"}
            elif scenario == "bad-model":
                result["model"] = thread["model"] = ALT
            elif scenario == "bad-effort":
                result["reasoningEffort"] = thread["reasoningEffort"] = "low"
            elif scenario == "bad-tier":
                result["serviceTier"] = "priority"
            send(id=rpc["id"], result=result)
        elif method == "turn/start":
            (home / "turn-seen").touch()
            assert p["threadId"] == THREAD and p["input"][0]["type"] == "text"
            send(id=rpc["id"], result={"turn": turn("inProgress")})
            mock_turn(scenario, start, p["input"][0]["text"], settings)
            return
        else:
            send(id=rpc.get("id"), error={"code": -32601, "message": "unsupported method"})


class RunnerTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = Path(temp.name).resolve()
        self.project = self.home / "样例 项目"
        self.project.mkdir()
        cli = self.home / ".local/bin/codex"
        cli.parent.mkdir(parents=True)
        cli.write_text("#!/usr/bin/python3 -I\n" + Path(__file__).read_text())
        cli.chmod(0o700)
        self.runs = self.home / "Library/Application Support/Antigravity Codex/runs"
        self.opts = dict(cwd=self.project, env={"HOME": str(self.home), "PATH": "/usr/bin:/bin"},
                         stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)

    def invoke(self, *flags, task="mock-private-task", scenario="ok", ok=True):
        (self.home / "scenario").write_text(scenario)
        result = subprocess.run([sys.executable, "-I", RUNNER, *flags],
                                input=task, timeout=15, **self.opts)
        self.assertEqual(result.returncode == 0, ok, result)
        self.assertNotIn("mock-private-stderr", result.stderr)
        if not ok:
            self.assertEqual(result.stdout, "")
            self.assertTrue(result.stderr)
        else:
            return json.loads(result.stdout)

    def rows(self):
        return [json.loads(f.read_text()) for f in self.runs.glob("*.json")]

    def test_default_and_search(self):
        task = "$(touch bad) && $HOME"
        self.assertEqual(self.invoke(task=task), ["read-only", False, str(self.project), task])
        self.assertFalse((self.project / "bad").exists())
        mode, live, cwd, _ = self.invoke("--mode", "research")
        self.assertEqual([mode, live], ["read-only", True])
        self.assertNotEqual(cwd, str(self.project))
        self.assertFalse(Path(cwd).exists())
        self.assertEqual(self.invoke("--mode", "research", "--cwd", self.project)[:3],
                         ["read-only", True, str(self.project)])
        rows = self.rows()
        self.assertEqual(sorted(r["searches"] for r in rows), [0, 1, 1])
        self.assertIn("公开资料", [r["project"] for r in rows])
        for row in rows:
            self.assertEqual(row["requested"]["effort"], "xhigh")
            self.assertEqual(row["requested"]["tier"], "default")
            self.assertEqual(row["runtime"]["tier"], "default")

    def test_private_progress_and_telemetry(self):
        self.assertEqual(self.invoke("--mode", "edit", "--search", "--cwd", self.project,
                                     "--model", ALT, "--effort", "high", "--fast")[:2],
                         ["workspace-write", True])
        path, = self.runs.glob("*.json")
        self.assertEqual(self.runs.stat().st_mode & 0o777, 0o700)
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        data = path.read_text()
        for needle in ["mock-private", "raw-output", "ignored-file", "/etc", str(self.home), "outside"]:
            self.assertNotIn(needle, data)
        row = json.loads(data)
        self.assertEqual(row["id"], path.stem)
        self.assertEqual(row["project"], self.project.name)
        self.assertEqual(row["status"], "done")
        self.assertGreaterEqual(row["end"], row["start"])
        self.assertTrue(row["live"])
        self.assertEqual([row[k] for k in ("commands", "failures", "searches")], [2, 1, 1])
        self.assertEqual(row["files"][:3], ["file.py", "a/b", "0"])
        self.assertEqual(len(row["files"]), 30)
        for key in ("runtime", "requested"):
            self.assertEqual(row[key], dict(model=ALT, effort="high", tier="priority"))
        self.assertEqual(row["usage"], dict(input=1010, cached=125, output=102, reasoning=32,
                                            total=1112, context=548, window=180000))
        self.assertIsInstance(row["events"], list)
        self.assertTrue(row["events"])

    def test_effective_settings_can_change_after_start(self):
        self.invoke("--model", DEFAULT, "--fast", scenario="settings")
        self.invoke("--model", DEFAULT, "--no-fast", scenario="rerouted")
        fast, standard = sorted(self.rows(), key=lambda row: row["requested"]["tier"], reverse=True)
        self.assertEqual(fast["requested"], dict(model=DEFAULT, tier="priority", effort="xhigh"))
        self.assertEqual(fast["runtime"], dict(model=DEFAULT, tier="default", effort="medium"))
        self.assertEqual(standard["requested"], dict(model=DEFAULT, tier="default", effort="xhigh"))
        self.assertEqual(standard["runtime"]["model"], ALT)

    def test_ignore_other_threads_and_turns(self):
        self.assertEqual(self.invoke(scenario="foreign")[-1], "mock-private-task")
        row, = self.rows()
        self.assertEqual(row["commands"], 2)
        self.assertEqual(row["usage"]["total"], 1112)
        self.assertEqual(row["runtime"]["effort"], "xhigh")

    def test_unexpected_thread_settings_prevent_sending_prompt(self):
        for field in ("cwd", "ephemeral", "sandbox", "model", "effort", "tier"):
            with self.subTest(field=field):
                self.invoke("--model", DEFAULT, scenario="bad-" + field, ok=False)
                self.assertFalse((self.home / "turn-seen").exists())

    def test_no_prompt_for_unsupported_settings(self):
        for flags in (("--model", "not-in-catalog"), ("--effort", "unsupported"), ("--effort", "too high"),
                      ("--model", "../bad"), ("--fast", "--no-fast")):
            with self.subTest(flags=flags):
                self.invoke(*flags, ok=False)
                self.assertFalse((self.home / "turn-seen").exists())
        for row in self.rows():
            self.assertIsNone(row["runtime"])

    def test_reject_invalid_tasks_and_directories(self):
        link = self.project / "home"
        link.symlink_to(self.home)
        for path in (self.home, "/", ".", link, "/non-existent-directory"):
            self.invoke("--mode", "edit", "--cwd", path, ok=False)
        self.invoke("--mode", "edit", ok=False)
        self.invoke(task="   ", ok=False)
        self.assertFalse(self.runs.exists())

    def test_failure_not_promoted_to_success(self):
        for name in ["nonzero", "failed", "empty"]:
            self.invoke(scenario=name, ok=False)
        self.assertEqual([row["status"] for row in self.rows()], ["failed"] * 3)

    def test_cancel(self):
        (self.home / "scenario").write_text("sleep")
        with subprocess.Popen([sys.executable, "-I", RUNNER], stdin=subprocess.PIPE,
                              **self.opts) as proc:
            proc.stdin.write("sleep")
            proc.stdin.close()
            for _ in range(120):
                path = next(self.runs.glob("*.json"), None)
                if path and json.loads(path.read_text())["commands"] == 2:
                    break
                time.sleep(0.05)
            proc.terminate()
            self.assertEqual(proc.wait(timeout=8), 130)
            self.assertEqual(json.loads(path.read_text())["status"], "cancelled")
            self.assertEqual(proc.stdout.read(), "")

    def test_cleanup_keeps_running(self):
        self.runs.mkdir(parents=True)
        for i in range(35):
            ident = str(uuid.uuid4())
            path = self.runs / (ident + ".json")
            status = "running" if i == 0 else "done"
            path.write_text(json.dumps(dict(id=ident, end=i, status=status)))
        self.invoke()
        rows = self.rows()
        self.assertEqual(len(rows), 31)
        self.assertIn("running", [row["status"] for row in rows])
        self.assertEqual(sorted(row["end"] for row in rows)[:2], [0, 6])


if __name__ == "__main__":
    if Path(sys.argv[0]).name == "codex":
        mock_server()
    else:
        unittest.main()
