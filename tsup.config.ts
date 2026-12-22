import { defineConfig, type Options } from "tsup";

// Each plugin directory must stay self-contained after installation (both
// Claude Code and Codex copy only the plugin directory into their cache), so
// src/shared is bundled into every output file.
function bundle(entry: string[], outDir: string): Options {
  return {
    entry,
    outDir,
    format: ["esm"],
    outExtension: () => ({ js: ".mjs" }),
    bundle: true,
    splitting: false,
    noExternal: [/.*/],
    sourcemap: false,
    dts: false,
    clean: false,
    target: "node20",
  };
}

export default defineConfig([
  bundle(["src/claude/session-start.mts"], "plugins/claude/hooks"),
  bundle(["src/codex/session-start.mts"], "plugins/codex/hooks"),
  bundle(["src/shared/gateway-check.mts"], "plugins/claude/scripts"),
  bundle(["src/shared/gateway-check.mts"], "plugins/codex/scripts"),
  // OpenClaw loads the plugin entry inside its own process and provides the
  // SDK, so `openclaw/*` stays external. Everything else is bundled.
  {
    entry: { index: "src/openclaw/index.mts" },
    outDir: "plugins/openclaw/dist",
    format: ["esm"],
    outExtension: () => ({ js: ".js" }),
    bundle: true,
    splitting: false,
    external: [/^openclaw(\/|$)/],
    sourcemap: false,
    dts: false,
    clean: true,
    target: "node22",
  },
]);
