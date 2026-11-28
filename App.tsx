/**
 * Daytrace: find what you wrote on a given day.
 *
 * Search: a search box ("27 Nov", "2026-11-27", "yesterday", "monday"), Today / Yesterday, and a month
 * calendar with a dot on each day that has writing. Results list every page connected with the day,
 * notebook by notebook, with why it matched; tap a page to open it there.
 * Settings: how it works and what it can't know, one option, and reading the notebooks again.
 */
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {PluginFileAPI, PluginManager} from 'sn-plugin-lib';

import {dateOf, DayKey, keyOf, longDay, MONTH_NAMES, parseQuery} from './src/dates';
import {busyDays, DEFAULT_SETTINGS, Index, loadIndex, loadSettings, NoteHit, PageHit, saveSettings, search, Settings, updateIndex} from './src/notebooks';

const INK = '#000000';
const GREY = '#555555';
const VERSION = '1.0.0';

const hm = (ms: number) => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

function reasonText(r: PageHit['reasons'][number], day: DayKey): string {
  const d = dateOf(day);
  switch (r.kind) {
    case 'written':
      return `Dated ${d.getDate()} ${MONTH_NAMES[d.getMonth()].slice(0, 3)} on the page`;
    case 'named':
      return 'Notebook named for this day';
    case 'first':
      return r.until ? `Written ${hm(r.at!)}–${hm(r.until)}` : `First written ${hm(r.at!)}`;
    case 'last':
      return `Last changed ${hm(r.at!)}`;
    case 'added':
      return `Page added ${hm(r.at!)}`;
  }
}

async function grant(): Promise<boolean> {
  const p = 'plugin.permission.FILE:READ';
  try {
    if ((await PluginManager.hasPermission(p)) === 1) return true;
    const r = await PluginManager.requestPermission(p, 'Daytrace reads your notebooks to find the pages you wrote on a given day. It never changes them.');
    return r === 1 || r === 2;
  } catch {
    return true; // older firmware has no permission API
  }
}

async function openPage(path: string, page: number) {
  try {
    await PluginFileAPI.openFile(path, page - 1);
  } catch {}
  try {
    await PluginManager.closePluginView();
  } catch {}
}

