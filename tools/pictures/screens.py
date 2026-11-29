"""SuperSearch screens for the store pictures, drawn as HTML with the plugin's own sizes (1 CSS px = 1
layout unit; the Manta is 960 x 1280 units at 2x = 1920 x 2560) and filled with made-up notebooks, so
no one's real files appear. Rendered to PNG by build.sh with headless Chromium.

   python3 -I screens.py OUTDIR      -> OUTDIR/<name>.html
"""
import html
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
FONTS = 'file://' + os.path.join(HERE, 'fonts')

CSS = f"""
@font-face {{ font-family: Rob; src: url('{FONTS}/Roboto-Regular.ttf'); }}
@font-face {{ font-family: Sym; src: url('{FONTS}/NotoSansSymbols-Regular-Subsetted.ttf'); }}
* {{ box-sizing: border-box; margin: 0; padding: 0; }}
body {{ width: 960px; height: 1280px; overflow: hidden; background: #fff; color: #000; font-family: Rob, Sym, sans-serif; }}
.header {{ display: flex; align-items: center; padding: 16px 22px 12px; border-bottom: 1.5px solid #c8c8c8; min-height: 86px; }}
.title {{ flex: 1; font-size: 30px; font-weight: 700; }}
.body {{ padding: 22px; }}
.row {{ display: flex; flex-wrap: wrap; margin-top: 8px; align-items: center; }}
.btn {{ min-height: 58px; min-width: 58px; padding: 0 20px; display: inline-flex; align-items: center; justify-content: center; border: 2px solid #000; border-radius: 12px; font-size: 21px; font-weight: 600; margin: 0 10px 10px 0; background: #fff; }}
.btn.f {{ background: #000; color: #fff; }}
.btn.s {{ min-height: 48px; min-width: 48px; padding: 0 14px; font-size: 19px; margin-bottom: 0; }}
.input {{ flex: 1; min-height: 64px; border: 2px solid #000; border-radius: 12px; padding: 0 16px; font-size: 23px; display: flex; align-items: center; margin: 0 10px 10px 0; }}
.ph {{ color: #777; }}
.dd {{ min-height: 54px; border: 2px solid #000; border-radius: 12px; display: inline-flex; align-items: center; padding: 0 16px; margin: 0 14px 10px 0; }}
.dd .l {{ font-size: 19px; color: #555; margin-right: 12px; }}
.dd .v {{ font-size: 20px; font-weight: 700; }}
.tick {{ display: inline-flex; align-items: center; min-height: 54px; margin: 0 22px 10px 0; font-size: 20px; }}
.box {{ width: 32px; height: 32px; border: 2px solid #000; border-radius: 6px; margin-right: 10px; display: inline-flex; align-items: center; justify-content: center; color: #fff; font-size: 20px; font-weight: 700; }}
.box.on {{ background: #000; }}
.chip {{ border: 1.5px solid #888; border-radius: 24px; padding: 8px 16px; margin: 0 10px 10px 0; font-size: 18px; }}
.chip.on {{ background: #000; border-color: #000; color: #fff; font-weight: 600; }}
.p {{ font-size: 19px; color: #555; line-height: 28px; margin: 4px 0 10px; }}
.small {{ font-size: 17px; color: #555; line-height: 25px; margin-bottom: 8px; }}
.lbl {{ display: flex; justify-content: space-between; margin: 20px 0 6px; font-size: 16px; letter-spacing: 2px; color: #555; font-weight: 600; }}
.h2 {{ font-size: 26px; font-weight: 700; margin: 22px 0 8px; }}
.day {{ flex: 1; text-align: center; font-size: 26px; font-weight: 700; margin-right: 10px; }}
.nrow {{ display: flex; align-items: center; padding: 10px 0; border-bottom: 1px solid #ddd; }}
.ic {{ width: 44px; text-align: center; font-size: 24px; margin-right: 10px; }}
.thumb {{ width: 44px; height: 58px; border: 1px solid #bbb; margin-right: 10px; background: repeating-linear-gradient(0deg, #fff 0 9px, #ccc 9px 10px); }}
.nm {{ font-size: 21px; font-weight: 500; }}
.nm.b {{ font-weight: 700; }}
.np {{ font-size: 16px; color: #555; margin-top: 2px; }}
.card {{ border: 2px solid #000; border-radius: 14px; padding: 16px; margin-bottom: 14px; }}
.cn {{ font-size: 23px; font-weight: 700; }}
.cf {{ font-size: 16px; color: #555; margin-bottom: 6px; }}
.pg {{ border-top: 1px solid #bbb; padding: 12px 0; }}
.pg .top {{ display: flex; flex-wrap: wrap; align-items: center; }}
.pno {{ font-size: 20px; font-weight: 700; margin-right: 12px; }}
.why {{ font-size: 16px; border: 1.5px solid #888; border-radius: 14px; padding: 3px 10px; margin: 4px 8px 0 0; }}
.why.k {{ border-color: #000; font-weight: 700; }}
.snip {{ font-size: 18px; color: #555; line-height: 26px; margin-top: 6px; }}
.snip b {{ color: #000; font-weight: 700; text-decoration: underline; }}
.more {{ font-size: 19px; font-weight: 600; text-decoration: underline; }}
.menu {{ border: 2px solid #000; border-radius: 12px; margin-bottom: 12px; max-width: 460px; }}
.mr {{ padding: 12px 18px; border-bottom: 1px solid #ccc; font-size: 21px; }}
.mr:last-child {{ border-bottom: 0; }}
.mr .small {{ margin: 2px 0 0; }}
.cal {{ border: 2px solid #000; border-radius: 14px; padding: 14px; margin: 6px 0 10px; }}
.calh {{ display: flex; align-items: center; justify-content: space-between; margin-bottom: 8px; }}
.calt {{ font-size: 24px; font-weight: 700; }}
.cg {{ display: grid; grid-template-columns: repeat(7, 1fr); }}
.dow {{ text-align: center; font-size: 16px; font-weight: 600; color: #555; margin-bottom: 4px; }}
.cell {{ height: 58px; margin: 2px; border-radius: 10px; display: flex; flex-direction: column; align-items: center; justify-content: center; font-size: 21px; }}
.cell i {{ width: 7px; height: 7px; border-radius: 4px; margin-top: 3px; background: transparent; }}
.cell.w i {{ background: #000; }}
.cell.t {{ box-shadow: inset 0 0 0 2px #000; }}
"""

