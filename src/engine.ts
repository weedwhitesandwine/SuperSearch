/**
 * SuperSearch's index and search. The index (kept in the plugin host's private storage, so it never
 * syncs between tablets) holds every folder and file name in the shared folders, and for every notebook
 * each page's hidden dates, recognised handwriting, typed text boxes and keywords; for every PDF or book
 * with writing on it, the pages written on, when, and (when switched on) the handwriting read by the
 * tablet's own recognition. Only files that changed are read again.
 *
 * This file is shared: SuperHubOne carries a copy (src/supersearch/), made by SuperHubOne's
 * tools/sync-supersearch.sh. Change it here, then run that script.
 */
import {NativeModules} from 'react-native';
import {PluginCommAPI, PluginFileAPI, PluginNoteAPI} from 'sn-plugin-lib';

import {addDays, dateOf, DayKey, findAllDates, headingDate, keyOf, MONTH_NAMES, nameDay, splitQuery, stampDay} from './dates';

const N = NativeModules.SuperSearchNative;
export const SHARED = '/storage/emulated/0';
export const ROOTS = ['Note', 'Document', 'MyStyle', 'EXPORT', 'INBOX', 'SCREENSHOT'].map(d => `${SHARED}/${d}`);
/** Raised when the index needs reading again from scratch (3: text boxes were missed before). */
const VERSION = 3;

// ------------------------------------------------------------------ kinds of file
export type Kind = 'folder' | 'note' | 'doc' | 'picture' | 'other';
const DOC = /\.(pdf|epub|cbz|xps|fb2|txt|doc|docx|mobi|azw3)$/i;
const PIC = /\.(png|jpe?g|webp|bmp|gif)$/i;
export const kindOf = (path: string, dir: boolean): Kind =>
  dir ? 'folder' : /\.note$/i.test(path) ? 'note' : DOC.test(path) ? 'doc' : PIC.test(path) ? 'picture' : 'other';
const SKIP = /\.(mark|tmp)$|\.~/i;
export const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);
export const stem = (p: string) => baseName(p).replace(/\.(note|pdf|epub|cbz|xps|fb2|txt|docx?|mobi|azw3)$/i, '');
/** "Note/Work" for a file in /storage/emulated/0/Note/Work. */
export const folderOf = (p: string) => p.slice(SHARED.length + 1, p.lastIndexOf('/')) || '/';

// ------------------------------------------------------------------ the index
export interface FileRec {
  path: string;
  dir: boolean;
  mtime: number;
}
export interface PageRec {
  p: number;
  /** When the page was added: "yyyyMMddHHmmss", local time. */
  created: string;
  /** When its handwriting was first recognised / last changed (ms; 0 = not a recognition notebook). */
  first: number;
  last: number;
  /** Its recognised handwriting, and its typed text boxes. */
  text: string;
  boxes: string;
}
interface NoteRec {
  mtime: number;
  size: number;
  pages: PageRec[];
  kws: {p: number; kw: string}[];
}
export interface MarkPage {
  /** The document's own page number, 1-based. */
  p: number;
  created: string;
  /** The handwriting read by the tablet's recognition ('' = nothing written; absent = not read). */
  text?: string;
}
interface MarkRec {
  mtime: number;
  size: number;
  pages: MarkPage[];
  /** Its handwriting has been read (when that setting is on). */
  inked?: boolean;
}
export interface Index {
  v: number;
  at: number;
  files: FileRec[];
  notes: Record<string, NoteRec>;
  marks: Record<string, MarkRec>;
  /** How long reading handwriting on PDFs took last time: pages and milliseconds. */
  ink?: {pages: number; ms: number; failed: number};
}

export interface Settings {
  /** Also list pages that were only added (not written on) in the time searched. */
  added: boolean;
  /** Also find words that are close (a letter or two out), for misread handwriting. */
  fuzzy: boolean;
  /** Read handwriting on PDFs and books with the tablet's recognition (slower to index). */
  pdfInk: boolean;
  /** The last searches, newest first. */
  recent: string[];
}
export const DEFAULT_SETTINGS: Settings = {added: true, fuzzy: false, pdfInk: true, recent: []};

