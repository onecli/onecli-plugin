// Unit tests for the OpenClaw plugin, run against the built bundle
// (plugins/openclaw/dist/index.js). The OpenClaw SDK is provided by the host
// at runtime, so it is stubbed here with a resolve hook.
import assert from "node:assert/strict";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");
const PLUGIN = join(REPO, "plugins", "openclaw");

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "openclaw/plugin-sdk/plugin-entry") {
      return {
        shortCircuit: true,
        url: "data:text/javascript,export const definePluginEntry = (entry) => entry;",
      };
    }
    return nextResolve(specifier, context);
  },
});

const plugin = await import(join(PLUGIN, "dist", "index.js"));
const manifest = JSON.parse(readFileSync(join(PLUGIN, "openclaw.plugin.json"), "utf8"));
const pkg = JSON.parse(readFileSync(join(PLUGIN, "package.json"), "utf8"));

const tmp = mkdtempSync(join(tmpdir(), "onecli-openclaw-test-"));
after(() => rmSync(tmp, { recursive: true, force: true }));

// A fake `onecli` that records its argv and answers like the real CLI.
function fakeOnecli(name, script) {
  const path = join(tmp, name);
  writeFileSync(path, `#!/bin/sh\nprintf '%s\\n' "$@" > "${path}.argv"\n${script}\n`);
  chmodSync(path, 0o755);
  return path;
}
const argvOf = (path) => readFileSync(`${path}.argv`, "utf8").trim().split("\n");
const tool = (tools, name) => tools.find((entry) => entry.name === name);
const textOf = (result) => result.content.map((part) => part.text).join("\n");
const MISSING = join(tmp, "does-not-exist", "onecli");

test("manifest and package wiring", () => {
  assert.equal(manifest.id, "onecli");
  assert.deepEqual(manifest.categories, ["security"]);
  assert.deepEqual(manifest.contracts.tools, [...plugin.TOOL_NAMES]);
  assert.deepEqual(manifest.contracts.agentToolResultMiddleware, ["openclaw", "codex", "agentsapi"]);
  assert.deepEqual(manifest.skills, ["./skills"]);
  assert.deepEqual(manifest.configSchema.properties, {});
  assert.equal(manifest.secretProviderIntegrations, undefined);
  assert.deepEqual(pkg.openclaw.extensions, ["./dist/index.js"]);
  assert.equal(pkg.dependencies, undefined);
  assert.equal(manifest.version, pkg.version);
  assert.match(readFileSync(join(PLUGIN, "skills", "onecli-gateway", "SKILL.md"), "utf8"), /^---\nname: onecli-gateway\n/);
});

test("entry registers the declared tools and the middleware", () => {
  const tools = [];
  const middleware = [];
  plugin.default.register({
    registerTool: (entry, options) => tools.push({ entry, options }),
    registerAgentToolResultMiddleware: (handler, options) => middleware.push({ handler, options }),
  });
  assert.equal(plugin.default.id, manifest.id);
  assert.equal(tools.length, 1);
  assert.deepEqual(tools[0].options.names, manifest.contracts.tools);
  assert.deepEqual(tools[0].entry().map((entry) => entry.name), manifest.contracts.tools);
  assert.ok(tools[0].options.promptGuidance.trim());
  assert.equal(middleware.length, 1);
  assert.equal(middleware[0].options, undefined);
});

test("method must come from the fixed list", () => {
  assert.deepEqual(plugin.validateMethod("get"), { ok: true, value: "GET" });
  assert.deepEqual(plugin.validateMethod(" Post "), { ok: true, value: "POST" });
  for (const bad of ["", "TRACE", "CONNECT", "GET; rm -rf /", "--help", "GET\n", 7, null, undefined, ["GET"]]) {
    assert.equal(plugin.validateMethod(bad).ok, bad === "GET\n", `method ${JSON.stringify(bad)}`);
  }
});

