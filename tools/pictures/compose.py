"""SuperSearch store pictures (hero + previews), 1920 x 2560, 16 greys, in the same style as the other
plugins' pictures. Reads the rendered screens (build.sh) and writes the pictures.

   uv run -q --with pillow==11.3.0 python -I compose.py SCREENDIR OUTDIR
"""
import os
import sys

from PIL import Image, ImageDraw, ImageFilter, ImageFont

W, H = 1920, 2560
FONTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'fonts')
BOLD, SEMI = os.path.join(FONTS, 'Jost-Bold.ttf'), os.path.join(FONTS, 'Jost-SemiBold.ttf')
F = lambda p, n: ImageFont.truetype(p, n)


def spaced(d, s, path, size, spacing, cx, y, fill=0, max_w=W - 160):
    f = F(path, size)
    ws = [f.getlength(c) for c in s]
    total = sum(ws) + spacing * (len(s) - 1)
    if total > max_w:
        k = max_w / total
        size, spacing = round(size * k), spacing * k
        f = F(path, size)
        ws = [f.getlength(c) for c in s]
        total = sum(ws) + spacing * (len(s) - 1)
    x = cx - total / 2
    for c, w in zip(s, ws):
        d.text((x, y), c, font=f, fill=fill, anchor='ls')
        x += w + spacing


def centred(d, s, path, size, cx, y, fill=0):
    d.text((cx, y), s, font=F(path, size), fill=fill, anchor='ms')


def place(canvas, shot, w, cx, cy, angle=0, crop=None):
    """A screen as a framed page with a soft shadow, optionally cropped and turned."""
    pg = shot.crop(crop) if crop else shot
    h = round(w * pg.height / pg.width)
    c = pg.convert('L').resize((w, h), Image.LANCZOS)
    fr = Image.new('LA', (w + 8, h + 8), (0, 255))
    fr.paste(Image.merge('LA', (c, Image.new('L', c.size, 255))), (4, 4))
    if angle:
        fr = fr.rotate(angle, resample=Image.BICUBIC, expand=True)
    x, y = round(cx - fr.width / 2), round(cy - fr.height / 2)
    sh = Image.new('LA', fr.size, (0, 0))
    sh.paste((0, 110), mask=fr.split()[1])
    sh = sh.filter(ImageFilter.GaussianBlur(16))
    canvas.paste(sh, (x + 20, y + 24), sh)
    canvas.paste(fr, (x, y), fr)


def q16(img):
    return img.convert('L').point(lambda v: round(v / 17) * 17)


def footer(img, d, text):
    d.rectangle((0, H - 110, W, H), fill=0)
    size = 44
    while F(SEMI, size).getlength(text) > W - 140:
        size -= 1
    centred(d, text, SEMI, size, W / 2, H - 42, 255)


def blank():
    img = Image.new('LA', (W, H), (255, 255))
    return img, ImageDraw.Draw(img)


def hero(s):
    img, d = blank()
    spaced(d, 'SUPERSEARCH', BOLD, 160, 30, W / 2, 290)
    centred(d, 'Search your Supernote like a search engine', SEMI, 64, W / 2, 410)
    for i, (title, text) in enumerate([
        ('Words', ['Folders, file names, your handwriting,', 'text boxes, keywords and notes on PDFs']),
        ('Days', ['Everything you wrote on any day,', 'and why each page matched']),
    ]):
        y = 500 + i * 330
        d.rounded_rectangle((160, y, W - 160, y + 290), radius=34, outline=0, width=6, fill=255)
        d.text((230, y + 150), title, font=F(BOLD, 110), fill=0, anchor='ls')
        for k, line in enumerate(text):
            d.text((730, y + 115 + k * 66), line, font=F(SEMI, 52), fill=0, anchor='ls')
    place(img, s['day'], 640, W / 2 - 520, 1790, 6)
    place(img, s['pdf'], 640, W / 2 + 520, 1790, -6)
    place(img, s['words'], 720, W / 2, 1760)
    footer(img, d, 'One box  ·  Any day  ·  Handwriting on PDFs  ·  Opens at the right page  ·  Manta and Nomad')
    return q16(img)


def preview(shot, title, sub, foot):
    img, d = blank()
    spaced(d, title, BOLD, 120, 24, W / 2, 250)
    centred(d, sub, SEMI, 56, W / 2, 360)
    place(img, shot, 1360, W / 2, 1400, crop=(0, 0, 1920, 2420))
    footer(img, d, foot)
    return q16(img)


def main(src, out):
    os.makedirs(out, exist_ok=True)
    s = {n: Image.open(os.path.join(src, n + '.png')) for n in ['home', 'words', 'day', 'pdf', 'when']}
    pics = [
        ('1 hero', hero(s)),
        ('2 one box', preview(s['home'], 'ONE BOX', 'Words, a file name or a day', 'A dot on every day you wrote  ·  Recent searches')),
        ('3 words', preview(s['words'], 'WORDS', 'Folders first, then names, then what you wrote', 'Handwriting  ·  Text boxes  ·  Keywords  ·  Pictures  ·  SD card')),
        ('4 days', preview(s['day'], 'ANY DAY', 'Every page from that day, and why it matched', 'Dated on the page  ·  Written  ·  Changed  ·  Added  ·  Mentioned')),
        ('5 pdfs', preview(s['pdf'], 'PDFS AND BOOKS', 'Your handwriting on them is searched too', "Read once by the Supernote's own handwriting recognition")),
        ('6 when', preview(s['when'], 'WHEN AND STARS', 'Any time, and the pages you starred', 'Last week  ·  Last month  ·  Any dates  ·  Close matches  ·  Search in a folder')),
    ]
    for name, im in pics:
        im.save(os.path.join(out, f'SuperSearch {name}.png'), optimize=True)


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