let dir: Promise<string> | null = null;
const dataDir = () => (dir ??= N.dataDir());

async function readJson<T>(name: string): Promise<T | null> {
  try {
    const t: string | null = await N.readText(`${await dataDir()}/${name}`);
    return t ? (JSON.parse(t) as T) : null;
  } catch {
    return null;
  }
}
const writeJson = async (name: string, v: unknown) => N.writeText(`${await dataDir()}/${name}`, JSON.stringify(v));

export const loadSettings = async (): Promise<Settings> => ({...DEFAULT_SETTINGS, ...((await readJson<Settings>('settings.json')) ?? {})});
export const saveSettings = (s: Settings) => writeJson('settings.json', s);

const EMPTY = (): Index => ({v: VERSION, at: 0, files: [], notes: {}, marks: {}});
export async function loadIndex(): Promise<Index> {
  const i = await readJson<Index>('index.json');
  return i && i.v === VERSION && i.notes && i.marks && Array.isArray(i.files) ? i : EMPTY();
}

export type Progress = (what: string, done: number, total: number) => void;

/** The handwriting on one page of a PDF or book, read by the tablet's own recognition. null = it
 *  couldn't be read (the page is tried again next time). */
async function readInk(doc: string, p: number): Promise<string | null> {
  let els: any[] = [];
  try {
    const r: any = await PluginFileAPI.getElements(p - 1, doc);
    if (!r?.success) return null;
    els = r.result ?? [];
    const strokes = els.filter(e => e?.type === 0);
    if (!strokes.length) return '';
    const sz: any = await PluginFileAPI.getPageSize(doc, p - 1).catch(() => null);
    const size = sz?.success && sz.result?.width ? sz.result : {width: 1920, height: 2560};
    const t: any = await PluginCommAPI.recognizeElements(strokes, {width: size.width, height: size.height});
    return t?.success ? String(t.result ?? '').trim() : null;
  } catch {
    return null;
  } finally {
    for (const e of els) {
      try {
        e?.recycle?.();
      } catch {}
    }
  }
}

/** Bring the index up to date: list every file again, read new and changed notebooks and PDF notes,
 *  forget deleted ones. */
