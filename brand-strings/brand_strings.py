#!/usr/bin/env python3
"""The program's name in KiCad's user interface: an English catalog for iS1 ECAD Editor.

KiCad's UI strings go through gettext (_(), _HKI(), wxPLURAL). Every msgid that contains "KiCad"
is classified in classification.csv (msgid, decision, replacement, reason):

  product   the program names itself ("Getting Started with KiCad", "KiCad PCB Editor", "KiCad
            found auto-saved changes..."): the replacement says iS1 ECAD Editor (or "the editor",
            or nothing where the name adds nothing)
  format    KiCad as a file format, data model or interface: file-type filters, "KiCad format",
            import/export of KiCad files, the importers' "no KiCad equivalent", KiCad layer and font
            names, "older versions of KiCad", the KiCad API (users exchange these files with
            desktop KiCad): kept
  credit    the credits, licence and "based on KiCad" attribution, KiCad's project and its
            documentation: kept (GPL, trademark: we must not claim to be KiCad, and we credit it)
  library   KiCad's official libraries and their repositories: kept
  not-ui    never shown by the web editor (kicad-cli, Linux desktop files, the update notice and
            the package manager of the desktop project manager): kept

Only the product rows go into the catalog, as an English "translation" (msgid -> replacement) that
KiCad loads as its "kicad" domain when the UI is in English (patches/kicad/0003-is1-brand-strings:
compiled into the editor, not a file on the server).

  brand_strings.py extract <kicad tree>   the msgids with "KiCad" of the tree (xgettext with KiCad's
                                          own keywords and directories) into kicad-ui-msgids.json
  brand_strings.py update <kicad tree>    extract, then add a row for every new msgid to
                                          classification.csv by the rules below (a product row
                                          needs its replacement written: "TODO" fails the check)
  brand_strings.py check <kicad tree>     the tree's msgids are those of kicad-ui-msgids.json and
                                          every one is classified; the catalog's texts name
                                          KiCad only in allowed phrases
  brand_strings.py header <out.h>         the catalog (.mo) as a C array for the editor
  brand_strings.py mo <out.mo>            the catalog as a .mo file (to look at with msgunfmt)
  brand_strings.py localize <x.po> <out.mo>
                                          one of KiCad's translations (translation/pofiles) compiled
                                          (msgfmt) for the editor's Set Language: in the product rows'
                                          texts the program is iS1 ECAD Editor there too (rebrand_mo)
"""
import csv, io, json, os, re, struct, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
CSV_PATH = os.path.join(HERE, 'classification.csv')
MSGIDS_PATH = os.path.join(HERE, 'kicad-ui-msgids.json')
PRODUCT = 'iS1 ECAD Editor'
DECISIONS = ('product', 'format', 'credit', 'library', 'not-ui')
FIELDS = ('msgid', 'decision', 'replacement', 'reason')

# "KiCad" may stay in a text of the catalog (a product replacement) only inside these phrases:
# the format, the base it is built on, its documentation and libraries. The same list is the
# allow-list of the menu/title e2e (e2e/ecad-brand.e2e.ts reads it from here).
ALLOWED_KICAD_PHRASES = [
    r"\bKiCad (?:format|files?|projects?|project files?|schematics?|schematic files?|boards?|board files?|symbol|footprint|librar(?:y|ies)|layers?|equivalent|font|stroke font|netlist|API|PCB files?)\b",
    r"\bKiCad [a-z -]*files\b",            # file-type filters ("KiCad printed circuit board files")
    r"\bKiCad (?:Board|PCB|Schematic|Project) Files?\b", r"\bKiCad Font\b", r"\bKiCad API\b",
    r"\b[Nn]on[- ]KiCad\b",
    r"\bKiCad \d+(?:\.\d+)*",              # a KiCad version: the base, a file format's version
    r"\bKiCad %s\b",                       # the same, filled in
    r"\bversions? of KiCad\b", r"\bKiCad versions?\b",
    r"\bKiCad documentation\b", r"\bKiCad's documentation\b", r"\bGetting Started in KiCad\b",
    r"\bbased on KiCad\b", r"\bKiCad base\b", r"\bKiCad credits\b", r"\bKiCad developers\b",
    r"\bKiCad's (?:official )?libraries\b", r"\bKiCad libraries\b",
    r"\bKiCad librarian team\b", r"\bKiCad dated\b",
    r"\.kicad_\w+", r"\bkicad\.org\b", r"[/\\]kicad[/\\]",   # file names, paths in examples
]
ALLOWED_RE = re.compile('|'.join(ALLOWED_KICAD_PHRASES))