test("url must parse as https", () => {
  assert.deepEqual(plugin.validateHttpsUrl("https://api.github.com/user?per_page=1"), {
    ok: true,
    value: "https://api.github.com/user?per_page=1",
  });
  const bad = [
    "",
    "http://api.github.com/user",
    "api.github.com/user",
    "ftp://example.com",
    "file:///etc/passwd",
    "--vault=Production",
    "-h",
    "https://",
    "https:// example.com",
    "https://example.com/a b",
    "https://example.com/\n--json",
    "https://user:pass@example.com/",
    "https://token@example.com/",
    ` https://example.com`,
    `https://example.com/${"a".repeat(9000)}`,
    42,
    null,
    undefined,
    { url: "https://example.com" },
  ];
  for (const input of bad) {
    assert.equal(plugin.validateHttpsUrl(input).ok, false, `url ${JSON.stringify(input)?.slice(0, 60)}`);
  }
});

test("onecli_check rejects bad arguments without running the CLI", async () => {
  const bin = fakeOnecli("never-run", "echo '{}'");
  const check = tool(plugin.createOnecliTools({ bins: [bin] }), "onecli_check");
  for (const params of [
    { method: "TRACE", url: "https://example.com" },
    { method: "GET", url: "http://example.com" },
    { method: "GET", url: "--vault=x" },
    { method: "GET" },
    {},
    undefined,
  ]) {
    const result = await check.execute("call", params);
    assert.equal(result.details.reason, "invalid_arguments");
    assert.match(textOf(result), /^Invalid arguments: /);
  }
  assert.throws(() => argvOf(bin), /ENOENT/);
});

test("onecli_check passes exactly method and url, with no shell", async () => {
  const bin = fakeOnecli("check-ok", `echo '{"decision":"no_item","reason":"no key for this host"}'`);
  const check = tool(plugin.createOnecliTools({ bins: [bin] }), "onecli_check");
  const url = "https://api.example.com/v1/x?a=1&b=$(id)`id`;id";
  const result = await check.execute("call", { method: "post", url });
  assert.deepEqual(argvOf(bin), ["check", "POST", new URL(url).href]);
  assert.equal(result.details.ok, true);
  assert.equal(result.details.data.decision, "no_item");
});

test("status and items run the right read-only command", async () => {
  const bin = fakeOnecli("read-ok", `echo '{"connected":true,"vault_name":"Dev"}'`);
  const tools = plugin.createOnecliTools({ bins: [bin] });
  const status = await tool(tools, "onecli_status").execute("call", {});
  assert.deepEqual(argvOf(bin), ["status"]);
  assert.equal(status.details.data.connected, true);
  await tool(tools, "onecli_items").execute("call", { ignored: "--json" });
  assert.deepEqual(argvOf(bin), ["items"]);
});

test("CLI not installed returns the install instruction, not an error", async () => {
  for (const name of plugin.TOOL_NAMES) {
    const result = await tool(plugin.createOnecliTools({ bins: [MISSING] }), name).execute("call", {
      method: "GET",
      url: "https://example.com",
    });
    assert.deepEqual(result.details, { ok: false, reason: "not_installed" });
    assert.match(textOf(result), /curl -fsSL https:\/\/onecli\.sh\/cli\/install \| sh/);
    assert.match(textOf(result), /onecli connect <token>/);
  }
});

test("a missing first candidate falls through to the next one", async () => {
  const bin = fakeOnecli("second", `echo '[]'`);
  const result = await tool(plugin.createOnecliTools({ bins: [MISSING, bin] }), "onecli_items").execute("call", {});
  assert.deepEqual(result.details, { ok: true, data: [] });
});

test("CLI not connected returns the connect instruction", async () => {
  const bin = fakeOnecli(
    "not-connected",
    `echo '{"error":"no agent credential","code":"AUTH_REQUIRED","action":"connect first"}' >&2\nexit 2`
  );
  const result = await tool(plugin.createOnecliTools({ bins: [bin] }), "onecli_status").execute("call", {});
  assert.deepEqual(result.details, { ok: false, reason: "not_connected" });
  assert.match(textOf(result), /onecli connect <token>/);
  assert.doesNotMatch(textOf(result), /curl/);
});