export async function updateIndex(index: Index, settings: Settings, onProgress: Progress, fresh = false, onReady?: (i: Index) => void): Promise<Index> {
  // The file open underneath (the one SuperSearch was opened from) may hold writing not saved yet: the
  // Supernote saves a notebook or a PDF's notes a little later. Save a notebook now; read an open
  // document's writing from the document itself below, whatever its saved copy says.
  const current = await currentFile();
  if (current && /\.note$/i.test(current)) await Promise.resolve(PluginNoteAPI.saveCurrentNote()).catch(() => {});
  const openDoc = current && !/\.note$/i.test(current) ? current : null;
  const all: {path: string; dir: boolean; mtime: number; size: number}[] = (await N.listAll(ROOTS)) ?? [];
  const files: FileRec[] = [];
  const noteFiles: typeof all = [], markFiles: typeof all = [];
  for (const f of all) {
    if (/\.mark$/i.test(f.path)) markFiles.push(f);
    else if (!SKIP.test(f.path)) {
      files.push({path: f.path, dir: f.dir, mtime: f.mtime});
      if (!f.dir && /\.note$/i.test(f.path)) noteFiles.push(f);
    }
  }
  const next: Index = {v: VERSION, at: Date.now(), files, notes: {}, marks: {}, ink: index.ink};
  const same = (o: {mtime: number; size: number} | undefined, f: {mtime: number; size: number}) => !fresh && !!o && o.mtime === f.mtime && o.size === f.size;

  const todo = noteFiles.filter(f => {
    if (same(index.notes[f.path], f)) {
      next.notes[f.path] = index.notes[f.path];
      return false;
    }
    return true;
  });
  for (let i = 0; i < todo.length; i++) {
    onProgress('Reading notebooks', i, todo.length);
    const f = todo[i];
    try {
      const r = await N.scanNote(f.path);
      next.notes[f.path] = {mtime: f.mtime, size: f.size, pages: r?.pages ?? [], kws: r?.kws ?? []};
    } catch {
      /* unreadable or half-synced: try again next time */
    }
    if (i % 40 === 39) {
      await writeJson('index.json', next).catch(() => {});
      onReady?.({...next, notes: {...next.notes}});
    }
  }

  // PDF and book notes: which pages, when; and, when switched on, what is written there.
  const inkTodo: {path: string; doc: string}[] = [];
  for (const f of markFiles) {
    const old = index.marks[f.path];
    const doc = f.path.replace(/\.mark$/i, '');
    if (same(old, f) && doc !== openDoc) {
      next.marks[f.path] = old;
      if (settings.pdfInk && !old.inked) inkTodo.push({path: f.path, doc});
      continue;
    }
    try {
      const pages: MarkPage[] = (await N.scanMark(f.path)) ?? [];
      next.marks[f.path] = {mtime: f.mtime, size: f.size, pages: pages.map(pg => ({...pg, text: undefined})), inked: false};
      if (settings.pdfInk) inkTodo.push({path: f.path, doc});
    } catch {}
  }
  // The open document: its pages with writing, as it is now (a page written on but not saved yet has
  // no entry in the saved notes file).
  if (openDoc && settings.pdfInk) {
    const markPath = openDoc + '.mark';
    try {
      const r: any = await PluginFileAPI.getMarkPages(openDoc);
      const idx: number[] = (Array.isArray(r) ? r : r?.success ? r.result : null) ?? [];
      if (idx.length) {
        const rec = next.marks[markPath] ?? {mtime: 0, size: 0, pages: [], inked: false};
        for (const i of idx) if (!rec.pages.some(pg => pg.p === i + 1)) rec.pages.push({p: i + 1, created: ''});
        rec.pages.sort((a, b) => a.p - b.p);
        rec.inked = false;
        next.marks[markPath] = rec;
        if (!inkTodo.some(t => t.path === markPath)) inkTodo.push({path: markPath, doc: openDoc});
      }
    } catch {}
  }
  // Names and notebooks are ready: let searching use them while PDF handwriting is still being read.
  if (inkTodo.length) {
    await writeJson('index.json', next).catch(() => {});
    onReady?.({...next, marks: {...next.marks}});
  }
  if (inkTodo.length) {
    const pages = inkTodo.reduce((a, t) => a + next.marks[t.path].pages.length, 0);
    let done = 0, read = 0, failed = 0;
    const t0 = Date.now();
    for (const t of inkTodo) {
      const rec = next.marks[t.path];
      let ok = true;
      for (const pg of rec.pages) {
        onProgress('Reading your writing on PDFs', done++, pages);
        const text = await readInk(t.doc, pg.p);
        if (text === null) {
          ok = false;
          failed++;
        } else {
          pg.text = text;
          read++;
        }
      }
      rec.inked = ok;
    }
    if (read || failed) next.ink = {pages: read, ms: Date.now() - t0, failed};
  }
  onProgress('', 0, 0);
  await writeJson('index.json', next);
  return next;
}

async function currentFile(): Promise<string | null> {
  try {
    const r: any = await PluginCommAPI.getCurrentFilePath();
    return (typeof r === 'string' ? r : r?.success ? r.result : null) || null;
  } catch {
    return null;
  }
}

/** Opening the notebook or document that is already open (the one SuperSearch was opened from) keeps
 *  it on its own page, so for that file jump to the page instead. True when that was done. */