def kicad_left(text):
    """The "KiCad"s of a text outside the allowed phrases."""
    return re.findall(r'kicad', ALLOWED_RE.sub('', text), re.I)




# ---------------------------------------------------------------------------------- extraction
def parse_po(text):
    """Entries of a .po/.pot: dicts with msgid, msgid_plural, msgctxt, refs."""
    ents, cur, field = [], None, None

    def new():
        nonlocal cur
        if cur is not None and 'msgid' in cur:
            ents.append(cur)
        cur = {'refs': []}
    for line in text.splitlines():
        if line.startswith('#:'):
            if cur is None or 'msgid' in cur:
                new()
            cur['refs'] += line[2:].split()
        elif line.startswith('#'):
            if cur is None or 'msgid' in cur:
                new()
        elif line.startswith('msgctxt '):
            if cur is None or 'msgid' in cur:
                new()
            field = 'msgctxt'; cur[field] = json.loads(line[8:])
        elif line.startswith('msgid_plural '):
            field = 'msgid_plural'; cur[field] = json.loads(line[13:])
        elif line.startswith('msgid '):
            if cur is None or 'msgid' in cur:
                new()
            field = 'msgid'; cur[field] = json.loads(line[6:])
        elif line.startswith('msgstr'):
            field = None
        elif line.startswith('"') and field:
            cur[field] += json.loads(line)
    new()
    return [e for e in ents if e['msgid']]


def extract(tree):
    """The msgids with "KiCad" of a KiCad tree, as KiCad's translation/update-po-files.sh finds them."""
    dirs = [d.strip() for d in open(os.path.join(tree, 'translation', 'POTDIRS'), encoding='utf-8')
            if d.strip() and not d.startswith('#')]
    files = []
    for d in dirs:
        for root, _, names in os.walk(os.path.join(tree, d)):
            for n in names:
                if n.endswith(('.cpp', '.h', '.xml.in', '.desktop.in')):
                    files.append(os.path.relpath(os.path.join(root, n), tree))
    files.sort()
    out = subprocess.run(['xgettext', '-f-', '-k_', '-k_HKI', '-kwxPLURAL:1,2', '--force-po',
                          '--from-code', 'utf-8', '-o', '-'], cwd=tree, input='\n'.join(files) + '\n',
                         capture_output=True, text=True, env={**os.environ, 'LC_ALL': 'C'})
    if out.returncode != 0:
        sys.exit('xgettext failed: ' + out.stderr[-2000:])
    found = []
    for e in parse_po(out.stdout):
        if 'msgctxt' in e:
            sys.exit(f'msgctxt is not handled: {e["msgid"][:60]!r}')
        text = e['msgid'] + '\n' + e.get('msgid_plural', '')
        if re.search('kicad', text, re.I):
            found.append({'msgid': e['msgid'], **({'msgid_plural': e['msgid_plural']} if 'msgid_plural' in e else {}),
                          'refs': [re.sub(r':\d+$', '', r) for r in e['refs']]})
    return found


