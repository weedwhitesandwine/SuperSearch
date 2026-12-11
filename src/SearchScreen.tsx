/**
 * SuperSearch's screen: one search box for words, a file name or a day; When (a time to search in),
 * Best match / Newest first and Close matches; then results in this order: folders, files by name,
 * pages with the words inside them (or, for a day, the pages from that day), writing on PDFs, pages
 * that mention the day, keywords and headings. With nothing typed: recent searches and a month
 * calendar with a dot on each day that has writing.
 *
 * Shared with SuperHubOne (copied by its tools/sync-supersearch.sh): change it here.
 */
import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {PluginManager, PluginNoteAPI} from 'sn-plugin-lib';

import {addDays, DayKey, firstOfMonth, keyOf, longDay, MONTH_NAMES, shortDay, splitQuery} from './dates';
import {
  baseName,
  busyDays,
  countOf,
  currentFile,
  DEFAULT_SETTINGS,
  FileHit,
  Filter,
  folderOf,
  Index,
  indexStats,
  inkCounts,
  isLeftOut,
  isNote,
  KIND_FILTER,
  kindOf,
  LeftOut,
  listFolder,
  ListHit,
  loadIndex,
  loadSettings,
  NameHit,
  openHow,
  ordered,
  parentOf,
  Results,
  ROOTS,
  saveSettings,
  search,
  Seg,
  Settings,
  snippet,
  updateIndex,
  When,
  withoutLeftOut,
} from './engine';

const INK = '#000000';
const GREY = '#555555';
const LINE = '#bbbbbb';
const SHOW = 20;
const PAGES_SHOWN = 5;

export interface SearchScreenProps {
  /** Leave the plugin. */
  onClose: () => void;
  /** Back to the page that opened it (SuperHubOne's home screen). */
  onBack?: () => void;
  /** Open a notebook or document at a page (1-based; 0 = where it was left). */
  openFile: (path: string, page: number) => void;
  /** Open a file the plugin API can't (TXT) in the document viewer. */
  openDocument: (path: string) => void;
  openFolder: (path: string) => void;
  /** Headings already read by the host plugin, to search too. */
  headings?: () => Promise<ListHit[]>;
  /** Save the open notebook before reading it, so writing not saved yet is found. SuperHubOne
   *  leaves this off: a save brings the notebook's editor forward under it. */
  saveOpenNote?: boolean;
  /** For a host that keeps this page alive while it's hidden (SuperHubOne): changed each time the page
   *  is shown again, to bring the index up to date, after any read already running. */
  wake?: number;
  version: string;
  /** "MIT licence · github…" line in the settings. */
  credit: string;
}

async function grant(): Promise<boolean> {
  const p = 'plugin.permission.FILE:READ';
  try {
    if ((await PluginManager.hasPermission(p)) === 1) return true;
    const r = await PluginManager.requestPermission(p, 'SuperSearch reads your notebooks, documents and file names to search them. It never changes them.');
    return r === 1 || r === 2;
  } catch {
    return true; // older firmware has no permission API
  }
}

const whenLabel = (w: When) => (w.kind === 'all' ? 'All time' : w.kind === 'week' ? 'Last week' : w.kind === 'month' ? 'Last month' : `${shortDay(w.from)} – ${shortDay(w.to)}`);
const pl = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;
/** "14 of the 17 pages you wrote on are read": counts pages written on, not PDFs. */
const inkRead = (c: {total: number; left: number}) =>
  c.total === 1 ? `the 1 page you wrote on is ${c.left ? 'not read yet' : 'read'}` : `${(c.total - c.left).toLocaleString()} of the ${c.total.toLocaleString()} pages you wrote on are read`;
const minutes = (ms: number) => (ms < 90000 ? `about ${Math.max(1, Math.round(ms / 1000))} seconds` : `about ${Math.round(ms / 60000)} minutes`);

// ------------------------------------------------------------------ small parts
function Btn({label, onPress, filled, small}: {label: string; onPress: () => void; filled?: boolean; small?: boolean}) {
  return (
    <Pressable onPress={onPress} style={[st.btn, small && st.btnSmall, filled && {backgroundColor: INK}]}>
      <Text style={[st.btnText, small && {fontSize: 19}, filled && {color: '#ffffff'}]}>{label}</Text>
    </Pressable>
  );
}

function YesNo({value, onChange, yes = 'Yes', no = 'No'}: {value: boolean; onChange: (v: boolean) => void; yes?: string; no?: string}) {
  return (
    <View style={st.rowWrap}>
      <Btn label={yes} filled={value} onPress={() => onChange(true)} />
      <Btn label={no} filled={!value} onPress={() => onChange(false)} />
    </View>
  );
}

function Tick({on, label, onPress}: {on: boolean; label: string; onPress: () => void}) {
  return (
    <Pressable onPress={onPress} style={st.tick}>
      <View style={[st.box, on && {backgroundColor: INK}]}>{on ? <Text style={{color: '#ffffff', fontSize: 20, fontWeight: '700'}}>✓</Text> : null}</View>
      <Text style={st.tickText}>{label}</Text>
    </Pressable>
  );
}

function Chip({label, on, onPress}: {label: string; on?: boolean; onPress: () => void}) {
  return (
    <Pressable onPress={onPress} style={[st.chip, on && {backgroundColor: INK, borderColor: INK}]}>
      <Text style={[st.chipText, on && {color: '#ffffff', fontWeight: '600'}]}>{label}</Text>
    </Pressable>
  );
}

function Header({title, right}: {title: string; right: React.ReactNode}) {
  return (
    <View style={st.header}>
      <Text style={st.title} numberOfLines={1}>
        {title}
      </Text>
      {right}
    </View>
  );
}

function Label({left, right}: {left: string; right?: string}) {
  return (
    <View style={st.lbl}>
      <Text style={st.lblText}>{left.toUpperCase()}</Text>
      {right ? <Text style={st.lblText}>{right}</Text> : null}
    </View>
  );
}