export async function jumpIfOpen(path: string, page: number): Promise<boolean> {
  try {
    const cur = await currentFile();
    if (!cur || cur !== path) return false;
    if (page > 0) {
      const j: any = await PluginCommAPI.jumpToPage(page - 1);
      if (j && typeof j === 'object' && j.success === false) return false;
    }
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ time ranges
/** A span of days, both ends included. */
export interface Range {
  from: DayKey;
  to: DayKey;
}
export type When = {kind: 'all'} | {kind: 'week'} | {kind: 'month'} | {kind: 'custom'; from: DayKey; to: DayKey};
export function whenRange(w: When, today = new Date()): Range | null {
  const t = keyOf(today);
  if (w.kind === 'week') return {from: addDays(t, -6), to: t};
  if (w.kind === 'month') return {from: addDays(t, -29), to: t};
  if (w.kind === 'custom') return w.from <= w.to ? {from: w.from, to: w.to} : {from: w.to, to: w.from};
  return null;
}
const inR = (k: DayKey | null | undefined, r: Range) => !!k && k >= r.from && k <= r.to;
function meet(a: Range | null, b: Range | null): Range | null | 'none' {
  if (!a) return b;
  if (!b) return a;
  const from = a.from > b.from ? a.from : b.from, to = a.to < b.to ? a.to : b.to;
  return from <= to ? {from, to} : 'none';
}

// ------------------------------------------------------------------ words
interface Terms {
  words: string[];
  phrases: string[];
}
function parseTerms(s: string): Terms {
  const phrases: string[] = [];
  const rest = s.replace(/["“”]([^"“”]+)["“”]/g, (_, p) => {
    phrases.push(p.toLowerCase().trim());
    return ' ';
  });
  return {words: rest.toLowerCase().split(/\s+/).map(w => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).filter(Boolean), phrases: phrases.filter(Boolean)};
}
const WORD = /[\p{L}\p{N}]+/gu;
const CJK = /[⺀-鿿가-힯ｦ-ﾟ]/;

function near(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({length: b.length + 1}, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < best) best = cur[j];
    }
    if (best > max) return false;
    prev = cur;
  }
  return prev[b.length] <= max;
}

/** How a word matches one of a text's words: 2 = a word starts with it, 1 = close (fuzzy), 0 = no. */
function wordMatch(term: string, words: string[], lower: string, fuzzy: boolean): number {
  if (CJK.test(term)) return lower.includes(term) ? 2 : 0;
  for (const w of words) if (w.startsWith(term)) return 2;
  if (fuzzy && term.length >= 4) {
    const max = term.length >= 8 ? 2 : 1;
    for (const w of words) if (near(term, w.slice(0, term.length + 1), max) || near(term, w, max)) return 1;
  }
  return 0;
}

interface Prepared {
  lower: string;
  words: string[];
}
const prep = (text: string): Prepared => {
  const lower = text.toLowerCase();
  return {lower, words: lower.match(WORD) ?? []};
};

/** How a text matches every word and phrase: 2 exact, 1 with close words, 0 not all there. */
function matchAll(t: Terms, p: Prepared, fuzzy: boolean): number {
  let worst = 2;
  for (const ph of t.phrases) if (!p.lower.includes(ph)) return 0;
  for (const w of t.words) {
    const m = wordMatch(w, p.words, p.lower, fuzzy);
    if (!m) return 0;
    if (m < worst) worst = m;
  }
  return worst;
}

/** A piece of a line, marked when it is one of the words searched for. */
export interface Seg {
  t: string;
  hit?: boolean;
}
/** The first line holding a searched word, cut to a readable length, with the words marked. */
function snippet(text: string, t: Terms | null, fuzzy: boolean, dayWords?: string[]): Seg[] {
  const lines = text.split('\n').map(x => x.trim()).filter(Boolean);
  if (!lines.length) return [];
  const isHit = (w: string) =>
    !!t && (t.words.some(term => w.startsWith(term) || (fuzzy && term.length >= 4 && near(term, w.slice(0, term.length + 1), term.length >= 8 ? 2 : 1))) || t.phrases.some(ph => ph.split(/\s+/).includes(w)));
  let line = lines.find(l => {
    const p = prep(l);
    return (t && (p.words.some(isHit) || t.phrases.some(ph => p.lower.includes(ph)))) || (dayWords && dayWords.some(d => p.lower.includes(d)));
  });
  if (!line) line = lines.slice(0, 3).join(' · ');
  if (line.length > 180) {
    const lower = line.toLowerCase();
    const at = Math.max(0, Math.min(...[...(t?.words ?? []), ...(t?.phrases ?? []), ...(dayWords ?? [])].map(w => lower.indexOf(w)).filter(i => i >= 0), 0) - 60);
    line = (at > 0 ? '…' : '') + line.slice(at, at + 170) + '…';
  }
  const out: Seg[] = [];
  let last = 0;
  for (const m of line.matchAll(WORD)) {
    const w = m[0].toLowerCase();
    if (isHit(w)) {
      if (m.index! > last) out.push({t: line.slice(last, m.index)});
      out.push({t: m[0], hit: true});
      last = m.index! + m[0].length;
    }
  }
  if (last < line.length) out.push({t: line.slice(last)});
  return out;
}