# ---------------------------------------------------------------------------------- the rules
# For new msgids (update): the first rule that matches decides. Paths are KiCad's.
NOT_UI_PATHS = ('kicad/cli/', 'resources/linux/', 'kicad/dialogs/dialog_update_notice', 'kicad/pcm/')
FORMAT_PATHS = ('pcbnew/pcb_io/', 'eeschema/sch_io/', 'common/io/', 'pcbnew/netlist_reader/')
CREDIT_PATHS = ('common/dialog_about/',)
FORMAT_PATTERNS = [
    r'\.kicad_\w+', r'^(?:All )?KiCad .*(?:files|paths?)$', r'(?:^|\W)[Nn]on[- ]KiCad', r'KiCad (?:format|equivalent|layers?|font|stroke font|netlist|compatible|project file|schematic file|symbol library|symbol plugin|footprint writer|package repository|board file|PCB file|settings|API|Layers?)\b',
    r'\bKiCad (?:legacy|s-expression|printed|database|HTTP|design block|board netlist|jobset|footprint|symbol footprint)\b',
    r'\bversions? of KiCad\b', r'\bKiCad versions?\b', r'\bKiCad \d', r'previous KiCad', r'\bKiCad Font\b',
    r'^KiCad$', r'^All KiCad', r'^KiCad (?:Project|Schematic|Printed Circuit Board|Footprint|Schematic Symbol|Drawing Sheet)$',
]
CREDIT_PATTERNS = [r'the KiCad project\b', r'KiCad developers', r'KiCad Developers', r'Donate', r'Contribute', r'Get involved',
                   r'docs\.kicad\.org', r'KiCad credits', r'KiCad base', r'KiCad EDA Suite', r'KiCad on the web',
                   r'official KiCad website', r'KiCad forum', r'users group']
LIBRARY_PATTERNS = [r'KiCad (?:Default )?libraries', r'KiCad Default Libraries', r'library repositories',
                    r'KiCad librarian', r'from KiCad and 3rd party repositories']


def rule(e):
    refs, m = e['refs'], e['msgid']
    if refs and all(r.startswith(NOT_UI_PATHS) for r in refs):
        return 'not-ui', '', 'never shown by the web editor (' + refs[0].split('/')[0] + '/' + refs[0].split('/')[1] + ')'
    if refs and all(r.startswith(CREDIT_PATHS) for r in refs) or any(re.search(p, m) for p in CREDIT_PATTERNS):
        return 'credit', '', 'rule: credits / KiCad project'
    if any(re.search(p, m) for p in LIBRARY_PATTERNS):
        return 'library', '', "rule: KiCad's official libraries"
    if refs and all(r.startswith(FORMAT_PATHS) for r in refs):
        return 'format', '', 'rule: importer/exporter of another format: KiCad is the data model'
    if any(re.search(p, m, re.I if p.startswith(r'\.') else 0) for p in FORMAT_PATTERNS):
        return 'format', '', 'rule: file format / filter / compatibility'
    return 'product', auto_replacement(m), 'rule: the program names itself (check the replacement)'


def auto_replacement(m):
    """KiCad -> iS1 ECAD Editor outside the allowed phrases (a first draft for a reviewer)."""
    out, pos = [], 0
    for a in ALLOWED_RE.finditer(m):
        out.append(re.sub(r'\bKiCad\b', PRODUCT, m[pos:a.start()])); out.append(a.group(0)); pos = a.end()
    out.append(re.sub(r'\bKiCad\b', PRODUCT, m[pos:]))
    return ''.join(out)


# ---------------------------------------------------------------------------------- the table
def load_csv(path=CSV_PATH):
    with open(path, encoding='utf-8', newline='') as f:
        rows = list(csv.DictReader(f))
    for r in rows:
        r['msgid'] = unescape(r['msgid'])
        r['replacement'] = unescape(r['replacement'])
    return rows