e = html.escape


def snip(s):
    """'Feed the _sourdough_ starter' -> underlined words."""
    parts = s.split('_')
    return ''.join(f'<b>{e(p)}</b>' if i % 2 else e(p) for i, p in enumerate(parts))


def header():
    return '<div class="header"><div class="title">SuperSearch</div><span class="btn">Settings</span><span class="btn">Close</span></div>'


def search_row(q):
    box = f'<span>{e(q)}</span>' if q else '<span class="ph">Words, a file name, or a day</span>'
    clear = '<span class="btn">✕</span>' if q else ''
    return f'<div class="row" style="flex-wrap:nowrap">{f"<div class=input>{box}</div>"}{clear}<span class="btn f">Search</span></div>'


def controls(when='All time', close=False, starred=False):
    t = lambda on, l: f'<span class="tick"><span class="box{" on" if on else ""}">{"✓" if on else ""}</span>{l}</span>'
    return (f'<div class="row"><span class="dd"><span class="l">When</span><span class="v">{e(when)} ▾</span></span>'
            f'<span class="dd"><span class="l">Order</span><span class="v">Best match ⇅</span></span>{t(close, "Close matches")}{t(starred, "⛤ Starred pages")}</div>')


def chips(counts, on='Everything'):
    names = ['Folders', 'Notes', 'PDFs and books', 'Pictures and other', 'Pages']
    out = [f'<span class="chip{" on" if on == "Everything" else ""}">Everything</span>']
    out += [f'<span class="chip{" on" if on == n else ""}">{n} · {c}</span>' for n, c in zip(names, counts)]
    return '<div class="row" style="margin-top:12px">' + ''.join(out) + '</div>'