// ------------------------------------------------------------------ results
export interface Chip {
  t: string;
  strong?: boolean;
}
export interface NameHit {
  path: string;
  name: string;
  folder: string;
  kind: Kind;
  exact: boolean;
  why?: string;
}
export interface PageHit {
  p: number;
  chips: Chip[];
  snip: Seg[];
  close?: boolean;
}
export interface FileHit {
  path: string;
  name: string;
  folder: string;
  /** For PDF notes: the document to open, and a note on the file as a whole. */
  open: string;
  note?: string;
  pages: PageHit[];
  rank: number;
}
export interface ListHit {
  path: string;
  name: string;
  p: number;
  t: string;
}
export interface Results {
  query: string;
  words: boolean;
  day: DayKey | null;
  range: Range | null;
  folders: NameHit[];
  files: NameHit[];
  pages: FileHit[];
  pdf: FileHit[];
  mentions: FileHit[];
  keywords: ListHit[];
  headings: ListHit[];
}
export const countOf = (r: Results) => ({
  folders: r.folders.length,
  notes: r.files.filter(f => f.kind === 'note').length,
  docs: r.files.filter(f => f.kind === 'doc').length + r.pdf.reduce((a, h) => a + Math.max(1, h.pages.length), 0),
  pictures: r.files.filter(f => f.kind === 'picture' || f.kind === 'other').length,
  pages: r.pages.reduce((a, h) => a + h.pages.length, 0) + r.mentions.reduce((a, h) => a + h.pages.length, 0) + r.keywords.length + r.headings.length,
});

const p2 = (n: number) => String(n).padStart(2, '0');
const hm = (d: Date) => `${p2(d.getHours())}:${p2(d.getMinutes())}`;
const dm = (d: Date) => `${d.getDate()} ${MONTH_NAMES[d.getMonth()].slice(0, 3)}`;
const stampDate = (s: string) => new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12));
/** "14:05" when the search is for that one day, else "21 Nov, 14:05". */
function when(d: Date, r: Range | null): string {
  return r && r.from === r.to && keyOf(d) === r.from ? hm(d) : `${dm(d)}, ${hm(d)}`;
}

/** Why a notebook page belongs to the time searched (empty = it doesn't), or, with no time, its dates. */
function pageChips(pg: PageRec, r: Range | null, s: Settings, mtime: number): Chip[] {
  const chips: Chip[] = [];
  const added = /^\d{14}$/.test(pg.created) ? stampDate(pg.created) : null;
  const first = pg.first ? new Date(pg.first) : null, last = pg.last ? new Date(pg.last) : null;
  if (!r) {
    if (first) chips.push({t: `Written ${when(first, null)}`});
    else if (added) chips.push({t: `Added ${when(added, null)}`});
    if (last && (!first || keyOf(last) !== keyOf(first))) chips.push({t: `Changed ${when(last, null)}`});
    return chips;
  }
  const near = added ?? new Date(mtime);
  const h = headingDate(pg.text, near);
  if (inR(h, r)) chips.push({t: `Dated ${dm(dateOf(h!))} on the page`, strong: true});
  const fIn = first && inR(keyOf(first), r), lIn = last && inR(keyOf(last), r);
  const aIn = added && inR(keyOf(added), r);
  if (aIn && (s.added || fIn || lIn || chips.length)) chips.push({t: `Page added ${when(added!, r)}`});
  if (fIn && lIn && r.from === r.to) chips.push({t: last!.getTime() - first!.getTime() > 60000 ? `Written ${hm(first!)}–${hm(last!)}` : `Written ${hm(first!)}`});
  else {
    if (fIn) chips.push({t: `First written ${when(first!, r)}`});
    if (first && last && keyOf(last) !== keyOf(first) && (fIn || lIn)) chips.push({t: `Last changed ${when(last, r)}`});
    else if (lIn && !fIn) chips.push({t: `Last changed ${when(last!, r)}`});
  }
  return chips;
}

