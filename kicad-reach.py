#!/usr/bin/env python3
"""Where KiCad's board and schematic editors offer each command: menus, toolbars, right-click menus.

    scripts/is1-ecad/kicad-reach.py <kicad source> > scripts/is1-ecad/web/kicad-reach.json

For the test that everything of KiCad's own interface can still be reached in the new one (web/new-look-reach.test.ts). Reads the source the editor
is built from (as kicad-actions.py, whose list has every command's label and key): the menu bars, the four toolbars with the menus a right click on a
button opens, and what the tools put into the drawing's right-click menu. Commands by the name the engine runs them by; a toolbar's controls (a list,
a tick box) by theirs. What stands behind an "advanced config" switch that is off is left out: nobody has it today.
"""
import json
import os
import re
import subprocess
import sys

NAMES = [("ACTIONS", "common/tool/actions.cpp"), ("PCB_ACTIONS", "pcbnew/tools/pcb_actions.cpp"), ("PCB_ACTIONS", "pcbnew/router/router_tool.cpp"), ("SCH_ACTIONS", "eeschema/tools/sch_actions.cpp")]
CONTROLS = ["common/tool/action_toolbar.cpp", "pcbnew/toolbars_pcb_editor.cpp", "eeschema/toolbars_sch_editor.cpp"]
EDITORS = {
    "pcb": ("pcbnew/menubar_pcb_editor.cpp", "pcbnew/toolbars_pcb_editor.cpp", "pcbnew", r"footprint|module|pad_tool"),
    "sch": ("eeschema/menubar.cpp", "eeschema/toolbars_sch_editor.cpp", "eeschema", r"symbol_editor|simulator|sim_"),
}
ACTION = re.compile(r"\b((?:PCB_|SCH_)?ACTIONS::\w+)")
CONTROL = re.compile(r"\b((?:PCB_|SCH_)?ACTION_TOOLBAR_CONTROLS::\w+)")
# KiCad's switches for unfinished parts, with a block or one statement behind them.
SWITCHED = re.compile(r"if\(\s*ADVANCED_CFG::GetCfg\(\)\.(\w+)\s*\)\s*(\{[^{}]*\}|[^;{}]*;)", re.S)


def main(root: str):
    def read(p):
        text = open(os.path.join(root, p), encoding="utf-8").read()
        return re.sub(r"/\*.*?\*/", "", re.sub(r"//.*", "", text), flags=re.S)

    config = read("common/advanced_config.cpp")

    def offered(text):
        def one(m):
            value = re.search(r"\b" + m[1] + r"\s*=\s*(true|false)\s*;", config)
            if not value:
                sys.exit(f"kicad-reach: the default of {m[1]} isn't found")
            return m[2] if value[1] == "true" else ""
        return SWITCHED.sub(one, text)

    names = {}
    for cls, p in NAMES:
        for m in re.finditer(r"TOOL_ACTION\s+(\w+)::(\w+)\s*\(\s*TOOL_ACTION_ARGS\(\)(.*?)\)\s*;", read(p), re.S):
            n = re.search(r"\.Name\(\s*\"([^\"]+)\"", m[3])
            if n:
                names[f"{m[1]}::{m[2]}"] = n[1]
    controls = {}
    for p in CONTROLS:
        for m in re.finditer(r"ACTION_TOOLBAR_CONTROL\s+(\w+::\w+)\s*\(\s*\"([^\"]+)\"", read(p)):
            controls[m[1]] = m[2]

    def of(table, found):
        out = []
        for x in dict.fromkeys(found):
            x = x if x in table else re.sub(r"^(PCB_|SCH_)", "", x)  # PCB_ACTIONS and SCH_ACTIONS have ACTIONS' commands, too
            if x not in table:
                sys.exit(f"kicad-reach: {x} has no name")
            out.append(table[x])
        return out

    editors = {}
    for kind, (menu, bar, folder, other) in EDITORS.items():
        text = offered(read(bar))
        body = re.search(r"::DefaultToolbarConfig\(.*?\n\}\n", text, re.S)[0]
        bars = {}
        for m in re.finditer(r"case TOOLBAR_LOC::(\w+):(.*?)(?=case TOOLBAR_LOC::|\Z)", body, re.S):
            bars[m[1]] = {"tools": of(names, ACTION.findall(m[2])), "controls": of(controls, CONTROL.findall(m[2]))}
        right = []
        files = [f"{d}/{f}" for d in (f"{folder}/tools", f"{folder}/router", "common/tool") if os.path.isdir(os.path.join(root, d)) for f in sorted(os.listdir(os.path.join(root, d))) if f.endswith(".cpp") and not re.search(other, f)]
        for p in files:
            # An entry of a menu: menu.AddItem( ACTIONS::x …, menu->Add( ACTIONS::x …
            right += [m[1] for m in re.finditer(r"\bAdd(?:Item|CheckItem)?\(\s*((?:PCB_|SCH_)?ACTIONS::\w+)", read(p))]
        editors[kind] = {"menus": sorted(of(names, ACTION.findall(offered(read(menu))))), "toolbars": bars, "rightClick": sorted(of(names, right))}
    commit = subprocess.run(["git", "-C", root, "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    print(json.dumps({"source": commit, **editors}, indent=1))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
