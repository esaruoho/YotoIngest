# Draws the app icon in every size into the folder given. Used by app/build.sh and ship/build.sh.
import sys
from PIL import Image, ImageDraw
im = Image.new('RGBA', (1024, 1024), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
d.rounded_rectangle((100, 100, 924, 924), 185, fill='#2b1f63')
n = Image.open('art/icons/notes.png').resize((640, 640), Image.NEAREST); im.paste(n, (192, 192), n)
for s in (16, 32, 128, 256, 512):
    im.resize((s, s), Image.LANCZOS).save(f'{sys.argv[1]}/icon_{s}x{s}.png'); im.resize((2*s, 2*s), Image.LANCZOS).save(f'{sys.argv[1]}/icon_{s}x{s}@2x.png')