const RANKS = (chips: Chip[]) => (chips.some(c => c.strong) ? 0 : chips.some(c => /^(Written|First)/.test(c.t)) ? 1 : chips.some(c => /^Last/.test(c.t)) ? 2 : 3);

/** One search. `query` may hold words, a day, or both ("banana nov 21"); `when` limits it to a time. */
export function search(index: Index, query: string, w: When, s: Settings, headings: ListHit[] = [], dayOverride?: DayKey | null): Results {
  const today = new Date();
  const split = splitQuery(query, today);
  const day = dayOverride !== undefined ? dayOverride : split.day;
  const terms = parseTerms(split.rest);
  const words = terms.words.length > 0 || terms.phrases.length > 0;
  const dayRange = day ? {from: day, to: day} : null;
  const met = meet(whenRange(w, today), dayRange);
  const res: Results = {query, words, day, range: met === 'none' ? null : met, folders: [], files: [], pages: [], pdf: [], mentions: [], keywords: [], headings: []};
  if (met === 'none' || (!words && !met)) return res;
  const r = met;
  const fuzzy = s.fuzzy;
  const plain = (x: string) => x.toLowerCase().replace(/[_\-.]+/g, ' ');

  // ---- names
  for (const f of index.files) {
    const name = baseName(f.path);
    let why: string | undefined;
    if (words) {
      if (!matchAll(terms, prep(plain(name)), fuzzy)) continue;
      if (r) {
        const nd = nameDay(name, new Date(f.mtime));
        if (inR(nd, r)) why = `Named for ${dm(dateOf(nd!))}`;
        else if (inR(keyOf(new Date(f.mtime)), r)) why = `Changed ${when(new Date(f.mtime), r)}`;
        else continue;
      }
    } else {
      const nd = nameDay(name, new Date(f.mtime));
      if (!inR(nd, r!)) continue;
    }
    const kind = kindOf(f.path, f.dir);
    const hit: NameHit = {path: f.path, name, folder: folderOf(f.path), kind, exact: words && plain(stem(name)) === plain(split.rest), why};
    (kind === 'folder' ? res.folders : res.files).push(hit);
  }
  const KORDER: Record<Kind, number> = {folder: 0, note: 1, doc: 2, picture: 3, other: 4};
  const byName = (a: NameHit, b: NameHit) => Number(b.exact) - Number(a.exact) || KORDER[a.kind] - KORDER[b.kind] || a.name.localeCompare(b.name);
  res.folders.sort(byName);
  res.files.sort(byName);

  // ---- notebook pages
  const dayWords = r && r.from === r.to ? dayTexts(r.from) : undefined;
  for (const [path, rec] of Object.entries(index.notes)) {
    const name = stem(path);
    const hit: FileHit = {path, name, folder: folderOf(path), open: path, pages: [], rank: 9};
    const ment: FileHit = {...hit, pages: []};
    let recent = 0;
    for (const pg of rec.pages) {
      const body = pg.boxes ? (pg.text ? pg.text + '\n' + pg.boxes : pg.boxes) : pg.text;
      let m = 2;
      if (words) {
        m = body ? matchAll(terms, prep(body), fuzzy) : 0;
        if (!m) continue;
      }
      const chips = pageChips(pg, r, s, rec.mtime);
      if (r && !chips.length) {
        // not from that time: does the page mention a date in it?
        const near = /^\d{14}$/.test(pg.created) ? stampDate(pg.created) : new Date(rec.mtime);
        if (body && findAllDates(body, near).some(k => inR(k, r))) {
          const own = pageChips(pg, null, s, rec.mtime);
          ment.pages.push({p: pg.p, chips: own, snip: snippet(body, words ? terms : null, fuzzy, dayWords ?? monthWords(r)), close: m === 1});
        }
        continue;
      }
      hit.pages.push({p: pg.p, chips, snip: snippet(body, words ? terms : null, fuzzy, dayWords), close: m === 1});
      hit.rank = Math.min(hit.rank, r ? RANKS(chips) : m === 2 ? 0 : 1);
      recent = Math.max(recent, pg.last || pg.first || (pg.created ? stampDate(pg.created).getTime() : 0));
    }
    if (hit.pages.length) res.pages.push({...hit, rank: hit.rank * 1e14 - recent});
    if (ment.pages.length) res.mentions.push(ment);
    // keywords
    if (words)
      for (const k of rec.kws) {
        if (!matchAll(terms, prep(k.kw), fuzzy)) continue;
        const pg = rec.pages.find(x => x.p === k.p);
        if (r && (!pg || !pageChips(pg, r, s, rec.mtime).length)) continue;
        res.keywords.push({path, name, p: k.p, t: k.kw});
      }
  }
  res.pages.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  res.mentions.sort((a, b) => a.name.localeCompare(b.name));

  // ---- headings (SuperHubOne passes the ones it has read)
  if (words)
    for (const h of headings) {
      if (!matchAll(terms, prep(h.t), fuzzy)) continue;
      if (r) {
        const pg = index.notes[h.path]?.pages.find(x => x.p === h.p);
        if (!pg || !pageChips(pg, r, s, index.notes[h.path].mtime).length) continue;
      }
      res.headings.push(h);
    }

  // ---- writing on PDFs and books
  for (const [path, rec] of Object.entries(index.marks)) {
    const doc = path.replace(/\.mark$/i, '');
    const hit: FileHit = {path, name: baseName(doc), folder: folderOf(doc), open: doc, pages: [], rank: 0};
    for (const pg of rec.pages) {
      const added = /^\d{14}$/.test(pg.created) ? stampDate(pg.created) : null;
      if (words) {
        const m = pg.text ? matchAll(terms, prep(pg.text), fuzzy) : 0;
        if (!m) continue;
        if (r && !(added && inR(keyOf(added), r))) continue;
        hit.pages.push({p: pg.p, chips: added ? [{t: `Writing started ${when(added, r)}`}] : [], snip: snippet(pg.text!, terms, fuzzy), close: m === 1});
      } else if (added && inR(keyOf(added), r!)) {
        hit.pages.push({p: pg.p, chips: [{t: `Writing started ${when(added, r)}`}], snip: pg.text ? snippet(pg.text, null, false) : []});
      }
    }
    if (!words && !hit.pages.length && inR(keyOf(new Date(rec.mtime)), r!)) hit.note = `Writing last changed ${when(new Date(rec.mtime), r)}`;
    if (hit.pages.length || hit.note) res.pdf.push(hit);
  }
  res.pdf.sort((a, b) => a.name.localeCompare(b.name));
  return res;
}