// ------------------------------------------------------------------ small parts
function Btn({label, onPress, primary, on, small}: {label: string; onPress: () => void; primary?: boolean; on?: boolean; small?: boolean}) {
  const filled = primary || on;
  return (
    <Pressable onPress={onPress} style={[st.btn, small && st.btnSmall, filled && {backgroundColor: INK}]}>
      <Text style={[st.btnText, small && {fontSize: 19}, filled && {color: '#ffffff'}]}>{label}</Text>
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

/** A month to tap a day in. A dot marks each day that has writing. */
function MonthCalendar({month, setMonth, picked, busy, onPick}: {month: Date; setMonth: (d: Date) => void; picked: DayKey | null; busy: Set<DayKey>; onPick: (k: DayKey) => void}) {
  const y = month.getFullYear(), m = month.getMonth();
  const lead = (new Date(y, m, 1).getDay() + 6) % 7;
  const days = new Date(y, m + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({length: days}, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const today = keyOf(new Date());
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
            const on = k === picked;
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

function Results({day, hits}: {day: DayKey; hits: NoteHit[]}) {
  const n = hits.reduce((a, h) => a + h.pages.length, 0);
  return (
    <View>
      <Text style={st.h2}>{longDay(day)}</Text>
      <Text style={st.p}>
        {n ? `${n} page${n === 1 ? '' : 's'} in ${hits.length} notebook${hits.length === 1 ? '' : 's'}. Tap a page to open it.` : 'Nothing found for this day. See Settings for what Daytrace can and cannot see.'}
      </Text>
      {hits.map(h => (
        <View key={h.path} style={st.card}>
          <Text style={st.noteName}>{h.name}</Text>
          <Text style={st.folder}>{h.folder}</Text>
          {h.pages.map(pg => (
            <Pressable key={pg.p} onPress={() => openPage(h.path, pg.p)} style={st.pageRow}>
              <View style={{flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap'}}>
                <Text style={st.pageNo}>Page {pg.p}</Text>
                {pg.reasons.map((r, i) => (
                  <Text key={i} style={[st.chip, r.kind === 'written' || r.kind === 'named' ? st.chipStrong : null]}>
                    {reasonText(r, day)}
                  </Text>
                ))}
              </View>
              {pg.snippet ? (
                <Text style={st.snippet} numberOfLines={2}>
                  {pg.snippet}
                </Text>
              ) : null}
            </Pressable>
          ))}
        </View>
      ))}
    </View>
  );
}

// ------------------------------------------------------------------ settings
function SettingsPage({settings, setSettings, onBack, onReread, indexed}: {settings: Settings; setSettings: (s: Settings) => void; onBack: () => void; onReread: () => void; indexed: number}) {
  return (
    <View style={st.screen}>
      <Header title="Daytrace settings" right={<Btn primary label="Done" onPress={onBack} />} />
      <ScrollView contentContainerStyle={{padding: 22, paddingBottom: 60}}>
        <Text style={st.h2}>How it works</Text>
        <Text style={st.p}>
          Daytrace looks through every notebook in your Note folder, including the ones in folders inside it, and finds the pages connected with the day you search for. It reads dates the Supernote keeps inside each notebook, and dates you
          wrote yourself:
        </Text>
        <Text style={st.bullet}>• Dated on the page: a date you wrote in the first two lines, such as “Nov 27th”, “27 Nov”, “27/11” or “2026-11-27”. This is read from the handwriting recognition, so it needs a real-time recognition notebook.</Text>
        <Text style={st.bullet}>• Notebook named for this day: a notebook whose name is a date, like the Supernote’s own 20261127_142036 or Journal 2026-11-27.</Text>
        <Text style={st.bullet}>• Written: when you first wrote on the page, and when you last changed it. The Supernote records both inside real-time recognition notebooks.</Text>
        <Text style={st.bullet}>• Page added: when the page was added to the notebook. Every notebook records this.</Text>
        <Text style={st.p}>Days with writing get a dot on the calendar. Tap a page in the results to open the notebook at that page.</Text>

        <Text style={st.h2}>What it can’t know</Text>
        <Text style={st.bullet}>• Standard notebooks (not real-time recognition) keep no record of when you wrote: only when each page was added. A page added on Monday and written on Friday shows under Monday.</Text>
        <Text style={st.bullet}>• There is no time for each line or stroke, only for the page as a whole: when it was first written on and when it last changed. Coming back to an old page moves its “last changed” to today.</Text>
        <Text style={st.bullet}>• A page copied or moved from another notebook gets a new “added” date, and its handwriting dates start again from when it arrived.</Text>
        <Text style={st.bullet}>• Dated headings depend on the handwriting recognition reading the date correctly. “Nov 24th” read as “No ☆ 24th” is missed; the page’s other dates still find it.</Text>
        <Text style={st.bullet}>• Dates written day-first (27/11) are read that way; 11/27 is not read as 27 November.</Text>
        <Text style={st.bullet}>• Only notebooks (.note). Handwriting on PDFs and documents isn’t searched, and nor are notebooks outside the Note folder.</Text>
        <Text style={st.bullet}>• A notebook still syncing is read again the next time you open Daytrace.</Text>

        <Text style={st.h2}>Options</Text>
        <Text style={st.label}>List pages that were only added that day</Text>
        <Text style={st.small}>A page added on the day but not written on still shows, marked “Page added”. Turn this off to see only pages with writing from that day.</Text>
        <View style={st.row}>
          <Btn label="Yes" on={settings.added} onPress={() => setSettings({...settings, added: true})} />
          <Btn label="No" on={!settings.added} onPress={() => setSettings({...settings, added: false})} />
        </View>

        <Text style={st.label}>Read all notebooks again</Text>
        <Text style={st.small}>
          Daytrace remembers what it has read and only re-reads notebooks that have changed. {indexed} notebook{indexed === 1 ? '' : 's'} read so far. Reading them all again is only needed if something looks wrong.
        </Text>
        <View style={st.row}>
          <Btn label="Read all again" onPress={onReread} />
        </View>

        <Text style={st.h2}>Privacy</Text>
        <Text style={st.p}>
          Daytrace only reads your notebooks; it never changes them. What it remembers stays on this Supernote, outside the folders that sync, and nothing is sent anywhere. It has no internet access.
        </Text>
        <Text style={[st.small, {marginTop: 20}]}>Daytrace {VERSION} · MIT licence · github.com/weedwhitesandwine/Daytrace</Text>
      </ScrollView>
    </View>
  );
}

// ------------------------------------------------------------------ the app
export default function App(): React.JSX.Element {
  const [page, setPage] = useState<'search' | 'settings'>('search');
  const [index, setIndex] = useState<Index | null>(null);
  const [settings, setSettingsState] = useState<Settings>(DEFAULT_SETTINGS);
  const [progress, setProgress] = useState<{done: number; total: number} | null>(null);
  const [query, setQuery] = useState('');
  const [day, setDay] = useState<DayKey | null>(null);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [error, setError] = useState('');
  const [allowed, setAllowed] = useState(true);

  const refresh = useCallback(async (fresh = false) => {
    const base = await loadIndex();
    if (!fresh) setIndex(i => i ?? base);
    try {
      const next = await updateIndex(base, (done, total) => setProgress(total ? {done, total} : null), fresh);
      setIndex(next);
    } catch (e: any) {
      setError(`Couldn’t read the notebooks: ${e?.message ?? e}`);
    }
    setProgress(null);
  }, []);

  useEffect(() => {
    (async () => {
      setSettingsState(await loadSettings());
      if (!(await grant())) {
        setAllowed(false);
        return;
      }
      await refresh();
    })();
  }, [refresh]);

  const setSettings = (s: Settings) => {
    setSettingsState(s);
    saveSettings(s).catch(() => {});
  };
  const pick = (k: DayKey) => {
    setDay(k);
    setError('');
    const d = dateOf(k);
    setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
  };
  const find = () => {
    const k = parseQuery(query);
    if (k) {
      pick(k);
      setQuery('');
    } else setError(`“${query}” isn’t a date Daytrace understands. Try 27 Nov, 2026-11-27, 27/11, yesterday or monday.`);
  };

  const busy = useMemo(() => (index ? busyDays(index) : new Set<DayKey>()), [index]);
  const hits = useMemo(() => (index && day ? search(index, day, settings) : []), [index, day, settings]);
  const indexed = index ? Object.keys(index.notes).length : 0;

  if (page === 'settings')
    return <SettingsPage settings={settings} setSettings={setSettings} onBack={() => setPage('search')} indexed={indexed} onReread={() => {setPage('search'); refresh(true);}} />;

  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return (
    <View style={st.screen}>
      <Header
        title="Daytrace"
        right={
          <>
            <Btn label="Settings" onPress={() => setPage('settings')} />
            <Btn label="Close" onPress={() => PluginManager.closePluginView().catch(() => {})} />
          </>
        }
      />
      <ScrollView contentContainerStyle={{padding: 22, paddingBottom: 60}} keyboardShouldPersistTaps="handled">
        <Text style={st.lede}>What did you write on…</Text>
        <View style={[st.row, {alignItems: 'center', flexWrap: 'nowrap'}]}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={find}
            placeholder="a day: 27 Nov, 2026-11-27, yesterday"
            placeholderTextColor="#888888"
            showSoftInputOnFocus
            returnKeyType="search"
            autoCorrect={false}
            style={st.input}
          />
          <Btn primary label="Find" onPress={find} />
        </View>
        <View style={st.row}>
          <Btn label="Today" onPress={() => pick(keyOf(new Date()))} />
          <Btn label="Yesterday" onPress={() => pick(keyOf(yesterday))} />
        </View>
        {error ? <Text style={[st.p, {color: INK, fontWeight: '600'}]}>{error}</Text> : null}
        {!allowed && <Text style={[st.p, {color: INK, fontWeight: '600'}]}>Daytrace needs permission to read your notebooks. Allow file access in Settings → Apps → Plugins → Daytrace.</Text>}
        {progress && (
          <Text style={st.small}>
            Reading notebooks… {progress.done} of {progress.total}
          </Text>
        )}
        <MonthCalendar month={month} setMonth={setMonth} picked={day} busy={busy} onPick={pick} />
        {day ? <Results day={day} hits={hits} /> : <Text style={st.p}>Type a day above, or tap one on the calendar. Days with writing have a dot.</Text>}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  screen: {flex: 1, backgroundColor: '#ffffff'},
  header: {flexDirection: 'row', alignItems: 'center', paddingHorizontal: 22, paddingTop: 16, paddingBottom: 12, borderBottomWidth: 2, borderColor: INK},
  title: {flex: 1, fontSize: 30, fontWeight: '700', color: INK},
  lede: {fontSize: 24, fontWeight: '600', color: INK, marginBottom: 10},
  h2: {fontSize: 26, fontWeight: '700', color: INK, marginTop: 22, marginBottom: 8},
  p: {fontSize: 19, color: GREY, lineHeight: 28, marginBottom: 10},
  bullet: {fontSize: 19, color: INK, lineHeight: 28, marginBottom: 8, paddingLeft: 6},
  label: {fontSize: 21, fontWeight: '600', color: INK, marginTop: 14, marginBottom: 4},
  small: {fontSize: 17, color: GREY, lineHeight: 25, marginBottom: 8},
  row: {flexDirection: 'row', flexWrap: 'wrap', marginTop: 8},
  btn: {minHeight: 58, minWidth: 58, paddingHorizontal: 20, justifyContent: 'center', alignItems: 'center', borderWidth: 2, borderColor: INK, borderRadius: 12, backgroundColor: '#ffffff', marginRight: 10, marginBottom: 10},
  btnSmall: {minHeight: 48, minWidth: 48, paddingHorizontal: 14, marginBottom: 0},
  btnText: {fontSize: 21, fontWeight: '600', color: INK},
  input: {flex: 1, minHeight: 62, fontSize: 22, borderWidth: 2, borderColor: INK, borderRadius: 12, paddingHorizontal: 16, color: INK, marginRight: 10, marginBottom: 10},
  cal: {borderWidth: 2, borderColor: INK, borderRadius: 14, padding: 14, marginTop: 14, marginBottom: 6},
  calHead: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8},
  calTitle: {fontSize: 24, fontWeight: '700', color: INK},
  calRow: {flexDirection: 'row'},
  calDow: {flex: 1, textAlign: 'center', fontSize: 16, fontWeight: '600', color: GREY, marginBottom: 4},
  calCell: {flex: 1, height: 58, alignItems: 'center', justifyContent: 'center', borderRadius: 10, margin: 2},
  calNum: {fontSize: 21, color: INK},
  dot: {width: 7, height: 7, borderRadius: 4, marginTop: 3},
  card: {borderWidth: 2, borderColor: INK, borderRadius: 14, padding: 16, marginBottom: 16},
  noteName: {fontSize: 23, fontWeight: '700', color: INK},
  folder: {fontSize: 16, color: GREY, marginBottom: 6},
  pageRow: {borderTopWidth: 1, borderColor: '#bbbbbb', paddingVertical: 12},
  pageNo: {fontSize: 20, fontWeight: '700', color: INK, marginRight: 12},
  chip: {fontSize: 16, color: INK, borderWidth: 1.5, borderColor: '#888888', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 3, marginRight: 8, marginTop: 4, overflow: 'hidden'},
  chipStrong: {borderColor: INK, fontWeight: '700'},
  snippet: {fontSize: 18, color: GREY, lineHeight: 26, marginTop: 6},
});

