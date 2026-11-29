/**
 * SuperSearch's screen: one search box for words, a file name or a day, a When menu, a Close matches
 * tick box, then results in this order: folders, files by name, pages with the words inside them (or,
 * for a day, the pages from that day), writing on PDFs, pages that mention the day, keywords, headings.
 * With nothing typed: recent searches and a month calendar with a dot on each day that has writing.
 *
 * Shared with SuperHubOne (a copy in its src/supersearch/, made by tools/sync-supersearch.sh).
 */
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {PluginManager} from 'sn-plugin-lib';

import {addDays, dateOf, DayKey, keyOf, longDay, MONTH_NAMES, splitQuery} from './dates';
import {
  busyDays,
  countOf,
  DEFAULT_SETTINGS,
  FileHit,
  Index,
  indexStats,
  ListHit,
  loadIndex,
  loadSettings,
  NameHit,
  Results,
  saveSettings,
  search,
  Seg,
  Settings,
  updateIndex,
  When,
} from './engine';

const INK = '#000000';
const GREY = '#555555';
const LINE = '#bbbbbb';
const SHOW = 20;

export interface SearchScreenProps {
  /** Leave the plugin. */
  onClose: () => void;
  /** Back to the page that opened it (SuperHubOne's home screen). */
  onBack?: () => void;
  /** Open a note or document at a page (1-based; 0 = where it was left). */
  openFile: (path: string, page: number) => void;
  openFolder: (path: string) => void;
  /** Headings already read by the host plugin, to search too. */
  headings?: () => Promise<ListHit[]>;
  version: string;
  /** "SuperSearch … · MIT licence · github…" line in the settings. */
  credit: string;
}

type Filter = 'all' | 'folders' | 'notes' | 'docs' | 'pictures' | 'pages';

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

const whenLabel = (w: When) =>
  w.kind === 'all' ? 'All time' : w.kind === 'week' ? 'Last week' : w.kind === 'month' ? 'Last month' : `${short(w.from)} – ${short(w.to)}`;
function short(k: DayKey): string {
  const d = dateOf(k);
  return `${d.getDate()} ${MONTH_NAMES[d.getMonth()].slice(0, 3)}${d.getFullYear() === new Date().getFullYear() ? '' : ' ' + d.getFullYear()}`;
}
const dayText = (k: DayKey) => {
  const d = dateOf(k);
  return `${d.getDate()} ${MONTH_NAMES[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`;
};

