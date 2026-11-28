# Daytrace

**Daytrace** finds what you wrote on a given day on your Supernote. Type a day, or tap one on the calendar, and it lists every page in your notebooks connected with that day. Tap a page to open the notebook right there.

## What it finds

Search for a day by typing it (`27 Nov`, `Nov 27th`, `2026-11-27`, `27/11`, `yesterday`, `monday`), with the **Today** and **Yesterday** buttons, or by tapping it on the month calendar. Days that have writing get a dot.

Daytrace looks through every notebook in your Note folder, including folders inside it, and lists the pages connected with that day, notebook by notebook. Each page says why it matched:

| Reason | What it means |
|---|---|
| **Dated on the page** | You wrote that date in the first two lines of the page, such as "Nov 27th", "27 Nov", "27/11" or "2026-11-27". |
| **Notebook named for this day** | The notebook's name is that date, like the Supernote's own `20261127_142036` or `Journal 2026-11-27`. |
| **Written 15:11–17:44** | When you first wrote on the page that day, and when you last changed it. |
| **Last changed** | You came back to an older page and changed it that day. |
| **Page added** | The page was added to the notebook that day. You can switch these off in settings. |

## How it works

Daytrace reads dates the Supernote keeps inside each notebook, which you never see in the notebook itself:

- Every page records **when it was added** to the notebook.
- **Real-time recognition notebooks** also keep the handwriting recognition's data for each page, which records **when you first wrote on it and when you last changed it**, plus the text of your handwriting. Daytrace reads the first two lines of that text for a date you wrote yourself.

It remembers what it has read and only re-reads notebooks that have changed, so later searches are quick.

## What it can't know

- **Standard notebooks** (not real-time recognition) keep no record of when you wrote, only when each page was added. A page added on Monday and written on Friday shows under Monday.
- There is **no time for each line or stroke**, only for the page as a whole: when it was first written on and when it last changed. Coming back to an old page moves its "last changed" to that day.
- A page **copied or moved** from another notebook gets a new "added" date, and its handwriting dates start again from when it arrived.
- **Dated headings** depend on the handwriting recognition reading the date correctly. If it reads "Nov 24th" as something else, the heading is missed (the page's other dates can still find it).
- Slash dates are read **day first**: 27/11 is 27 November; 11/27 is not read.
- Only notebooks (`.note`) in the **Note folder**. Handwriting on PDFs and documents isn't searched.

Settings explains all of this on the tablet too.

## Install

You need Supernote firmware with plugin support: Chauvet **3.29.43 or later** on Manta and Nomad.

1. Download `Daytrace.snplg` from [Releases](https://github.com/weedwhitesandwine/Daytrace/releases/latest).
2. Copy it into the **MyStyle** folder on your Supernote.
3. On the Supernote: **Settings → Apps → Plugins → Add Plugin**, and choose `Daytrace.snplg`.
4. Open any note or document, tap the plugin button (the puzzle piece) in the toolbar, and choose **Daytrace**. Allow it to read your files when asked.

## Privacy

Daytrace only **reads** your notebooks; it never changes them. What it remembers stays on your Supernote, in the plugin host's own storage outside the folders that sync, so two Supernotes never clash. It has no internet access and sends nothing anywhere.

## Build from source

```bash
npm ci
./buildPlugin.sh        # -> build/outputs/Daytrace.snplg
```

Needs Node 22, JDK 21 and the Android SDK (platform 35, build-tools 35.0.0). React Native is fixed at 0.79.2 to match the Supernote's plugin host. The notebook reading is in `android/app/src/main/java/com/daytrace/DaytraceModule.java`; the date reading in `src/dates.ts`.

## Licence

MIT. See [LICENSE](LICENSE).
