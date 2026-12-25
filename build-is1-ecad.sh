#!/usr/bin/env bash
# Build iS1 ECAD Editor, the KiCad editor of iS1 PDM Web (served at /is1-ecad/, docs/is1-ecad.md):
# PCBJam (github.com/PCBJam/pcbjam, GPL-3.0-or-later: KiCad 10 compiled to WebAssembly, with a web
# editor around it) at a pinned commit, built from source, under its own name.
#
#   scripts/build-is1-ecad.sh [--only STEP[,STEP...]]
#
# Steps (all by default, in this order):
#   fetch    PCBJam at PCBJAM_COMMIT with its submodules at the commits pinned below, in
#            $BUILD_DIR/src (a fresh, clean tree every run; the git objects are kept)
#   source   the complete corresponding source of what is served (GPLv3 §6(d)), before any
#            change: PCBJam with every submodule, as a tar ($BUILD_DIR/source-<commit>.tar)
#   rebrand  scripts/is1-ecad/rebrand.py (CHANGES-IS1-ECAD.md): the name, no third-party calls,
#            served under /is1-ecad/, the brand, About/Legal; then scripts/is1-ecad/patches/
#            pcbjam/*.patch (on PCBJam's root), kicad/*.patch (on its kicad/) and wxwidgets/*.patch
#            (on its wxwidgets/), in name order,
#            each checked first, any failure stops the build; the diff becomes is1-ecad.patch
#   wasm     PCBJam's own Docker build of KiCad (docker/build.sh $ECAD_APPS --release), capped:
#            the editors (kicad_editor), the simulator's ngspice engine (ngspice_service), the
#            PCB Calculator (calculator) and the OpenCASCADE 3D service (occ_service: STEP, GLB
#            and STL export, and the STEP/IGES component models of the 3D view; a worker the
#            editor loads on first use). ERC/DRC come from the editor engine itself (the engine
#            patch), not from PCBJam's kicad_tools, which is not built (ECAD_APPS can add it)
#   web      the standalone editor (Vite) in a node container, remote projects from the PDM; and,
#            when the libraries are published (libs), their combined index (every library's
#            items, build-libs-index.ts): the editor lists and searches KiCad's libraries from it
#            and fetches a library's bundle only when one of its items is used (lazy-libs.ts)
#   libs     KiCad's official libraries at ECAD_LIB_TAG, published APART from the editor into
#            ECAD_LIBRARY_OUT (~/.cache/is1-ecad-release/libs, the server's ECAD_LIBRARY_DIR, served
#            at /is1-ecad/libs): symbols and footprints (PCBJam's publish-libs.ts, one brotli
#            bundle per library, ~15 MB in all) and, unless ECAD_MODELS=off, the 3D models
#            (publish-models.ts: one brotli STEP per file, content-addressed, ~0.5 GB); once per
#            tag (a published tag is never rewritten); ECAD_LIB_TAG=off: none
#            and then the completeness report (libs-report below) on every run
#   libs-report  (not in the default steps: libs runs it) scripts/is1-ecad/libs-report.mjs: what
#            KiCad has at the tag (the clones libs published from) against the published manifests,
#            per kind, written next to the manifest (libs/kicad/<tag>/completeness.json), which
#            iS1 PDM Web's Admin › ECAD libraries reads; plain Node, no container, seconds
#   assemble ~/.cache/is1-ecad-release/<commit>/: the site, wasm (in wasm/<content hash>/, which
#            the web step's build names: steps web and assemble go together), the libraries' index
#            (libs-index/<tag>/), the simulation library
#            (sim-library/, empty unless ECAD_SIM_LIBRARY), licences,
#            CHANGES-IS1-ECAD.md, BUILD-INFO.txt and source.tar.gz (the source tar + the
#            dependency tarballs the wasm build used + our scripts and patch); fails if
#            pcbjam.com, Sentry or analytics endpoints are anywhere in what is served
#
# Then: docker build --build-context ecad=$HOME/.cache/is1-ecad-release/<commit> -t is1-pdm-web .
# (or ECAD_DIR=... scripts/deploy-iedemo.sh build in solidcraft-pdm), and the library folder
# mounted read-only into the server with ECAD_LIBRARY_DIR pointing at it (one for every PDM
# instance of a host; docs/is1-ecad.md, "Libraries").
#
# What it costs (estimated from PCBJam's docker/, scripts/ and CI, not measured here):
#   disk     ~45 GB at the peak, most of it in Docker's data root (named volumes
#            <project>_kicad-build-cache and _workspace-src): dependencies (OpenCASCADE, Boost,
#            Cairo, ...) and the KiCad build tree with PCH ~20-25 GB, the emsdk image ~3 GB, a
#            second copy of the source in the volume ~2 GB; each further app its own KiCad build
#            tree: calculator ~8 GB, ngspice_service ~2 GB (ngspice itself), occ_service ~3 GB
#            (pcbnew's kiface objects and OCC's exporters), so ~58 GB with the default ECAD_APPS
#            (kicad_tools, if added: ~18 GB more); in BUILD_DIR: the source with
#            submodules ~2.5 GB (shallow), node_modules ~1.5 GB, the library clones ~1.5 GB and
#            their published copy ~0.6 GB, the source archive ~1 GB; the release ~1 GB; the
#            3D models' clone ~4.2 GB (once per tag) and their published copy ~0.5 GB.
#            The script refuses to start with less than ECAD_MIN_FREE_GB (45 + those apps: 55)
#            free where both live, or, on separate disks, 20 GB in BUILD_DIR and 30 + those apps
#            (40) GB in Docker's data root; the dependency sources (~0.5 GB) are fetched again.
#   memory   docker compose caps the builder at ECAD_DOCKER_MEM (20G here; PCBJam's default 32G,
#            its CI 110G); the final link and wasm-opt -O2 of kicad_editor are the peak. Compile
#            jobs ECAD_JOBS (6): ~1.5-2 GB each with PCH. A 30 GB desktop: keep the defaults and
#            run nothing heavy beside it (the lock below also waits for an iS1 MCAD build).
#   time     PCBJam: "~1-2 hours full" on 10 cores (its CI: 30 cores, 300 min limit, all apps);
#            here first build with dependencies ~2.5-4 h at -j 6 for kicad_editor, + calculator
#            ~30-45 min, ngspice_service ~15 min, occ_service ~30-60 min: ~4-6 h in all (the apps
#            build one after another); a rebuild ~15-30 min per app (occ_service, measured on the
#            kept cache: 4 min); libs
#            ~10 min; web ~5 min; source archive ~5 min.
#
# Environment: BUILD_DIR (default ~/.cache/is1-ecad-build; may be on another disk), ECAD_OUT_ROOT
# (~/.cache/is1-ecad-release), ECAD_APPS (ngspice_service,calculator,occ_service,kicad_editor),
# ECAD_SIM_LIBRARY (empty|off|<folder with current.json>), ECAD_JOBS, ECAD_DOCKER_MEM,
# ECAD_DOCKER_CPUS, ECAD_LIB_TAG (10.0.9|off), ECAD_LIB_SOURCE (image|git: where the libraries come from, step libs), ECAD_LIBRARY_OUT (~/.cache/is1-ecad-release/libs),
# ECAD_MODELS (on|off: KiCad's 3D models in the library folder and the editor's 3D view), ECAD_MIN_FREE_GB, ECAD_SKIP_DISK_CHECK=1,
# ECAD_KEEP_VOLUMES=1 (keep the Docker build cache for a faster rebuild; removed otherwise),
# ECAD_COMPOSE_PROJECT (the docker compose project, i.e. the build cache's volumes; default
# is1-ecad-<commit12>: a private build names its own and leaves the shared cache alone),
# ECAD_ALLOW_OLD_WASM=1 (assemble a web-only build on a wasm compiled at another version: KiCad's
# About dialog then shows that version; otherwise assemble refuses),
# ECAD_DEP_SOURCES=0 (leave the dependency tarballs out of source.tar.gz: only for tests, a
# release must carry them), ECAD_DEP_SOURCES_FROM (more source.tar.gz to take pinned dependency
# archives from, ":"-separated; earlier releases of the same PCBJam commit next to ECAD_OUT_ROOT and
# the pool $BUILD_DIR/cache/dep-sources are always looked at). For tests of the cheap steps only: ECAD_SRC=<a PCBJam tree> with
# ECAD_ALLOW_MISSING_SUBMODULES=1.
# Needs git, docker (compose v2), python3, tar, gzip, curl, xgettext and msgfmt (gettext), node; brotli if there is one.
set -euo pipefail
HERE=$(cd "$(dirname "$0")/.." && pwd)