// ------------------------------------------------------------------ small parts
function Btn({label, onPress, primary, on, small}: {label: string; onPress: () => void; primary?: boolean; on?: boolean; small?: boolean}) {
  const filled = primary || on;
  return (
    <Pressable onPress={onPress} style={[st.btn, small && st.btnSmall, filled && {backgroundColor: INK}]}>
      <Text style={[st.btnText, small && {fontSize: 19}, filled && {color: '#ffffff'}]}>{label}</Text>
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
function MonthCalendar({month, setMonth, picked, until, busy, onPick}: {month: Date; setMonth: (d: Date) => void; picked: DayKey | null; until?: DayKey | null; busy: Set<DayKey>; onPick: (k: DayKey) => void}) {
  const y = month.getFullYear(), m = month.getMonth();
  const lead = (new Date(y, m, 1).getDay() + 6) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({length: days}, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const today = keyOf(new Date());
  const lo = picked && until ? (picked < until ? picked : until) : picked, hi = picked && until ? (picked < until ? until : picked) : picked;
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
            const on = !!lo && !!hi && k >= lo && k <= hi;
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

function NameRow({h, onPress}: {h: NameHit; onPress: () => void}) {
  return (
    <Pressable onPress={onPress} style={st.row}>
      {h.kind === 'picture' ? (
        <Image source={{uri: 'file://' + h.path}} style={st.thumb} resizeMode="cover" resizeMethod="resize" fadeDuration={0} />
      ) : (
        <Text style={st.ic}>{GLYPH[h.kind]}</Text>
      )}
      <View style={{flex: 1}}>
        <Text style={[st.rowName, h.exact && {fontWeight: '700'}]} numberOfLines={1}>
          {h.name}
        </Text>
        <Text style={st.rowPath} numberOfLines={1}>
          {h.folder}
          {h.why ? ` · ${h.why}` : ''}
        </Text>
      </View>
    </Pressable>
  );
}

function FileCard({h, onOpen}: {h: FileHit; onOpen: (p: number) => void}) {
  return (
    <View style={st.card}>
      <Pressable onPress={() => onOpen(0)}>
        <Text style={st.noteName}>{h.name}</Text>
        <Text style={st.folder}>
          {h.folder}
          {h.note ? ` · ${h.note}` : ''}
        </Text>
      </Pressable>
      {h.pages.map(pg => (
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
          <Snip segs={pg.snip} />
        </Pressable>
      ))}
    </View>
  );
}

/** A list that shows its first 20 and a "Show all" button. */
function More<T>({items, render}: {items: T[]; render: (t: T, i: number) => React.ReactNode}) {
  const [all, setAll] = useState(false);
  const list = all ? items : items.slice(0, SHOW);
  return (
    <View>
      {list.map(render)}
      {items.length > SHOW && !all ? (
        <Pressable onPress={() => setAll(true)} style={{paddingVertical: 12}}>
          <Text style={[st.p, {color: INK, fontWeight: '600', textDecorationLine: 'underline', marginBottom: 0}]}>Show all {items.length}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

// ------------------------------------------------------------------ results
function ResultList({res, filter, props}: {res: Results; filter: Filter; props: SearchScreenProps}) {
  const show = (f: Filter) => filter === 'all' || filter === f;
  const files = res.files.filter(f => filter === 'all' || (filter === 'notes' && f.kind === 'note') || (filter === 'docs' && f.kind === 'doc') || (filter === 'pictures' && (f.kind === 'picture' || f.kind === 'other')));
  const oneDay = !!res.range && res.range.from === res.range.to;
  const openName = (h: NameHit) => (h.kind === 'folder' ? props.openFolder(h.path) : h.kind === 'note' || h.kind === 'doc' ? props.openFile(h.path, 0) : props.openFolder(h.path.slice(0, h.path.lastIndexOf('/'))));
  const pagesOf = (l: FileHit[]) => l.reduce((a, h) => a + h.pages.length, 0);
  const pl = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  return (
    <View>
      {show('folders') && res.folders.length > 0 && (
        <>
          <Label left={res.words ? 'Folders' : 'Folders named for this day'} right={String(res.folders.length)} />
          <More items={res.folders} render={(h, i) => <NameRow key={i} h={h} onPress={() => openName(h)} />} />
        </>
      )}
      {files.length > 0 && (
        <>
          <Label left={res.words ? 'Files by name' : 'Files named for this day'} right={String(files.length)} />
          <More items={files} render={(h, i) => <NameRow key={i} h={h} onPress={() => openName(h)} />} />
        </>
      )}
      {show('pages') && res.pages.length > 0 && (
        <>
          <Label left={res.words ? 'Written inside your files' : oneDay ? 'Pages from that day' : 'Pages from that time'} right={pl(pagesOf(res.pages), 'page')} />
          <More items={res.pages} render={(h, i) => <FileCard key={i} h={h} onOpen={p => props.openFile(h.open, p)} />} />
        </>
      )}
      {show('docs') && res.pdf.length > 0 && (
        <>
          <Label left={res.words ? 'Your writing on PDFs and books' : oneDay ? 'PDFs and books written on that day' : 'PDFs and books written on then'} right={String(res.pdf.length)} />
          <More items={res.pdf} render={(h, i) => <FileCard key={i} h={h} onOpen={p => props.openFile(h.open, p)} />} />
        </>
      )}
      {show('pages') && res.mentions.length > 0 && (
        <>
          <Label left={oneDay ? `Mentions ${short(res.range!.from)}` : 'Mentions a day in that time'} right={pl(pagesOf(res.mentions), 'page')} />
          <More items={res.mentions} render={(h, i) => <FileCard key={i} h={h} onOpen={p => props.openFile(h.open, p)} />} />
        </>
      )}
      {show('pages') && res.keywords.length + res.headings.length > 0 && (
        <>
          <Label left="Keywords and headings" right={String(res.keywords.length + res.headings.length)} />
          <More
            items={[...res.keywords.map(k => ({...k, g: '#'})), ...res.headings.map(k => ({...k, g: '≣'}))]}
            render={(k, i) => (
              <Pressable key={i} onPress={() => props.openFile(k.path, k.p)} style={st.row}>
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
        </>
      )}
    </View>
  );
}

// ------------------------------------------------------------------ settings
function SettingsPage({settings, setSettings, onBack, onReread, index, version, credit}: {settings: Settings; setSettings: (s: Settings) => void; onBack: () => void; onReread: () => void; index: Index | null; version: string; credit: string}) {
  const s = index ? indexStats(index) : null;
  const ink = index?.ink;
  return (
    <View style={st.screen}>
      <Header title="SuperSearch settings" right={<Btn primary label="Done" onPress={onBack} />} />
      <ScrollView contentContainerStyle={{padding: 22, paddingBottom: 60}}>
        <Text style={st.h2}>What it searches</Text>
        <Text style={st.bullet}>• Names of every folder and file in Note, Document, MyStyle, EXPORT, INBOX and SCREENSHOT, pictures included.</Text>
        <Text style={st.bullet}>• Inside notebooks: your handwriting (in real-time recognition notebooks), typed text boxes and keywords.</Text>
        <Text style={st.bullet}>• Your writing on PDFs and books, read by the Supernote’s own handwriting recognition (see Options).</Text>
        <Text style={st.bullet}>• Days: type a day (“nov 21”, “21/11”, “2026-11-21”, “yesterday”, “monday”) or tap one on the calendar. Words and a day together (“banana nov 21”) find pages from that day with those words.</Text>
        <Text style={st.p}>Results come in this order: folders, files by name, then pages with the words inside them. Names and words match from their start, so “bana” finds banana. Put words in quotes to find them side by side (“ice cream”).</Text>

        <Text style={st.h2}>How days are found</Text>
        <Text style={st.bullet}>• Named for the day: a file or folder whose name is a date, such as nov 21, nov_21, 2026-11-21 or the Supernote’s own 20261121_142036.</Text>
        <Text style={st.bullet}>• Dated on the page: a date you wrote in the first two lines of a page.</Text>
        <Text style={st.bullet}>• Written: when you first wrote on a page and when you last changed it. Real-time recognition notebooks record both.</Text>
        <Text style={st.bullet}>• Page added: when the page was added to the notebook, or when you started writing on a PDF page. Every notebook records this.</Text>
        <Text style={st.bullet}>• Mentions: a page that has the date written anywhere on it.</Text>

        <Text style={st.h2}>What it can’t know</Text>
        <Text style={st.bullet}>• Standard notebooks (not real-time recognition) keep no text and no record of when you wrote, only when each page was added. Their names, keywords and text boxes are still found.</Text>
        <Text style={st.bullet}>• Each page keeps only when it was first written and when it last changed, not a time for each line. A later change replaces the earlier one.</Text>
        <Text style={st.bullet}>• What is inside PDFs, books and pictures is not searched, only their names and your own writing on them.</Text>
        <Text style={st.bullet}>• Handwriting is found only as well as the recognition read it. Close matches helps with small misreadings.</Text>

        <Text style={st.h2}>Options</Text>
        <Text style={st.label}>List pages that were only added in the time searched</Text>
        <Text style={st.small}>A page added on the day but not written on still shows, marked “Page added”. Turn this off to see only pages with writing from then.</Text>
        <View style={st.rowWrap}>
          <Btn label="Yes" on={settings.added} onPress={() => setSettings({...settings, added: true})} />
          <Btn label="No" on={!settings.added} onPress={() => setSettings({...settings, added: false})} />
        </View>
        <Text style={st.label}>Read my handwriting on PDFs and books</Text>
        <Text style={st.small}>
          Uses the Supernote’s handwriting recognition on each page you wrote on, once, and again only when the page changes.
          {ink ? ` Last time: ${ink.pages} page${ink.pages === 1 ? '' : 's'} in ${(ink.ms / 1000).toFixed(1)} s${ink.pages ? ` (${(ink.ms / 1000 / Math.max(1, ink.pages)).toFixed(1)} s a page)` : ''}${ink.failed ? `, ${ink.failed} couldn’t be read` : ''}.` : ''}
        </Text>
        <View style={st.rowWrap}>
          <Btn label="Yes" on={settings.pdfInk} onPress={() => setSettings({...settings, pdfInk: true})} />
          <Btn label="No" on={!settings.pdfInk} onPress={() => setSettings({...settings, pdfInk: false})} />
        </View>

        <Text style={st.label}>Read everything again</Text>
        <Text style={st.small}>
          SuperSearch remembers what it has read and only reads files that have changed.{s ? ` Read so far: ${s.notebooks} notebooks (${s.pages} pages), ${s.pdfs} PDFs and books with writing, ${s.files} names.` : ''} Reading it all again is only needed if something looks wrong.
        </Text>
        <View style={st.rowWrap}>
          <Btn label="Read all again" onPress={onReread} />
        </View>
        <Text style={st.label}>Recent searches</Text>
        <View style={st.rowWrap}>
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
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const pick = (k: DayKey) => {
    if (!a || b) {
      setA(k);
      setB(null);
    } else setB(k);
  };
  const lo = a && b ? (a < b ? a : b) : a, hi = a && b ? (a < b ? b : a) : a;
  return (
    <View style={st.screen}>
      <Header
        title="Choose dates"
        right={
          <>
            <Btn label="Cancel" onPress={onCancel} />
            <Btn primary label="Done" onPress={() => lo && hi && onDone(lo, hi)} />
          </>
        }
      />
      <ScrollView contentContainerStyle={{padding: 22}}>
        <Text style={st.lede}>{!a ? 'Tap the first day.' : !b ? `From ${short(a)}. Now tap the last day.` : `From ${short(lo!)} to ${short(hi!)}.`}</Text>
        <MonthCalendar month={month} setMonth={setMonth} picked={a} until={b} busy={busy} onPick={pick} />
        <Text style={st.small}>Tap a day again to start over. One day on its own is fine: tap it, then tap it again.</Text>
      </ScrollView>
    </View>
  );
}

// ------------------------------------------------------------------ the screen
export function SearchScreen(props: SearchScreenProps): React.JSX.Element {
  const [page, setPage] = useState<'search' | 'settings' | 'dates'>('search');
  const [index, setIndex] = useState<Index | null>(null);
  const [settings, setSettingsState] = useState<Settings>(DEFAULT_SETTINGS);
  const [progress, setProgress] = useState<{what: string; done: number; total: number} | null>(null);
  const [query, setQuery] = useState('');
  const [res, setRes] = useState<Results | null>(null);
  const [when, setWhen] = useState<When>({kind: 'all'});
  const [menu, setMenu] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [error, setError] = useState('');
  const [allowed, setAllowed] = useState(true);
  const [heads, setHeads] = useState<ListHit[]>([]);
  const last = useRef<{q: string; w: When} | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const run = useCallback(
    (q: string, w: When, idx: Index | null, s: Settings, h: ListHit[]) => {
      if (!idx) return;
      const r = search(idx, q, w, s, h);
      last.current = {q, w};
      setRes(r.words || r.range ? r : null);
      setFilter('all');
      setError(!q.trim() && w.kind === 'all' ? '' : r.words || r.range ? '' : `“${q}” can’t be searched. Type a word, a file name or a day.`);
    },
    [],
  );

  const refresh = useCallback(async (fresh = false) => {
    const base = await loadIndex();
    if (!fresh) setIndex(i => i ?? base);
    try {
      const next = await updateIndex(base, settingsRef.current, (what, done, total) => setProgress(total ? {what, done, total} : null), fresh, setIndex);
      setIndex(next);
    } catch (e: any) {
      setError(`Couldn’t read your files: ${e?.message ?? e}`);
    }
    setProgress(null);
  }, []);

  useEffect(() => {
    (async () => {
      setSettingsState(await loadSettings());
      props.headings?.().then(setHeads).catch(() => {});
      if (!(await grant())) {
        setAllowed(false);
        return;
      }
      await refresh();
    })();
  }, [refresh]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fresh results when the index or the options change under a search on screen.
  useEffect(() => {
    if (last.current && index) run(last.current.q, last.current.w, index, settings, heads);
  }, [index, settings.added, settings.fuzzy, heads]); // eslint-disable-line react-hooks/exhaustive-deps

  const setSettings = (s: Settings) => {
    const reread = s.pdfInk && !settings.pdfInk;
    setSettingsState(s);
    settingsRef.current = s;
    saveSettings(s).catch(() => {});
    if (reread) refresh();
  };
  const go = (q: string, w: When = when) => {
    setQuery(q);
    setMenu(false);
    const t = q.trim();
    if (t) {
      const recent = [t, ...settings.recent.filter(x => x.toLowerCase() !== t.toLowerCase())].slice(0, 8);
      setSettings({...settings, recent});
    }
    if (!t && w.kind === 'all') {
      setRes(null);
      last.current = null;
      setError('');
      return;
    }
    run(q, w, index, settings, heads);
  };
  const pickWhen = (w: When) => {
    setWhen(w);
    setMenu(false);
    go(query, w);
  };
  const stepDay = (n: number) => {
    if (!res?.day) return;
    const {rest} = splitQuery(res.query);
    go(`${rest ? rest + ' ' : ''}${dayText(addDays(res.day, n))}`);
  };

  const busy = useMemo(() => (index ? busyDays(index) : new Set<DayKey>()), [index]);
  const counts = res ? countOf(res) : null;
  const total = counts ? counts.folders + counts.notes + counts.docs + counts.pictures + counts.pages : 0;

  if (page === 'settings')
    return (
      <SettingsPage
        settings={settings}
        setSettings={setSettings}
        onBack={() => setPage('search')}
        index={index}
        version={props.version}
        credit={props.credit}
        onReread={() => {
          setPage('search');
          refresh(true);
        }}
      />
    );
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

  const yesterday = keyOf(new Date(Date.now() - 864e5));
  const stats = index ? indexStats(index) : null;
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
          <Btn primary label="Search" onPress={() => go(query)} />
        </View>

        <View style={[st.rowWrap, {alignItems: 'center'}]}>
          <Pressable onPress={() => setMenu(m => !m)} style={st.dd}>
            <Text style={st.ddLabel}>When</Text>
            <Text style={st.ddValue}>{whenLabel(when)} ▾</Text>
          </Pressable>
          <Pressable onPress={() => setSettings({...settings, fuzzy: !settings.fuzzy})} style={st.tick}>
            <View style={[st.box, settings.fuzzy && {backgroundColor: INK}]}>{settings.fuzzy ? <Text style={{color: '#ffffff', fontSize: 20, fontWeight: '700'}}>✓</Text> : null}</View>
            <Text style={st.tickText}>Close matches</Text>
          </Pressable>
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

        {error ? <Text style={[st.p, {color: INK, fontWeight: '600'}]}>{error}</Text> : null}
        {!allowed && <Text style={[st.p, {color: INK, fontWeight: '600'}]}>SuperSearch needs permission to read your files. Allow file access in Settings → Apps → Plugins.</Text>}
        {progress && (
          <Text style={st.small}>
            {progress.what}… {progress.done} of {progress.total}
          </Text>
        )}

        {res ? (
          <>
            {res.day && (
              <View style={[st.rowWrap, {alignItems: 'center', flexWrap: 'nowrap', marginTop: 12}]}>
                <Btn small label="‹" onPress={() => stepDay(-1)} />
                <Text style={st.dayTitle}>{longDay(res.day)}</Text>
                <Btn small label="›" onPress={() => stepDay(1)} />
              </View>
            )}
            {!res.day && res.range && <Text style={st.h2}>{res.range.from === res.range.to ? longDay(res.range.from) : `${short(res.range.from)} – ${short(res.range.to)}`}</Text>}
            <View style={[st.rowWrap, {marginTop: 12}]}>
              <Chip label="Everything" on={filter === 'all'} onPress={() => setFilter('all')} />
              <Chip label={`Folders · ${counts!.folders}`} on={filter === 'folders'} onPress={() => setFilter('folders')} />
              <Chip label={`Notes · ${counts!.notes}`} on={filter === 'notes'} onPress={() => setFilter('notes')} />
              <Chip label={`PDFs and books · ${counts!.docs}`} on={filter === 'docs'} onPress={() => setFilter('docs')} />
              <Chip label={`Pictures and other · ${counts!.pictures}`} on={filter === 'pictures'} onPress={() => setFilter('pictures')} />
              <Chip label={`Pages · ${counts!.pages}`} on={filter === 'pages'} onPress={() => setFilter('pages')} />
            </View>
            <Text style={st.p}>{total ? `${total} result${total === 1 ? '' : 's'}. Tap one to open it.` : 'Nothing found. Settings explains what SuperSearch can and cannot see.'}</Text>
            <ResultList res={res} filter={filter} props={props} />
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
            <MonthCalendar month={month} setMonth={setMonth} picked={null} busy={busy} onPick={k => go(dayText(k))} />
            <View style={st.rowWrap}>
              <Btn label="Today" onPress={() => go('today')} />
              <Btn label="Yesterday" onPress={() => go(dayText(yesterday))} />
            </View>
            {stats && !progress ? (
              <Text style={st.small}>
                Up to date: {stats.notebooks} notebooks ({stats.pages} pages), {stats.pdfs} PDFs and books with your writing, {stats.files} names. Files that changed are read again each time you open SuperSearch.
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
  header: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: 22, paddingTop: 16, paddingBottom: 12, borderBottomWidth: 1.5, borderColor: '#c8c8c8'},
  title: {flex: 1, fontSize: 30, fontWeight: '700', color: INK},
  lede: {fontSize: 24, fontWeight: '600', color: INK, marginBottom: 10},
  h2: {fontSize: 26, fontWeight: '700', color: INK, marginTop: 22, marginBottom: 8},
  dayTitle: {flex: 1, textAlign: 'center', fontSize: 26, fontWeight: '700', color: INK, marginRight: 10},
  p: {fontSize: 19, color: GREY, lineHeight: 28, marginBottom: 10, marginTop: 4},
  bullet: {fontSize: 19, color: INK, lineHeight: 28, marginBottom: 8, paddingLeft: 6},
  label: {fontSize: 21, fontWeight: '600', color: INK, marginTop: 14, marginBottom: 4},
  small: {fontSize: 17, color: GREY, lineHeight: 25, marginBottom: 8},
  rowWrap: {flexDirection: 'row', flexWrap: 'wrap', marginTop: 8},
  btn: {minHeight: 58, minWidth: 58, paddingHorizontal: 20, justifyContent: 'center', alignItems: 'center', borderWidth: 2, borderColor: INK, borderRadius: 12, backgroundColor: '#ffffff', marginRight: 10, marginBottom: 10},
  btnSmall: {minHeight: 48, minWidth: 48, paddingHorizontal: 14, marginBottom: 0},
  btnText: {fontSize: 21, fontWeight: '600', color: INK},
  input: {flex: 1, minHeight: 64, fontSize: 23, borderWidth: 2, borderColor: INK, borderRadius: 12, paddingHorizontal: 16, color: INK, marginRight: 10, marginBottom: 10},
  chip: {borderWidth: 1.5, borderColor: '#888888', borderRadius: 24, paddingHorizontal: 16, paddingVertical: 8, marginRight: 10, marginBottom: 10, backgroundColor: '#ffffff'},
  chipText: {fontSize: 18, color: INK},
  dd: {minHeight: 54, borderWidth: 2, borderColor: INK, borderRadius: 12, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, marginRight: 18, marginBottom: 10},
  ddLabel: {fontSize: 19, color: GREY, marginRight: 12},
  ddValue: {fontSize: 20, fontWeight: '700', color: INK},
  tick: {flexDirection: 'row', alignItems: 'center', minHeight: 54, marginBottom: 10},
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
