# REPORT-CARD >> features/shippable-app.feature
# private.py <list of words> <folder>: names every file that holds one of the words, in any case and either way of writing ä. Exit 1 if any.
import os, sys, unicodedata as u
words = {u.normalize(n, c).encode().lower() for w in open(sys.argv[1], encoding='utf-8').read().splitlines() if w.strip()
         for n in ('NFC', 'NFD') for c in (w, w.lower(), w.upper())}
if not words: sys.exit('no words to look for')
bad = False
for d, _, names in os.walk(sys.argv[2]):
    for n in names:
        f = os.path.join(d, n)
        if os.path.islink(f): continue
        data = open(f, 'rb').read().lower() + b'\0' + u.normalize('NFC', n).encode().lower()
        hit = [w for w in words if w in data]
        if hit: bad = True; print(f, len(hit))
sys.exit(bad)
