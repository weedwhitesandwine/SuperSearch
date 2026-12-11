# SuperSearch

![SuperSearch](docs/img/1-hero.png)

**SuperSearch** searches your Supernote like a search engine, and finds what you wrote on any day. One box takes words, a file name or a day. Tap a result to open it at the right page.

SuperSearch grew out of Daytrace. Installing it replaces Daytrace.

## Searching words

Results come in this order:

1. **Folders** whose name matches. Each has a **Search in here** button to search only inside it.
2. **Files by name**: notes, PDFs, books, pictures (with a small preview) and other files, on the tablet and on an SD card. A folder and file name together work too: `work meeting` finds Meeting.note in the Work folder.
3. **Written inside your files**: your handwriting in real-time recognition notebooks, typed text boxes (in every notebook, recognition or not), keywords, and your handwriting on PDFs and books. Each page shows the matching line with your words underlined, and when it was written and last changed.

Words match from their start, so `bana` finds banana. On pages, a word of four letters or more is also found inside a longer one, because the handwriting recognition sometimes runs words together (`incomplete` finds "areincomplete"); those show as close matches. Capitals and accents don't matter. Words in quotes (`"ice cream"`) and joined words (`to-do`, `e-ink`) must come together. Chips narrow the results to folders, notes, PDFs and books, pictures or pages, with a count on each, and **Order** switches between best match and newest first.

## Searching a day

Type a day (`nov 21`, `21 Nov`, `21/11`, `2026-11-21`, `11月21日`, `yesterday`, `monday`) or tap one on the calendar, where days with writing have a dot. ‹ and › step a day back or forward. You get:

| Section | What it means |
|---|---|
| **Named for this day** | Files and folders whose name is that date in any form: `nov 21`, `nov_21`, `21 Nov`, `2026-11-21` or the Supernote's own `20261121_142036`. |
| **Pages from that day** | Every page dated that day at the top (written or typed), written that day, changed that day or added that day, each with the reason (`Dated 21 Nov on the page`, `Written 10:02–10:15`, `First written 19:10`, `Last changed 25 Nov, 08:30`, `Page added 16:40`). Only those pages, not the whole notebook, and never blank pages. |
| **PDFs and books written on that day** | Pages of PDFs and books you started writing on that day. |
| **Mentions** | Pages with the date written anywhere on them, whenever you wrote them. |

Words and a day together (`banana nov 21`) find pages from that day with those words.

## When, Close matches and stars

- **When** limits any search: All time (the default), Last week (the past 7 days), Last month (the past 30 days), or dates you choose on a calendar. With nothing typed, it lists everything from that time.
- **Close matches** (off by default) also finds words a letter or two out, for handwriting the recognition slightly misread. Those results say "Close match".
- **⛤ Starred pages** shows only pages with a star you drew (the hand-drawn pentagram), on its own or with words or a day.

## Leaving things out

If you share your Supernote, or just don't want some files turning up, open **Settings → Choose files and folders…** and tap **Leave out** beside any file or folder. A folder takes everything in it, including what you add later. Left-out files never appear in results, SuperSearch doesn't read them, and it forgets what it had already read. They are listed at the top of Settings; **Put back** makes one searchable again.

This only keeps them out of SuperSearch: they can still be opened anywhere else. If you rename or move one, leave it out again.

## Handwriting on PDFs and books

Your writing on a PDF or book is stored as a picture, not as text. SuperSearch reads it with the Supernote's own handwriting recognition, once for each page you wrote on, and again only when you change that page. On a Manta that takes about 0.6 seconds a page. If reading them all the first time would take more than a minute, SuperSearch asks first; you can search everything else while it reads, and it carries on where it stopped each time you open it. Settings shows the count and the time, and turns it off.

## What it can't know

- **Standard notebooks** (not real-time recognition) keep no handwriting text and no record of when you wrote, only when each page was added. Their names, keywords and text boxes are still searched.
- Each page keeps only **when it was first written and when it last changed**, not a time for each line.
- **What is printed inside PDFs, books and pictures** is not searched, only their names and your own writing on them.
- Handwriting is found only as well as the **recognition** read it.
- Number dates are read **day first** (21/11) unless you choose month first (11/21) in Settings.

## Compared with the Supernote's own search

The built-in search has separate modes (File, Keyword, Star, Handwriting, Text) and you pick one at a time. SuperSearch searches all of them at once, and adds:

- search by day, and the When menu;
- your handwriting on PDFs and books;
- why each page matched, with the line it is on;
- results that open at the right page;
- folder and name together, and search inside a folder;
- close matches, phrases and joined words.

## Pictures

| | | |
|---|---|---|
| ![One box](docs/img/2-one-box.png) | ![Words](docs/img/3-words.png) | ![Any day](docs/img/4-days.png) |
| ![PDFs and books](docs/img/5-pdfs.png) | ![When and stars](docs/img/6-when.png) | |

The example notebooks in the pictures are made up.

## Install

You need Supernote firmware with plugin support: Chauvet **3.29.43 or later** on Manta and Nomad.

1. Download `SuperSearch.snplg` from [Releases](https://github.com/weedwhitesandwine/SuperSearch/releases/latest).
2. Copy it into the **MyStyle** folder on your Supernote.
3. On the Supernote: **Settings → Apps → Plugins → Select Plugin Package**, and choose `SuperSearch.snplg`.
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