def label(left, right=''):
    return f'<div class="lbl"><span>{e(left.upper())}</span><span>{e(right)}</span></div>'


def name_row(glyph, name, folder, bold=False, scope=False, thumb=False):
    ic = '<span class="thumb"></span>' if thumb else f'<span class="ic">{glyph}</span>'
    sc = '<span class="btn s">Search in here</span>' if scope else ''
    return f'<div class="nrow">{ic}<div style="flex:1"><div class="nm{" b" if bold else ""}">{e(name)}</div><div class="np">{e(folder)}</div></div>{sc}</div>'


def card(name, folder, pages, more=0):
    rows = ''
    for p, whys, s in pages:
        w = ''.join(f'<span class="why{" k" if k else ""}">{e(t)}</span>' for t, k in whys)
        rows += f'<div class="pg"><div class="top"><span class="pno">Page {p}</span>{w}</div>' + (f'<div class="snip">{snip(s)}</div>' if s else '') + '</div>'
    if more:
        rows += f'<div class="pg"><span class="more">{more} more pages</span></div>'
    return f'<div class="card"><div class="cn">{e(name)}</div><div class="cf">{e(folder)}</div>{rows}</div>'


def calendar(dots, today=29):
    cells = ''.join(f'<div class="dow">{d}</div>' for d in 'MTWTFSS')
    cells += '<div class="cell"></div>' * 6  # 1 November 2026 is a Sunday
    for d in range(1, 31):
        cells += f'<div class="cell{" w" if d in dots else ""}{" t" if d == today else ""}">{d}<i></i></div>'
    return ('<div class="cal"><div class="calh"><span class="btn s">‹</span><span class="calt">November 2026</span><span class="btn s">›</span></div>'
            f'<div class="cg">{cells}</div></div>')


def page(body):
    return f'<!doctype html><html><head><meta charset="utf-8"><style>{CSS}</style></head><body>{header()}<div class="body">{body}</div></body></html>'


def home():
    return page(search_row('') + controls() + label('Recent searches')
                + '<div class="row">' + ''.join(f'<span class="chip">{e(c)}</span>' for c in ['sourdough', 'nov 21', 'tulips', '"ice cream"', 'hamlet']) + '</div>'
                + label('Or tap a day · a dot means you wrote that day')
                + calendar({2, 3, 5, 6, 9, 10, 12, 13, 14, 16, 18, 19, 20, 21, 22, 24, 25, 26, 27, 28, 29})
                + '<div class="row"><span class="btn">Today</span><span class="btn">Yesterday</span></div>'
                + '<div class="small">Up to date: 86 notebooks (1,240 pages), 41 PDFs and books with your notes, 2,315 names.</div>')


def words():
    return page(search_row('sourdough') + controls() + chips([1, 1, 2, 0, 4])
                + '<div class="p">8 results. Tap one to open it.</div>'
                + label('Folders', '1') + name_row('▭', 'Sourdough', 'Note/Recipes', bold=True, scope=True)
                + label('Files by name', '2') + name_row('▤', 'Sourdough starter.note', 'Note/Recipes/Sourdough') + name_row('▦', 'Sourdough Basics.pdf', 'Document/Cooking')
                + label('Written inside your files', '3 pages')
                + card('Kitchen notebook', 'Note/Recipes', [
                    (3, [('Written 12 Nov, 08:05', False)], 'Feed the _sourdough_ starter at 8am, bake at 6pm'),
                    (7, [('Written 18 Nov, 19:40', False), ('Changed 22 Nov, 09:12', False)], '_Sourdough_ attempt 3 · more steam, longer proof')])
                + card('Daily journal', 'Note/Daily', [(1, [('Written 24 Nov, 21:15', False)], 'Gave Sam a jar of _sourdough_ starter')])
                + label('Your writing on PDFs and books', '1')
                + card('The Bread Book.pdf', 'Document/Cooking', [(47, [('Writing started 14 Nov, 20:31', False)], 'try 75% hydration for _sourdough_')]))


