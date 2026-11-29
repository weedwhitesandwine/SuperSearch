# SuperSearch

**SuperSearch** searches your Supernote like a search engine, and finds what you wrote on any day. One box takes words, a file name or a day. Tap a result to open it, at the right page.

SuperSearch grew out of Daytrace. Installing it replaces Daytrace.

## Searching words

Results come in this order:

1. **Folders** whose name matches.
2. **Files by name**: notes, PDFs, books, pictures (with a small preview) and other files.
3. **Written inside your files**: pages with the words in your handwriting (real-time recognition notebooks), in typed text boxes, and your handwriting on PDFs and books. The matching line is shown with the words underlined, and when the page was written and last changed.
4. **Keywords**.

Words match from their start, so `bana` finds banana and bananas. Put words in quotes to find them side by side (`"ice cream"`). Chips above the results narrow them to folders, notes, PDFs and books, pictures or pages, with a count on each.

## Searching a day

Type a day (`nov 21`, `21 Nov`, `21/11`, `2026-11-21`, `yesterday`, `monday`) or tap one on the calendar; days with writing have a dot. ‹ and › step a day back or forward. You get:

| Section | What it means |
|---|---|
| **Named for this day** | Files and folders whose name is that date in any form: `nov 21`, `nov_21`, `21 Nov`, `2026-11-21` or the Supernote's own `20261121_142036`. |
| **Pages from that day** | Every notebook page dated that day at the top, written that day, changed that day or added that day, each with the reason (`Dated 21 Nov on the page`, `Written 10:02–10:15`, `First written 19:10`, `Last changed 25 Nov, 08:30`, `Page added 16:40`). Only those pages, not the whole notebook. |
| **PDFs and books written on that day** | Pages of PDFs and books you started writing on that day. |
| **Mentions** | Pages that have the date written anywhere on them, whenever you wrote them. |

Words and a day together (`banana nov 21`) find pages from that day with those words.

## When and Close matches

The **When** menu limits any search: All time (the default), Last week (the past 7 days), Last month (the past 30 days), or dates you choose on a calendar. With nothing typed, it lists everything from that time.

**Close matches** (off by default) also finds words a letter or two out, for handwriting the recognition slightly misread. Those results say "Close match".

## What it can't know

- **Standard notebooks** (not real-time recognition) keep no text and no record of when you wrote, only when each page was added. Their names, keywords and text boxes are still searched.
- Each page keeps only **when it was first written and when it last changed**, not a time for each line. A later change replaces the earlier one.
- **What is inside PDFs, books and pictures** is not searched, only their names and your own handwriting on them.
- Handwriting is found only as well as the **recognition** read it.
- Slash dates are read **day first**: 21/11 is 21 November.

## Handwriting on PDFs and books

Your writing on a PDF or book is stored as a picture, not as text. SuperSearch reads it with the Supernote's own handwriting recognition, once for each page you wrote on and again only when that page changes. Settings shows how long the last read took, and you can turn it off there.

## Install

You need Supernote firmware with plugin support: Chauvet **3.29.43 or later** on Manta and Nomad.

1. Download `SuperSearch.snplg` from [Releases](https://github.com/weedwhitesandwine/SuperSearch/releases/latest).
2. Copy it into the **MyStyle** folder on your Supernote.
3. On the Supernote: **Settings → Apps → Plugins → Add Plugin**, and choose `SuperSearch.snplg`.
4. Open any note or document, tap the plugin button (the puzzle piece) in the toolbar, and choose **SuperSearch**. Allow it to read your files when asked.

SuperSearch is also built into [SuperHubOne](https://github.com/weedwhitesandwine/SuperHubOne) as a page any home button can open.

## Privacy

SuperSearch only **reads** your files; it never changes them. What it remembers (its index, settings and recent searches) stays on your Supernote, in the plugin host's own storage outside the folders that sync, so two Supernotes never clash. It has no internet access and sends nothing anywhere.

## Build from source

```bash
npm ci
./buildPlugin.sh        # -> build/outputs/SuperSearch.snplg
```

Needs Node 22, JDK 21 and the Android SDK (platform 35, build-tools 35.0.0). React Native is fixed at 0.79.2 to match the Supernote's plugin host. The file reading is in `android/app/src/main/java/com/supersearch/SuperSearchModule.java`, the search in `src/engine.ts`, the date reading in `src/dates.ts` and the screen in `src/SearchScreen.tsx`.

## Licence

MIT. See [LICENSE](LICENSE).
