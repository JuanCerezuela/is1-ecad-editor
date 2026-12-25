#!/usr/bin/env bash
# Measures one build of iS1 ECAD Editor and keeps what it makes of KiCad's demo boards; for the old and the new one, then compared.
#
#   OUT=/some/folder scripts/is1-ecad/measure-open/run.sh before <old editor's folder> [times threads boards many]
#   OUT=/some/folder scripts/is1-ecad/measure-open/run.sh again  <old editor's folder> boards     what differs by itself
#   OUT=/some/folder scripts/is1-ecad/measure-open/run.sh after  <new editor's folder> [times threads boards many]
#   node --import tsx scripts/is1-ecad/measure-open/compare.mts $OUT/before $OUT/after $OUT/again
#
# An editor's folder is the one with its index.html. ECAD_LIBRARY_DIR as for e2e/stack.sh. Its stack is its own (E2E_DIR below OUT,
# ports 17996 and 8996), stopped at the end. "times" and "threads" want the computer for themselves and E2E_GPU=1; "boards" and
# "many" take hours with Jetson and VME among them (ONLY=video,cm5 for a few boards, MANY=5). Everything runs one after the other.
set -euo pipefail
HERE=$(cd "$(dirname "$0")/../../.." && pwd)
name=${1:?before, again or after}; editor=${2:?the folder of the editor}; shift 2
: "${OUT:?a folder for the results}"
[[ -f $editor/index.html ]] || { echo "no editor in $editor" >&2; exit 1; }
[[ $# -gt 0 ]] || set -- times threads boards many
mkdir -p "$OUT"; OUT=$(cd "$OUT" && pwd)
export ECAD_DIR=$editor E2E_DIR=$OUT/stack-$name E2E_PARTS=${E2E_PARTS:-2} E2E_GPU=${E2E_GPU:-1}
export E2E_PDM_PORT=${E2E_PDM_PORT:-17996} E2E_WEB_PORT=${E2E_WEB_PORT:-8996} E2E_ENV=$OUT/stack-$name/env.json
cd "$HERE"
trap 'bash e2e/stack.sh down || true' EXIT
bash e2e/stack.sh up
status=0
for part in "$@"; do
  echo "== $name: $part"
  node --import tsx scripts/is1-ecad/measure-open/open.mts "$OUT/$name" "$part" || status=1
done
exit $status