# Newlines and tabs are written \n and \t in the CSV (one line per row, readable in a diff);
# a backslash itself is \\.
def escape(s): return s.replace('\\', '\\\\').replace('\n', '\\n').replace('\t', '\\t')
def unescape(s): return re.sub(r'\\(.)', lambda m: {'n': '\n', 't': '\t', '\\': '\\'}.get(m.group(1), '\\' + m.group(1)), s)


def save_csv(rows, path=CSV_PATH):
    buf = io.StringIO()
    w = csv.DictWriter(buf, fieldnames=FIELDS, lineterminator='\n', quoting=csv.QUOTE_MINIMAL)
    w.writeheader()
    for r in rows:
        w.writerow({'msgid': escape(r['msgid']), 'decision': r['decision'],
                    'replacement': escape(r['replacement']), 'reason': r['reason']})
    open(path, 'w', encoding='utf-8', newline='').write(buf.getvalue())


PLACEHOLDER = re.compile(r'%(?:\d+\$)?[-+ #0]*\d*(?:\.\d+)?(?:l|ll|z|h)?[sdifuxXcpeEgG%]|\$\{\w+\}|\{\d*\}')


def problems(rows, msgids):
    """What is wrong with the table for these msgids (empty: nothing)."""
    errs = []
    seen = set()
    by_id = {}
    for r in rows:
        m = r['msgid']
        if m in seen:
            errs.append(f'duplicate row: {m[:70]!r}')
        seen.add(m); by_id[m] = r
        if r['decision'] not in DECISIONS:
            errs.append(f'unknown decision {r["decision"]!r}: {m[:70]!r}')
        if not r['reason'].strip():
            errs.append(f'no reason: {m[:70]!r}')
        if r['decision'] == 'product':
            rep = r['replacement']
            if not rep or rep == 'TODO':
                errs.append(f'product row without its replacement: {m[:70]!r}')
                continue
            if left := kicad_left(rep):
                errs.append(f'the replacement still names KiCad outside an allowed phrase: {rep[:90]!r}')
            if sorted(PLACEHOLDER.findall(m)) != sorted(PLACEHOLDER.findall(rep)):
                errs.append(f'placeholders differ: {m[:60]!r} -> {rep[:60]!r}')
            if m.endswith('...') != rep.endswith('...') or m.endswith('\n') != rep.endswith('\n'):
                errs.append(f'ending differs (… or newline): {m[:60]!r}')
            if m.count('&') != rep.count('&') and '&' in m:
                errs.append(f'mnemonics (&) differ: {m[:60]!r}')
        elif r['replacement']:
            errs.append(f'a kept row has a replacement: {m[:70]!r}')
    for e in msgids:
        if e['msgid'] not in by_id:
            errs.append(f'not classified: {e["msgid"][:90]!r} ({", ".join(e["refs"][:2])})')
    known = {e['msgid'] for e in msgids}
    for m in by_id:
        if m not in known:
            errs.append(f'classified but no longer in KiCad (remove the row): {m[:70]!r}')
    return errs


def catalog(rows):
    return {r['msgid']: r['replacement'] for r in rows if r['decision'] == 'product'}


def mo_bytes(cat):
    """A GNU .mo file (little endian, no hash table) for msgid -> msgstr, with its header."""
    header = ('Project-Id-Version: iS1 ECAD Editor brand strings\nLanguage: en\nMIME-Version: 1.0\n'
              'Content-Type: text/plain; charset=UTF-8\nContent-Transfer-Encoding: 8bit\n'
              'Plural-Forms: nplurals=2; plural=(n != 1);\n')
    items = sorted([('', header)] + list(cat.items()), key=lambda kv: kv[0].encode('utf-8'))
    ids = [k.encode('utf-8') for k, _ in items]
    strs = [v.encode('utf-8') for _, v in items]
    n = len(items)
    o_ids, o_strs = 28, 28 + n * 8
    data_start = 28 + n * 16
    blob, id_tab, str_tab = b'', [], []
    for s in ids:
        id_tab.append((len(s), data_start + len(blob))); blob += s + b'\0'
    for s in strs:
        str_tab.append((len(s), data_start + len(blob))); blob += s + b'\0'
    out = struct.pack('<7I', 0x950412de, 0, n, o_ids, o_strs, 0, 0)
    out += b''.join(struct.pack('<2I', *t) for t in id_tab) + b''.join(struct.pack('<2I', *t) for t in str_tab)
    return out + blob