/** How a day may be written, lower case, for marking it in a line ("21 nov", "nov 21", "21/11"). */
function dayTexts(k: DayKey): string[] {
  const d = dateOf(k);
  const mon = MONTH_NAMES[d.getMonth()].toLowerCase();
  return [`${d.getDate()} ${mon.slice(0, 3)}`, `${mon.slice(0, 3)} ${d.getDate()}`, `${d.getDate()}/${d.getMonth() + 1}`, k, `${d.getDate()} ${mon}`, `${mon} ${d.getDate()}`];
}
function monthWords(r: Range): string[] {
  return dayTexts(r.from).slice(0, 2);
}

/** The days that have something, for the dots on the calendar (pages only added don't count). */
export function busyDays(index: Index): Set<DayKey> {
  const s = new Set<DayKey>();
  for (const [path, rec] of Object.entries(index.notes)) {
    const nd = nameDay(baseName(path), new Date(rec.mtime));
    if (nd) s.add(nd);
    for (const pg of rec.pages) {
      const near = /^\d{14}$/.test(pg.created) ? stampDate(pg.created) : new Date(rec.mtime);
      const h = headingDate(pg.text, near);
      if (h) s.add(h);
      if (pg.first) s.add(keyOf(new Date(pg.first)));
      if (pg.last) s.add(keyOf(new Date(pg.last)));
    }
  }
  for (const rec of Object.values(index.marks))
    for (const pg of rec.pages) {
      const k = stampDay(pg.created);
      if (k && pg.text !== '') s.add(k);
    }
  return s;
}

/** Numbers for the status line. */
export function indexStats(i: Index) {
  return {
    notebooks: Object.keys(i.notes).length,
    pages: Object.values(i.notes).reduce((a, n) => a + n.pages.length, 0),
    files: i.files.length,
    pdfs: Object.keys(i.marks).length,
  };
}
