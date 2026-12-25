# iS1 ECAD Editor

iS1 ECAD Editor © 2026 Solution.ONE GmbH. Modifications and browser integration.
Based on [KiCad](https://www.kicad.org/) © KiCad developers and [PCBJam](https://github.com/PCBJam/pcbjam) © its authors.
Free software under the GNU GPL v3 or later (see [LICENSE](LICENSE)), with NO WARRANTY.

This repository holds Solution.ONE GmbH's changes to PCBJam (KiCad compiled to WebAssembly) and the scripts
that build the iS1 ECAD Editor served inside iS1 PDM. Each served version has a tag (`is1.32`, …);
its complete corresponding source is attached to the GitHub release of that tag (`source.tar.gz`).

## Contents

| Path | What it is |
| --- | --- |
| `patches/` | Solution.ONE GmbH's changes to PCBJam's, KiCad's and wxWidgets' source, as patch series |
| `web/` | the editor's browser layer (TypeScript), copied into PCBJam's web editor by `rebrand.py` |
| `brand/`, `brand-strings/`, `legal.html` | product name, styles and the About/Legal page |
| `rebrand.py` | applies the browser layer and branding to a PCBJam tree |
| `is1-ecad.patch` | the result of `rebrand.py` and `patches/` on the pinned tree, as one patch |
| `build-is1-ecad.sh` | the script that produced the served build |
| `dep-sources.sh` | collects the third-party source archives the wasm build downloads |
| `BUILD-INFO.txt` | the exact versions of this build (PCBJam commit, every submodule, KiCad libraries) |
| `CHANGES-IS1-ECAD.md`, `is1-ecad.md` | the list of changes and how the build works |

## Upstream sources

- PCBJam at the commit in `BUILD-INFO.txt`: a copy is kept at
  [github.com/JuanCerezuela/pcbjam](https://github.com/JuanCerezuela/pcbjam).
- KiCad, wxWidgets and the other submodules at the commits pinned in `BUILD-INFO.txt`.
- The complete tree with every submodule and the third-party source archives: `source.tar.gz` on
  the release of each tag.

## Rebuilding

```
git clone https://github.com/JuanCerezuela/pcbjam && cd pcbjam
git checkout <pcbjam commit from BUILD-INFO.txt> && git submodule update --init --recursive
git apply ../is1-ecad-editor/is1-ecad.patch
```

Then run the steps wasm, web, libs and assemble as `build-is1-ecad.sh` does them.
