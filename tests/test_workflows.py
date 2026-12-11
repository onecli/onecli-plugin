#!/usr/bin/env python3
"""Workflow tests for both OneCLI plugins (Claude Code and Codex).

Runs the built hook scripts with a fake home directory and asserts on their
output, on the files they touch, on manifests, skills, and docs.
"""
import json
import re
import os
import shutil
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


REPO = Path(__file__).resolve().parents[1]
CLAUDE = REPO / "plugins" / "claude"
CODEX = REPO / "plugins" / "codex"
API_KEY = "oc_test_workflows"
RUN_ENV = {
    "ONECLI_GATEWAY": "true",
    "HTTPS_PROXY": "http://onecli:pw@127.0.0.1:41234",
}


class RecordingHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args) -> None:
        return

    def do_GET(self) -> None:
        self.server.requests.append(self.path)
        self.send_error(404)


class Home:
    """A fake home plus a fake OneCLI API that records any request made to it.

    The hooks must never call it: a request here fails the test."""

    def __enter__(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.path = Path(self._tmp.name)
        self.api = ThreadingHTTPServer(("127.0.0.1", 0), RecordingHandler)
        self.api.requests = []
        threading.Thread(target=self.api.serve_forever, daemon=True).start()
        return self

    def __exit__(self, *exc):
        self.api.shutdown()
        self.api.server_close()
        self._tmp.cleanup()

    def env(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        env = os.environ.copy()
        for key in (
            "ALL_PROXY",
            "HTTP_PROXY",
            "HTTPS_PROXY",
            "NO_PROXY",
            "all_proxy",
            "http_proxy",
            "https_proxy",
            "no_proxy",
            "CLAUDE_ENV_FILE",
            "ONECLI_API_KEY",
            "ONECLI_GATEWAY",
            "ONECLI_RUN_SESSION",
            "PLUGIN_ROOT",
        ):
            env.pop(key, None)
        env["HOME"] = str(self.path)
        env["ONECLI_API_HOST"] = f"http://127.0.0.1:{self.api.server_address[1]}"
        env.update(extra or {})
        return env

    def files(self) -> list[str]:
        return sorted(str(p.relative_to(self.path)) for p in self.path.rglob("*") if p.is_file())


def check(condition: bool, message: str) -> None:
    if not condition:
        raise AssertionError(message)


def load_json(path: Path) -> dict:
    return json.loads(path.read_text())


def read(path: str) -> str:
    return (REPO / path).read_text()


def squashed(text: str) -> str:
    return " ".join(text.split())


def assert_contains(path: str, snippets: list[str], *, normalize: bool = False) -> None:
    text = read(path)
    haystack = squashed(text) if normalize else text
    missing = []
    for snippet in snippets:
        needle = squashed(snippet) if normalize else snippet
        if needle not in haystack:
            missing.append(snippet)
    check(not missing, f"{path} missing expected snippets: {missing}")


def node_bin() -> str:
    node = shutil.which("node")
    check(node is not None, "node is required for OneCLI plugin workflow tests")
    return node


def run_checked(
    cmd,
    *,
    env: dict[str, str],
    cwd: Path,
    shell: bool = False,
    input_text: str | None = None,
) -> subprocess.CompletedProcess:
    result = subprocess.run(
        cmd,
        cwd=cwd,
        env=env,
        shell=shell,
        executable="/bin/sh" if shell else None,
        input=input_text,
        text=True,
        capture_output=True,
        timeout=30,
    )
    if result.returncode != 0:
        raise AssertionError(
            f"command failed: {cmd}\nstdout={result.stdout}\nstderr={result.stderr}"
        )
    return result


def event_commands(hooks: dict, event: str) -> list[str]:
    commands = []
    for entry in hooks["hooks"].get(event, []):
        for hook in entry["hooks"]:
            if hook.get("type") == "command":
                commands.append(hook["command"])
    return commands


def assert_manifests_and_hooks() -> str:
    claude_manifest = load_json(CLAUDE / ".claude-plugin" / "plugin.json")
    codex_manifest = load_json(CODEX / ".codex-plugin" / "plugin.json")

    check(claude_manifest["name"] == "onecli", "claude plugin name drifted")
    check(codex_manifest["name"] == "onecli", "codex plugin name drifted")
    check(
        claude_manifest["version"] == codex_manifest["version"],
        "claude and codex plugin versions drifted apart",
    )

    # Root compatibility shim: keeps the repo root installable as the "onecli"
    # plugin for existing url-source installs (e.g. the claude-community
    # marketplace entry pinned at the repo root) while the real plugin lives
    # in plugins/claude/.
    shim = load_json(REPO / ".claude-plugin" / "plugin.json")
    check(shim["name"] == "onecli", "root shim plugin name drifted")
    check(
        shim["version"] == claude_manifest["version"],
        "root shim version must match plugins/claude version",
    )
    for rel in shim["commands"] + shim["agents"]:
        check((REPO / rel).exists(), f"root shim references missing file: {rel}")
    check((REPO / shim["skills"]).is_dir(), "root shim skills path missing")
    check(shim["hooks"] == "./hooks/hooks.json", "root shim hooks path drifted")

    check(claude_manifest["version"] == "0.3.0", "plugin version must be 0.3.0")

    shim_hooks = load_json(REPO / "hooks" / "hooks.json")
    check(set(shim_hooks["hooks"]) == {"SessionStart"}, "root shim must only wire SessionStart")
    for event in ("SessionStart",):
        for command in event_commands(shim_hooks, event):
            check(
                "${CLAUDE_PLUGIN_ROOT}/plugins/claude/hooks/" in command,
                f"root shim {event} must run the built hooks in plugins/claude",
            )
            script = command.split("${CLAUDE_PLUGIN_ROOT}/")[1].rstrip('"')
            check((REPO / script).exists(), f"root shim {event} references missing script: {script}")
    check(codex_manifest.get("skills") == "./skills/", "codex skills path drifted")
    # Codex's validate_plugin.py rejects a `hooks` manifest field; hooks load
    # from the default hooks/hooks.json location instead.
    check("hooks" not in codex_manifest, "codex manifest must not declare hooks (validator rejects it)")
    for rel in claude_manifest.get("commands", []) + claude_manifest.get("agents", []):
        check((CLAUDE / rel).exists(), f"claude manifest references missing file: {rel}")

    marketplace = load_json(REPO / ".claude-plugin" / "marketplace.json")
    check(
        marketplace["plugins"][0]["source"] == "./plugins/claude",
        "claude marketplace must point at ./plugins/claude",
    )
    agents_marketplace = load_json(REPO / ".agents" / "plugins" / "marketplace.json")
    check(
        agents_marketplace["plugins"][0]["source"]["path"] == "./plugins/codex",
        "codex marketplace must point at ./plugins/codex",
    )

    claude_hooks = load_json(CLAUDE / "hooks" / "hooks.json")
    check(
        event_commands(claude_hooks, "SessionStart")
        == ['node "${CLAUDE_PLUGIN_ROOT}/hooks/session-start.mjs"'],
        "claude SessionStart command must use CLAUDE_PLUGIN_ROOT",
    )
    check(set(claude_hooks["hooks"]) == {"SessionStart"}, "claude must only wire SessionStart")

    codex_hooks = load_json(CODEX / "hooks" / "hooks.json")
    check(set(codex_hooks["hooks"]) == {"SessionStart"}, "codex must only wire SessionStart")
    check("plugins/cache" not in json.dumps(codex_hooks), "hooks must not search plugin cache")
    check(not (CODEX / "hooks.json").exists(), "root hooks.json is redundant with hooks/hooks.json")
    check(not (CODEX / "commands").exists(), "commands directory is not ingested by Codex plugins")

    commands = event_commands(codex_hooks, "SessionStart")
    check(len(commands) == 1, f"expected one codex SessionStart command, got {len(commands)}")
    command = commands[0]
    check(
        command == 'node "$PLUGIN_ROOT/hooks/session-start.mjs"',
        "codex SessionStart command must use PLUGIN_ROOT",
    )
    for built in ("session-end.mjs", "pre-tool-use.mjs"):
        check(not (CLAUDE / "hooks" / built).exists(), f"stale built hook: claude/{built}")
        check(not (CODEX / "hooks" / built).exists(), f"stale built hook: codex/{built}")
    check(not (CODEX / "bin").exists(), "codex env helper must be gone")
    return command


def assert_skill_inventory() -> None:
    expected = {
        CLAUDE: {"gateway": "onecli-gateway", "providers": "onecli-providers"},
        CODEX: {
            "integration-architect": "integration-architect",
            "onecli-gateway": "onecli-gateway",
            "onecli-providers": "onecli-providers",
            "onecli-setup": "onecli-setup",
            "onecli-status": "onecli-status",
        },
    }
    for plugin, skills in expected.items():
        for directory, name in skills.items():
            path = plugin / "skills" / directory / "SKILL.md"
            check(path.exists(), f"missing skill: {plugin.name}/{directory}")
            text = path.read_text()
            check(text.startswith("---\n"), f"{directory} missing frontmatter")
            check(f"name: {name}" in text, f"{directory} skill name drifted")
    check(not (CODEX / "skills" / "onecli-cleanup").exists(), "onecli-cleanup skill must be gone")


def plugin_text_files() -> list[Path]:
    files = [REPO / "README.md"]
    for plugin in (CLAUDE, CODEX):
        files += [p for p in plugin.rglob("*") if p.suffix in (".md", ".json", ".mjs")]
    return files


def assert_workflow_docs() -> None:
    # Gone in OneCLI 3.x, or never to be asked for again.
    banned = [
        "container-config",
        "credentials/api-key",
        "app.onecli.sh/api",
        "app.onecli.sh/projects",
        "onecli request",
        "/onecli-connect",
        "Paste it",
    ]
    for path in plugin_text_files():
        text = path.read_text()
        found = [word for word in banned if word in text]
        check(not found, f"{path.relative_to(REPO)} still names {found}")

    for path, agent in (
        ("plugins/claude/commands/setup.md", "claude"),
        ("plugins/codex/skills/onecli-setup/SKILL.md", "codex"),
    ):
        assert_contains(
            path,
            [
                "curl -fsSL https://onecli.sh/cli/install | sh",
                "onecli login",
                f"onecli run -- {agent}",
                "--vault <name>",
                "A self-hosted OneCLI server without agent sessions needs an update first.",
                "Never ask the user for an API key or a token.",
            ],
            normalize=True,
        )
    for path in ("plugins/claude/commands/status.md", "plugins/codex/skills/onecli-status/SKILL.md"):
        assert_contains(path, ["onecli status", "onecli services"])


def gateway_check(path: str) -> str:
    match = re.search(r'```bash\n(case "\$ONECLI_GATEWAY.*?esac)\n```', read(path), re.S)
    check(match is not None, f"{path} has no gateway check")
    return match.group(1)


def assert_doc_gateway_check() -> None:
    cases = [
        ({"ONECLI_GATEWAY": "true"}, True),
        ({"HTTPS_PROXY": f"http://x:{FAKE_AGENT_TOKEN}@gw.example.test:8443"}, True),
        ({"https_proxy": f"http://x:{FAKE_AGENT_TOKEN}@gw.example.test:8443"}, True),
        ({"HTTPS_PROXY": "http://dana-mbp:10255"}, False),
        ({}, False),
    ]
    for path in (
        "plugins/claude/commands/setup.md",
        "plugins/claude/commands/status.md",
        "plugins/codex/skills/onecli-setup/SKILL.md",
        "plugins/codex/skills/onecli-status/SKILL.md",
    ):
        script = gateway_check(path)
        for extra, active in cases:
            with Home() as home:
                out = run_checked(script, env=home.env(extra), cwd=REPO, shell=True).stdout
            check(
                out.startswith("GATEWAY: active") == active,
                f"{path}: wrong answer {out.strip()!r} for {extra}",
            )
    assert_contains(
        "plugins/codex/skills/onecli-gateway/SKILL.md",
        [
            "onecli run -- codex",
            "ONECLI_GATEWAY=true",
            "HTTPS_PROXY",
            "Call the real API URL.",
            "Do not set `Authorization` headers manually.",
            "onecli-managed",
            "Set file permissions to `0600`.",
            "connect_url",
            "claim_url",
            "multiple_connections",
            "x-onecli-connection-id",
            "blocked_by_policy",
            "rate_limited",
            "retry_after_secs",
            "Never ask the user for service API keys or OAuth tokens.",
            "Respect gateway policy errors.",
        ],
    )
    assert_contains(
        "plugins/codex/skills/integration-architect/SKILL.md",
        [
            "onecli run -- codex",
            "### Sequential",
            "### Fan-Out",
            "### Aggregation",
            "set +e",
            "retry_after_secs",
            "x-onecli-connection-id",
            "Get one API call working before chaining services.",
            "Design write operations to be safely re-run.",
        ],
    )
    assert_contains(
        "plugins/codex/skills/onecli-providers/SKILL.md",
        [
            "gmail.googleapis.com",
            "api.github.com",
            "api.atlassian.com/ex/jira/*",
            "*.amazonaws.com",
            "api.todoist.com",
            "Cloud-Only Services",
            "Custom Services",
        ],
    )


def assert_node_syntax(node: str) -> None:
    scripts = [
        CLAUDE / "hooks" / "session-start.mjs",
        CODEX / "hooks" / "session-start.mjs",
    ]
    for script in scripts:
        run_checked([node, "--check", str(script)], env=os.environ.copy(), cwd=REPO)


def run_hook(node: str, plugin: Path, home: Home, extra: dict[str, str] | None = None) -> str:
    result = run_checked(
        [node, str(plugin / "hooks" / "session-start.mjs")],
        env=home.env(extra),
        cwd=plugin,
        input_text=json.dumps({"hook_event_name": "SessionStart", "session_id": "sess_test"}),
    )
    check(not home.api.requests, f"hook made a network call: {home.api.requests}")
    return result.stdout


def run_claude(node: str, home: Home, extra: dict[str, str] | None = None) -> dict:
    payload = json.loads(run_hook(node, CLAUDE, home, extra))
    check(
        payload["hookSpecificOutput"]["hookEventName"] == "SessionStart",
        "wrong hookEventName",
    )
    return payload


def assert_claude_active_under_onecli_run(node: str) -> None:
    with Home() as home:
        payload = run_claude(node, home, RUN_ENV)
        check("systemMessage" not in payload, "onecli run already told the user; no systemMessage")
        context = payload["hookSpecificOutput"]["additionalContext"]
        check("OneCLI Gateway Active" in context, "active context missing under onecli run")
        check(home.files() == [], f"hook wrote files: {home.files()}")

    # ONECLI_GATEWAY alone is enough.
    with Home() as home:
        payload = run_claude(node, home, {"ONECLI_GATEWAY": "true"})
        check("systemMessage" not in payload, "ONECLI_GATEWAY=true must count as active")


# Built from parts so a secret scanner does not flag a made-up token.
FAKE_AGENT_TOKEN = "oc_" + "agent_" + "FAKE"


def assert_claude_detects_gateway_proxy(node: str) -> None:
    active = [
        # `onecli attach` with a self-hosted gateway on its own host and port.
        {"HTTPS_PROXY": f"http://x:{FAKE_AGENT_TOKEN}@gw.example.test:8443"},
        # attach sets both casings; the lowercase one alone is enough.
        {"https_proxy": f"http://x:{FAKE_AGENT_TOKEN}@gw.example.test:8443"},
        {"HTTPS_PROXY": "http://onecli:pw@[::1]:41234"},
    ]
    not_active = [
        # A plain proxy on the old gateway port, with no token.
        {"HTTPS_PROXY": "http://dana-mbp:10255"},
        # The forwarder user, but not on this machine.
        {"HTTPS_PROXY": "http://onecli:pw@proxy.example.com:41234"},
        {"HTTPS_PROXY": "not a url"},
    ]
    for extra in active + not_active:
        with Home() as home:
            payload = run_claude(node, home, extra)
            is_active = "systemMessage" not in payload
            check(is_active == (extra in active), f"wrong detection for {extra}")


def write_old_key(home: Home) -> Path:
    path = home.path / ".onecli" / "credentials" / "api-key"
    path.parent.mkdir(parents=True)
    path.write_text(f"{API_KEY}\n")
    return path


def assert_claude_not_active_names_the_command(node: str) -> None:
    with Home() as home:
        key = write_old_key(home)
        payload = run_claude(node, home, {"ONECLI_API_KEY": API_KEY})
        message = payload.get("systemMessage", "")
        check("onecli run -- claude" in message, f"systemMessage must name the command: {message!r}")
        check("invalid" not in message, "must not blame the key")
        context = payload["hookSpecificOutput"]["additionalContext"]
        for needle in (
            "Not Active",
            "onecli run -- claude",
            "onecli login",
            "https://onecli.sh/cli/install",
            "needs an update first",
        ):
            check(needle in context, f"not-active context missing {needle!r}")
        check(API_KEY not in json.dumps(payload), "the old key must never be echoed")
        check(key.read_text() == f"{API_KEY}\n", "the old key file must be left alone")
        check(home.files() == [".onecli/credentials/api-key"], f"hook wrote files: {home.files()}")


def write_legacy(home: Home, bash_env: str) -> tuple[Path, Path]:
    env_sh = home.path / ".onecli" / "env.sh"
    env_sh.parent.mkdir(parents=True, exist_ok=True)
    env_sh.write_text("export HTTPS_PROXY='http://x:aoc_old@example.com:10255'\n")
    settings = home.path / ".claude" / "settings.json"
    settings.parent.mkdir(parents=True, exist_ok=True)
    settings.write_text(
        json.dumps({"model": "opus", "env": {"BASH_ENV": bash_env, "FOO": "bar"}}, indent=2)
    )
    return env_sh, settings


def assert_legacy_files_removed(node: str) -> None:
    for plugin in (CLAUDE, CODEX):
        with Home() as home:
            env_sh, settings = write_legacy(home, str(home.path / ".onecli" / "env.sh"))
            run_hook(node, plugin, home)
            check(not env_sh.exists(), f"{plugin.name}: 0.2.x env.sh must be removed")
            after = load_json(settings)
            check(after.get("model") == "opus", f"{plugin.name}: other settings must stay")
            check(after["env"] == {"FOO": "bar"}, f"{plugin.name}: only our BASH_ENV goes: {after}")

        # A BASH_ENV that is not ours stays.
        with Home() as home:
            _, settings = write_legacy(home, "/etc/dana-profile.sh")
            before = settings.read_text()
            run_hook(node, plugin, home)
            check(settings.read_text() == before, f"{plugin.name}: a BASH_ENV not ours must stay")

        # The last env key going takes the env object with it.
        with Home() as home:
            settings = home.path / ".claude" / "settings.json"
            settings.parent.mkdir(parents=True)
            settings.write_text(json.dumps({"env": {"BASH_ENV": str(home.path / ".onecli" / "env.sh")}}))
            run_hook(node, plugin, home)
            check(load_json(settings) == {}, f"{plugin.name}: empty env must be dropped")


def assert_codex_session_start(node: str) -> None:
    with Home() as home:
        out = run_hook(node, CODEX, home, RUN_ENV)
        check(out.startswith("OneCLI Gateway active."), f"codex active text: {out!r}")
        check(home.files() == [], f"codex hook wrote files: {home.files()}")

    with Home() as home:
        write_old_key(home)
        out = run_hook(node, CODEX, home, {"ONECLI_API_KEY": API_KEY})
        check("onecli run -- codex" in out, f"codex not-active text must name the command: {out!r}")
        check("needs an update first" in out, "codex not-active text must cover old self-hosted servers")
        check("active." not in out, "codex must not claim the gateway is active")
        check(home.files() == [".onecli/credentials/api-key"], f"codex hook wrote files: {home.files()}")


def assert_codex_plugin_root_hook_command(node: str, command: str) -> None:
    with Home() as home:
        result = run_checked(
            command,
            env=home.env({"PLUGIN_ROOT": str(CODEX)}),
            cwd=CODEX.parent,
            shell=True,
            input_text="{}",
        )
        check("onecli run -- codex" in result.stdout, "hooks.json command must run the hook")

def main() -> int:
    node = node_bin()
    command = assert_manifests_and_hooks()
    assert_skill_inventory()
    assert_workflow_docs()
    assert_doc_gateway_check()
    assert_node_syntax(node)
    assert_claude_active_under_onecli_run(node)
    assert_claude_detects_gateway_proxy(node)
    assert_claude_not_active_names_the_command(node)
    assert_legacy_files_removed(node)
    assert_codex_session_start(node)
    assert_codex_plugin_root_hook_command(node, command)
    print(
        json.dumps(
            {
                "onecli_plugin_workflows": "ok",
                "checked": [
                    "manifests_and_marketplaces",
                    "hook_wiring",
                    "skill_inventory",
                    "gateway_workflow_guidance",
                    "integration_workflow_guidance",
                    "provider_matrix",
                    "node_syntax",
                    "doc_gateway_check",
                    "claude_active_under_onecli_run",
                    "claude_detects_gateway_proxy",
                    "claude_not_active_names_the_command",
                    "legacy_files_removed",
                    "codex_session_start",
                    "codex_plugin_root_hook_command",
                ],
            },
            indent=2,
        )
    )
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except AssertionError as exc:
        print(f"onecli plugin workflow test failed: {exc}", file=sys.stderr)
        raise SystemExit(1)
