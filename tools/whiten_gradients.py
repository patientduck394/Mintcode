#!/usr/bin/env python3
"""Mintcode and Beta ship their own copy of Keydown.js. In that copy, every gradient that fades to black
ends in white instead (fading to black looks mediocre in dark mode).

Usage: python3 tools/whiten_gradients.py <master Keydown.js> <out Keydown.js> [<out2> ...]

What counts as "black": #000, #000000, black, rgba(0,0,0,a) and any other color so dark it reads as black.
Every see-through gradient stop (transparent, rgba(...,0)) becomes white too, except hard-edged
px/em stops that draw dots and stripes.
Mask gradients are left alone (a mask only looks at transparency). A solid fade that starts dark too is a dark
panel made for light text, so it is left alone. If a style's solid background now ends in white and it has light
text, that text turns dark ink so it stays readable."""
import re, sys

def lum(r, g, b):
    f = lambda v: (v / 255) ** 2.2
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)

def parse(c):
    c = c.strip()
    m = re.match(r'#([0-9a-fA-F]{3,8})$', c)
    if m:
        h = m.group(1)
        if len(h) in (3, 4): h = ''.join(x * 2 for x in h)
        a = int(h[6:8], 16) / 255 if len(h) == 8 else 1
        return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16), a
    m = re.match(r'rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:[ ,/]+([\d.%]+))?\s*\)$', c)
    if m:
        a = m.group(4)
        a = 1 if a is None else (float(a[:-1]) / 100 if a.endswith('%') else float(a))
        return float(m.group(1)), float(m.group(2)), float(m.group(3)), a
    if c.lower() == 'black': return 0, 0, 0, 1
    return None

def gradients(s):
    for m in re.finditer(r'(?:repeating-)?(?:linear|radial|conic)-gradient\(', s):
        i, d = m.end(), 1
        while i < len(s) and d:
            d += (s[i] == '(') - (s[i] == ')')
            i += 1
        yield m.start(), i

def split_top(body):
    parts, d, cur = [], 0, ''
    for c in body:
        d += (c == '(') - (c == ')')
        if c == ',' and d == 0:
            parts.append(cur); cur = ''
        else: cur += c
    parts.append(cur)
    return parts

COLOR = r'(#[0-9a-fA-F]{3,8}|rgba?\([^)]*\)|black)'

def white_for(c):
    p = parse(c)
    if c.startswith('#'):
        h = c[1:]
        return '#ffffff' + (h[-2:] if len(h) == 8 else '') if len(h) in (6, 8) else ('#fff' + (h[-1] if len(h) == 4 else ''))
    if c.startswith('rgb'):
        return 'rgba(255, 255, 255, %s)' % (('%g' % p[3]) if p[3] != 1 else '1')
    return '#ffffff'

def process(s):
    edits = []          # (start, end, replacement) for gradient end colors
    rules = {}          # rule start -> rule end, for the ones we touched
    for a, b in gradients(s):
        decl = max(s.rfind(';', 0, a), s.rfind('{', 0, a))
        if 'mask' in s[decl:a]: continue
        body = s[a:b][s[a:b].index('(') + 1:-1]
        parts = split_top(body)
        last = parts[-1]
        m = re.match(r'(\s*)' + COLOR + r'(\s*[\d.]*%?\s*)$', last)
        if not m: continue
        c = m.group(2)
        p = parse(c)
        if not p or p[3] <= 0.05 or lum(*p[:3]) >= 0.003: continue
        opaque = p[3] > 0.5
        if opaque:
            # a real background fade: if it starts dark too, it is a dark panel built for light text, so leave it alone
            first = next((parse(x.strip().split(' ')[0]) if parse(x.strip().split(' ')[0]) else None for x in parts[:-1] if re.match(r'\s*' + COLOR, x)), None)
            if first is None or lum(*first[:3]) <= 0.15: continue
        start = a + s[a:b].index('(') + 1 + len(body) - len(last) + len(m.group(1))
        edits.append((start, start + len(c), white_for(c)))
        r0 = s.rfind('{', 0, a); r1 = s.find('}', b)
        if opaque and r0 >= 0 and r1 >= 0: rules[r0] = r1
    # light text in the same style would vanish on white: make it dark ink
    for r0, r1 in list(rules.items()):
        block = s[r0:r1]
        for m in re.finditer(r'(?<![-\w])color:\s*(#[0-9a-fA-F]{3,6}|rgba?\([^)]*\))', block):
            p = parse(m.group(1))
            if p and lum(*p[:3]) > 0.35:
                edits.append((r0 + m.start(1), r0 + m.end(1), '#0f172a'))
    edits.sort()
    out, pos, n = [], 0, 0
    for st, en, rep in edits:
        if st < pos: continue
        out.append(s[pos:st]); out.append(rep); pos = en; n += 1
    out.append(s[pos:])
    return ''.join(out), len(rules), n



def end_of_color(t):
    """length of the color at the start of t (a color name, #hex, or a function with nested brackets)"""
    m = re.match(r'(#[0-9a-fA-F]{3,8}|[a-zA-Z]+)', t)
    if not m: return 0
    i = m.end()
    if i < len(t) and t[i] == '(':
        d = 0
        while i < len(t):
            d += (t[i] == '(') - (t[i] == ')')
            i += 1
            if d == 0: break
    return i

# ---- every see-through stop in a gradient becomes white (see-through reads as black on a dark page)
UNIT = re.compile(r'\d(?:px|em|rem|vw|vh|ch|pt)\b')
CLEAR = [
    re.compile(r'\btransparent\b'),
    re.compile(r'rgba?\(\s*[\d.]+[ ,]+[\d.]+[ ,]+[\d.]+[ ,/]+0(?:\.0+)?%?\s*\)'),
    re.compile(r'#(?:[0-9a-fA-F]{3}0|[0-9a-fA-F]{6}00)(?![0-9a-fA-F])'),
]

def process_transparent(s):
    edits = []
    for a, b in gradients(s):
        decl = max(s.rfind(';', 0, a), s.rfind('{', 0, a))
        if 'mask' in s[decl:a]: continue          # a mask only looks at transparency, so it must keep it
        g = s[a:b]
        open_i = g.index('(') + 1
        body = g[open_i:-1]
        off = a + open_i
        pos = 0
        # a glint that goes from white to see-through is already white: leave it
        solid = [parse(x.strip()[:end_of_color(x.strip())]) for x in split_top(body)[1:] if re.match(r'\s*' + COLOR, x) and not any(rx.fullmatch(x.strip().split(' ')[0]) for rx in CLEAR)]
        solid = [c for c in solid if c]
        if solid and all(c[0] >= 240 and c[1] >= 240 and c[2] >= 240 for c in solid): continue
        for part in split_top(body):
            # hard-edged stops measured in px/em/... draw dots, stripes and hatches: leave those shapes alone
            if not UNIT.search(part):
                for rx in CLEAR:
                    for m in rx.finditer(part):
                        edits.append((off + pos + m.start(), off + pos + m.end(), '#ffffff'))
            pos += len(part) + 1
    out, last, n = [], 0, 0
    for st, en, rep in sorted(edits):
        if st < last: continue
        out.append(s[last:st]); out.append(rep); last = en; n += 1
    out.append(s[last:])
    return ''.join(out), n

if __name__ == '__main__':
    src, outs = sys.argv[1], sys.argv[2:]
    text, rules, n = process(open(src, encoding='utf-8').read())
    text, fam = process_transparent(text)
    for o in outs:
        open(o, 'w', encoding='utf-8').write(text)
    print('black-fade edits:', n, '| see-through-to-white edits:', fam)
