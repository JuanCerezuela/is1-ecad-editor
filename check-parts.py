#!/usr/bin/env python3
"""Parts of iS1 ECAD Editor that may only be built together (build-is1-ecad.sh, step rebrand).

    check-parts.py [scripts/is1-ecad]

pcbjam/0040 keeps the engine quiet about signal chains that it can't measure when the page asks for a check
without the worker, because the page names them itself (web/drc-boards.ts, used by web/agent-engine-tools.ts and
pcbjam/0046). An engine with 0040 beside a page without that would let such a chain pass without a word.
"""
import os
import sys

root = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__))


def text(*rel):
    try:
        with open(os.path.join(root, *rel), encoding='utf-8') as f:
            return f.read()
    except FileNotFoundError:
        return ''


def patches(target, word):
    folder = os.path.join(root, 'patches', target)
    return [n for n in sorted(os.listdir(folder)) if n.endswith('.patch') and word in text('patches', target, n)]


wrong = []
if patches('pcbjam', 'PAGE_REPORTS'):
    tools = text('web', 'agent-engine-tools.ts')
    if 'export function withUnchecked' not in text('web', 'drc-boards.ts'):
        wrong.append('web/drc-boards.ts (withUnchecked) is missing')
    if 'withUnchecked(' not in tools or 'withoutWorker(' not in tools:
        wrong.append("web/agent-engine-tools.ts doesn't name the chains that can't be measured (withUnchecked, withoutWorker)")
    if 'fetchOtherBoards' not in tools or not patches('pcbjam', 'export async function fetchOtherBoards('):
        wrong.append("the page doesn't fetch the other boards' saved state before a check (fetchOtherBoards: pcbjam/0046 as of 379f0a53)")
    if not patches('pcbjam', 'uncheckedChains('):
        wrong.append("no patch in patches/pcbjam lets the check's worker decline such boards (uncheckedChains, 0046)")
if wrong:
    sys.exit("check-parts.py: the engine leaves it to the page to report signal chains that can't be measured (pcbjam/0040), "
             'and this page does not:\n  ' + '\n  '.join(wrong))