def read_mo(data):
    """msgid -> msgstr of a .mo (the inverse of mo_bytes, for the tests)."""
    magic, _, n, o_ids, o_strs = struct.unpack('<5I', data[:20])
    assert magic == 0x950412de
    get = lambda o, i: (lambda ln, off: data[off:off + ln].decode('utf-8'))(*struct.unpack('<2I', data[o + i * 8:o + i * 8 + 8]))
    return {get(o_ids, i): get(o_strs, i) for i in range(n)}


def read_mo_raw(data):
    """Every entry of a .mo, keys and texts as stored (plural forms joined by NUL), either byte order."""
    end = '<' if struct.unpack('<I', data[:4])[0] == 0x950412de else '>'
    _, _, n, o_ids, o_strs = struct.unpack(end + '5I', data[:20])
    def get(o, i):
        ln, off = struct.unpack(end + '2I', data[o + i * 8:o + i * 8 + 8])
        return data[off:off + ln].decode('utf-8')
    return {get(o_ids, i): get(o_strs, i) for i in range(n)}


def write_mo(entries):
    """A .mo of these entries exactly (header entry "" included as given)."""
    items = sorted(entries.items(), key=lambda kv: kv[0].encode('utf-8'))
    ids = [k.encode('utf-8') for k, _ in items]
    strs = [v.encode('utf-8') for _, v in items]
    n = len(items)
    data_start = 28 + n * 16
    blob, id_tab, str_tab = b'', [], []
    for s_ in ids:
        id_tab.append((len(s_), data_start + len(blob))); blob += s_ + b'\0'
    for s_ in strs:
        str_tab.append((len(s_), data_start + len(blob))); blob += s_ + b'\0'
    out = struct.pack('<7I', 0x950412de, 0, n, 28, 28 + n * 8, 0, 0)
    out += b''.join(struct.pack('<2I', *t) for t in id_tab) + b''.join(struct.pack('<2I', *t) for t in str_tab)
    return out + blob


def rebrand_mo(entries, rows):
    """A translation's texts where the program names itself (the product rows): "KiCad" there becomes
    iS1 ECAD Editor, as the English catalog has it. A product row whose English replacement still says
    KiCad (an allowed phrase: the KiCad API, KiCad's libraries) keeps its translation as it is. Returns
    the new entries and how many texts changed."""
    product = {r['msgid']: r['replacement'] for r in rows if r['decision'] == 'product'}
    out, changed = {}, 0
    for k, v in entries.items():
        msgid = k.split('\x04')[-1].split('\0')[0]
        rep = product.get(msgid)
        if rep is not None and 'KiCad' not in rep and re.search(r'KiCad', v):
            v = re.sub(r'KiCad', PRODUCT, v); changed += 1
        out[k] = v
    return out, changed


def c_header(mo):
    lines = ['// Generated by scripts/is1-ecad/brand-strings/brand_strings.py from classification.csv:',
             '// the English catalog of iS1 ECAD Editor (KiCad\'s msgids that name the program).',
             '#pragma once', '#include <cstddef>', '',
             f'static const unsigned char IS1_BRAND_CATALOG[{len(mo)}] = {{']
    for i in range(0, len(mo), 20):
        lines.append('    ' + ', '.join(f'0x{b:02x}' for b in mo[i:i + 20]) + ',')
    lines += ['};', f'static const size_t IS1_BRAND_CATALOG_SIZE = {len(mo)};', '']
    return '\n'.join(lines)


