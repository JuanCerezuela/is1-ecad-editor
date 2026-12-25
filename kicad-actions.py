#!/usr/bin/env python3
"""KiCad's actions with their default hotkeys, for iS1 PDM Web's command palette.

    scripts/is1-ecad/kicad-actions.py <kicad source> > web/src/pages/ecadKicadActions.ts

Reads the TOOL_ACTION definitions of the KiCad source the editor is built from (the kicad
submodule of PCBJam, ~/.cache/is1-ecad-build/src/kicad; BUILD-INFO.txt names its commit):
common (both editors), pcbnew (board, footprint editor, router) and eeschema (schematic, symbol
editor). Each action: its name (what Module.kicadTestRunAction runs), the label KiCad shows in
its menus (TOOL_ACTION::GetMenuLabel: MenuText, else FriendlyName), its default hotkey as people
read it ("Ctrl+Shift+Z"; the #else branch of a __WXMAC__ choice) and its scope (global or
context: a context action only acts inside a running tool, such as the router's Place Via).

The browser has no list of KiCad's actions (the wasm exports none) and its menus carry no
accelerators (wxMenu::WasmItemsToJson leaves them out), so the palette joins the live menus with
this table by label. A user's own hotkeys (Preferences > Hotkeys) are not in it.
"""
import json
import os
import re
import sys

FILES = {
    "common": ["common/tool/actions.cpp"],
    "pcb": ["pcbnew/tools/pcb_actions.cpp", "pcbnew/router/router_tool.cpp"],
    "sch": ["eeschema/tools/sch_actions.cpp"],
}

KEYS = {
    "WXK_HOME": "Home", "WXK_END": "End", "WXK_DELETE": "Del", "WXK_BACK": "Backspace",
    "WXK_INSERT": "Ins", "WXK_TAB": "Tab", "WXK_ESCAPE": "Esc", "WXK_RETURN": "Enter",
    "WXK_SPACE": "Space", "WXK_PAGEUP": "PgUp", "WXK_PAGEDOWN": "PgDn",
    "WXK_UP": "Up", "WXK_DOWN": "Down", "WXK_LEFT": "Left", "WXK_RIGHT": "Right",
    "WXK_ADD": "+", "WXK_SUBTRACT": "-", "WXK_NUMPAD_ADD": "Num +", "WXK_NUMPAD_SUBTRACT": "Num -",
}
for n in range(1, 13):
    KEYS[f"WXK_F{n}"] = f"F{n}"
MODS = [("MD_CTRL", "Ctrl"), ("MD_ALT", "Alt"), ("MD_SHIFT", "Shift")]

# KiCad's campaigns: not offered by iS1 ECAD Editor (patches/kicad/0001 takes them out of the Help
# menu), so not in the palette's table either.
EXCLUDED = {"common.SuiteControl.donate", "common.SuiteControl.getInvolved"}

BLOCK = re.compile(r"TOOL_ACTION\s+[\w:]+\s*\(\s*TOOL_ACTION_ARGS\(\)(.*?)\)\s*;", re.S)


def strip_mac(body: str) -> str:
    """Keeps the #else branch of `#if defined( __WXMAC__ ) … #else … #endif` (and drops #ifdef'd Mac-only lines)."""
    out, stack = [], []
    for line in body.splitlines():
        s = line.strip()
        if s.startswith("#if"):
            stack.append("mac" if re.search(r"__WX(OSX_)?MAC__|__APPLE__", s) and "!" not in s and not s.startswith("#ifndef") else "other")
            continue
        if s.startswith("#else"):
            if stack:
                stack[-1] = {"mac": "notmac", "other": "other-else", "notmac": "mac"}.get(stack[-1], stack[-1])
            continue
        if s.startswith("#endif"):
            if stack:
                stack.pop()
            continue
        if any(x == "mac" for x in stack):
            continue
        out.append(line)
    return "\n".join(out)


def string_of(body: str, field: str):
    m = re.search(r"\." + field + r"\(\s*_\(\s*((?:\"(?:[^\"\\]|\\.)*\"\s*)+)\)", body)
    if not m:
        m = re.search(r"\." + field + r"\(\s*((?:\"(?:[^\"\\]|\\.)*\"\s*)+)\)", body)
    if not m:
        return None
    parts = re.findall(r"\"((?:[^\"\\]|\\.)*)\"", m.group(1))
    return "".join(parts).encode().decode("unicode_escape")


def hotkey_of(body: str):
    m = re.search(r"\.DefaultHotkey\(\s*(.*?)\s*\)\s*(?:\n|\.)", body)
    if not m:
        return None
    expr = m.group(1)
    mods = [name for sym, name in MODS if sym in expr]
    rest = expr
    for sym, _ in MODS:
        rest = rest.replace(sym, "")
    rest = re.sub(r"static_cast<int>\(\s*(\w+)\s*\)", r"\1", rest).replace("+", " ").strip()
    key = None
    ch = re.search(r"'((?:\\.|[^'])+)'", expr)
    if ch:
        c = ch.group(1)
        c = {"\\\\": "\\", "\\'": "'"}.get(c, c)
        key = {" ": "Space"}.get(c, c.upper() if len(c) == 1 else c)
    else:
        w = re.search(r"WXK_\w+", rest)
        if w:
            key = KEYS.get(w.group(0), w.group(0).replace("WXK_", "").title())
        elif re.fullmatch(r"0|", rest.strip()):
            return None
    if not key:
        return None
    return "+".join(mods + [key])


def actions(root: str):
    seen = {}
    for scope, files in FILES.items():
        for rel in files:
            text = open(os.path.join(root, rel), encoding="utf-8").read()
            for m in BLOCK.finditer(text):
                body = strip_mac(m.group(1))
                name = string_of(body, "Name")
                if not name or name in EXCLUDED:
                    continue
                label = string_of(body, "MenuText") or string_of(body, "FriendlyName")
                if not label:
                    continue
                row = {"name": name, "label": label, "editor": scope}
                hk = hotkey_of(body)
                if hk:
                    row["hotkey"] = hk
                if "AS_CONTEXT" in body:
                    row["context"] = True
                seen[name] = row
    return sorted(seen.values(), key=lambda r: r["name"])


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    rows = actions(sys.argv[1])
    import subprocess
    commit = subprocess.run(["git", "-C", sys.argv[1], "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    print("// Generated by scripts/is1-ecad/kicad-actions.py from KiCad's TOOL_ACTION definitions; do not edit.")
    print(f"// KiCad source: {commit or 'the kicad submodule of the editor build'} ({len(rows)} actions).")
    print('export interface KicadAction { name: string; label: string; editor: "common" | "pcb" | "sch"; hotkey?: string; context?: true }')
    print("export const KICAD_ACTIONS: KicadAction[] = [")
    for r in rows:
        print("  " + json.dumps(r, ensure_ascii=False, separators=(", ", ": ")) + ",")
    print("];")
