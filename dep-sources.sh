#!/usr/bin/env bash
# The third-party sources PCBJam's wasm build compiles in, for source.tar.gz (GPLv3 §6(d)), and
# their licence files, for licenses/ in what is served. Used by scripts/build-is1-ecad.sh.
#
#   dep-sources.sh fetch PCBJAM_TREE OUT_DIR    download every archive PCBJam's scripts/deps/*.sh
#                                               fetch (download_file URL NAME SHA256), checked
#                                               against the SHA-256 pins of its versions.sh
#   dep-sources.sh licences DEPS_DIR OUT_DIR    the licence files at the top of each archive
#                                               (COPYING*, LICENSE*, ...) into OUT_DIR/<archive>/
#
# PCBJam's build deletes most archives after unpacking them (build-ngspice.sh, build-cairo.sh,
# ...), so they cannot be copied out of its Docker volume afterwards: fetching them again by the
# same URL and pin gives the same bytes. DEP_SOURCES_LIST=1: only list them.
set -euo pipefail
die() { echo "dep-sources: $*" >&2; exit 1; }

case ${1:-} in
fetch)
  tree=${2:?PCBJAM_TREE}; out=${3:?OUT_DIR}
  command -v curl >/dev/null || die "needs curl"
  mkdir -p "$out"
  # shellcheck disable=SC1091
  source "$tree/scripts/common/versions.sh"
  n=0
  for s in "$tree"/scripts/deps/build-*.sh; do
    # The variables the script composes its URL from: plain assignments of quoted text with ${...}
    # expansions only (no command substitution), named *_URL, *_ARCHIVE, *_VERSION, *_UNDERSCORE, e.g. BOOST_URL="...${BOOST_VERSION_UNDERSCORE}...".
    while IFS= read -r line; do
      eval "${line#"${line%%[![:space:]]*}"}"
    done < <(grep -E '^[[:space:]]*(export[[:space:]]+)?[A-Z][A-Z0-9_]*_(URL|ARCHIVE|VERSION|UNDERSCORE)="([^"`$]|\$\{[^}`]*\})*"[[:space:]]*(#.*)?$' "$s" || true)
    while IFS= read -r call; do
      eval "set -- $call"
      url=$1 name=$2 sha=${3:-}
      [[ $sha =~ ^[0-9a-f]{64}$ ]] || die "$(basename "$s"): no SHA-256 pin for $url"
      if [[ -n ${DEP_SOURCES_LIST:-} ]]; then echo "$name $sha $url"; n=$((n + 1)); continue; fi
      if ! { [[ -f $out/$name ]] && echo "$sha  $out/$name" | sha256sum -c --quiet >/dev/null 2>&1; }; then
        curl -fsSL --retry 3 -o "$out/$name.part" "$url" || die "download failed: $url"
        echo "$sha  $out/$name.part" | sha256sum -c --quiet || die "checksum mismatch: $url"
        mv "$out/$name.part" "$out/$name"
      fi
      echo "  dependency source: $name ($url)"
      n=$((n + 1))
    done < <(grep -E '^[[:space:]]*(if[[:space:]]+)?download_file[[:space:]]' "$s" |
             sed -E 's/^[[:space:]]*(if[[:space:]]+)?download_file[[:space:]]+//; s/;[[:space:]]*then.*$//; s/[[:space:]]*(\|\||&&).*$//')
  done
  [[ $n -gt 0 ]] || die "no download_file calls found in $tree/scripts/deps"
  ;;
licences)
  deps=${2:?DEPS_DIR}; out=${3:?OUT_DIR}
  mkdir -p "$out"
  python3 -I - "$deps" "$out" <<'EOF'
import os, re, sys, tarfile, zipfile
deps, out = sys.argv[1], sys.argv[2]
NAME = re.compile(r'^(COPYING|COPYRIGHT|LICEN[CS]E|NOTICE|AUTHORS|OCCT_LGPL_EXCEPTION|LGPL|GPL|MPL|BSD|README\.licen)', re.I)
def wanted(path):
    parts = path.strip('/').split('/')
    # at the top of the archive (its one top folder) or one level below that
    return 2 <= len(parts) <= 3 and NAME.match(parts[-1]) and not parts[-1].endswith(('.c', '.h', '.cpp'))
for f in sorted(os.listdir(deps)):
    stem = re.sub(r'(\.tar\.(gz|xz|bz2)|\.tgz|\.zip)$', '', f)
    dest = os.path.join(out, stem)
    p = os.path.join(deps, f)
    got = []
    try:
        if zipfile.is_zipfile(p):
            with zipfile.ZipFile(p) as z:
                for i in z.infolist():
                    if not i.is_dir() and wanted(i.filename) and i.file_size < 2_000_000:
                        got.append(('_'.join(i.filename.strip('/').split('/')[1:]), z.read(i)))
        elif tarfile.is_tarfile(p):
            with tarfile.open(p) as t:
                for m in t:
                    if m.isfile() and wanted(m.name) and m.size < 2_000_000:
                        got.append(('_'.join(m.name.strip('/').split('/')[1:]), t.extractfile(m).read()))
    except Exception as e:  # a broken archive is a build error
        sys.exit(f"dep-sources: {f}: {e}")
    if got:
        os.makedirs(dest, exist_ok=True)
        for name, data in got:
            with open(os.path.join(dest, name), 'wb') as fh:
                fh.write(data)
        print(f"  licences: {stem}: {', '.join(n for n, _ in got)}")
    else:
        print(f"  licences: {stem}: none found at the top of the archive (check by hand)")
EOF
  ;;
*) sed -n '2,10p' "$0"; exit 2 ;;
esac