function Snip({segs}: {segs: Seg[]}) {
  if (!segs.length) return null;
  return (
    <Text style={st.snip} numberOfLines={2}>
      {segs.map((s, i) =>
        s.hit ? (
          <Text key={i} style={st.hit}>
            {s.t}
          </Text>
        ) : (
          s.t
        ),
      )}
    </Text>
  );
}

/** A month to tap a day in (or, choosing dates, a span). A dot marks each day that has writing. */
function MonthCalendar({month, setMonth, from, to, busy, onPick}: {month: Date; setMonth: (d: Date) => void; from?: DayKey | null; to?: DayKey | null; busy: Set<DayKey>; onPick: (k: DayKey) => void}) {
  const y = month.getFullYear(), m = month.getMonth();
  const lead = (new Date(y, m, 1).getDay() + 6) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({length: days}, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const today = keyOf(new Date());
  const span = from ? ordered(from, to ?? from) : null;
  return (
    <View style={st.cal}>
      <View style={st.calHead}>
        <Btn small label="‹" onPress={() => setMonth(new Date(y, m - 1, 1))} />
        <Text style={st.calTitle}>
          {MONTH_NAMES[m]} {y}
        </Text>
        <Btn small label="›" onPress={() => setMonth(new Date(y, m + 1, 1))} />
      </View>
      <View style={st.calRow}>
        {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((l, i) => (
          <Text key={i} style={st.calDow}>
            {l}
          </Text>
        ))}
      </View>
      {Array.from({length: cells.length / 7}, (_, w) => (
        <View key={w} style={st.calRow}>
          {cells.slice(w * 7, w * 7 + 7).map((d, i) => {
            if (!d) return <View key={i} style={st.calCell} />;
            const k = keyOf(new Date(y, m, d));
            const on = !!span && k >= span.from && k <= span.to;
            return (
              <Pressable key={i} onPress={() => onPick(k)} style={[st.calCell, on && {backgroundColor: INK}, k === today && !on && {borderWidth: 2, borderColor: INK}]}>
                <Text style={[st.calNum, on && {color: '#ffffff'}]}>{d}</Text>
                <View style={[st.dot, {backgroundColor: busy.has(k) ? (on ? '#ffffff' : INK) : 'transparent'}]} />
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const GLYPH: Record<string, string> = {folder: '▭', note: '▤', doc: '▦', picture: '▧', other: '◇'};

function NameRow({h, onPress, onScope}: {h: NameHit; onPress: () => void; onScope?: () => void}) {
  return (
    <View style={st.row}>
      <Pressable onPress={onPress} style={{flex: 1, flexDirection: 'row', alignItems: 'center'}}>
        {h.kind === 'picture' ? (
          <Image source={{uri: 'file://' + h.path}} style={st.thumb} resizeMode="cover" resizeMethod="resize" fadeDuration={0} />
        ) : (
          <Text style={st.ic}>{GLYPH[h.kind]}</Text>
        )}
        <View style={{flex: 1}}>
          <Text style={[st.rowName, h.rank === 0 && {fontWeight: '700'}]} numberOfLines={1}>
            {h.name}
          </Text>
          <Text style={st.rowPath} numberOfLines={1}>
            {h.folder}
            {h.why ? ` · ${h.why}` : ''}
          </Text>
        </View>
      </Pressable>
      {onScope ? <Btn small label="Search in here" onPress={onScope} /> : null}
    </View>
  );
}

function FileCard({h, res, onOpen}: {h: FileHit; res: Results; onOpen: (p: number) => void}) {
  const [all, setAll] = useState(false);
  const pages = all ? h.pages : h.pages.slice(0, PAGES_SHOWN);
  return (
    <View style={st.card}>
      <Pressable onPress={() => onOpen(0)}>
        <Text style={st.noteName}>{h.name}</Text>
        <Text style={st.folder}>
          {h.folder}
          {h.note ? ` · ${h.note}` : ''}
        </Text>
      </Pressable>
      {pages.map(pg => (
        <Pressable key={pg.p} onPress={() => onOpen(pg.p)} style={st.pageRow}>
          <View style={{flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap'}}>
            <Text style={st.pageNo}>Page {pg.p}</Text>
            {pg.chips.map((c, i) => (
              <Text key={i} style={[st.why, c.strong ? st.whyStrong : null]}>
                {c.t}
              </Text>
            ))}
            {pg.close ? <Text style={st.why}>Close match</Text> : null}
          </View>
          <Snip segs={snippet(pg.body, res.match, res.dayWords)} />
        </Pressable>
      ))}
      {h.pages.length > PAGES_SHOWN && !all ? (
        <Pressable onPress={() => setAll(true)} style={st.pageRow}>
          <Text style={st.more}>{pl(h.pages.length - PAGES_SHOWN, 'more page')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** A list that shows its first 20 and a "Show all" button. */
function More<T>({items, render}: {items: T[]; render: (t: T, i: number) => React.ReactNode}) {
  const [all, setAll] = useState(false);
  return (
    <View>
      {(all ? items : items.slice(0, SHOW)).map(render)}
      {items.length > SHOW && !all ? (
        <Pressable onPress={() => setAll(true)} style={{paddingVertical: 12}}>
          <Text style={st.more}>Show all {items.length.toLocaleString()}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Section<T>({title, right, items, render}: {title: string; right: string; items: T[]; render: (t: T, i: number) => React.ReactNode}) {
  if (!items.length) return null;
  return (
    <>
      <Label left={title} right={right} />
      <More items={items} render={render} />
    </>
  );
}

// ------------------------------------------------------------------ results
function ResultList({res, filter, open, onScope}: {res: Results; filter: Filter; open: (path: string, page: number) => void; onScope: (path: string) => void}) {
  const show = (f: Filter) => filter === 'all' || filter === f;
  const files = res.files.filter(f => show(KIND_FILTER[f.kind]));
  const oneDay = !!res.range && res.range.from === res.range.to;
  const openName = (h: NameHit) => (h.kind === 'folder' ? open(h.path, -1) : open(h.path, 0));
  const pagesOf = (l: FileHit[]) => l.reduce((a, h) => a + h.pages.length, 0);
  const card = (h: FileHit, i: number) => <FileCard key={h.path + i} h={h} res={res} onOpen={p => open(h.open, p)} />;
  const named = res.words ? '' : oneDay ? ' named for this day' : ' named for a day then';
  return (
    <View>
      {show('folders') && (
        <Section title={`Folders${named}`} right={String(res.folders.length)} items={res.folders} render={(h, i) => <NameRow key={i} h={h} onPress={() => openName(h)} onScope={() => onScope(h.path)} />} />
      )}
      <Section title={res.words ? 'Files by name' : `Files${named}`} right={String(files.length)} items={files} render={(h, i) => <NameRow key={i} h={h} onPress={() => openName(h)} />} />
      {show('pages') && <Section title={res.words ? 'Written inside your files' : oneDay ? 'Pages from that day' : 'Pages from that time'} right={pl(pagesOf(res.pages), 'page')} items={res.pages} render={card} />}
      {show('docs') && <Section title={res.words ? 'Your writing on PDFs and books' : oneDay ? 'PDFs and books written on that day' : 'PDFs and books written on then'} right={String(res.pdf.length)} items={res.pdf} render={card} />}
      {show('pages') && <Section title={oneDay ? `Mentions ${shortDay(res.range!.from)}` : 'Mentions a day in that time'} right={pl(pagesOf(res.mentions), 'page')} items={res.mentions} render={card} />}
      {show('pages') && (
        <Section
          title="Keywords and headings"
          right={String(res.keywords.length + res.headings.length)}
          items={[...res.keywords.map(k => ({...k, g: '#'})), ...res.headings.map(k => ({...k, g: '≣'}))]}
          render={(k, i) => (
            <Pressable key={i} onPress={() => open(k.path, k.p)} style={st.row}>
              <Text style={st.ic}>{k.g}</Text>
              <View style={{flex: 1}}>
                <Text style={st.rowName} numberOfLines={1}>
                  {k.t}
                </Text>
                <Text style={st.rowPath} numberOfLines={1}>
                  {k.name} · page {k.p}
                  {k.g === '≣' ? ' · heading' : ''}
                </Text>
              </View>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

// ------------------------------------------------------------------ left out of search
const isSd = (p: string) => /^\/storage\/[^/]+$/.test(p);
const nameOf = (p: string) => (isSd(p) ? `SD card ${baseName(p)}` : baseName(p));

/** One file or folder with a button to leave it out of search, or to put it back. */
function LeaveRow({x, out, sub, onOpen, onToggle}: {x: LeftOut; out: boolean; sub?: string; onOpen?: () => void; onToggle: () => void}) {
  return (
    <View style={st.row}>
      <Pressable onPress={onOpen} disabled={!onOpen} style={{flex: 1, flexDirection: 'row', alignItems: 'center', minHeight: 48}}>
        <Text style={st.ic}>{GLYPH[kindOf(x.path, x.dir)]}</Text>
        <View style={{flex: 1, marginRight: 10}}>
          <Text style={st.rowName} numberOfLines={1}>
            {nameOf(x.path)}
            {onOpen ? '  ›' : ''}
          </Text>
          {sub ? (
            <Text style={st.rowPath} numberOfLines={1}>
              {sub}
            </Text>
          ) : null}
        </View>
      </Pressable>
      <Btn small filled={out} label={out ? 'Put back' : 'Leave out'} onPress={onToggle} />
    </View>
  );
}

/** Look through the folders and choose what to leave out of search. */
function LeaveOutPage({index, leftOut, onToggle, onDone}: {index: Index | null; leftOut: LeftOut[]; onToggle: (x: LeftOut) => void; onDone: () => void}) {
  const [here, setHere] = useState('');
  const items = useMemo(() => (index ? listFolder(index, here, leftOut) : []), [index, here, leftOut]);
  const isOut = (x: LeftOut) => leftOut.some(y => y.path === x.path);
  const up = () => setHere(ROOTS.includes(here) || isSd(here) ? '' : parentOf(here));
  return (
    <View style={st.screen}>
      <Header title="Leave out of search" right={<Btn filled label="Done" onPress={onDone} />} />
      <ScrollView key={here} contentContainerStyle={{padding: 22, paddingBottom: 60}}>
        {here ? (
          <View style={[st.rowWrap, {alignItems: 'center', flexWrap: 'nowrap'}]}>
            <Btn small label="‹ Up" onPress={up} />
            <Text style={[st.rowName, {flex: 1, marginLeft: 4}]} numberOfLines={1}>
              {isSd(here) ? nameOf(here) : `${folderOf(here) === 'Internal storage' ? '' : folderOf(here) + '/'}${baseName(here)}`}
            </Text>
          </View>
        ) : (
          <Text style={st.p}>Tap a folder to look inside it. Leave out a folder and everything in it stays out of search, including anything you add to it later.</Text>
        )}
        <More items={items} render={x => <LeaveRow key={x.path} x={x} out={isOut(x)} sub={x.dir && isOut(x) ? 'Left out, with everything in it' : isOut(x) ? 'Left out' : undefined} onOpen={x.dir && !isOut(x) ? () => setHere(x.path) : undefined} onToggle={() => onToggle(x)} />} />
        {!items.length ? <Text style={st.p}>{index ? 'Nothing in this folder.' : 'Still reading your files.'}</Text> : null}
      </ScrollView>
    </View>
  );
}

// ------------------------------------------------------------------ settings
function SettingsPage({settings, setSettings, onBack, onReread, onLeaveOut, onToggleOut, index, version, credit}: {settings: Settings; setSettings: (s: Settings) => void; onBack: () => void; onReread: () => void; onLeaveOut: () => void; onToggleOut: (x: LeftOut) => void; index: Index | null; version: string; credit: string}) {
  const s = index ? indexStats(index) : null;
  const ink = index?.ink;
  const counts = index ? inkCounts(index) : null;
  return (
    <View style={st.screen}>
      <Header title="SuperSearch settings" right={<Btn filled label="Done" onPress={onBack} />} />
      <ScrollView contentContainerStyle={{padding: 22, paddingBottom: 60}}>
        <Text style={[st.h2, {marginTop: 0}]}>Left out of search</Text>
        <Text style={st.p}>
          {settings.leftOut.length
            ? 'These never appear in results, and SuperSearch doesn’t read them. Put one back to find it again.'
            : 'Nothing is left out. Choose files or folders and they never appear in results, until you put them back.'}
        </Text>
        {settings.leftOut.map(x => (
          <LeaveRow key={x.path} x={x} out sub={isSd(x.path) || ROOTS.includes(x.path) ? undefined : folderOf(x.path)} onToggle={() => onToggleOut(x)} />
        ))}
        <View style={st.rowWrap}>
          <Btn label="Choose files and folders…" onPress={onLeaveOut} />
        </View>
        <Text style={st.small}>This only keeps them out of SuperSearch; they can still be opened anywhere else. If you rename or move one, leave it out again.</Text>

        <Text style={st.h2}>What it searches</Text>
        <Text style={st.bullet}>• Names of every folder and file in Note, Document, MyStyle, EXPORT, INBOX and SCREENSHOT, and on an SD card, pictures included.</Text>
        <Text style={st.bullet}>• Inside notebooks: your handwriting (in real-time recognition notebooks), typed text boxes and keywords. Text boxes and keywords are found in every notebook, recognition or not.</Text>
        <Text style={st.bullet}>• On PDFs and books: your typed text boxes and keywords, and your handwriting, read by the Supernote’s own handwriting recognition (see below).</Text>
        <Text style={st.bullet}>• Stars: tick “⛤ Starred pages” to see only pages with a star (pentagram) you drew, on its own or with words or a day.</Text>
        <Text style={st.bullet}>• Days: type a day (“nov 21”, “21/11”, “2026-11-21”, “11月21日”, “yesterday”, “monday”) or tap one on the calendar. Words and a day together (“banana nov 21”) find pages from that day with those words.</Text>
        <Text style={st.p}>
          Results come in this order: folders, files by name, then pages with the words inside them. Words match from their start, so “bana” finds banana; on pages, a word of four letters or more is also found inside a longer one, because the recognition sometimes runs words together (“incomplete” finds “areincomplete”). Capitals and accents don’t matter. Put words in quotes to find them side by side (“ice cream”). Tap “Search in here” on a folder to search only inside it.
        </Text>

        <Text style={st.h2}>How days are found</Text>
        <Text style={st.bullet}>• Named for the day: a file or folder whose name is a date, such as nov 21, nov_21, 2026-11-21 or the Supernote’s own 20261121_142036.</Text>
        <Text style={st.bullet}>• Dated on the page: a date written or typed in the first two lines of a page.</Text>
        <Text style={st.bullet}>• Written: when you first wrote on a page and when you last changed it. Real-time recognition notebooks record both.</Text>
        <Text style={st.bullet}>• Page added: when the page was added to the notebook, or when you started writing on a PDF page. Blank pages are never listed.</Text>
        <Text style={st.bullet}>• Mentions: a page that has the date written anywhere on it.</Text>

        <Text style={st.h2}>What it can’t know</Text>
        <Text style={st.bullet}>• Standard notebooks (not real-time recognition) keep no handwriting text and no record of when you wrote, only when each page was added.</Text>
        <Text style={st.bullet}>• Each page keeps only when it was first written and when it last changed, not a time for each line. A later change replaces the earlier one.</Text>
        <Text style={st.bullet}>• What is printed inside PDFs, books and pictures is not searched, only their names and your own writing on them.</Text>
        <Text style={st.bullet}>• Handwriting is found only as well as the recognition read it. Close matches helps with small misreadings; you can also correct a word in the notebook’s Recognition Results.</Text>

        <Text style={st.h2}>Options</Text>
        <Text style={st.label}>Read my handwriting on PDFs and books</Text>
        <Text style={st.small}>
          Each page you wrote on is read once by the handwriting recognition, and again only when you change it.
          {counts ? ` You’ve written on ${pl(counts.total, 'page')} of PDFs and books; ${counts.left ? `${counts.left.toLocaleString()} not read yet` : counts.total === 1 ? 'it is read' : 'all are read'}.` : ''}
          {ink && ink.pages ? ` Last time: ${pl(ink.pages, 'page')} in ${minutes(ink.ms)} (${(ink.ms / 1000 / ink.pages).toFixed(1)} s a page)${ink.failed ? `, ${ink.failed} couldn’t be read` : ''}.` : ''}
        </Text>
        <YesNo value={settings.pdfInk !== false} onChange={v => setSettings({...settings, pdfInk: v})} />

        <Text style={st.label}>Dates written with numbers</Text>
        <Text style={st.small}>How to read 11/12: 11 December (day first, as in the UK, Europe and much of the world) or 12 November (month first, as in the US).</Text>
        <YesNo value={!settings.monthFirst} onChange={v => setSettings({...settings, monthFirst: !v})} yes="Day first (21/11)" no="Month first (11/21)" />

        <Text style={st.label}>List pages that were only added in the time searched</Text>
        <Text style={st.small}>A page added but not written on in the time searched still shows, marked “Page added”. Turn this off to see only pages with writing from then.</Text>
        <YesNo value={settings.added} onChange={v => setSettings({...settings, added: v})} />

        <Text style={st.label}>Read everything again</Text>
        <Text style={st.small}>
          SuperSearch remembers what it has read and only reads what has changed.{s ? ` Read so far: ${pl(s.notebooks, 'notebook')} (${pl(s.pages, 'page')}), ${pl(s.pdfs, 'PDF or book')} with notes, ${pl(s.files, 'name')}.` : ''} Reading it all again is only needed if something looks wrong.
        </Text>
        <View style={st.rowWrap}>
          <Btn label="Read all again" onPress={onReread} />
          <Btn label="Clear recent searches" onPress={() => setSettings({...settings, recent: []})} />
        </View>

        <Text style={st.h2}>Privacy</Text>
        <Text style={st.p}>SuperSearch only reads your files; it never changes them. What it remembers stays on this Supernote, outside the folders that sync, and nothing is sent anywhere. It has no internet access.</Text>
        <Text style={[st.small, {marginTop: 20}]}>
          SuperSearch {version} · {credit}
        </Text>
      </ScrollView>
    </View>
  );
}

/** Choose a span of days: tap the first, then the last. */
function DatesPage({busy, onDone, onCancel}: {busy: Set<DayKey>; onDone: (from: DayKey, to: DayKey) => void; onCancel: () => void}) {
  const [a, setA] = useState<DayKey | null>(null);
  const [b, setB] = useState<DayKey | null>(null);
  const [month, setMonth] = useState(() => firstOfMonth());
  const span = a ? ordered(a, b ?? a) : null;
  return (
    <View style={st.screen}>
      <Header
        title="Choose dates"
        right={
          <>
            <Btn label="Cancel" onPress={onCancel} />
            <Btn filled label="Done" onPress={() => span && onDone(span.from, span.to)} />
          </>
        }
      />
      <ScrollView contentContainerStyle={{padding: 22}}>
        <Text style={st.lede}>{!a ? 'Tap the first day.' : !b ? `From ${shortDay(a)}. Now tap the last day.` : `From ${shortDay(span!.from)} to ${shortDay(span!.to)}.`}</Text>
        <MonthCalendar month={month} setMonth={setMonth} from={a} to={b} busy={busy} onPick={k => (!a || b ? (setA(k), setB(null)) : setB(k))} />
        <Text style={st.small}>Tap a day again to start over. For one day, tap it twice.</Text>
      </ScrollView>
    </View>
  );
}

/** Asked once, when reading the handwriting on PDFs would take more than a minute. */
function InkAsk({pages, per, onChoose}: {pages: number; per: number; onChoose: (yes: boolean) => void}) {
  return (
    <View style={st.screen}>
      <Header title="Handwriting on PDFs" right={null} />
      <ScrollView contentContainerStyle={{padding: 22}}>
        <Text style={st.lede}>You have handwriting on {pl(pages, 'page')} of PDFs and books.</Text>
        <Text style={st.p}>
          SuperSearch can read it with the Supernote’s handwriting recognition, so your notes on PDFs can be searched too. On this Supernote that takes {minutes(per * pages)} ({(per / 1000).toFixed(1)} seconds a page), once. After that only pages you change are read again.
        </Text>
        <Text style={st.p}>You can search everything else straight away while it reads, and it carries on where it stopped each time you open SuperSearch. You can change this in Settings at any time.</Text>
        <View style={st.rowWrap}>
          <Btn filled label="Read them" onPress={() => onChoose(true)} />
          <Btn label="Not now" onPress={() => onChoose(false)} />
        </View>
      </ScrollView>
    </View>
  );
}

// ------------------------------------------------------------------ the screen
interface Active {
  q: string;
  when: When;
  scope: string | null;
  starred: boolean;
}

export function SearchScreen(props: SearchScreenProps): React.JSX.Element {
  const [page, setPage] = useState<'search' | 'settings' | 'dates' | 'leaveout'>('search');
  const [index, setIndexState] = useState<Index | null>(null);
  const [settings, setSettingsState] = useState<Settings>(DEFAULT_SETTINGS);
  const [progress, setProgress] = useState<{what: string; done: number; total: number} | null>(null);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState<Active | null>(null);
  const [when, setWhen] = useState<When>({kind: 'all'});
  const [scope, setScope] = useState<string | null>(null);
  const [starred, setStarred] = useState(false);
  const [menu, setMenu] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [month, setMonth] = useState(() => firstOfMonth());
  const [error, setError] = useState('');
  const [allowed, setAllowed] = useState(true);
  const [heads, setHeads] = useState<ListHit[]>([]);
  const [inkAsk, setInkAsk] = useState<{pages: number; per: number} | null>(null);
  const inkAnswer = useRef<((yes: boolean) => void) | null>(null);
  const indexRef = useRef<Index | null>(null);
  const settingsRef = useRef(settings);
  const running = useRef(false);
  const again = useRef<boolean | null>(null);
  const firstRun = useRef(true);

  // whatever is left out goes at once, also from a read already running when it was chosen
  const setIndex = (full: Index) => {
    const i = withoutLeftOut(full, settingsRef.current.leftOut);
    indexRef.current = i;
    setIndexState(i);
  };
  const setSettings = (s: Settings) => {
    const startInk = s.pdfInk === true && settingsRef.current.pdfInk !== true;
    settingsRef.current = s;
    setSettingsState(s);
    saveSettings(s).catch(() => {});
    if (startInk) refresh();
  };
  const toggleOut = (x: LeftOut) => {
    const now = settingsRef.current.leftOut;
    const leftOut = now.some(y => y.path === x.path) ? now.filter(y => y.path !== x.path) : [...now, x];
    setSettings({...settingsRef.current, leftOut});
    if (scope && isLeftOut(scope, leftOut)) {
      setScope(null);
      setActive(a => a && {...a, scope: null});
    }
    if (indexRef.current) setIndex(indexRef.current);
    refresh();
  };

  /** Bring the index up to date. One at a time: a request while one runs is done after it. */
  const refresh = async (fresh = false): Promise<void> => {
    if (running.current) {
      again.current = (again.current ?? false) || fresh;
      return;
    }
    running.current = true;
    try {
      const base = indexRef.current ?? (await loadIndex());
      if (!indexRef.current) setIndex(base);
      const open = await currentFile();
      if (firstRun.current && props.saveOpenNote && open && isNote(open)) await Promise.resolve(PluginNoteAPI.saveCurrentNote()).catch(() => {});
      firstRun.current = false;
      const next = await updateIndex(base, settingsRef.current, {
        fresh,
        openFile: open,
        onProgress: (what, done, total) => setProgress(total ? {what, done, total} : null),
        onReady: setIndex,
        decideInk: (pages, per) =>
          new Promise<boolean>(resolve => {
            inkAnswer.current = resolve;
            setInkAsk({pages, per});
          }),
      });
      setIndex(next);
      // a short first read of PDF handwriting needs no question: it is simply on from now
      if (settingsRef.current.pdfInk === null && inkCounts(next).total) setSettings({...settingsRef.current, pdfInk: true});
    } catch (e: any) {
      setError(`Couldn’t read your files: ${e?.message ?? e}`);
    } finally {
      setProgress(null);
      running.current = false;
    }
    if (again.current !== null) {
      const f = again.current;
      again.current = null;
      await refresh(f);
    }
  };

  useEffect(() => {
    (async () => {
      const s = await loadSettings();
      settingsRef.current = s;
      setSettingsState(s);
      props.headings?.().then(setHeads).catch(() => {});
      if (!(await grant())) {
        setAllowed(false);
        return;
      }
      await refresh();
    })();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Shown again by the host: catch up, queued behind a read already running (the first showing is the mount above).
  const shown = useRef(props.wake);
  useEffect(() => {
    if (props.wake === shown.current) return;
    shown.current = props.wake;
    if (allowed !== false) refresh();
  }, [props.wake]); // eslint-disable-line react-hooks/exhaustive-deps

  // The results follow the index (it grows while reading) and the options, without losing the chosen chip.
  const res = useMemo(
    () => (index && active ? search(index, active.q, {when: active.when, settings, headings: heads, scope: active.scope, starred: active.starred}) : null),
    [index, active, settings.fuzzy, settings.added, settings.sort, settings.monthFirst, settings.leftOut, heads], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const busy = useMemo(() => (index ? busyDays(index) : new Set<DayKey>()), [index, settings.monthFirst]); // eslint-disable-line react-hooks/exhaustive-deps
  const stats = useMemo(() => (index ? {...indexStats(index), ink: inkCounts(index)} : null), [index]);

  const go = (q: string, w: When = when, sc: string | null = scope, star: boolean = starred) => {
    setQuery(q);
    setMenu(false);
    setFilter('all');
    const t = q.trim();
    if (t) setSettings({...settingsRef.current, recent: [t, ...settingsRef.current.recent.filter(x => x.toLowerCase() !== t.toLowerCase())].slice(0, 8)});
    if (!t && w.kind === 'all' && !sc && !star) {
      setActive(null);
      setError('');
      return;
    }
    setActive({q, when: w, scope: sc, starred: star});
    setError('');
  };
  useEffect(() => {
    if (res && active && active.q.trim() && !res.words && !res.range) setError(`“${active.q}” can’t be searched. Type a word, a file name or a day.`);
  }, [res, active]);

  const pickWhen = (w: When) => {
    setWhen(w);
    go(query, w);
  };
  const stepDay = (n: number) => {
    if (!res?.day) return;
    const {rest} = splitQuery(res.query);
    go(`${rest ? rest + ' ' : ''}${shortDay(addDays(res.day, n), 'always')}`);
  };
  const searchIn = (path: string | null) => {
    setScope(path);
    go(query, when, path);
  };
  const open = (path: string, page: number) => {
    if (page < 0) return props.openFolder(path);
    const how = openHow(path);
    if (how === 'api') props.openFile(path, page);
    else if (how === 'viewer') props.openDocument(path);
    else props.openFolder(parentOf(path));
  };

  if (inkAsk)
    return (
      <InkAsk
        pages={inkAsk.pages}
        per={inkAsk.per}
        onChoose={yes => {
          setInkAsk(null);
          setSettings({...settingsRef.current, pdfInk: yes});
          inkAnswer.current?.(yes);
          inkAnswer.current = null;
        }}
      />
    );
  if (page === 'settings')
    return (
      <SettingsPage
        settings={settings}
        setSettings={setSettings}
        onBack={() => setPage('search')}
        index={index}
        version={props.version}
        credit={props.credit}
        onLeaveOut={() => setPage('leaveout')}
        onToggleOut={toggleOut}
        onReread={() => {
          setPage('search');
          refresh(true);
        }}
      />
    );
  if (page === 'leaveout') return <LeaveOutPage index={index} leftOut={settings.leftOut} onToggle={toggleOut} onDone={() => setPage('settings')} />;
  if (page === 'dates')
    return (
      <DatesPage
        busy={busy}
        onCancel={() => setPage('search')}
        onDone={(from, to) => {
          setPage('search');
          pickWhen({kind: 'custom', from, to});
        }}
      />
    );

  const counts = res ? countOf(res) : null;
  const inkLeft = settings.pdfInk !== false && stats && stats.ink.left > 0 ? stats.ink : null;
  const chips: [Filter, string][] = [
    ['folders', 'Folders'],
    ['notes', 'Notes'],
    ['docs', 'PDFs and books'],
    ['pictures', 'Pictures and other'],
    ['pages', 'Pages'],
  ];
  return (
    <View style={st.screen}>
      <Header
        title="SuperSearch"
        right={
          <>
            <Btn label="Settings" onPress={() => setPage('settings')} />
            {props.onBack ? <Btn label="Back" onPress={props.onBack} /> : null}
            <Btn label="Close" onPress={props.onClose} />
          </>
        }
      />
      <ScrollView contentContainerStyle={{padding: 22, paddingBottom: 60}} keyboardShouldPersistTaps="handled">
        <View style={[st.rowWrap, {alignItems: 'center', flexWrap: 'nowrap'}]}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={() => go(query)}
            placeholder="Words, a file name, or a day"
            placeholderTextColor="#777777"
            showSoftInputOnFocus
            returnKeyType="search"
            autoCorrect={false}
            autoCapitalize="none"
            style={st.input}
          />
          {query ? <Btn label="✕" onPress={() => go('')} /> : null}
          <Btn filled label="Search" onPress={() => go(query)} />
        </View>

        <View style={[st.rowWrap, {alignItems: 'center'}]}>
          <Pressable onPress={() => setMenu(x => !x)} style={st.dd}>
            <Text style={st.ddLabel}>When</Text>
            <Text style={st.ddValue}>{whenLabel(when)} ▾</Text>
          </Pressable>
          <Pressable onPress={() => setSettings({...settings, sort: settings.sort === 'best' ? 'newest' : 'best'})} style={st.dd}>
            <Text style={st.ddLabel}>Order</Text>
            <Text style={st.ddValue}>{settings.sort === 'best' ? 'Best match' : 'Newest first'} ⇅</Text>
          </Pressable>
          <Tick on={settings.fuzzy} label="Close matches" onPress={() => setSettings({...settings, fuzzy: !settings.fuzzy})} />
          <Tick
            on={starred}
            label="⛤ Starred pages"
            onPress={() => {
              setStarred(!starred);
              go(query, when, scope, !starred);
            }}
          />
        </View>
        {menu && (
          <View style={st.menu}>
            {(
              [
                [{kind: 'all'}, 'All time', ''],
                [{kind: 'week'}, 'Last week', 'the past 7 days'],
                [{kind: 'month'}, 'Last month', 'the past 30 days'],
              ] as [When, string, string][]
            ).map(([w, l, sub]) => (
              <Pressable key={l} onPress={() => pickWhen(w)} style={st.menuRow}>
                <Text style={[st.menuText, when.kind === w.kind && {fontWeight: '700'}]}>
                  {when.kind === w.kind ? '✓ ' : ''}
                  {l}
                </Text>
                {sub ? <Text style={st.small}>{sub}</Text> : null}
              </Pressable>
            ))}
            <Pressable
              onPress={() => {
                setMenu(false);
                setPage('dates');
              }}
              style={[st.menuRow, {borderBottomWidth: 0}]}>
              <Text style={[st.menuText, when.kind === 'custom' && {fontWeight: '700'}]}>{when.kind === 'custom' ? `✓ ${whenLabel(when)}` : 'Choose dates…'}</Text>
              <Text style={st.small}>from and to, on a calendar</Text>
            </Pressable>
          </View>
        )}
        {scope ? (
          <View style={[st.rowWrap, {alignItems: 'center'}]}>
            <Chip on label={`In ${scope.replace(/^\/storage\/emulated\/0\//, '')}  ✕`} onPress={() => searchIn(null)} />
          </View>
        ) : null}

        {error ? <Text style={[st.p, {color: INK, fontWeight: '600'}]}>{error}</Text> : null}
        {!allowed && <Text style={[st.p, {color: INK, fontWeight: '600'}]}>SuperSearch needs permission to read your files. Allow file access in Settings → Apps → Plugins.</Text>}
        {progress && (
          <Text style={st.small}>
            {progress.what}… {progress.done.toLocaleString()} of {progress.total.toLocaleString()}. You can search while it reads.
          </Text>
        )}

        {res ? (
          <>
            {res.day ? (
              <View style={[st.rowWrap, {alignItems: 'center', flexWrap: 'nowrap', marginTop: 12}]}>
                <Btn small label="‹" onPress={() => stepDay(-1)} />
                <Text style={st.dayTitle}>{longDay(res.day)}</Text>
                <Btn small label="›" onPress={() => stepDay(1)} />
              </View>
            ) : res.range ? (
              <Text style={st.h2}>{res.range.from === res.range.to ? longDay(res.range.from) : `${shortDay(res.range.from)} – ${shortDay(res.range.to)}`}</Text>
            ) : null}
            <View style={[st.rowWrap, {marginTop: 12}]}>
              <Chip label="Everything" on={filter === 'all'} onPress={() => setFilter('all')} />
              {chips.map(([f, l]) => (
                <Chip key={f} label={`${l} · ${counts![f]}`} on={filter === f} onPress={() => setFilter(f)} />
              ))}
            </View>
            {inkLeft ? (
              <Text style={st.small}>
                Your handwriting on PDFs and books: {inkRead(inkLeft)} so far. Results from the rest will follow.
              </Text>
            ) : null}
            <Text style={st.p}>{counts!.all ? `${pl(counts!.all, 'result')}. Tap one to open it.` : 'Nothing found. Settings explains what SuperSearch can and cannot see.'}</Text>
            <ResultList res={res} filter={filter} open={open} onScope={searchIn} />
          </>
        ) : (
          <>
            {settings.recent.length > 0 && (
              <>
                <Label left="Recent searches" />
                <View style={st.rowWrap}>
                  {settings.recent.map(q => (
                    <Chip key={q} label={q} onPress={() => go(q)} />
                  ))}
                </View>
              </>
            )}
            <Label left="Or tap a day · a dot means you wrote that day" />
            <MonthCalendar month={month} setMonth={setMonth} busy={busy} onPick={k => go(shortDay(k, 'always'))} />
            <View style={st.rowWrap}>
              <Btn label="Today" onPress={() => go('today')} />
              <Btn label="Yesterday" onPress={() => go('yesterday')} />
            </View>
            {stats && !progress ? (
              <Text style={st.small}>
                Up to date: {pl(stats.notebooks, 'notebook')} ({pl(stats.pages, 'page')}), {pl(stats.pdfs, 'PDF or book')} with your notes, {pl(stats.files, 'name')}.
                {inkLeft ? ` Your handwriting on PDFs and books: ${inkRead(inkLeft)}; reading carries on each time you open SuperSearch.` : ''}
              </Text>
            ) : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#ffffff'},
  header: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: 22, paddingTop: 16, paddingBottom: 12, borderBottomWidth: 1.5, borderColor: '#c8c8c8', minHeight: 86},
  title: {flex: 1, fontSize: 30, fontWeight: '700', color: INK},
  lede: {fontSize: 24, fontWeight: '600', color: INK, marginBottom: 10},
  h2: {fontSize: 26, fontWeight: '700', color: INK, marginTop: 22, marginBottom: 8},
  dayTitle: {flex: 1, textAlign: 'center', fontSize: 26, fontWeight: '700', color: INK, marginRight: 10},
  p: {fontSize: 19, color: GREY, lineHeight: 28, marginBottom: 10, marginTop: 4},
  bullet: {fontSize: 19, color: INK, lineHeight: 28, marginBottom: 8, paddingLeft: 6},
  label: {fontSize: 21, fontWeight: '600', color: INK, marginTop: 14, marginBottom: 4},
  small: {fontSize: 17, color: GREY, lineHeight: 25, marginBottom: 8},
  more: {fontSize: 19, color: INK, fontWeight: '600', textDecorationLine: 'underline'},
  rowWrap: {flexDirection: 'row', flexWrap: 'wrap', marginTop: 8},
  btn: {minHeight: 58, minWidth: 58, paddingHorizontal: 20, justifyContent: 'center', alignItems: 'center', borderWidth: 2, borderColor: INK, borderRadius: 12, backgroundColor: '#ffffff', marginRight: 10, marginBottom: 10},
  btnSmall: {minHeight: 48, minWidth: 48, paddingHorizontal: 14, marginBottom: 0},
  btnText: {fontSize: 21, fontWeight: '600', color: INK},
  input: {flex: 1, minHeight: 64, fontSize: 23, borderWidth: 2, borderColor: INK, borderRadius: 12, paddingHorizontal: 16, color: INK, marginRight: 10, marginBottom: 10},
  chip: {borderWidth: 1.5, borderColor: '#888888', borderRadius: 24, paddingHorizontal: 16, paddingVertical: 8, marginRight: 10, marginBottom: 10, backgroundColor: '#ffffff'},
  chipText: {fontSize: 18, color: INK},
  dd: {minHeight: 54, borderWidth: 2, borderColor: INK, borderRadius: 12, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, marginRight: 14, marginBottom: 10},
  ddLabel: {fontSize: 19, color: GREY, marginRight: 12},
  ddValue: {fontSize: 20, fontWeight: '700', color: INK},
  tick: {flexDirection: 'row', alignItems: 'center', minHeight: 54, marginBottom: 10, marginRight: 22},
  box: {width: 32, height: 32, borderWidth: 2, borderColor: INK, borderRadius: 6, alignItems: 'center', justifyContent: 'center', marginRight: 10},
  tickText: {fontSize: 20, color: INK},
  menu: {borderWidth: 2, borderColor: INK, borderRadius: 12, marginBottom: 12, maxWidth: 460},
  menuRow: {paddingHorizontal: 18, paddingVertical: 12, borderBottomWidth: 1, borderColor: '#cccccc'},
  menuText: {fontSize: 21, color: INK},
  lbl: {flexDirection: 'row', justifyContent: 'space-between', marginTop: 20, marginBottom: 6},
  lblText: {fontSize: 16, letterSpacing: 2, color: GREY, fontWeight: '600'},
  cal: {borderWidth: 2, borderColor: INK, borderRadius: 14, padding: 14, marginTop: 6, marginBottom: 10},
  calHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8},
  calTitle: {fontSize: 24, fontWeight: '700', color: INK},
  calRow: {flexDirection: 'row'},
  calDow: {flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '600', color: GREY, marginBottom: 4},
  calCell: {flex: 1, height: 58, alignItems: 'center', justifyContent: 'center', borderRadius: 10, margin: 2},
  calNum: {fontSize: 21, color: INK},
  dot: {width: 7, height: 7, borderRadius: 4, marginTop: 3},
  row: {flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderColor: '#dddddd'},
  ic: {width: 44, textAlign: 'center', fontSize: 24, color: INK, marginRight: 10},
  thumb: {width: 44, height: 58, borderWidth: 1, borderColor: LINE, marginRight: 10},
  rowName: {fontSize: 21, fontWeight: '500', color: INK},
  rowPath: {fontSize: 16, color: GREY, marginTop: 2},
  card: {borderWidth: 2, borderColor: INK, borderRadius: 14, padding: 16, marginBottom: 14},
  noteName: {fontSize: 23, fontWeight: '700', color: INK},
  folder: {fontSize: 16, color: GREY, marginBottom: 6},
  pageRow: {borderTopWidth: 1, borderColor: LINE, paddingVertical: 12},
  pageNo: {fontSize: 20, fontWeight: '700', color: INK, marginRight: 12},
  why: {fontSize: 16, color: INK, borderWidth: 1.5, borderColor: '#888888', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 3, marginRight: 8, marginTop: 4, overflow: 'hidden'},
  whyStrong: {borderColor: INK, fontWeight: '700'},
  snip: {fontSize: 18, color: GREY, lineHeight: 26, marginTop: 6},
  hit: {color: INK, fontWeight: '700', textDecorationLine: 'underline'},
});
