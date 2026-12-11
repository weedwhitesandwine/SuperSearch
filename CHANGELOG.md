# Changelog

## 1.1.0 (12 December 2026)

- **Leave files and folders out of search.** Settings → **Choose files and folders…** lets you pick any file or folder (with everything in it) that should never show up: not its name, its pages, its keywords, or the dots on the calendar. SuperSearch stops reading it and forgets what it had read. Everything left out is listed at the top of Settings with a **Put back** button.

## 1.0.1 (5 December 2026)

- **Words run together are found.** The handwriting recognition sometimes joins two words (“are incomplete” read as “areincomplete”). On pages, a word of four letters or more is now also found inside a longer word, shown as a close match. File and folder names still match from the start of a word.
- **Fixed: searching from an open PDF could lose that page.** The page on screen is read again to catch writing not saved yet, but its old text was dropped first, and with the PDF open the tablet sometimes never answers the request for its strokes, so the page went missing from results and reading stopped for good. The old text now stays until a new reading succeeds, and a request the tablet doesn't answer is given up after a few seconds; reading carries on next time.
- **Pages with no words count as read.** When the recognition finds no words on a PDF page (ticks, underlines, a drawing), the page is now done instead of being tried again on every open, so the "pages read" count reaches the total.
- **Clearer count.** The handwriting count now says what it counts: "14 of the 17 pages you wrote on are read", pages written on, not PDFs.

## 1.0.0 (29 November 2026)

- Daytrace becomes SuperSearch: one box for words, a file name or a day.
- Word search: folders, then files by name (pictures included, with a preview), then pages with the words inside them: handwriting in real-time recognition notebooks, typed text boxes, your handwriting on PDFs and books, and keywords. Chips narrow the results, with counts.
- Day search as in Daytrace, plus files and folders named for the day in any form (nov 21, nov_21, 21 Nov), PDF and book pages written on that day, and pages that mention the date anywhere.
- Words and a day together (banana nov 21).
- When menu: all time, last week, last month or dates you choose.
- Close matches for slightly misread handwriting (off by default).
- Recent searches.
- Starred pages: only pages with a star you drew.
- Search in here (one folder), folder and name together, Best match / Newest first.
- Phrases in quotes and joined words (to-do); capitals and accents ignored.
- Typed text boxes found in every notebook, and on PDFs and books with their keywords.
- SD cards searched; other plugins' settings files and blank pages left out.
- Japanese dates (11月21日) and 21-11-2026; month-first dates as a setting.
- Handwriting on PDFs read page by page, about 0.6 s a page on a Manta; a long first read is asked about, and carries on where it stopped.
- The file you opened SuperSearch from is searched as it is now, and its results open at the right page.

## Daytrace 1.0.0 (28 November 2026)

- First release: search for a day by typing it or tapping the calendar, and see every page connected with it (dated on the page, notebook named for the day, written that day, last changed that day, page added that day). Tap a page to open it there.