def day():
    return page(search_row('nov 21') + controls()
                + '<div class="row" style="flex-wrap:nowrap;margin-top:12px"><span class="btn s">‹</span><span class="day">Saturday 21 November 2026</span><span class="btn s">›</span></div>'
                + chips([0, 1, 1, 0, 4]) + '<div class="p">6 results. Tap one to open it.</div>'
                + label('Files named for this day', '1') + name_row('▤', 'Nov 21 planning.note', 'Note/Work · Named for 21 Nov')
                + label('Pages from that day', '3 pages')
                + card('Meeting notes', 'Note/Work', [(2, [('Dated 21 Nov on the page', True), ('Written 10:02–10:15', False)], 'Nov 21 · budget review · send the slides')])
                + card('Garden journal', 'Note/Home', [(5, [('Page added 16:40', False), ('Written 16:41–16:55', False)], 'Planted tulip bulbs along the fence')])
                + card('Kyoto trip', 'Note/Travel', [(2, [('Page added 19:05', False), ('First written 19:10', False), ('Last changed 25 Nov, 08:30', False)], 'Day 1 · Fushimi Inari early · lunch near Nishiki')])
                + label('PDFs and books written on that day', '1')
                + card('Hamlet.pdf', 'Document/Books', [(34, [('Writing started 21:12', False)], 'what a line! compare Act 5')]))


def pdf():
    return page(search_row('great line') + controls() + chips([0, 0, 2, 0, 1])
                + '<div class="p">3 results. Tap one to open it.</div>'
                + label('Written inside your files', '1 page')
                + card('Book club', 'Note/Reading', [(4, [('Written 22 Nov, 19:30', False)], 'Hamlet: so many _great_ _lines_ in Act 3')])
                + label('Your writing on PDFs and books', '2')
                + card('Hamlet.pdf', 'Document/Books', [
                    (34, [('Writing started 21 Nov, 21:12', False)], 'a _great_ _line_! compare Act 5'),
                    (61, [('Writing started 23 Nov, 20:48', False)], '"The rest is silence" · another _great_ _line_')])
                + card('Macbeth.pdf', 'Document/Books', [(12, [('Writing started 2 Oct, 20:05', False)], '_great_ opening _line_')]))


def when():
    menu = ('<div class="menu"><div class="mr">All time</div><div class="mr"><b>✓ Last week</b><div class="small">the past 7 days</div></div>'
            '<div class="mr">Last month<div class="small">the past 30 days</div></div><div class="mr">Choose dates…<div class="small">from and to, on a calendar</div></div></div>')
    return page(search_row('idea') + controls('Last week', starred=True) + menu
                + '<div class="h2">23 Nov – 29 Nov</div>' + chips([0, 0, 0, 0, 3])
                + '<div class="p">3 results. Tap one to open it.</div>'
                + label('Written inside your files', '3 pages')
                + card('Ideas', 'Note', [(2, [('⛤ Starred', True), ('Written 26 Nov, 07:45', False)], 'App _idea_: a shared shopping list')])
                + card('Daily journal', 'Note/Daily', [
                    (3, [('⛤ 2 stars', True), ('Written 28 Nov, 22:10', False)], 'Gift _idea_ for Mum: a pasta machine'),
                    (5, [('⛤ Starred', True), ('Written 29 Nov, 08:20', False)], 'Garden _idea_: move the herbs to the sunny side')]))


SCREENS = {'home': home, 'words': words, 'day': day, 'pdf': pdf, 'when': when}

if __name__ == '__main__':
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    for n, f in SCREENS.items():
        with open(os.path.join(out, n + '.html'), 'w') as fh:
            fh.write(f())
