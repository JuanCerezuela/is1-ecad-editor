#!/usr/bin/env python3
"""The largest functions of a finished WebAssembly program; fails when one is over the limit.

    python3 -I scripts/is1-ecad/wasm-functions.py kicad_editor.wasm [--limit BYTES]

A browser first runs a function as a quick translation makes it, and when it has done some work compiles it again with its
optimising compiler, as a whole. That one needs about 2.4 KB of memory for each byte of the function (Chrome 141: 3.83 GB for
1.61 MB, half a second, right after OK in Schematic Setup): a tab without that much memory left is lost.

The limit: 1 MB. The largest that are left once KiCad's simulation models are built in parts (patches/kicad/0021) are, in
is1.41: the list of KiCad's icons 972 KB, a transistor model (HiSIM2) 747 KB, the agent's tools 595 KB, another model (B3SOI)
495 KB, version information 460 KB, then 158 KB. Each of them runs once, and Chrome was not seen to compile any of them again.
"""
import bisect, re, sys

LIMIT = 1_000_000


def main():
    args = sys.argv[1:]
    limit = LIMIT
    if "--limit" in args:
        i = args.index("--limit")
        limit = int(args[i + 1])
        del args[i:i + 2]
    if len(args) != 1:
        sys.exit(__doc__)
    b = open(args[0], "rb").read()
    if b[:4] != b"\0asm":
        sys.exit(f"{args[0]} is no WebAssembly program")

    def leb(p, signed=False):
        r = s = 0
        while True:
            c = b[p]
            p += 1
            r |= (c & 127) << s
            s += 7
            if c < 128:
                break
        return (r - (1 << s) if signed and c & 64 else r), p

    imported, functions, data, code = 0, [], [], (0, 0)
    p = 8
    while p < len(b):
        kind = b[p]
        size, q = leb(p + 1)
        end = q + size
        if kind == 2:
            n, q = leb(q)
            for _ in range(n):
                for _ in range(2):
                    l, q = leb(q)
                    q += l
                what = b[q]
                q += 1
                if what == 0:
                    imported += 1
                    _, q = leb(q)
                elif what in (1, 2):
                    q += what == 1
                    flags = b[q]
                    _, q = leb(q + 1)
                    if flags & 1:
                        _, q = leb(q)
                elif what == 3:
                    q += 2
                else:
                    _, q = leb(q + 1)
        elif kind == 10:
            code = (q, end)
            n, q = leb(q)
            for i in range(n):
                l, q = leb(q)
                functions.append((l, imported + i, q))
                q += l
        elif kind == 11:
            n, q = leb(q)
            for _ in range(n):
                flags, q = leb(q)
                at = None
                if flags == 2:
                    _, q = leb(q)
                if flags != 1:
                    at, q = leb(q + 1, True)
                    q += 1
                l, q = leb(q)
                data.append((at, q, l))
                q += l
        p = end
    if not functions:
        sys.exit(f"{args[0]} has no functions")
    largest = sorted(functions, reverse=True)[:10]

    # Which one it is: the program carries no names, so the first texts it uses. (Data put in place at the start by memory.init.)
    for k, (at, o, l) in enumerate(data):
        for m in re.finditer(re.escape(bytes([0xFC, 8, k, 0])), b[code[0]:code[1]]) if at is None and k < 128 else ():
            stop = code[0] + m.start()
            for start in range(stop - 1, stop - 17, -1):
                if b[start] == 0x41:
                    to, x = leb(start + 1, True)
                    if b[x] == 0x41 and b[x + 1:x + 3] == b"\0\x41" and leb(x + 3, True) == (l, stop):
                        data[k] = (to, o, l)
            if data[k][0] is not None:
                break
    placed = sorted(d for d in data if d[0] is not None)

    def text(address):
        i = bisect.bisect_right(placed, (address, len(b), 0)) - 1
        if i < 0 or not placed[i][0] <= address < placed[i][0] + placed[i][2]:
            return None
        o = placed[i][1] + address - placed[i][0]
        m = re.match(rb"(?:[ -~]\0\0\0){5,40}|[ -~]{5,40}(?=\0)", b[o:o + 160])
        return m and m.group().replace(b"\0", b"").decode()

    def texts(o, l):
        found = []
        for m in re.finditer(b"\x41", b[o:o + min(l, 200_000)]):
            t = text(leb(o + m.end())[0]) if o + m.end() + 5 < len(b) else None
            if t and t not in found:
                found.append(t)
            if len(found) == 4:
                break
        return " | ".join(found)

    print(f"The largest functions of {args[0].split('/')[-1]} ({len(functions)} in all; at most {limit:,} bytes each):")
    for l, i, o in largest:
        print(f"  {l:>9,}  no. {i}{'  TOO LARGE' if l > limit else ''}  {texts(o, l)}")
    if largest[0][0] > limit:
        sys.exit("A function is too large: the browser would need gigabytes to compile it. Keep its parts apart, called through a table of pointers\n"
                 "(patches/kicad/0021-is1-simulation-models-in-parts.patch); noinline doesn't do it.")


main()