def check_catalog(cat):
    errs = []
    for m, rep in cat.items():
        if kicad_left(rep):
            errs.append(f'catalog text names KiCad: {rep[:90]!r}')
    back = read_mo(mo_bytes(cat))
    if {k: v for k, v in back.items() if k} != cat:
        errs.append('the .mo does not read back as the catalog')
    return errs


# ---------------------------------------------------------------------------------- commands
def main(argv):
    if len(argv) < 2:
        sys.exit(__doc__)
    cmd = argv[1]
    if cmd == 'extract':
        found = extract(argv[2])
        json.dump(found, open(MSGIDS_PATH, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        print(f'{len(found)} msgids with KiCad -> {MSGIDS_PATH}')
    elif cmd == 'update':
        found = extract(argv[2])
        json.dump(found, open(MSGIDS_PATH, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
        rows = load_csv() if os.path.exists(CSV_PATH) else []
        have = {r['msgid'] for r in rows}
        added = 0
        for e in found:
            if e['msgid'] not in have:
                d, rep, why = rule(e)
                rows.append({'msgid': e['msgid'], 'decision': d, 'replacement': rep if d == 'product' else '', 'reason': why})
                added += 1
        known = {e['msgid'] for e in found}
        dropped = [r for r in rows if r['msgid'] not in known]
        rows = [r for r in rows if r['msgid'] in known]
        order = {e['msgid']: i for i, e in enumerate(found)}
        rows.sort(key=lambda r: order[r['msgid']])
        save_csv(rows)
        print(f'{added} new rows, {len(dropped)} removed; review classification.csv')
    elif cmd == 'check':
        found = extract(argv[2])
        committed = json.load(open(MSGIDS_PATH, encoding='utf-8'))
        errs = []
        new = sorted({e['msgid'] for e in found} - {e['msgid'] for e in committed})
        gone = sorted({e['msgid'] for e in committed} - {e['msgid'] for e in found})
        for m in new:
            errs.append(f'new msgid with KiCad in the tree: {m[:90]!r}')
        for m in gone:
            errs.append(f'msgid no longer in the tree: {m[:90]!r}')
        rows = load_csv()
        errs += problems(rows, found)
        errs += check_catalog(catalog(rows))
        if errs:
            print('\n'.join('  ' + e for e in errs), file=sys.stderr)
            sys.exit(f'brand strings: {len(errs)} problem(s); run brand_strings.py update <kicad tree> and classify '
                     'the new strings in scripts/is1-ecad/brand-strings/classification.csv')
        counts = {d: sum(r['decision'] == d for r in rows) for d in DECISIONS}
        print(f'  brand strings: {len(found)} msgids with KiCad, all classified: ' +
              ', '.join(f'{v} {k}' for k, v in counts.items()))
    elif cmd == 'header':
        rows = load_csv()
        cat = catalog(rows)
        errs = check_catalog(cat)
        if errs:
            sys.exit('\n'.join(errs))
        open(argv[2], 'w', encoding='utf-8').write(c_header(mo_bytes(cat)))
        print(f'  brand catalog: {len(cat)} strings -> {argv[2]}')
    elif cmd == 'localize':
        po, out = argv[2], argv[3]
        tmp = out + '.msgfmt'
        r = subprocess.run(['msgfmt', '-o', tmp, po], capture_output=True, text=True)
        if r.returncode != 0:
            sys.exit(f'msgfmt {po}: {r.stderr[-1000:]}')
        entries, changed = rebrand_mo(read_mo_raw(open(tmp, 'rb').read()), load_csv())
        os.remove(tmp)
        open(out, 'wb').write(write_mo(entries))
        print(f'  {os.path.basename(po)}: {len(entries) - 1} texts, {changed} name the editor -> {out}')
    elif cmd == 'mo':
        open(argv[2], 'wb').write(mo_bytes(catalog(load_csv())))
    else:
        sys.exit(__doc__)


if __name__ == '__main__':
    main(sys.argv)