# Juan's fork of PCBJam (its main is the commit below, unchanged); the submodules still come from
# PCBJam's repositories (.gitmodules: absolute URLs), at the commits pinned below.
PCBJAM_REPO=https://github.com/JuanCerezuela/pcbjam.git
PCBJAM_COMMIT=ad61129194b6ab81250d13692797ca4657729373   # v0.4.5, 2026-12-10: its kicad is 10.0.7 + 168 PCBJam
#   commits; patches/kicad/0000-kicad-10.0.9.patch moves it to KiCad 10.0.9 (below)
PCBJAM_VERSION=0.4.5
IS1_REVISION=43                                            # ours: bump with every change of the rebrand
#   (28: ecad-menu-fixes alone, web-only; 29: production 2026-12-18 (rc4: file choosers no longer freeze); 30: with KiCad 10.0.9 engine and libraries, desktop menus, symbol relink; 31: the agent gets no file contents, error reports say less, the engine-settled signal; 32: the maker is Solution.ONE GmbH; 33: high-speed design: impedance profiles, signal chains through connectors, copper roughness, agent tools; 34: the whole ERC/DRC report for the Verify dialog; 35: the company library's 3D models in the 3D view and STEP export, web-only)
# The submodule commits PCBJam's commit pins (its gitlinks): checked, never followed elsewhere.
SUBMODULES=(
  "kicad f8ddacd657a389c9918168ca3f7a42b49672282d"                  # PCBJam/kicad-source-mirror, wasm-port (GPL-3.0+)
  "wxwidgets 101c656b8b80051c9ee82155479dec7943e883af"              # PCBJam/wxWidgets, wasm-port (wxWindows Library Licence)
  "web/pcbjam-shared 1c51651a7839058a14586bb89b9c7339a039dc85"      # PCBJam/pcbjam-shared (MIT)
  "web/pcbjam-shared-ui 7906b3d3f327573924896526883f55b19e331e86"   # PCBJam/pcbjam-shared-ui (MIT)
)
VERSION="$PCBJAM_VERSION-is1.$IS1_REVISION"
# The source code link of KiCad's About and the legal page: the tag of this revision in the public
# repository of iS1 ECAD Editor (the coordinator pushes tag is1.<revision>; source.tar.gz, the complete
# corresponding source of the build, is the GitHub release's asset and is still served beside the editor).
SOURCE_REPO_URL=https://github.com/JuanCerezuela/is1-ecad-editor
SOURCE_TAG=is1.$IS1_REVISION
SOURCE_URL=$SOURCE_REPO_URL/tree/$SOURCE_TAG
BASE=/is1-ecad
NODE_IMAGE=node:24-bookworm

BUILD_DIR=$(realpath -m "${BUILD_DIR:-${XDG_CACHE_HOME:-$HOME/.cache}/is1-ecad-build}")
OUT_ROOT=$(realpath -m "${ECAD_OUT_ROOT:-${XDG_CACHE_HOME:-$HOME/.cache}/is1-ecad-release}")
SRC=$(realpath -m "${ECAD_SRC:-$BUILD_DIR/src}")
OUT=$OUT_ROOT/$PCBJAM_COMMIT
LIB_TAG=${ECAD_LIB_TAG:-10.0.9}
# KiCad's official libraries: their own folder, shared by every editor build (and every PDM
# instance of a host), never inside the editor's release.
LIB_OUT=$(realpath -m "${ECAD_LIBRARY_OUT:-$OUT_ROOT/libs}")
MODELS=${ECAD_MODELS:-on}
[[ $MODELS == on || $MODELS == off ]] || { echo "ECAD_MODELS: on or off" >&2; exit 1; }
[[ $LIB_TAG != off ]] || MODELS=off
# kicad_editor (the four editors) last: every app copies its images.tar.gz into output/ and the
# editor's must be the one served. ngspice_service: the simulator's engine (a worker the editor
# loads on first use); calculator: the PCB Calculator; occ_service: OpenCASCADE in its own worker
# (STEP/GLB/STL export, STEP/IGES models in the 3D view; without it those fail).
APPS=${ECAD_APPS:-ngspice_service,calculator,occ_service,kicad_editor}
SIM_LIBRARY=${ECAD_SIM_LIBRARY:-empty}          # empty | off | a folder holding current.json
# Disk the apps beyond kicad_editor add in Docker's data root (their own KiCad build trees);
# estimates like the ones in the header.
APPS_EXTRA_GB=0
[[ ,$APPS, != *,calculator,* ]] || APPS_EXTRA_GB=$((APPS_EXTRA_GB + 8))
[[ ,$APPS, != *,kicad_tools,* ]] || APPS_EXTRA_GB=$((APPS_EXTRA_GB + 18))
[[ ,$APPS, != *,ngspice_service,* ]] || APPS_EXTRA_GB=$((APPS_EXTRA_GB + 2))
[[ ,$APPS, != *,occ_service,* ]] || APPS_EXTRA_GB=$((APPS_EXTRA_GB + 3))
PROJECT=${ECAD_COMPOSE_PROJECT:-is1-ecad-${PCBJAM_COMMIT:0:12}}   # docker compose project: its own volumes
SOURCE_TAR=$BUILD_DIR/source-$PCBJAM_COMMIT.tar
DEPS_DIR=$BUILD_DIR/dep-sources-$PCBJAM_COMMIT
# Where dep-sources.sh also keeps and looks for the pinned archives (a download host that is down,
# 2026-12-17 savannah: freetype, stops no build that had them once): a pool kept across builds, and
# the dependency-sources/ of earlier releases of this PCBJam commit (ECAD_DEP_SOURCES_FROM adds more).
export DEP_SOURCES_POOL=$BUILD_DIR/cache/dep-sources
DEP_SOURCES_FROM=${ECAD_DEP_SOURCES_FROM:-}
for f in "$(dirname "$OUT_ROOT")"/is1-ecad-release*/"$PCBJAM_COMMIT"/source.tar.gz; do [[ -f $f ]] && DEP_SOURCES_FROM+="${DEP_SOURCES_FROM:+:}$f"; done
export DEP_SOURCES_FROM
TOP=is1-ecad-editor-$VERSION                    # the directory source.tar.gz unpacks to

