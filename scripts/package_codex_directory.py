#!/usr/bin/env python3
"""Build the ZIP of the Codex plugin for OpenAI's public plugin directory.

The directory takes no lifecycle hooks, so the package is plugins/codex
without hooks/. The skills run the gateway check themselves. The plugin needs
the OneCLI CLI on the user's computer, so the manifest is marked desktop-only
(`requires_local_executor`).

Usage: python3 scripts/package_codex_directory.py [output.zip]
"""

from __future__ import annotations

import json
import sys
import zipfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
CODEX = REPO / "plugins" / "codex"
DEFAULT_OUT = REPO / "dist" / "onecli-codex-directory.zip"

# Left out of the package: hooks (not accepted), and the repo's own README
# (it documents the hook and the manual install).
SKIP_DIRS = {"hooks"}
SKIP_FILES = {"README.md", ".DS_Store"}

# The directory's limits for listing fields.
LIMITS = {"displayName": 30, "shortDescription": 30, "longDescription": 4000, "developerName": 80}
REQUIRED_INTERFACE = ["displayName", "shortDescription", "longDescription", "developerName",
                      "category", "capabilities", "composerIcon", "logo"]


def directory_manifest() -> dict:
    manifest = json.loads((CODEX / ".codex-plugin" / "plugin.json").read_text())
    manifest["requires_local_executor"] = True
    interface = manifest["interface"]
    for field in REQUIRED_INTERFACE:
        if field not in interface:
            raise SystemExit(f"interface.{field} is missing")
    for field, limit in LIMITS.items():
        if len(interface[field]) > limit:
            raise SystemExit(f"interface.{field} is {len(interface[field])} characters, limit {limit}")
    for field in ("composerIcon", "logo"):
        path = interface[field]
        if not path.startswith("./") or not (CODEX / path).is_file():
            raise SystemExit(f"interface.{field} must be a ./ path to a file in the plugin: {path}")
    if len(interface.get("defaultPrompt", [])) > 3:
        raise SystemExit("interface.defaultPrompt takes at most 3 prompts")
    if len(manifest.get("keywords", [])) > 25:
        raise SystemExit("keywords takes at most 25 entries")
    return manifest


def package_files() -> list[Path]:
    files = []
    for path in sorted(CODEX.rglob("*")):
        rel = path.relative_to(CODEX)
        if not path.is_file() or rel.parts[0] in SKIP_DIRS or path.name in SKIP_FILES:
            continue
        files.append(rel)
    return files


def build(out: Path) -> Path:
    manifest = directory_manifest()
    out.parent.mkdir(parents=True, exist_ok=True)
    root = manifest["name"]
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        for rel in package_files():
            name = f"{root}/{rel.as_posix()}"
            if rel.as_posix() == ".codex-plugin/plugin.json":
                data = (json.dumps(manifest, indent=2) + "\n").encode()
            else:
                data = (CODEX / rel).read_bytes()
            # A fixed date keeps the ZIP the same from one build to the next.
            archive.writestr(zipfile.ZipInfo(name, date_time=(2020, 1, 1, 0, 0, 0)), data,
                             compress_type=zipfile.ZIP_DEFLATED)
    return out


if __name__ == "__main__":
    target = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else DEFAULT_OUT
    print(build(target))
