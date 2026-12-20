#!/usr/bin/env python3
"""Z mobilních bloků @media (max-width:...) ve style.css vyrobí style-m.css s pravidly pro html.m.
Třída html.m se nastaví skriptem, když telefon zobrazuje „verzi pro počítač“ (široké okno, ale malá obrazovka)."""
import re, sys, os
root = os.path.join(os.path.dirname(__file__), '..', 'site')
css = open(os.path.join(root, 'style.css'), encoding='utf8').read()
out = ['/* generováno: scripts/gen-mobile-css.py – neupravovat ručně */']
i = 0
pat = re.compile(r'@media\s*\(max-width:\s*\d+px\)\s*\{')
while True:
    m = pat.search(css, i)
    if not m: break
    j = m.end(); depth = 1
    while depth and j < len(css):
        depth += {'{': 1, '}': -1}.get(css[j], 0); j += 1
    body = css[m.end():j-1]; i = j
    for rm in re.finditer(r'([^{}]+)\{([^{}]*)\}', body):
        sels = [s.strip() for s in rm.group(1).split(',') if s.strip()]
        out.append(','.join('html.m ' + s for s in sels) + '{' + rm.group(2).strip() + '}')
open(os.path.join(root, 'style-m.css'), 'w', encoding='utf8').write('\n'.join(out) + '\n')
print(len(out) - 1, 'pravidel')