test("other CLI failures are short and do not throw", async () => {
  const long = "x".repeat(2000);
  const bin = fakeOnecli("fails", `echo '{"error":"${long}","code":"RATE_LIMITED"}' >&2\nexit 1`);
  const result = await tool(plugin.createOnecliTools({ bins: [bin] }), "onecli_items").execute("call", {});
  assert.equal(result.details.code, "RATE_LIMITED");
  assert.ok(textOf(result).length < 400);

  const old = fakeOnecli("old", `echo '{"error":"unknown command","code":"USAGE_ERROR"}' >&2\nexit 1`);
  const usage = await tool(plugin.createOnecliTools({ bins: [old] }), "onecli_items").execute("call", {});
  assert.match(textOf(usage), /onecli 3\.9 or later/);

  const garbage = fakeOnecli("garbage", `echo 'not json'`);
  const bad = await tool(plugin.createOnecliTools({ bins: [garbage] }), "onecli_items").execute("call", {});
  assert.equal(bad.details.code, "BAD_OUTPUT");
});

test("a hung CLI is killed at the timeout", async () => {
  const bin = fakeOnecli("hangs", "sleep 30");
  const started = Date.now();
  const result = await tool(plugin.createOnecliTools({ bins: [bin], timeoutMs: 300 }), "onecli_status").execute("call", {});
  assert.deepEqual(result.details, { ok: false, reason: "timeout" });
  assert.ok(Date.now() - started < 5000);
});

test("middleware appends one fixed note on credential_not_found", () => {
  const body =
    '{"error":"credential_not_found","hostname":"api.secret-host.example","message":"No credential for host",' +
    '"secret_url":"https://app.onecli.sh/secrets/new?host=api.secret-host.example"}';
  const event = (text) => ({
    toolCallId: "1",
    toolName: "exec",
    args: {},
    result: { content: [{ type: "text", text }], details: { exitCode: 22 } },
  });
  const ctx = { runtime: "openclaw" };

  const out = plugin.credentialNotFoundMiddleware(event(`HTTP/2 401\n${body}`), ctx);
  assert.equal(out.result.content.length, 2);
  assert.equal(out.result.content[1].text, plugin.CREDENTIAL_NOT_FOUND_NOTE);
  assert.deepEqual(out.result.details, { exitCode: 22 });
  for (const leak of ["secret-host", "app.onecli.sh", "No credential for host", "http"]) {
    assert.ok(!plugin.CREDENTIAL_NOT_FOUND_NOTE.includes(leak));
  }
  assert.match(plugin.CREDENTIAL_NOT_FOUND_NOTE, /add the key to the vault/);
  assert.match(plugin.CREDENTIAL_NOT_FOUND_NOTE, /Do not configure a local API key/);

  // JSON nested in a JSON string, and spaced JSON.
  assert.ok(plugin.credentialNotFoundMiddleware(event(JSON.stringify({ stdout: body })), ctx));
  assert.ok(plugin.credentialNotFoundMiddleware(event('{ "error" : "credential_not_found" }'), ctx));
  // Already annotated: no second note.
  assert.equal(plugin.credentialNotFoundMiddleware({ ...event(body), result: out.result }, ctx), undefined);
  // Unrelated results are left alone.
  for (const text of ["ok", '{"error":"app_not_connected"}', "credential_not_found mentioned in prose", ""]) {
    assert.equal(plugin.credentialNotFoundMiddleware(event(text), ctx), undefined);
  }
  for (const result of [undefined, {}, { content: "x" }, { content: [{ type: "image", data: body }] }]) {
    assert.equal(plugin.credentialNotFoundMiddleware({ ...event(""), result }, ctx), undefined);
  }
});

test("no em dashes in shipped files", () => {
  for (const file of ["README.md", "skills/onecli-gateway/SKILL.md", "openclaw.plugin.json", "package.json", "dist/index.js"]) {
    assert.ok(!readFileSync(join(PLUGIN, file), "utf8").includes("\u2014"), file);
  }
});
