"""The classification of KiCad's UI strings that contain "KiCad" (brand_strings.py).

  python3 -m unittest discover -s scripts/is1-ecad/brand-strings -p 'test_*.py'

kicad-ui-msgids.json is the extraction from the patched KiCad tree (brand_strings.py extract); the
build checks it against the tree it builds (brand_strings.py check), so a new string stops the build.
"""
import json, os, re, sys, unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import brand_strings as B  # noqa: E402

MSGIDS = json.load(open(B.MSGIDS_PATH, encoding='utf-8'))
ROWS = B.load_csv()
BY_ID = {r['msgid']: r for r in ROWS}


class Classification(unittest.TestCase):
    def test_every_ui_msgid_with_kicad_is_classified(self):
        self.assertGreater(len(MSGIDS), 200)
        missing = [e['msgid'][:80] for e in MSGIDS if e['msgid'] not in BY_ID]
        self.assertEqual(missing, [])
        self.assertEqual(B.problems(ROWS, MSGIDS), [])

    def test_extraction_holds_every_msgid_with_kicad(self):
        for e in MSGIDS:
            self.assertRegex(e['msgid'] + e.get('msgid_plural', ''), re.compile('kicad', re.I))
            self.assertTrue(e['refs'], e['msgid'][:60])

    def test_rows_are_well_formed(self):
        for r in ROWS:
            self.assertIn(r['decision'], B.DECISIONS, r['msgid'][:60])
            self.assertTrue(r['reason'].strip(), r['msgid'][:60])
            if r['decision'] == 'product':
                self.assertTrue(r['replacement'] and r['replacement'] != 'TODO', r['msgid'][:60])
                self.assertNotEqual(r['replacement'], r['msgid'])
            else:
                self.assertEqual(r['replacement'], '', r['msgid'][:60])

    def test_the_csv_round_trips(self):
        tmp = os.path.join(os.environ.get('TMPDIR', '/tmp'), f'brand-{os.getpid()}.csv')
        try:
            B.save_csv(ROWS, tmp)
            self.assertEqual(open(tmp, encoding='utf-8').read(), open(B.CSV_PATH, encoding='utf-8').read())
            self.assertEqual(B.load_csv(tmp), ROWS)
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)

    def test_what_the_product_owner_named(self):
        cat = B.catalog(ROWS)
        self.assertEqual(cat['Getting Started with KiCad'], 'Getting Started')
        self.assertEqual(cat['KiCad PCB Editor'], 'iS1 ECAD Editor — PCB Editor')
        self.assertEqual(cat['KiCad Schematic Editor'], 'iS1 ECAD Editor — Schematic Editor')
        self.assertIn('older version of KiCad', cat['This file was created by an older version of KiCad. It will be converted to the new format when saved.'])
        self.assertNotIn('created by', cat['This file was created by an older version of KiCad. It will be converted to the new format when saved.'])
        for m, rep in cat.items():
            self.assertEqual(B.kicad_left(rep), [], rep[:80])

    def test_formats_credits_and_libraries_keep_kicad(self):
        for m in ('KiCad printed circuit board files', 'All KiCad schematic files', 'Export netlist in KiCad format',
                  'Import Non-KiCad Schematic...', 'Keep KiCad layer names', 'KiCad Font'):
            self.assertEqual(BY_ID[m]['decision'], 'format', m)
        self.assertEqual(BY_ID['KiCad credits']['decision'], 'credit')
        self.assertEqual(BY_ID['KiCad Default Libraries']['decision'], 'library')
        self.assertEqual(BY_ID['Start with the built-in KiCad libraries']['decision'], 'library')

    def test_allowed_phrases(self):
        self.assertEqual(B.kicad_left('Open KiCad files, KiCad 10 format, based on KiCad 10.0.5'), [])
        self.assertEqual(B.kicad_left('Import Non-KiCad Board File...'), [])
        self.assertEqual(len(B.kicad_left('Getting Started with KiCad')), 1)
        self.assertEqual(len(B.kicad_left('KiCad PCB Editor')), 1)
        self.assertEqual(len(B.kicad_left('KiCad found auto-saved changes')), 1)


class Rules(unittest.TestCase):
    def rule(self, msgid, ref='common/x.cpp'):
        return B.rule({'msgid': msgid, 'refs': [ref]})[0]

    def test_new_strings_get_a_first_decision(self):
        self.assertEqual(self.rule('KiCad gizmo files'), 'format')
        self.assertEqual(self.rule('Save as current KiCad format'), 'format')
        self.assertEqual(self.rule('No KiCad equivalent', 'pcbnew/pcb_io/x/y.cpp'), 'format')
        self.assertEqual(self.rule('Upgrade the thing', 'kicad/cli/command_x.cpp'), 'not-ui')
        self.assertEqual(self.rule('Donate to KiCad'), 'credit')
        d, rep, _ = B.rule({'msgid': 'KiCad crashed while saving KiCad files to disk', 'refs': ['common/x.cpp']})
        self.assertEqual(d, 'product')
        self.assertEqual(rep, 'iS1 ECAD Editor crashed while saving KiCad files to disk')


class Catalog(unittest.TestCase):
    def test_mo_reads_back(self):
        cat = B.catalog(ROWS)
        mo = B.mo_bytes(cat)
        back = B.read_mo(mo)
        self.assertIn('Content-Type: text/plain; charset=UTF-8', back[''])
        self.assertEqual({k: v for k, v in back.items() if k}, cat)
        self.assertEqual(B.check_catalog(cat), [])

    def test_header_is_a_c_array_of_the_mo(self):
        mo = B.mo_bytes(B.catalog(ROWS))
        h = B.c_header(mo)
        self.assertIn(f'IS1_BRAND_CATALOG[{len(mo)}]', h)
        data = bytes(int(x, 16) for x in re.findall(r'0x([0-9a-f]{2})', h.split('= {', 1)[1]))
        self.assertEqual(data, mo)

    def test_a_catalog_naming_kicad_is_refused(self):
        self.assertTrue(B.check_catalog({'About KiCad': 'About KiCad Pro'}))


class Translations(unittest.TestCase):
    """KiCad's translations for Set Language (brand_strings.py localize)."""

    def test_a_mo_reads_back_exactly_plurals_and_header_included(self):
        entries = {'': 'Content-Type: text/plain; charset=UTF-8\n', 'Help': 'Hilfe', '%d file\0%d files': '%d Datei\0%d Dateien'}
        self.assertEqual(B.read_mo_raw(B.write_mo(entries)), entries)

    def test_the_program_names_itself_as_in_english(self):
        product = next(r for r in ROWS if r['decision'] == 'product' and 'KiCad' not in r['replacement'])
        kept_api = next(r for r in ROWS if r['decision'] == 'product' and 'KiCad' in r['replacement'])
        fmt = next(r for r in ROWS if r['decision'] == 'format')
        entries = {product['msgid']: 'Übersetzt: KiCad', kept_api['msgid']: 'die KiCad API', fmt['msgid']: 'KiCad-Dateien', 'Help': 'Hilfe'}
        out, changed = B.rebrand_mo(entries, ROWS)
        self.assertEqual(changed, 1)
        self.assertEqual(out[product['msgid']], 'Übersetzt: iS1 ECAD Editor')
        self.assertEqual(out[kept_api['msgid']], 'die KiCad API', 'an allowed phrase in English stays')
        self.assertEqual(out[fmt['msgid']], 'KiCad-Dateien', 'the format stays KiCad')
        self.assertEqual(out['Help'], 'Hilfe')


if __name__ == '__main__':
    unittest.main()