STEPS=fetch,source,rebrand,wasm,web,libs,assemble
if [[ ${1:-} == --only ]]; then STEPS=${2:?--only STEP[,STEP...]}; shift 2; fi
[[ $# -eq 0 ]] || { sed -n '2,30p' "$0"; exit 2; }
want() { [[ ,$STEPS, == *,$1,* ]]; }
say() { printf '\n== %s\n' "$*"; }
die() { echo "build-is1-ecad: $*" >&2; exit 1; }
# The wasm, its glue and the workers' scripts are served from a folder named after their content,
# wasm/<WASM_VER>/ (16 hex of a sha256 over the files): the editor's page (index.html, no-cache)
# loads the build's main-<hash>.js, which names that folder (VITE_WASM_ROOT), so a browser can never
# pair a cached kicad_editor.js of one build with the kicad_editor.wasm of another (they must
# match: "No EM_ASM constant found … out of sync with the generated JavaScript", then "unreachable",
# for an hour after every deploy while the old copies were fresh). The server caches the folder for
# a year (immutable): the ~56 pthread workers load kicad_editor.js again each without a request.
wasm_files() {
  local f
  for f in "$SRC"/output/*.js "$SRC"/output/*.wasm "$SRC"/output/images.tar.gz; do
    [[ -f $f && $f != *.debug.wasm ]] && echo "$f"
  done
  return 0
}
wasm_version() {
  local files
  files=$(wasm_files)
  [[ -n $files ]] || die "no wasm in $SRC/output (step wasm)"
  # Names and contents, not paths or times: the same wasm build gives the same folder.
  (cd "$SRC/output" && echo "$files" | xargs -n1 basename | LC_ALL=C sort | xargs sha256sum) | sha256sum | cut -c1-16
}

# -------------------------------------------------------------------------- preflight
for tool in git python3 tar gzip; do command -v $tool >/dev/null || die "needs $tool"; done
! want rebrand || command -v xgettext >/dev/null || die "needs xgettext (gettext) for the brand strings check"
if want wasm || want web || want libs; then
  command -v docker >/dev/null || die "needs docker"
  docker compose version >/dev/null 2>&1 || die "needs docker compose v2"
fi
avail_gb() { local d=$1; while [[ ! -e $d ]]; do d=$(dirname "$d"); done; df -P -BG "$d" | awk 'NR==2 {sub("G","",$4); print $4}'; }
fsdev() { local d=$1; while [[ ! -e $d ]]; do d=$(dirname "$d"); done; stat -c %d "$d"; }
if [[ -z ${ECAD_SKIP_DISK_CHECK:-} ]] && { want fetch || want wasm || want libs; }; then
  need=${ECAD_MIN_FREE_GB:-$((45 + APPS_EXTRA_GB))}
  here=$(avail_gb "$BUILD_DIR")
  if want wasm; then
    droot=$(docker info -f '{{.DockerRootDir}}' 2>/dev/null || echo /var/lib/docker)
    there=$(avail_gb "$droot")
    if [[ $(fsdev "$BUILD_DIR") == "$(fsdev "$droot")" ]]; then
      (( here >= need )) || die "$here GB free for BUILD_DIR ($BUILD_DIR) and Docker ($droot), on one disk; needs $need GB (ECAD_MIN_FREE_GB, or BUILD_DIR on another disk)"
    else
      (( here >= ${ECAD_MIN_FREE_GB_BUILD:-20} )) || die "$here GB free in BUILD_DIR ($BUILD_DIR); needs ${ECAD_MIN_FREE_GB_BUILD:-20} GB"
      dneed=${ECAD_MIN_FREE_GB_DOCKER:-$((30 + APPS_EXTRA_GB))}
      (( there >= dneed )) || die "$there GB free in Docker's data root ($droot); needs $dneed GB"
    fi
  else
    (( here >= ${ECAD_MIN_FREE_GB_BUILD:-20} )) || die "$here GB free in BUILD_DIR ($BUILD_DIR); needs ${ECAD_MIN_FREE_GB_BUILD:-20} GB"
  fi
fi
mkdir -p "$BUILD_DIR/cache"

# One heavy build at a time on this machine: the lock iS1 MCAD's build takes too (the web step alone is small).
if want wasm || want libs; then
  # ECAD_BUILD_LOCK: another one, where the memory for both was agreed.
  exec 9>"${ECAD_BUILD_LOCK:-/tmp/is1-mcad-rust-build.lock}"
  flock 9
fi

# Every repository of the tree: "path commit" for PCBJam (.) and each submodule, recursively.
repos() {
  echo ". $(git -C "$SRC" rev-parse HEAD)"
  git -C "$SRC" submodule foreach --quiet --recursive 'echo "$displaypath $sha1"' 2>/dev/null || true
}
check_pins() {
  [[ $(git -C "$SRC" rev-parse HEAD) == "$PCBJAM_COMMIT" ]] || die "$SRC is not at $PCBJAM_COMMIT"
  local entry path sha
  for entry in "${SUBMODULES[@]}"; do
    read -r path sha <<<"$entry"
    [[ $(git -C "$SRC" rev-parse "HEAD:$path") == "$sha" ]] || die "PCBJam $PCBJAM_COMMIT pins $path at $(git -C "$SRC" rev-parse "HEAD:$path"), this script at $sha"
    if [[ ! -e $SRC/$path/.git ]]; then
      [[ -n ${ECAD_ALLOW_MISSING_SUBMODULES:-} ]] && { echo "  (test) $path not checked out"; continue; }
      die "$path is not checked out"
    fi
    [[ $(git -C "$SRC/$path" rev-parse HEAD) == "$sha" ]] || die "$path is at $(git -C "$SRC/$path" rev-parse HEAD), not $sha"
  done
}
# A tree exactly as committed (ignored files such as node_modules may stay: never archived).
check_clean() {
  local path sha
  while read -r path sha; do
    [[ -z $(git -C "$SRC/$path" status --porcelain --untracked-files=no --ignore-submodules=all) ]] || die "$path has local changes"
    [[ $(git -C "$SRC/$path" rev-parse HEAD) == "$sha" ]] || die "$path is not at its pinned commit"
  done < <(repos)
}

# -------------------------------------------------------------------------- fetch
if want fetch; then
  say "fetch PCBJam $PCBJAM_COMMIT with submodules"
  [[ -z ${ECAD_SRC:-} ]] || die "ECAD_SRC names a tree of its own: no fetch"
  if [[ ! -d $SRC/.git ]]; then
    rm -rf "$SRC"; git init --quiet "$SRC"; git -C "$SRC" remote add origin "$PCBJAM_REPO"
  fi
  git -C "$SRC" cat-file -e "$PCBJAM_COMMIT^{commit}" 2>/dev/null || git -C "$SRC" fetch --quiet --depth 1 origin "$PCBJAM_COMMIT"
  git -C "$SRC" checkout --quiet --force --detach "$PCBJAM_COMMIT"
  for entry in "${SUBMODULES[@]}"; do
    read -r path sha <<<"$entry"
    [[ $(git -C "$SRC" rev-parse "HEAD:$path") == "$sha" ]] || die "PCBJam $PCBJAM_COMMIT pins $path at $(git -C "$SRC" rev-parse "HEAD:$path"), not $sha"
  done
  # Shallow: the commits only (GitHub serves a pinned commit by its hash), not KiCad's history.
  git -C "$SRC" -c protocol.file.allow=never submodule sync --quiet --recursive
  git -C "$SRC" -c protocol.file.allow=never submodule update --quiet --init --recursive --force --depth 1 --jobs 4
  # A clean tree every run: what a previous run's rebrand changed goes; ignored build
  # products (node_modules, output/) stay for speed and are never archived or served as source.
  git -C "$SRC" submodule foreach --quiet --recursive 'git reset --quiet --hard && git clean -qfd'
  git -C "$SRC" reset --quiet --hard && git -C "$SRC" clean -qfd
  check_pins
fi

# -------------------------------------------------------------------------- source
if want source; then
  say "source archive of the pristine tree"
  check_pins; check_clean
  rm -f "$SOURCE_TAR"
  # Every tracked file of PCBJam and its submodules, from the clean tree (not `git archive`: an
  # export-ignore attribute somewhere in KiCad or wxWidgets would leave files out).
  ( cd "$SRC" && git ls-files -z --recurse-submodules ) |
    tar -C "$SRC" --null -T - --transform "flags=r;s,^,$TOP/pcbjam/," --owner=0 --group=0 --numeric-owner -cf "$SOURCE_TAR"
  repos >"$BUILD_DIR/source-$PCBJAM_COMMIT.commits"
  echo "  $(tar -tf "$SOURCE_TAR" | wc -l) files, $(du -h "$SOURCE_TAR" | cut -f1) ($SOURCE_TAR)"
fi

# -------------------------------------------------------------------------- rebrand
if want rebrand; then
  say "rebrand"
  python3 -I "$HERE/scripts/is1-ecad/check-parts.py" "$HERE/scripts/is1-ecad" || die "the engine and the page don't belong together"
  check_pins; check_clean
  python3 -I "$HERE/scripts/is1-ecad/rebrand.py" "$SRC" ${ECAD_ALLOW_MISSING_SUBMODULES:+--allow-missing} | tee "$BUILD_DIR/rebrand-$PCBJAM_COMMIT.log"
  # Our source changes to PCBJam, KiCad and wxWidgets (the agent's engine operations, the light
  # chrome, ...): plain patches, each checked before it is applied; one that does not apply stops
  # the build.
  # kicad/0000-kicad-10.0.9.patch comes first: PCBJam's kicad (tag 10.0.7 + 168 PCBJam commits,
  # f8ddacd) merged with KiCad's tag 10.0.9 (dbb37d9), conflicts resolved, as one diff of the
  # merge against f8ddacd without qa/, demos/ and translation/ (not built: QA tests and i18n off);
  # pcbjam/0010 adapts PCBJam's wasm layer to it. docs/is1-ecad.md, "KiCad 10.0.9".
  for target in pcbjam kicad wxwidgets; do
    dir=$SRC; [[ $target != pcbjam ]] && dir=$SRC/$target
    for patch in "$HERE/scripts/is1-ecad/patches/$target"/*.patch; do
      [[ -e $patch ]] || continue
      git -C "$dir" apply --check "$patch" || die "patch $target/${patch##*/} does not apply to PCBJam $PCBJAM_COMMIT: update it"
      git -C "$dir" apply "$patch" || die "patch $target/${patch##*/} failed"
      echo "  applied: $target/${patch##*/}"
    done
  done
  # The program's name in KiCad's English UI (patches/kicad/0003-is1-brand-strings.patch): every msgid
  # of the patched tree that contains "KiCad" is classified (product / format / credit / library /
  # not-ui) in brand-strings/classification.csv, and the catalog of the product rows names KiCad only
  # in allowed phrases (the format, the base, its documentation and libraries); a new string stops
  # the build until it is classified. The catalog is compiled into the editor.
  python3 -I "$HERE/scripts/is1-ecad/brand-strings/brand_strings.py" check "$SRC/kicad" || die "brand strings: classify the new KiCad strings (scripts/is1-ecad/brand-strings)"
  python3 -I "$HERE/scripts/is1-ecad/brand-strings/brand_strings.py" header "$SRC/kicad/common/is1_brand_catalog_data.h"
  # The iS1 ECAD Editor mark in KiCad's About dialog (patches/kicad/0003), not KiCad's logo.
  python3 -I -c 'import sys; d = open(sys.argv[1], "rb").read(); print("// Generated by build-is1-ecad.sh from scripts/is1-ecad/brand/about-mark-64.png\n#pragma once\nstatic const unsigned char IS1_ECAD_MARK_PNG[] = {\n" + ",\n".join(", ".join("0x%02x" % b for b in d[i:i + 20]) for i in range(0, len(d), 20)) + "\n};")' \
    "$HERE/scripts/is1-ecad/brand/about-mark-64.png" >"$SRC/kicad/include/is1_ecad_mark.h"
  # The product's version and PCBJam's commit in KiCad's About dialog and version info
  # (patches/kicad/0001-is1-help-menu-about.patch).
  brand=$SRC/kicad/include/is1_ecad_brand.h
  [[ -f $brand ]] || die "no $brand (patches/kicad)"
  sed -i "s/@IS1_ECAD_VERSION@/$VERSION/; s/@IS1_ECAD_PCBJAM_COMMIT@/${PCBJAM_COMMIT:0:7}/; s|@IS1_ECAD_SOURCE_URL@|$SOURCE_URL|g" "$brand"
  ! grep -q '@IS1_ECAD_' "$brand" || die "markers left in $brand"
  # KiCad's own campaigns stay out of every frame's Help menu (EDA_BASE_FRAME::AddStandardHelpMenu,
  # which every frame uses) and out of the About dialog.
  help=$(sed -n '/^void EDA_BASE_FRAME::AddStandardHelpMenu/,/^}/p' "$SRC/kicad/common/eda_base_frame.cpp")
  [[ -n $help ]] || die "AddStandardHelpMenu not found in kicad/common/eda_base_frame.cpp"
  if grep -qE 'getInvolved|donate' <<<"$help"; then die "the Help menu still offers Get Involved or Donate"; fi
  if grep -rqE '"(Donate|Get Involved)"' "$SRC/kicad/common/dialog_about"; then die "the About dialog still offers Donate or Get Involved"; fi
  if [[ $(grep -rhoE 'helpMenu->Add\( ACTIONS::[a-zA-Z]+' "$SRC/kicad" --include=*.cpp | grep -cE 'getInvolved|donate') != 0 ]]; then
    die "a Help menu still offers Get Involved or Donate"
  fi
  # The changes as one patch against the pristine tree (paths from PCBJam's root).
  : >"$BUILD_DIR/is1-ecad.patch"
  while read -r path _; do
    prefix=${path#.}; prefix=${prefix#/}; prefix=${prefix:+$prefix/}
    git -C "$SRC/$path" add -A -N .
    git -C "$SRC/$path" diff --binary --ignore-submodules=all --src-prefix="a/$prefix" --dst-prefix="b/$prefix" >>"$BUILD_DIR/is1-ecad.patch"
  done < <(repos)
  echo "  patch: $(grep -c '^diff --git' "$BUILD_DIR/is1-ecad.patch") files ($BUILD_DIR/is1-ecad.patch)"
fi

# -------------------------------------------------------------------------- wasm
if want wasm; then
  say "wasm: docker/build.sh $APPS --release (project $PROJECT)"
  check_pins
  (
    cd "$SRC"
    export COMPOSE_PROJECT_NAME=$PROJECT KICAD_NO_MONITOR=1 \
      KICAD_DOCKER_MEM=${ECAD_DOCKER_MEM:-20G} KICAD_DOCKER_CPUS=${ECAD_DOCKER_CPUS:-$(( $(nproc) > 9 ? 8 : $(nproc) - 1 ))}
    rm -rf output
    ./docker/build.sh "$APPS" --build-deps --release -j "${ECAD_JOBS:-6}"
  )
  ls "$SRC"/output/*.wasm >/dev/null || die "no wasm in $SRC/output"
  # No function so large that a browser needs gigabytes to compile it.
  if [[ -f $SRC/output/kicad_editor.wasm ]]; then
    python3 -I "$HERE/scripts/is1-ecad/wasm-functions.py" "$SRC/output/kicad_editor.wasm" || die "kicad_editor.wasm: a function is too large (above)"
  fi
  # The dependency sources the build downloaded (checked against PCBJam's SHA-256 pins) and the
  # emscripten ports it compiled in: part of the corresponding source of the wasm.
  if [[ ${ECAD_DEP_SOURCES:-1} != 0 ]]; then
    # Added to, never emptied first: a fetch that fails halfway (a host down) used to leave a
    # complete folder with three archives, and the next assemble had no ngspice licence.
    mkdir -p "$DEPS_DIR"
    docker run --rm -v "${PROJECT}_kicad-build-cache:/bw:ro" -v "$DEPS_DIR:/out" -e HOST="$(id -u):$(id -g)" alpine sh -euc '
      find /bw -maxdepth 4 -type f \( -name "*.tar.gz" -o -name "*.tar.xz" -o -name "*.tar.bz2" -o -name "*.tgz" -o -name "*.zip" \) \
        -not -path "*/kicad-*/*" -not -name "images.tar.gz" -exec cp {} /out/ \;
      chown -R "$HOST" /out'
    # Most archives are deleted after unpacking: the rest come again by PCBJam's URLs and pins.
    bash "$HERE/scripts/is1-ecad/dep-sources.sh" fetch "$SRC" "$DEPS_DIR"
  fi
  if [[ -z ${ECAD_KEEP_VOLUMES:-} ]]; then
    (cd "$SRC" && COMPOSE_PROJECT_NAME=$PROJECT EMSCRIPTEN_VERSION=x EMSDK_TARBALL_SHA256=x docker compose -f docker/docker-compose.yml down --volumes --remove-orphans >/dev/null 2>&1) || true
  fi
fi

# -------------------------------------------------------------------------- web, libs (node container)
node_run() { # SCRIPT [extra docker args...]: a shell script in a node container, the tree at /src
  local script=$1; shift
  mkdir -p "$BUILD_DIR/cache/corepack" "$BUILD_DIR/cache/pnpm-store" "$BUILD_DIR/cache/home"
  docker run --rm --user "$(id -u):$(id -g)" --memory=8g \
    -e HOME=/cache/home -e COREPACK_HOME=/cache/corepack -e COREPACK_ENABLE_DOWNLOAD_PROMPT=0 -e CI=1 \
    -v "$SRC:/src" -v "$BUILD_DIR/cache:/cache" "$@" "$NODE_IMAGE" bash -euc "$script"
}
LIBS_MANIFEST=
[[ $LIB_TAG == off ]] || LIBS_MANIFEST=$BASE/libs/kicad/$LIB_TAG/manifest.json
# 3D models: each STEP file fetched when a board shows it (PCBJam's cdnModelsSource: per-library
# manifests, bodies by content hash, kept in IndexedDB), never the whole set.
MODELS_MANIFEST=
[[ $MODELS == off ]] || MODELS_MANIFEST=$BASE/libs/kicad-models/$LIB_TAG/manifest.json
# The combined index of KiCad's official libraries (scripts/is1-ecad/web/build-libs-index.ts, in the
# tree by the rebrand): every library's rows from the published bundles, so the editor lists and
# searches every library without downloading them and fetches a library when one of its items is
# first used (is1-lazy-libs.ts). Built after web (the tools) and libs (the bundles), whichever
# comes last; assemble serves it at $BASE/libs-index/<tag>/.
LIBS_INDEX=$BUILD_DIR/libs-index/$LIB_TAG
build_libs_index() {
  [[ $LIB_TAG != off ]] || return 0
  if [[ ! -f $LIB_OUT/libs/kicad/$LIB_TAG/manifest.json || ! -d $SRC/web/backend/node_modules || ! -f $SRC/web/standalone/scripts/is1-libs-index.ts ]]; then
    echo "  libs index: not yet (needs the libraries $LIB_TAG, the web step's tools and the rebrand)"; return 0
  fi
  rm -rf "$LIBS_INDEX" && mkdir -p "$LIBS_INDEX"
  node_run "cd /src/web/standalone && /src/web/backend/node_modules/.bin/tsx scripts/is1-libs-index.ts --libs /libs-out/libs/kicad/$LIB_TAG --out /libs-index" \
    -v "$LIB_OUT:/libs-out:ro" -v "$LIBS_INDEX:/libs-index"
  [[ -f $LIBS_INDEX/index.json && -f $LIBS_INDEX/index.json.br ]] || die "no libs index in $LIBS_INDEX"
}
# KiCad's translations for Preferences › Set Language (scripts/is1-ecad/web/languages.ts): every
# catalog of kicad/translation/pofiles but English (the brand catalog, compiled in) as
# dist/locale/<code>/kicad.mo, which the editor fetches only when that language is chosen; in the texts
# where the program names itself it is iS1 ECAD Editor (brand_strings.py localize). From the source
# tree we serve (source.tar.gz has the .po files and this script).
build_locale() {
  local out=$SRC/web/standalone/dist/locale po code n=0
  command -v msgfmt >/dev/null || die "msgfmt (gettext) is needed for the translations"
  rm -rf "$out"
  for po in "$SRC"/kicad/translation/pofiles/*.po; do
    code=$(basename "$po" .po)
    [[ $code == en ]] && continue
    mkdir -p "$out/$code"
    python3 -I "$HERE/scripts/is1-ecad/brand-strings/brand_strings.py" localize "$po" "$out/$code/kicad.mo" >/dev/null ||
      die "translation $code"
    n=$((n + 1))
  done
  (( n >= 40 )) || die "only $n translations in $SRC/kicad/translation/pofiles"
  echo "  translations: $n catalogs ($(du -sh "$out" | cut -f1)) in locale/"
}
if want web; then
  say "web: the standalone editor (Vite, base $BASE/)"
  check_pins
  grep -q "IS1_ECAD_BASE" "$SRC/web/standalone/vite.config.ts" || die "the tree is not rebranded (--only rebrand first)"
  rm -rf "$SRC/web/standalone/dist" "$SRC/web/standalone/public/wasm"
  WASM_VER=$(wasm_version)
  # Everything the editor reads from the environment is set here, empty where PCBJam's hosted
  # services would go (an empty value is "off": no analytics, no error reports, no hand-off to
  # app.pcbjam.com, no CDN).
  node_run '
    cd /src/web
    corepack pnpm install --frozen-lockfile --store-dir /cache/pnpm-store
    cd standalone
    corepack pnpm exec tsc --noEmit
    corepack pnpm exec vite build' \
    -e IS1_ECAD_BASE="$BASE/" \
    -e VITE_BACKEND= -e VITE_DRIFT_REPORTS=off -e VITE_API_BASE_URL=/api/v1/ecad -e VITE_PROJECT_SOURCE=remote -e VITE_PROJECT_MANIFEST_URL= \
    -e VITE_LOCAL_PROJECTS=off -e VITE_DOC_SOURCE=api -e VITE_YJS_PROVIDER=broadcastchannel -e VITE_YJS_ENDPOINT= \
    -e VITE_WASM_ROOT="$BASE/wasm/$WASM_VER" -e VITE_WASM_ASSET_BASE_URL="$BASE/wasm/$WASM_VER" -e VITE_WASM_MANIFEST= \
    -e VITE_LIBS_SOURCE="$([[ $LIB_TAG == off ]] && echo off || echo cdn)" -e VITE_LIBS_MANIFEST_URL="$LIBS_MANIFEST" \
    -e VITE_MODELS_SOURCE="$([[ $MODELS == off ]] && echo off || echo cdn)" -e VITE_MODELS_MANIFEST_URL="$MODELS_MANIFEST" -e VITE_SIM_LIBRARY_URL="$([[ $SIM_LIBRARY == off ]] || echo "$BASE/sim-library")" \
    -e VITE_PLUGIN_POC=0 -e VITE_PLUGIN_UI_ORIGIN= -e VITE_ALLOW_USER_OVERRIDE= \
    -e VITE_PLAUSIBLE_SRC= -e VITE_ERRORS_DSN= -e VITE_ERRORS_ENV=production \
    -e VITE_APP_URL= -e VITE_PRODUCT_URL= -e VITE_LANDING_URL= -e VITE_DOCS_URL= -e VITE_REPO_URL="$SOURCE_URL" \
    -e VITE_BRAND_BASE="$BASE/brand" -e VITE_PAGE_TITLE="iS1 ECAD Editor" \
    -e VITE_PAGE_DESCRIPTION="iS1 ECAD Editor: KiCad in the browser, part of iS1 PDM." -e VITE_PAGE_URL= \
    -e VITE_APP_TAG="$VERSION" -e VITE_GIT_SHA="$PCBJAM_COMMIT"
  [[ -f $SRC/web/standalone/dist/index.html ]] || die "no web build"
  grep -rqF "$BASE/wasm/$WASM_VER" "$SRC/web/standalone/dist/assets" || die "the web build doesn't load the wasm from $BASE/wasm/$WASM_VER"
  echo "$WASM_VER" >"$SRC/web/standalone/dist/.is1-wasm-version"
  build_locale
  build_libs_index
fi
# The completeness report of the published libraries (libs-report.mjs): reads the clones' file
# names and the footprints' (model …) lines and the published manifests, opens no bundle or model.
# The host's Node when there is one (>= 18), else the node container.
libs_report() {
  local clone=$BUILD_DIR/cache/kicad-libs/$LIB_TAG
  [[ -f $LIB_OUT/libs/kicad/$LIB_TAG/manifest.json ]] || die "libs-report: no libraries $LIB_TAG in $LIB_OUT (step libs)"
  [[ -d $clone/kicad-symbols && -d $clone/kicad-footprints ]] || die "libs-report: no clones of KiCad's libraries $LIB_TAG in $clone (step libs)"
  if command -v node >/dev/null && (( $(node -p 'process.versions.node.split(".")[0]') >= 18 )); then
    nice node "$HERE/scripts/is1-ecad/libs-report.mjs" --tag "$LIB_TAG" --clone "$clone" --libs "$LIB_OUT"
  else
    node_run "node /tools/libs-report.mjs --tag '$LIB_TAG' --clone /cache/kicad-libs/$LIB_TAG --libs /libs-out" \
      -v "$HERE/scripts/is1-ecad/libs-report.mjs:/tools/libs-report.mjs:ro" -v "$LIB_OUT:/libs-out"
  fi
  [[ -f $LIB_OUT/libs/kicad/$LIB_TAG/completeness.json ]] || die "no completeness report"
}
if want libs && [[ $LIB_TAG != off ]]; then
  say "libs: KiCad's official libraries $LIB_TAG into $LIB_OUT (models: $MODELS)"
  mkdir -p "$LIB_OUT" "$BUILD_DIR/cache/kicad-libs"
  [[ -d $SRC/web/backend/node_modules ]] || die "run the web step first (it installs the tools)"
  # Stored brotli (Content-Encoding: br, which the server sends as _uploads.json says): ~15 MB
  # for every symbol and footprint library instead of ~530 MB raw. Each script skips a tag that
  # is already published (immutable: the browsers keep what they fetched for a year).
  # Where the libraries come from (ECAD_LIB_SOURCE): "image", the default when
  # scripts/is1-ecad/kicad-libs/<tag>.json pins one, unpacks KiCad's own Docker image (pinned by
  # digest) into the repositories' layout and checks every file against the pin (git blob ids, as
  # the tag's trees); "git" clones the tag from gitlab.com, whose robots.txt disallows automated
  # clones: only for a tag without a pin, run by a person. Both leave
  # $BUILD_DIR/cache/kicad-libs/<tag>/kicad-{symbols,footprints,packages3D}.
  LIB_PIN=$HERE/scripts/is1-ecad/kicad-libs/$LIB_TAG.json
  LIB_SOURCE=${ECAD_LIB_SOURCE:-$([[ -f $LIB_PIN ]] && echo image || echo git)}
  LIB_DIR=$BUILD_DIR/cache/kicad-libs/$LIB_TAG
  if [[ $LIB_SOURCE == image ]]; then
    [[ -f $LIB_PIN ]] || die "ECAD_LIB_SOURCE=image: no pin $LIB_PIN"
    LIB_IMAGE=$(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["image"])' "$LIB_PIN")
    if [[ ! -f $LIB_DIR/.is1-image ]]; then
      [[ ! -e $LIB_DIR ]] || die "$LIB_DIR is there but not from $LIB_IMAGE (a git clone?): move it away"
      echo "  libraries from $LIB_IMAGE"
      had_image=$(docker image inspect "$LIB_IMAGE" >/dev/null 2>&1 && echo 1 || true)
      docker pull -q "$LIB_IMAGE" >/dev/null
      raw=$(mktemp -d "$BUILD_DIR/cache/kicad-libs/raw.XXXXXX")
      cid=$(docker create "$LIB_IMAGE")
      for d in symbols footprints 3dmodels; do docker cp -q "$cid:/usr/share/kicad/$d" "$raw/$d"; done
      docker rm "$cid" >/dev/null
      [[ -n $had_image ]] || docker rmi "$LIB_IMAGE" >/dev/null || true
      python3 -I "$HERE/scripts/is1-ecad/kicad-libs-image.py" unpack "$raw" "$LIB_DIR.tmp" "$HERE/scripts/is1-ecad/kicad-libs/LICENSE.md"
      rm -rf "$raw"
      python3 -I "$HERE/scripts/is1-ecad/kicad-libs-image.py" verify "$LIB_DIR.tmp" "$LIB_PIN" || { rm -rf "$LIB_DIR.tmp"; die "the image's libraries are not tag $LIB_TAG"; }
      echo "$LIB_IMAGE" >"$LIB_DIR.tmp/.is1-image"
      mv "$LIB_DIR.tmp" "$LIB_DIR"
    else
      [[ $(cat "$LIB_DIR/.is1-image") == "$LIB_IMAGE" ]] || die "$LIB_DIR is from $(cat "$LIB_DIR/.is1-image"), the pin says $LIB_IMAGE: move it away"
      python3 -I "$HERE/scripts/is1-ecad/kicad-libs-image.py" verify "$LIB_DIR" "$LIB_PIN" || die "$LIB_DIR changed since it was unpacked: move it away"
    fi
    LIB_ARGS="--symbols-src /cache/kicad-libs/$LIB_TAG/kicad-symbols --footprints-src /cache/kicad-libs/$LIB_TAG/kicad-footprints"
    MODEL_ARGS="--models-src /cache/kicad-libs/$LIB_TAG/kicad-packages3D"
  else
    [[ $LIB_SOURCE == git ]] || die "ECAD_LIB_SOURCE: image or git, not $LIB_SOURCE"
    echo "  libraries cloned from gitlab.com at $LIB_TAG (no pin for this tag; see kicad.json)"
    LIB_ARGS="--clone /cache/kicad-libs/$LIB_TAG"
    MODEL_ARGS="--clone /cache/kicad-libs/$LIB_TAG"
  fi
  node_run "cd /src/web/backend && corepack pnpm exec tsx /src/scripts/deploy/publish-libs.ts \
      --lib-tag '$LIB_TAG' $LIB_ARGS --driver local --out /libs-out --compress br" \
    -v "$LIB_OUT:/libs-out"
  [[ -f $LIB_OUT/libs/kicad/$LIB_TAG/manifest.json ]] || die "no library manifest"
  if [[ $MODELS == on ]]; then
    # kicad-packages3D at the same tag (STEP only since KiCad 10: ~7,200 files, 3.4 GB raw).
    node_run "cd /src/web/backend && corepack pnpm exec tsx /src/scripts/deploy/publish-models.ts \
        --model-tag '$LIB_TAG' $MODEL_ARGS --driver local --out /libs-out --compress br" \
      -v "$LIB_OUT:/libs-out"
    [[ -f $LIB_OUT/libs/kicad-models/$LIB_TAG/manifest.json ]] || die "no 3D model manifest"
  fi
  # The licences next to them (CC-BY-SA 4.0 with the KiCad libraries exception).
  mkdir -p "$LIB_OUT/licenses"
  for kind in symbols footprints packages3D; do
    f=$BUILD_DIR/cache/kicad-libs/$LIB_TAG/kicad-$kind/LICENSE.md
    [[ -f $f ]] && cp "$f" "$LIB_OUT/licenses/kicad-$kind-$LIB_TAG-LICENSE.md"
  done
  echo "KiCad libraries $LIB_TAG (c) KiCad contributors, CC-BY-SA 4.0 with the KiCad libraries exception: licenses/." >"$LIB_OUT/README.txt"
  libs_report
  build_libs_index
fi
if want libs-report && ! want libs && [[ $LIB_TAG != off ]]; then
  say "libs-report: KiCad's libraries $LIB_TAG in $LIB_OUT against upstream"
  libs_report
fi

# -------------------------------------------------------------------------- assemble
if want assemble; then
  say "assemble $OUT"
  DIST=$SRC/web/standalone/dist
  [[ -f $DIST/index.html ]] || die "no web build in $DIST"
  ls "$SRC"/output/*.wasm >/dev/null 2>&1 || die "no wasm in $SRC/output"
  [[ -f $SOURCE_TAR && -f $BUILD_DIR/is1-ecad.patch ]] || die "no source tar or patch (steps source, rebrand)"
  # Every pinned archive, checked against its pin; what is missing comes again (dep-sources.sh).
  if [[ ${ECAD_DEP_SOURCES:-1} != 0 ]]; then
    bash "$HERE/scripts/is1-ecad/dep-sources.sh" fetch "$SRC" "$DEPS_DIR" || die "the dependency sources are incomplete (above)"
  fi
  rm -rf "$OUT.tmp" && mkdir -p "$OUT.tmp" && cp -r "$DIST/." "$OUT.tmp/"
  WASM_VER=$(wasm_version)
  [[ $(cat "$DIST/.is1-wasm-version" 2>/dev/null) == "$WASM_VER" ]] ||
    die "the web build loads the wasm from $BASE/wasm/$(cat "$DIST/.is1-wasm-version" 2>/dev/null || echo '?'), this wasm is $WASM_VER: run the web step again"
  rm -f "$OUT.tmp/.is1-wasm-version"
  rm -rf "$OUT.tmp/wasm" && mkdir -p "$OUT.tmp/wasm/$WASM_VER"
  wasm_files | while read -r f; do cp "$f" "$OUT.tmp/wasm/$WASM_VER/"; done
  for app in ${APPS//,/ }; do
    [[ -f $OUT.tmp/wasm/$WASM_VER/$app.js && -f $OUT.tmp/wasm/$WASM_VER/$app.wasm ]] || die "no $app.js/.wasm in $SRC/output"
  done
  # KiCad's About dialog, Copy Version Info and the agent's reports name the version compiled into
  # the wasm (include/is1_ecad_brand.h, step rebrand), not this script's: a web-only build after a
  # version bump showed the older one (is1.25 in the is1.26 and is1.27 builds). The wasm must carry
  # this build's version unless ECAD_ALLOW_OLD_WASM=1 (then BUILD-INFO.txt says which it has).
  WASM_KICAD_VERSION=$(grep -aoE "${PCBJAM_VERSION//./\\.}-is1\.[0-9]+" "$OUT.tmp/wasm/$WASM_VER/kicad_editor.wasm" 2>/dev/null | sort -u | head -1 || true)
  if [[ ,$APPS, == *,kicad_editor,* && $WASM_KICAD_VERSION != "$VERSION" ]]; then
    [[ -n ${ECAD_ALLOW_OLD_WASM:-} ]] || die "the wasm was compiled as ${WASM_KICAD_VERSION:-an unknown version}, this build is $VERSION: KiCad's About would show the wrong version (run the rebrand and wasm steps, or ECAD_ALLOW_OLD_WASM=1)"
    echo "assemble: the wasm says ${WASM_KICAD_VERSION:-?} (ECAD_ALLOW_OLD_WASM): KiCad's About shows that, not $VERSION" >&2
  fi
  # The simulation library live simulation reads (VITE_SIM_LIBRARY_URL): a folder given in
  # ECAD_SIM_LIBRARY, or an empty one (no library parts: KiCad's own SPICE models run).
  if [[ $SIM_LIBRARY == empty ]]; then
    snap=$(printf '{"parts":[],"emulators":[]}' | sha256sum | cut -c1-12)
    mkdir -p "$OUT.tmp/sim-library/$snap"
    printf '{"schema":1,"version":"%s"}\n' "$snap" >"$OUT.tmp/sim-library/current.json"
    printf '{"schema":1,"version":"%s","parts":[],"emulators":[]}\n' "$snap" >"$OUT.tmp/sim-library/$snap/index.json"
  elif [[ $SIM_LIBRARY != off ]]; then
    [[ -f $SIM_LIBRARY/current.json ]] || die "ECAD_SIM_LIBRARY=$SIM_LIBRARY holds no current.json"
    cp -r "$SIM_LIBRARY/." "$OUT.tmp/sim-library/"
  fi
  if [[ $LIB_TAG != off ]]; then
    if [[ -f $LIBS_INDEX/index.json ]]; then
      mkdir -p "$OUT.tmp/libs-index/$LIB_TAG" && cp "$LIBS_INDEX"/index.json "$LIBS_INDEX"/index.json.br "$OUT.tmp/libs-index/$LIB_TAG/"
    else
      echo "assemble: no libs index for $LIB_TAG (steps web/libs): the editor indexes a library from its bundle when a chooser opens it" >&2
    fi
  fi
  libs_line=
  if [[ $LIB_TAG != off ]]; then
    # Not copied into the release any more: the server serves them from ECAD_LIBRARY_DIR.
    [[ -f $LIB_OUT/libs/kicad/$LIB_TAG/manifest.json ]] ||
      echo "assemble: no libraries $LIB_TAG in $LIB_OUT (step libs): the server's ECAD_LIBRARY_DIR must hold them" >&2
    models_part=
    [[ $MODELS == off ]] || models_part=", 3D models: <a href=\"licenses/kicad-packages3D-LICENSE.md\">licence</a>"
    libs_line="<p>KiCad libraries $LIB_TAG © KiCad contributors, CC-BY-SA 4.0 (with the KiCad libraries exception; designs made with them are not bound by it): symbols <a href=\"licenses/kicad-symbols-LICENSE.md\">licence</a>, footprints <a href=\"licenses/kicad-footprints-LICENSE.md\">licence</a>$models_part.</p>"
  fi
  sed -i "s|<!--IS1-ECAD-LIBRARIES-->|$libs_line|; s|@IS1_ECAD_SOURCE_URL@|$SOURCE_URL|g; s|@IS1_ECAD_RELEASE_URL@|$SOURCE_REPO_URL/releases/tag/$SOURCE_TAG|g" "$OUT.tmp/legal.html"
  ! grep -q '@IS1_ECAD_' "$OUT.tmp/legal.html" || die "markers left in legal.html"
  # Licences and notices, as the sources carry them.
  mkdir -p "$OUT.tmp/licenses"
  cp "$SRC/LICENSE" "$OUT.tmp/licenses/LICENSE-pcbjam.txt"
  cp "$SRC/LICENSE" "$OUT.tmp/LICENSE"
  for f in "$SRC"/kicad/LICENSE* "$SRC"/kicad/AUTHORS.txt; do [[ -f $f ]] && cp "$f" "$OUT.tmp/licenses/kicad-$(basename "$f")"; done
  for f in "$SRC"/wxwidgets/docs/licence.txt "$SRC"/wxwidgets/docs/lgpl.txt "$SRC"/wxwidgets/docs/preamble.txt; do [[ -f $f ]] && cp "$f" "$OUT.tmp/licenses/wxwidgets-$(basename "$f")"; done
  for m in pcbjam-shared pcbjam-shared-ui; do for f in "$SRC/web/$m"/LICENSE*; do [[ -f $f ]] && cp "$f" "$OUT.tmp/licenses/$m-$(basename "$f")"; done; done
  # The third-party libraries compiled into the wasm (OpenCASCADE, Cairo, FreeType, HarfBuzz,
  # Boost, ngspice, ...): the licence files their source archives carry.
  if [[ -d $DEPS_DIR ]]; then
    bash "$HERE/scripts/is1-ecad/dep-sources.sh" licences "$DEPS_DIR" "$OUT.tmp/licenses/dependencies"
  fi
  if [[ ,$APPS, == *,ngspice_service,* && ${ECAD_DEP_SOURCES:-1} != 0 ]]; then
    ls "$OUT.tmp"/licenses/dependencies/ngspice-*/COPYING >/dev/null 2>&1 || die "no ngspice licence (COPYING) from its source archive"
  fi
  for kind in symbols footprints packages3D; do
    f=$BUILD_DIR/cache/kicad-libs/$LIB_TAG/kicad-$kind/LICENSE.md
    [[ $LIB_TAG != off && -f $f ]] && cp "$f" "$OUT.tmp/licenses/kicad-$kind-LICENSE.md"
  done
  { echo "<!doctype html><meta charset=utf-8><title>Licences</title><ul>"
    (cd "$OUT.tmp/licenses" && find . -type f ! -name index.html | sed 's|^\./||' | sort | while read -r f; do echo "<li><a href=\"$f\">$f</a></li>"; done)
    echo "</ul>"; } >"$OUT.tmp/licenses/index.html"
  # demoLock=1: the in-editor demo lock is in this build (demo-lock.ts in the standalone app); iS1 PDM
  # Web gives demo readers and visitors iS1 ECAD Editor only then (server/src/ecadBuild.ts).
  DEMO_LOCK=0; grep -rqs "Export isn't available in the demo" "$OUT.tmp/assets" && DEMO_LOCK=1
  cat >"$OUT.tmp/BUILD-INFO.txt" <<EOF
product=iS1 ECAD Editor
version=$VERSION
demoLock=$DEMO_LOCK
pcbjam=$PCBJAM_COMMIT
$(sed 's/^\([^ ]*\) /submodule:\1=/' "$BUILD_DIR/source-$PCBJAM_COMMIT.commits" | grep -v '^submodule:\.=')
apps=$APPS
sim-library=$SIM_LIBRARY
kicad-libraries=$LIB_TAG
kicad-models=$MODELS
base=$BASE/
api=/api/v1/ecad
wasm=$BASE/wasm/$WASM_VER/
wasm-kicad-version=${WASM_KICAD_VERSION:-?}
source=$SOURCE_URL
built=$(date -u +%Y-%m-%dT%H:%M:%SZ)
EOF
  { cat "$HERE/scripts/is1-ecad/CHANGES-IS1-ECAD.md"
    printf '\n## This build\n\n```\n'; cat "$OUT.tmp/BUILD-INFO.txt"; printf '```\n\nThe changes, file by file: `is1-ecad/is1-ecad.patch` in source.tar.gz.\n'
  } >"$OUT.tmp/CHANGES-IS1-ECAD.md"

  # Nothing of PCBJam's hosted services may be called from what is served: its sites, the error
  # reporter (Sentry SDK, Better Stack), analytics. Binary files too (the wasm's strings).
  ENDPOINTS='pcbjam\.com|sentry\.io|sentry-cdn|ingest\.sentry|__SENTRY__|betterstack|logs\.betterstack|plausible\.io|google-analytics|googletagmanager|posthog|segment\.io|mixpanel|hotjar|discord\.gg'
  # Two mentions are not calls and do not count: CHANGES-IS1-ECAD.md (our notice, naming what was
  # removed) and the plugin network contract's list of hosts a plugin may NEVER reach
  # (pcbjam-shared/plugin-platform/network-contract.mjs, PLATFORM_HOSTS: "pcbjam.com",
  # "workers.dev", ...; bundled into plugin-runtime/*/package-{host,worker}.js).
  DENYLIST='["'"'"']pcbjam\.com["'"'"'], *["'"'"']workers\.dev["'"'"']'
  hits=$(grep -rIoE -i ".{0,2}($ENDPOINTS).{0,16}" "$OUT.tmp" --exclude-dir=licenses --exclude-dir=wasm \
           --exclude=CHANGES-IS1-ECAD.md | grep -vE "$DENYLIST" || true)
  if [[ -n $hits ]]; then
    sed 's/:.*//' <<<"$hits" | sort -u
    sed -E "s/^[^:]*:.{0,2}($ENDPOINTS).*/\1/I" <<<"$hits" | sort | uniq -c | head -40 >&2
    die "third-party endpoints in the build (files above)"
  fi
  if grep -rlaE -i "$ENDPOINTS" "$OUT.tmp/wasm" | grep .; then die "third-party endpoints in the wasm (files above)"; fi
  grep -q '<title>iS1 ECAD Editor</title>' "$OUT.tmp/index.html" || die "the page is not named iS1 ECAD Editor"
  # (legal.html names PCBJam on purpose: where the program comes from.)
  if find "$OUT.tmp" -maxdepth 1 -name '*.html' ! -name legal.html -exec grep -lE 'PCBJam' {} + | grep .; then die "an HTML page still names PCBJam"; fi
  # The name elsewhere: identifiers and protocol names stay (X-PCBJam-Plugin-Platform, storage
  # keys); anything else is listed for review.
  grep -rhoaE '.{0,30}PCBJam.{0,30}' "$OUT.tmp/assets" "$OUT.tmp/wasm" 2>/dev/null | grep -v 'X-PCBJam-' | sort | uniq -c | sort -rn | head -20 |
    sed 's/^/  review (name): /' || true

  # source.tar.gz: the pristine tree + the dependency sources + our scripts, patch and notes.
  stage=$BUILD_DIR/source-stage/$TOP
  rm -rf "$BUILD_DIR/source-stage" && mkdir -p "$stage/is1-ecad"
  cp "$HERE/scripts/build-is1-ecad.sh" "$stage/is1-ecad/"
  cp -r "$HERE/scripts/is1-ecad/." "$stage/is1-ecad/"
  find "$stage/is1-ecad" -name '__pycache__' -prune -exec rm -rf {} +
  cp "$HERE/docs/is1-ecad.md" "$BUILD_DIR/is1-ecad.patch" "$OUT.tmp/BUILD-INFO.txt" "$stage/is1-ecad/"
  [[ ${ECAD_DEP_SOURCES:-1} == 0 ]] || cp -r "$DEPS_DIR" "$stage/dependency-sources"
  cat >"$stage/README-SOURCE.md" <<EOF
# iS1 ECAD Editor $VERSION: complete corresponding source

- \`pcbjam/\`: PCBJam $PCBJAM_COMMIT with every submodule at the commit it pins
  (is1-ecad/BUILD-INFO.txt), exactly as committed, before iS1's changes.
- \`is1-ecad/\`: iS1's changes and how the build was made: \`is1-ecad.patch\` (the result of
  \`rebrand.py\` and of \`patches/\` on that tree), \`rebrand.py\` with the files it copies (brand/,
  legal.html, web/), \`patches/\` (our changes to PCBJam's, KiCad's and wxWidgets' source),
  \`build-is1-ecad.sh\` (the script that produced the served build), CHANGES-IS1-ECAD.md, is1-ecad.md.
- \`dependency-sources/\`: the third-party source archives the wasm build downloaded (pinned by
  SHA-256 in pcbjam/scripts/common/versions.sh) and the emscripten ports it compiled in.
  The JavaScript packages the web editor bundles are pinned by pcbjam/web/pnpm-lock.yaml.

To rebuild: apply the patch to the tree (\`cd pcbjam && patch -p1 < ../is1-ecad/is1-ecad.patch\`,
binary files included: \`git apply\` in a git repository), then run its steps wasm, web, libs and
assemble as is1-ecad/build-is1-ecad.sh does them (docker/build.sh with PCBJam's Docker image; the
web editor with the environment listed there; publish-libs.ts and publish-models.ts for the
libraries, which are served apart from the editor).
EOF
  cp "$SOURCE_TAR" "$BUILD_DIR/source.tar"
  tar -C "$BUILD_DIR/source-stage" --owner=0 --group=0 --numeric-owner -rf "$BUILD_DIR/source.tar" "$TOP"
  if command -v pigz >/dev/null; then pigz -9 -f "$BUILD_DIR/source.tar"; else gzip -9 -f "$BUILD_DIR/source.tar"; fi
  mv "$BUILD_DIR/source.tar.gz" "$OUT.tmp/source.tar.gz"
  rm -rf "$BUILD_DIR/source-stage"

  echo "$VERSION" >"$OUT.tmp/.version"
  echo "$PCBJAM_COMMIT" >"$OUT.tmp/.pcbjam-commit"
  # Precompressed copies the server may send (never of the archives or images).
  find "$OUT.tmp" -type f \( -name '*.wasm' -o -name '*.js' -o -name '*.json' -o -name '*.html' -o -name '*.css' -o -name '*.svg' -o -name '*.md' -o -name '*.txt' -o -name '*.mo' \) \
    -not -name '*.gz' -not -name '*.br' -size +1k -print0 |
    HERE=$HERE xargs -0 -P 12 -I{} sh -ec 'gzip -k -f -6 "{}" & g=$!
      if command -v brotli >/dev/null; then brotli -k -f -q 9 "{}"; else node "$HERE/scripts/brotli.mjs" 9 "{}"; fi
      wait $g'
  # A copy that is missing or wrong stops the build: the server would send the larger file and say nothing.
  node "$HERE/scripts/check-packed.mjs" "$OUT.tmp" css mo
  rm -rf "$OUT" && mv "$OUT.tmp" "$OUT"
  echo "iS1 ECAD Editor $VERSION (PCBJam $PCBJAM_COMMIT): $OUT ($(du -sh "$OUT" | cut -f1))"
fi
