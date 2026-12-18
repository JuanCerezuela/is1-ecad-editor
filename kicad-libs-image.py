#!/usr/bin/env python3
"""KiCad's official libraries from KiCad's own Docker image instead of a git clone.

gitlab.com's robots.txt disallows automated clones and archives of the library repositories,
and the official kicad/kicad "-full" image on Docker Hub installs exactly these libraries:
footprints (.pretty) and 3D models (.3dshapes) as the repositories have them, and the symbols
packed one file per library by kicad-symbols' tools/kicad_lib_pack.py (the header of the
library's first file, then every symbol's lines in name order, then ")"). This undoes the
packing, so the result has the layout of the three repositories, which publish-libs.ts /
publish-models.ts read with --symbols-src / --footprints-src / --models-src:

  <dest>/kicad-symbols/<Lib>.kicad_symdir/<Symbol>.kicad_sym   (+ LICENSE.md)
  <dest>/kicad-footprints/<Lib>.pretty/<Footprint>.kicad_mod   (+ LICENSE.md)
  <dest>/kicad-packages3D/<Lib>.3dshapes/<Model>.step          (+ LICENSE.md)

  kicad-libs-image.py unpack <raw> <dest> <LICENSE.md>   raw = the image's /usr/share/kicad
  kicad-libs-image.py verify <dest> <pin.json>           completeness against the pin
  kicad-libs-image.py pin <dest>                         the lists' digests, for a new pin

Each file is identified by its git blob id (the id the repository's tree gives it), so a pin
made by comparing an extraction with the tag's tree once proves every later extraction equal
to the tag. Run with python3 -I.
"""
import hashlib
import json
import os
import re
import shutil
import sys

KINDS = {
    "symbols": ("kicad-symbols", ".kicad_symdir", ".kicad_sym"),
    "footprints": ("kicad-footprints", ".pretty", ".kicad_mod"),
    "packages3D": ("kicad-packages3D", ".3dshapes", ".step"),
}


def blob_id(path):
    h = hashlib.sha1()
    size = os.path.getsize(path)
    h.update(b"blob %d\0" % size)
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def unpack_symbols(packed_dir, out_dir):
    """Every packed <Lib>.kicad_sym back into <Lib>.kicad_symdir/<Symbol>.kicad_sym."""
    n = 0
    for f in sorted(os.listdir(packed_dir)):
        if not f.endswith(".kicad_sym"):
            continue
        lib = f[: -len(".kicad_sym")]
        with open(os.path.join(packed_dir, f), encoding="utf-8", newline="") as fh:
            lines = fh.readlines()
        starts = [i for i, l in enumerate(lines) if l.startswith("\t(symbol ")]
        if not starts or lines[-1] != ")\n":
            sys.exit(f"{f}: not a packed symbol library (no symbols or no closing line)")
        header, footer = lines[: starts[0]], [")\n"]
        os.makedirs(os.path.join(out_dir, lib + ".kicad_symdir"), exist_ok=True)
        for k, start in enumerate(starts):
            end = starts[k + 1] if k + 1 < len(starts) else len(lines) - 1
            m = re.search(r'"(.*?)"', lines[start])
            if not m:
                sys.exit(f"{f}:{start + 1}: no symbol name")
            target = os.path.join(out_dir, lib + ".kicad_symdir", m.group(1) + ".kicad_sym")
            if os.path.exists(target):
                sys.exit(f"{target}: two symbols with one name")
            with open(target, "w", encoding="utf-8", newline="") as out:
                out.writelines(header + lines[start:end] + footer)
            n += 1
    return n


def listing(dest, kind):
    repo, dsuf, fsuf = KINDS[kind]
    root = os.path.join(dest, repo)
    rows = []
    for d in sorted(os.listdir(root)):
        if not d.endswith(dsuf):
            continue
        for f in sorted(os.listdir(os.path.join(root, d))):
            if f.endswith(fsuf):
                rows.append(f"{blob_id(os.path.join(root, d, f))} {d}/{f}\n")
    rows.sort(key=lambda r: r.split(" ", 1)[1])
    return rows


def digest(rows):
    return {"files": len(rows), "sha256": hashlib.sha256("".join(rows).encode()).hexdigest()}


def main(argv):
    if len(argv) == 4 and argv[0] == "unpack":
        raw, dest, licence = argv[1:]
        if os.path.exists(dest):
            shutil.rmtree(dest)
        n = unpack_symbols(os.path.join(raw, "symbols"), os.path.join(dest, "kicad-symbols"))
        shutil.copytree(os.path.join(raw, "footprints"), os.path.join(dest, "kicad-footprints"))
        shutil.copytree(os.path.join(raw, "3dmodels"), os.path.join(dest, "kicad-packages3D"))
        for repo, _, _ in KINDS.values():
            shutil.copyfile(licence, os.path.join(dest, repo, "LICENSE.md"))
        print(f"unpacked: {n} symbols")
    elif len(argv) == 2 and argv[0] == "pin":
        print(json.dumps({k: digest(listing(argv[1], k)) for k in KINDS}, indent=2))
    elif len(argv) == 3 and argv[0] == "verify":
        dest, pin = argv[1:]
        want = json.load(open(pin, encoding="utf-8"))
        bad = 0
        for kind in KINDS:
            got = digest(listing(dest, kind))
            ok = got == want["contents"][kind]
            bad += not ok
            print(f"  {kind}: {got['files']} files, {'= the pin' if ok else 'DIFFERS from the pin ' + json.dumps(want['contents'][kind])}")
        for repo, _, _ in KINDS.values():
            lic = blob_id(os.path.join(dest, repo, "LICENSE.md"))
            if lic != want["license_blob"]:
                bad += 1
                print(f"  {repo}/LICENSE.md: blob {lic}, not {want['license_blob']}")
        if bad:
            sys.exit("the extracted libraries are not the pinned tag's")
        print(f"  complete: KiCad libraries {want['tag']} (blob ids as the tag's trees)")
    else:
        sys.exit(__doc__)


if __name__ == "__main__":
    main(sys.argv[1:])
