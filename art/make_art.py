# REPORT-CARD >> features/yoto-sync.feature
"""Draws the song icons (16x16), the cover (638x1011, Yoto's size), the printable labels (A4) and a preview.
Run: python3 art/make_art.py   Then: ./yoto art"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
HERE = Path(__file__).parent
P = {'w': '#f4f4f4', 'b': '#8a4b1f', 'c': '#d08a45', 'g': '#9aa7b5', 'r': '#e02b35', 'd': '#9c1622', 'p': '#ff8fa3',
     'y': '#ffd02e', 'o': '#e08a00', 'k': '#3a3a4a', 's': '#4cc3ff', 'm': '#ff5fc4', 'n': '#7ee05a', 'e': '#2473d6'}  # no pure black: it does not show
GRID = {
 'sauna': '''
................
...w....w....w..
....w....w....w.
...w....w....w..
....w....w....w.
................
.bb..........bb.
.bbbbbbbbbbbbbb.
..bccbccbccbcb..
..bccbccbccbcb..
..gggggggggggg..
..bccbccbccbcb..
..bccbccbccbcb..
..gggggggggggg..
..bccbccbccbcb..
...bbbbbbbbbb...''',
 'notes': '''
................
......mmmmmmmmm.
......mmmmmmmmm.
......m.......m.
.y....m.......m.
yyy...m.......m.
.y....m.......m.
......m.......m.
......m.......m.
...mmmm....mmmm.
..mmmmm...mmmmm.
..mmmmm...mmmmm.
...mmm.....mmm..
.s...........n..
sss.........nnn.
.s...........n..''',
 'guitar': '''
.............gg.
............gkkg
............kkg.
...........bkk..
..........bb....
.........bb.....
...ooo..bb......
..occcobb.......
..occccbo.......
..ooccbkcoo.....
.occcckkkcco....
occcwckkccco....
occccwcccco.....
occcccwccco.....
.occccccco......
..ooooooo.......''',
 'coffee': '''
................
....w..w..w.....
.....w..w..w....
....w..w..w.....
................
.ccccccccccc....
.wbbbbbbbbbwww..
.wwwwwwwwwww.ww.
.wwwrwwwrwww..w.
.wwrrrwrrrww..w.
.wwwrwwwrwww.ww.
.wwwwwwwwwwwww..
..wwwwwwwww.....
...wwwwwww......
gggggggggggggg..
.gggggggggggg...''',
 'totoro': '''
...g......g.....
..ggg....ggg....
..ggg....ggg....
..gggggggggg....
.gggggggggggg...
.gwwggggggwwg...
.gwkgggkggkwg...
gggggggkgggggg..
gkkggwwwwggkkg..
gggwwwwwwwwggg..
ggwwgwwggwwggg..
ggwwwwwwwwwwgg..
ggwwwwwwwwwwgg..
gggwwwwwwwwggg..
.gggwwwwwwggg...
..ggg....ggg....''',
 'sea': '''
..........yyy...
.........yyyyy..
......w..yyyyy..
.....ww..yyyyy..
....www...yyy...
...wwww.........
..wwwww.........
......b.........
.rrrrrrrrrrr....
..rrrrrrrrr.....
sswwsssswwssssww
ssssssssssssssss
swwssswwssssswws
ssssssssssssssss
ssswwsssswwsssss
ssssssssssssssss''',
 'snowflake': '''
.......ss.......
.....s.ss.s.....
......ssss......
..ss...ss...ss..
..sss..ss..sss..
...sss.ss.sss...
.s...ssssss...s.
ssssssswwsssssss
ssssssswwsssssss
.s...ssssss...s.
...sss.ss.sss...
..sss..ss..sss..
..ss...ss...ss..
......ssss......
.....s.ss.s.....
.......ss.......''',
 'snowman': '''
.....rrrrrr.....
.....rrrrrr.....
...rrrrrrrrrr...
.....wwwwww.....
....wkwwwkww....
....wwwoooo.....
....wkwwwkww....
.....wkkkww.....
...nnnnnnnnnn...
b...wwwwwnnw...b
.b.wwwwkwnnww.b.
..bwwwwwwnnwwb..
..wwwwwkwwwwww..
..wwwwwwwwwwww..
..wwwwwkwwwwww..
...wwwwwwwwww...''',
 'aurora': '''
.n.....m........
.nn...mm....s..w
.nnn.mmm...ss...
.nnnnmmmm.sss...
.nnnnnmmmmsss.n.
..nnnnnmmmssssn.
w..nnnn.mmssssn.
...nnnn..msssnn.
....nnn...sssnn.
.....nn....ssn..
......n.w...sn..
.......g........
..w...ggg....g..
.....gwwwg..ggg.
..gggwwwwwggwwwg
wwwwwwwwwwwwwwww''',
 'blueball': '''
.....ssssss.....
...ssssssssse...
..ssssssssssse..
.ssswwsssssssee.
.sswwwwssssssse.
ssswwwwsssssssee
sssswwssssssssee
ssssssssssssssee
ssssssssssssssee
ssssssssssssseee
ssssssssssssseee
.ssssssssssseee.
.essssssssseeee.
..eessssseeeee..
...eeeeeeeeee...
.....eeeeee.....''',
 'bus': '''
................
................
..yyyyyyyyyyyy..
.yyyyyyyyyyyyyy.
.ysssysssysssyy.
.ysssysssysssys.
.ysssysssysssyss
.yyyyyyyyyyyyyyy
.yyyyyyyyyyyyyyy
.rrrrrrrrrrrrrrr
.yyyyyyyyyyyyyyw
.yykkkyyyykkkyyy
.okkgkkookkgkkoo
...kkk....kkk...
................
gggggggggggggggg''',
 'jump': '''
......bbbb......
.c...bbbbbb...c.
.cc..bccccb..cc.
..cc.ckcckc.cc..
...cc.cccc.cc...
....crrrrrrc....
.....rrrrrr.....
.....rrrrrr.....
.....rrrrrr.....
.....ssssss.....
....sss..sss....
...ccc....ccc...
..ccc......ccc..
.www........www.
................
...gggggggggg...''',
 'ball': '''
.....rrrrrr.....
...rrrrrrrrrr...
..rrpprrrrrrrr..
.rrpprrrrrrrrrr.
.rrprrrrrrrrrrr.
rrrrrrkkkkrrrrrr
rrrrrkkwwkkrrrrr
kkkkkkwwwwkkkkkk
kkkkkkwwwwkkkkkk
wwwwwkkwwkkwwwww
wwwwwwkkkkwwwwww
.wwwwwwwwwwwwww.
.wwwwwwwwwwwwgw.
..wwwwwwwwwwgw..
...wwwwwwwwww...
.....wwwwww.....''',
 'heart': '''
................
..rrrr....rrrr..
.rrrrrr..rrrrrr.
rrpprrrrrrrrrrrr
rpprrrrrrrrrrrrr
rprrrrrrrrrrrrrr
rrrrrrrrrrrrrrrr
rrrrrrrrrrrrrrrd
.rrrrrrrrrrrrrd.
..rrrrrrrrrrrd..
...rrrrrrrrrd...
....rrrrrrrd....
.....rrrrrd.....
......rrrd......
.......rd.......
................''',
 'stage': '''
yyyyyyyyyyyyyyyy
rdrrdrrdrrdrrdrr
rdrrdrrdrrdrrdrr
rdrrd......drrdr
rdrr...yy...rrdr
rdr....yy....rdr
rdr.yyyyyyyy.rdr
rdr..yyyyyy..rdr
rdr...yyyy...rdr
rdr..yyyyyy..rdr
rdr..yy..yy..rdr
yyy..........yyy
rdrr........rrdr
rdrr........rrdr
cccccccccccccccc
bbbbbbbbbbbbbbbb''',
 'smile': '''
.....yyyyyy.....
...yyyyyyyyyy...
..yyyyyyyyyyyy..
.yyyyyyyyyyyyyy.
.yyykkyyyykkyyy.
yyyykkyyyykkyyyy
yyyykkyyyykkyyyy
yyyyyyyyyyyyyyyy
yppyyyyyyyyyyppy
yyykyyyyyyyykyyy
yyykkyyyyyykkyyy
.yyykkkkkkkkyyo.
.yyyykrrrrkyyyo.
..yyyykkkkyyyo..
...yyyyyyyyoo...
.....oooooo.....''',
 'fish': '''
.............s..
............s.s.
.....mm......s..
....mmmm........
m..nnnnnnnn.....
mm.nynnynnnnn...
mmnnynnynnnkkn..
.mnnynnynnnkwnn.
.mnnynnynnnnnnn.
mmnnynnynnnnnr..
mm.nynnynnnnn...
m..nnnnnnnn.....
.....mmm........
......m.........
ss..sss..sss..ss
eesseeesseeessee''',
}
def icon(name):
    rows = GRID[name].split()
    assert len(rows) == 16 and all(len(r) == 16 for r in rows), (name, [len(r) for r in rows])
    im = Image.new('RGBA', (16, 16), (0, 0, 0, 0))
    for y, r in enumerate(rows):
        for x, ch in enumerate(r):
            if ch != '.': im.putpixel((x, y), tuple(int(P[ch][i:i + 2], 16) for i in (1, 3, 5)) + (255,))
    return im
def font(size, path='/System/Library/Fonts/Supplemental/Arial Rounded Bold.ttf'): return ImageFont.truetype(path, size)
def big(im, k): return im.resize((16 * k, 16 * k), Image.NEAREST)

ORDER = ['sauna', 'guitar', 'ball', 'heart', 'stage', 'smile']
(HERE / 'icons').mkdir(exist_ok=True)
icons = {n: icon(n) for n in GRID}
for n, im in icons.items(): im.save(HERE / 'icons' / f'{n}.png')

W, H = 638, 1011
cover = Image.new('RGB', (W, H)); d = ImageDraw.Draw(cover)
for y in range(H): d.line([(0, y), (W, y)], fill=(24 + 40 * y // H, 26 + 10 * y // H, 74 + 50 * y // H))
d.text((W / 2, 165), 'Tomas', font=font(178), fill='#ffd02e', anchor='mm')
for i, n in enumerate(ORDER):
    x, y = 55 + (i % 2) * 280, 290 + (i // 2) * 232
    d.rounded_rectangle((x, y, x + 248, y + 208), 34, fill='#14162e')
    im = big(icons[n], 11); cover.paste(im, (x + 36, y + 16), im)
cover.save(HERE / 'cover.png')

DPI = 300; mm = lambda v: round(v * DPI / 25.4)
LW, LH = 50, 79.2  # a card is 54 x 85.6 mm; same shape, 2 to 3 mm margin
page = Image.new('RGB', (mm(210), mm(297)), 'white'); d = ImageDraw.Draw(page)
lab = cover.resize((mm(LW), mm(LH)), Image.LANCZOS)
mask = Image.new('L', lab.size, 0); ImageDraw.Draw(mask).rounded_rectangle((0, 0, lab.width - 1, lab.height - 1), mm(3), fill=255)
for i in range(2):
    x, y = mm(45 + i * 70), mm(40); page.paste(lab, (x, y), mask)
    d.rounded_rectangle((x - 2, y - 2, x + lab.width + 1, y + lab.height + 1), mm(3), outline='#999999', width=2)
d.text((mm(105), mm(130)), 'Print at 100% (actual size), cut along the line. The second one is a spare.', font=font(38), fill='#555555', anchor='mm')
d.line([(mm(80), mm(140)), (mm(130), mm(140))], fill='#555555', width=4)
d.text((mm(105), mm(145)), 'This line should measure 50 mm', font=font(34), fill='#555555', anchor='mm')
page.save(HERE / 'labels.pdf', resolution=DPI)

F2 = '/System/Library/Fonts/Supplemental/Arial Bold.ttf'
pv = Image.new('RGB', (1500, 60 + 330 * ((len(GRID) + 2) // 3)), '#121216'); d = ImageDraw.Draw(pv)
for i, n in enumerate(GRID):
    x, y = 50 + (i % 3) * 300, 30 + (i // 3) * 330
    d.rounded_rectangle((x, y, x + 260, y + 260), 24, fill='#000000')
    im = big(icons[n], 14); pv.paste(im, (x + 18, y + 18), im)
    d.text((x + 130, y + 285), n, font=font(24, F2), fill='#eeeeee', anchor='mm')
pv.paste(cover.resize((480, 761), Image.LANCZOS), (970, 70))
pv.save(HERE / 'preview.png')
