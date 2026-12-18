# iS1 ECAD Editor 0.4.5-is1.29: complete corresponding source

- `pcbjam/`: PCBJam ad61129194b6ab81250d13692797ca4657729373 with every submodule at the commit it pins
  (is1-ecad/BUILD-INFO.txt), exactly as committed, before iS1's changes.
- `is1-ecad/`: iS1's changes and how the build was made: `is1-ecad.patch` (the result of
  `rebrand.py` and of `patches/` on that tree), `rebrand.py` with the files it copies (brand/,
  legal.html, web/), `patches/` (our changes to PCBJam's, KiCad's and wxWidgets' source),
  `build-is1-ecad.sh` (the script that produced the served build), CHANGES-IS1-ECAD.md, is1-ecad.md.
- `dependency-sources/`: the third-party source archives the wasm build downloaded (pinned by
  SHA-256 in pcbjam/scripts/common/versions.sh) and the emscripten ports it compiled in.
  The JavaScript packages the web editor bundles are pinned by pcbjam/web/pnpm-lock.yaml.

To rebuild: apply the patch to the tree (`cd pcbjam && patch -p1 < ../is1-ecad/is1-ecad.patch`,
binary files included: `git apply` in a git repository), then run its steps wasm, web, libs and
assemble as is1-ecad/build-is1-ecad.sh does them (docker/build.sh with PCBJam's Docker image; the
web editor with the environment listed there; publish-libs.ts and publish-models.ts for the
libraries, which are served apart from the editor).
