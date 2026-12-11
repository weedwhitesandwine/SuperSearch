/**
 * SuperSearch's index and search.
 *
 * The index (in the plugin host's private storage, so it never syncs between tablets) holds every
 * folder and file name in the shared folders and on SD cards; for every notebook each page's hidden
 * dates, recognised handwriting, typed text boxes and keywords; for every PDF or book with writing
 * on it the pages written on, when, their text boxes and keywords, and (when switched on) the
 * handwriting read by the tablet's own recognition. Only what changed is read again: notebooks and
 * PDF notes by their saved size and time, PDF handwriting page by page.
 *
 * Shared with SuperHubOne (copied by its tools/sync-supersearch.sh): change it here.
 */
import {NativeModules} from 'react-native';
import {PluginCommAPI, PluginFileAPI} from 'sn-plugin-lib';

import {DayKey, MONTH_NAMES, addDays, dateOf, findAllDates, headingDate, keyOf, nameDay, setMonthFirst, splitQuery, stampDay, stampTime} from './dates';

const N = NativeModules.SuperSearchNative;
const K: any = (typeof N?.getConstants === 'function' ? N.getConstants() : N) ?? {};
/** Which version of the native reader read a record: a newer reader re-reads only its own kind. */
const NOTE_READER = Number(K.NOTE_READER ?? 1);
const MARK_READER = Number(K.MARK_READER ?? 1);
/** The index file's own layout. Raise only when that changes. */
const VERSION = 4;

export const SHARED = '/storage/emulated/0';
export const ROOTS = ['Note', 'Document', 'MyStyle', 'EXPORT', 'INBOX', 'SCREENSHOT'].map(d => `${SHARED}/${d}`);
/** Other plugins' settings and logs: never what someone is looking for. */
const SKIP_DIRS = [`${SHARED}/MyStyle/Plugins`];

// ------------------------------------------------------------------ plugin API answers
/** A plugin API call's value, or null when it failed: calls answer with a bare value or {success, result}. */
export function unwrap<T>(r: any): T | null {
  if (r == null) return null;
  if (typeof r === 'object' && !Array.isArray(r) && 'success' in r) return r.success ? ((r.result ?? null) as T | null) : null;
  return r as T;
}

/** The notebook or document open underneath (the one SuperSearch was opened from), or null. */
export async function currentFile(): Promise<string | null> {
  try {
    return unwrap<string>(await answer(Promise.resolve(PluginCommAPI.getCurrentFilePath()), 3000)) || null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ kinds of file
export type Kind = 'folder' | 'note' | 'doc' | 'picture' | 'other';
const DOC = /\.(pdf|epub|cbz|xps|fb2|txt|doc|docx|mobi|azw3)$/i;
const PIC = /\.(png|jpe?g|webp|bmp|gif)$/i;
/** What the plugin API can open at a page. */
const OPENS = /\.(note|pdf|epub|cbz|xps|fb2)$/i;
const SKIP_FILE = /\.(mark|tmp)$|\/\.~/i;
export const isNote = (p: string) => /\.note$/i.test(p);
export const kindOf = (path: string, dir: boolean): Kind => (dir ? 'folder' : isNote(path) ? 'note' : DOC.test(path) ? 'doc' : PIC.test(path) ? 'picture' : 'other');
export const baseName = (p: string) => p.slice(p.lastIndexOf('/') + 1);
export const parentOf = (p: string) => p.slice(0, p.lastIndexOf('/'));
/** A file's name without its type ("Meeting.note" → "Meeting"); a folder's name as it is. */
export const stem = (p: string, dir = false) => (dir ? baseName(p) : baseName(p).replace(/\.[a-z0-9]{2,5}$/i, ''));
/** "Note/Work" for a file in /storage/emulated/0/Note/Work; "SD card/Books" on a card. */
export function folderOf(p: string): string {
  const parent = parentOf(p);
  if (parent.startsWith(SHARED)) return parent.slice(SHARED.length + 1) || 'Internal storage';
  const m = parent.match(/^\/storage\/[^/]+(.*)$/);
  return m ? `SD card${m[1]}` : parent;
}
/** How a result opens: the plugin API (at a page), the document viewer (TXT), or its folder. */
export const openHow = (p: string): 'api' | 'viewer' | 'folder' => (OPENS.test(p) ? 'api' : /\.txt$/i.test(p) ? 'viewer' : 'folder');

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
  /** Nothing drawn or typed on it. */
  blank?: boolean;
  /** Five-point stars drawn on it. */
  stars?: number;
}
interface NoteRec {
  mtime: number;
  size: number;
  rv: number;
  pages: PageRec[];
  kws: {p: number; kw: string}[];
}
export interface MarkPage {
  /** The document's own page number, 1-based. */
  p: number;
  created: string;
  boxes: string;
  /** Changes whenever the page's writing changes. */
  sig: string;
  blank?: boolean;
  stars?: number;
  /** The handwriting read by the tablet's recognition ('' = nothing written; absent = not read yet). */
  text?: string;
  /** Times reading it failed (given up after 3). */
  fails?: number;
  /** Read again (the page on screen when searching from the document); its text is kept until then. */
  again?: boolean;
}
interface MarkRec {
  mtime: number;
  size: number;
  rv: number;
  pages: MarkPage[];
  kws: {p: number; kw: string}[];
}
export interface Index {
  v: number;
  files: FileRec[];
  /** A fingerprint of the file list, to tell whether anything was added, removed or changed. */
  filesSig: number;
  notes: Record<string, NoteRec>;
  marks: Record<string, MarkRec>;
  /** How long reading handwriting on PDFs took last time. */
  ink?: {pages: number; ms: number; failed: number};
}

export type Sort = 'best' | 'newest';
/** A file or folder the user keeps out of search. */
export interface LeftOut {
  path: string;
  dir: boolean;
}
export interface Settings {
  /** Also list pages that were only added (not written on) in the time searched. */
  added: boolean;
  /** Also find words that are close (a letter or two out), for misread handwriting. */
  fuzzy: boolean;
  /** Read handwriting on PDFs and books with the tablet's recognition. null = not decided yet. */
  pdfInk: boolean | null;
  /** Read 11/21 as 21 November. */
  monthFirst: boolean;
  sort: Sort;
  /** The last searches, newest first. */
  recent: string[];
  /** Files and folders never read or listed (a folder: everything in it too). */
  leftOut: LeftOut[];
}
export const DEFAULT_SETTINGS: Settings = {added: true, fuzzy: false, pdfInk: null, monthFirst: false, sort: 'best', recent: [], leftOut: []};

/** Whether a path is left out of search: itself, the writing on it (.mark), or inside a folder that is. */
export const isLeftOut = (p: string, out: LeftOut[]): boolean => out.some(x => p === x.path || p === `${x.path}.mark` || p.startsWith(`${x.path}/`));

/** The index without what is left out (the same index when nothing is). */
export function withoutLeftOut(i: Index, out: LeftOut[]): Index {
  if (!out.length) return i;
  const keep = <T>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(o).filter(([p]) => !isLeftOut(p, out)));
  return {...i, files: i.files.filter(f => !isLeftOut(f.path, out)), notes: keep(i.notes), marks: keep(i.marks)};
}

/** What is in a folder, for choosing what to leave out: folders first, then files, by name. Things
 *  left out are not in the index, so they come from their own list. '' = the top: the shared folders
 *  and SD cards. */
export function listFolder(index: Index, here: string, out: LeftOut[]): LeftOut[] {
  const found = new Map<string, LeftOut>();
  const add = (path: string, d: boolean) => found.set(path, {path, dir: d});
  if (!here) {
    ROOTS.forEach(p => add(p, true));
    for (const f of index.files) if (!f.path.startsWith(`${SHARED}/`)) add(f.path.split('/').slice(0, 3).join('/'), true);
    for (const x of out) if (!x.path.startsWith(`${SHARED}/`)) add(x.path.split('/').slice(0, 3).join('/'), true);
  } else {
    for (const f of index.files) if (parentOf(f.path) === here) add(f.path, f.dir);
    for (const x of out) if (parentOf(x.path) === here) add(x.path, x.dir);
  }
  return Array.from(found.values()).sort((a, b) => Number(b.dir) - Number(a.dir) || (here ? baseName(a.path).localeCompare(baseName(b.path)) : 0));
}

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

export async function loadSettings(): Promise<Settings> {
  const s = {...DEFAULT_SETTINGS, ...((await readJson<Settings>('settings.json')) ?? {})};
  if (!Array.isArray(s.leftOut)) s.leftOut = [];
  setDateOrder(s.monthFirst);
  return s;
}
export function saveSettings(s: Settings): Promise<unknown> {
  setDateOrder(s.monthFirst);
  return writeJson('settings.json', s);
}

const EMPTY = (): Index => ({v: VERSION, files: [], filesSig: 0, notes: {}, marks: {}});
export async function loadIndex(): Promise<Index> {
  const i = await readJson<Index>('index.json');
  return i && i.v === VERSION && i.notes && i.marks && Array.isArray(i.files) ? i : EMPTY();
}

/** PDF pages with writing, and how many of them still wait to have their handwriting read. */
export function inkCounts(i: Index): {total: number; left: number} {
  let total = 0, left = 0;
  for (const rec of Object.values(i.marks))
    for (const pg of rec.pages) {
      if (pg.blank) continue;
      total++;
      if (pg.text === undefined && (pg.fails ?? 0) < 3) left++;
    }
  return {total, left};
}

export type Progress = (what: string, done: number, total: number) => void;

export interface UpdateOptions {
  fresh?: boolean;
  /** The file open underneath: read again whatever its saved copy says. */
  openFile?: string | null;
  onProgress: Progress;
  /** A usable index while reading goes on: names first, then notebooks as they are read. */
  onReady?: (i: Index) => void;
  /** Reading PDF handwriting the first time would take a while: ask whether to. */
  decideInk?: (pages: number, msPerPage: number) => Promise<boolean>;
}

/** Bring the index up to date: list every file again, read new and changed notebooks and PDF notes,
 *  forget deleted ones, then read PDF handwriting not read yet. */
export async function updateIndex(index: Index, s: Settings, o: UpdateOptions): Promise<Index> {
  const fresh = !!o.fresh;
  const sd: string[] = (await Promise.resolve(N.storageVolumes?.()).catch(() => null)) ?? [];
  const list: string = (await N.listAll([...ROOTS, ...sd], [...SKIP_DIRS, ...s.leftOut.map(x => x.path)])) ?? '';

  const files: FileRec[] = [];
  const notes: {path: string; mtime: number; size: number}[] = [], marks: typeof notes = [];
  let sig = 7;
  for (const line of list.split('\n')) {
    if (!line) continue;
    const a = line.indexOf('\t'), b = line.indexOf('\t', a + 1), c = line.indexOf('\t', b + 1);
    const isDir = line[0] === 'd', mtime = Number(line.slice(a + 1, b)), size = Number(line.slice(b + 1, c)), path = line.slice(c + 1);
    if (isLeftOut(path, s.leftOut)) continue;
    for (let i = 0; i < line.length; i += 7) sig = (sig * 31 + line.charCodeAt(i)) | 0;
    sig = (sig * 31 + line.length) | 0;
    if (/\.mark$/i.test(path)) marks.push({path, mtime, size});
    else if (!SKIP_FILE.test(path)) {
      files.push({path, dir: isDir, mtime});
      if (!isDir && isNote(path)) notes.push({path, mtime, size});
    }
  }

  // Start from every record still on the tablet, so a usable index exists at once and a checkpoint
  // never loses what hasn't been read again yet.
  const next: Index = {v: VERSION, files, filesSig: sig, notes: {}, marks: {}, ink: index.ink};
  const kept = (old: {mtime: number; size: number; rv: number} | undefined, f: {mtime: number; size: number}, rv: number) =>
    !fresh && !!old && old.mtime === f.mtime && old.size === f.size && old.rv === rv;
  const noteTodo = notes.filter(f => {
    const old = index.notes[f.path];
    if (old) next.notes[f.path] = old;
    return !kept(old, f, NOTE_READER) || f.path === o.openFile;
  });
  const markTodo = marks.filter(f => {
    const old = index.marks[f.path];
    if (old) next.marks[f.path] = old;
    return !kept(old, f, MARK_READER);
  });
  let dirty =
    fresh || index.v !== VERSION || sig !== index.filesSig || Object.keys(index.notes).length !== Object.keys(next.notes).length || Object.keys(index.marks).length !== Object.keys(next.marks).length;

  // Progress at most twice a second (each one redraws the e-ink screen); checkpoints by time.
  let shown = 0;
  const progress: Progress = (what, done, total) => {
    const now = Date.now();
    if (now - shown < 500 && done && done < total) return;
    shown = now;
    o.onProgress(what, done, total);
  };
  let readyAt = Date.now(), savedAt = Date.now();
  const snapshot = (): Index => ({...next, notes: {...next.notes}, marks: {...next.marks}});
  const checkpoint = async () => {
    const now = Date.now();
    if (now - readyAt > 3000) {
      readyAt = now;
      o.onReady?.(snapshot());
    }
    if (dirty && now - savedAt > 20000) {
      savedAt = now;
      await writeJson('index.json', next).catch(() => {});
    }
  };
  o.onReady?.(snapshot());

  for (let i = 0; i < noteTodo.length; i++) {
    progress('Reading notebooks', i, noteTodo.length);
    const f = noteTodo[i];
    try {
      const r = await N.scanNote(f.path);
      next.notes[f.path] = {mtime: f.mtime, size: f.size, rv: NOTE_READER, pages: r?.pages ?? [], kws: r?.kws ?? []};
      dirty = true;
    } catch {
      /* unreadable or half-synced: tried again next time */
    }
    await checkpoint();
  }

  for (let i = 0; i < markTodo.length; i++) {
    progress('Reading notes on PDFs and books', i, markTodo.length);
    const f = markTodo[i];
    try {
      const r = await N.scanMark(f.path);
      // a page that hasn't changed keeps the handwriting already read
      const before = new Map((index.marks[f.path]?.pages ?? []).map(pg => [pg.p, pg]));
      const pages: MarkPage[] = (r?.pages ?? []).map((pg: MarkPage) => {
        const old = before.get(pg.p);
        return old && old.sig === pg.sig && old.text !== undefined ? {...pg, text: old.text} : pg;
      });
      next.marks[f.path] = {mtime: f.mtime, size: f.size, rv: MARK_READER, pages, kws: r?.kws ?? []};
      dirty = true;
    } catch {}
    await checkpoint();
  }

  // The document open underneath: writing not saved yet. Its new pages come from the document itself,
  // and the page on screen is read again.
  const openDoc = o.openFile && !isNote(o.openFile) && !isLeftOut(o.openFile, s.leftOut) ? o.openFile : null;
  if (openDoc) {
    const mp = openDoc + '.mark';
    const live = unwrap<number[]>(await answer(Promise.resolve(PluginFileAPI.getMarkPages(openDoc))).catch(() => null)) ?? [];
    const cur = unwrap<number>(await answer(Promise.resolve(PluginCommAPI.getCurrentPageNum())).catch(() => null));
    const rec = next.marks[mp];
    if (rec || live.length) {
      const now = new Date();
      const stamp = `${keyOf(now).replace(/-/g, '')}${[now.getHours(), now.getMinutes(), now.getSeconds()].map(n => String(n).padStart(2, '0')).join('')}`;
      const pages = (rec?.pages ?? []).map(pg => (pg.p - 1 === cur ? {...pg, again: true, fails: 0} : pg));
      for (const i of live) if (!pages.some(pg => pg.p === i + 1)) pages.push({p: i + 1, created: stamp, boxes: '', sig: 'unsaved'});
      pages.sort((a, b) => a.p - b.p);
      next.marks[mp] = {...(rec ?? {mtime: 0, size: 0, rv: MARK_READER, kws: []}), pages};
      dirty = true;
    }
  }

  // Handwriting on PDFs: only pages not read yet. The first time, a sample is timed; a long job is
  // asked about first.
  if (s.pdfInk !== false) {
    const todo: {path: string; p: number}[] = [];
    for (const [path, rec] of Object.entries(next.marks))
      for (const pg of rec.pages) if (!pg.blank && (pg.text === undefined || pg.again) && (pg.fails ?? 0) < 3) todo.push({path, p: pg.p});
    if (todo.length) {
      o.onReady?.(snapshot());
      const sizes = new Map<string, {width: number; height: number}>();
      let read = 0, failed = 0;
      // The tablet sometimes never answers (seen with a PDF open in the Document app): then stop for
      // now, keep what was read, and carry on next time.
      let stalled = false;
      const t0 = Date.now();
      const one = async (t: {path: string; p: number}) => {
        const docPath = t.path.replace(/\.mark$/i, '');
        const text = await readInk(docPath, t.p, sizes);
        if (text === STALLED) {
          stalled = true;
          return;
        }
        const rec = next.marks[t.path];
        next.marks[t.path] = {
          ...rec,
          pages: rec.pages.map(pg => {
            if (pg.p !== t.p) return pg;
            const {again: _, ...rest} = pg;
            return text === null ? {...rest, fails: (pg.fails ?? 0) + 1} : {...rest, text, fails: 0};
          }),
        };
        if (text === null) failed++;
        else read++;
        dirty = true;
      };
      let start = 0;
      let go = s.pdfInk === true;
      if (s.pdfInk === null) {
        const sample = todo.slice(0, 3);
        for (const t of sample) {
          progress('Timing your handwriting on PDFs', start, todo.length);
          await one(t);
          if (stalled) break;
        }
        start = sample.length;
        const per = (Date.now() - t0) / Math.max(1, sample.length);
        go = !stalled && (per * (todo.length - start) <= 60000 || (o.decideInk ? await o.decideInk(todo.length, per) : false));
      }
      if (go)
        for (let i = start; i < todo.length && !stalled; i++) {
          progress('Reading your handwriting on PDFs', i, todo.length);
          await one(todo[i]);
          await checkpoint();
        }
      if (read || failed) next.ink = {pages: read, ms: Date.now() - t0, failed};
    }
  }
  o.onProgress('', 0, 0);
  if (dirty) await writeJson('index.json', next);
  return next;
}

/** A tablet call that never answered. */
const STALLED = Symbol('stalled');
class Stalled extends Error {}
function answer<T>(call: Promise<T>, ms = 6000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Stalled()), ms);
    Promise.resolve(call).then(
      v => {
        clearTimeout(t);
        resolve(v);
      },
      e => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/** The handwriting on one page of a PDF or book, read by the tablet's own recognition. null = it
 *  couldn't be read (tried again next time, up to 3 times); STALLED = the tablet didn't answer. */
async function readInk(doc: string, p: number, sizes: Map<string, {width: number; height: number}>): Promise<string | null | typeof STALLED> {
  let els: any[] = [];
  try {
    const got = unwrap<any[]>(await answer(PluginFileAPI.getElements(p - 1, doc)));
    if (!got) return null;
    els = got;
    const strokes = els.filter(e => e?.type === 0);
    if (!strokes.length) return '';
    let size = sizes.get(doc);
    if (!size) {
      const z = unwrap<{width: number; height: number}>(await answer(Promise.resolve(PluginFileAPI.getPageSize(doc, p - 1))).catch(() => null));
      size = z?.width ? z : {width: 1920, height: 2560};
      sizes.set(doc, size);
    }
    const r: any = await answer(PluginCommAPI.recognizeElements(strokes, {width: size.width, height: size.height}), 15000);
    // An answer with no text means the recognition found no words (ticks, underlines, a drawing):
    // the page is read, with nothing to search. Only a refused call is tried again.
    if (r && typeof r === 'object' && !Array.isArray(r) && 'success' in r) return r.success ? String(r.result ?? '').trim() : null;
    return String(r ?? '').trim();
  } catch (e) {
    if (e instanceof Stalled) return STALLED;
    return null;
  } finally {
    for (const e of els) {
      try {
        e?.recycle?.();
      } catch {}
    }
  }
}

// ------------------------------------------------------------------ time ranges
/** A span of days, both ends included. */
export interface Range {
  from: DayKey;
  to: DayKey;
}
export type When = {kind: 'all'} | {kind: 'week'} | {kind: 'month'} | {kind: 'custom'; from: DayKey; to: DayKey};
export const ordered = (a: DayKey, b: DayKey): Range => (a <= b ? {from: a, to: b} : {from: b, to: a});
export function whenRange(w: When, today = new Date()): Range | null {
  const t = keyOf(today);
  if (w.kind === 'week') return {from: addDays(t, -6), to: t};
  if (w.kind === 'month') return {from: addDays(t, -29), to: t};
  if (w.kind === 'custom') return ordered(w.from, w.to);
  return null;
}
const inR = (k: DayKey | null | undefined, r: Range) => !!k && k >= r.from && k <= r.to;

// ------------------------------------------------------------------ preparing text once
/** Lower case without accents ("Café" → "cafe"), so either finds the other. */
function fold(s: string): string {
  const t = s.toLowerCase();
  try {
    return t.normalize('NFD').replace(/\p{M}/gu, '');
  } catch {
    return t;
  }
}
const WORD = /[\p{L}\p{N}]+/gu;
const CJK = /[⺀-鿿가-힯ｦ-ﾟ]/;

interface Prep {
  /** Folded; and its words in order, one space apart, so "to-do", "to do" and a phrase split over
   *  two lines or around a "+" all read the same. */
  lower: string;
  flat: string;
  words: string[];
}
function prep(text: string): Prep {
  const lower = fold(text);
  const all = lower.match(WORD) ?? [];
  return {lower, flat: ` ${all.join(' ')} `, words: Array.from(new Set(all))};
}
interface PagePrep extends Prep {
  body: string;
  added: Date | null;
  /** The date written at the top (a typed heading first, then handwriting), and every date mentioned. */
  heading: DayKey | null;
  mentions: DayKey[];
}

// Worked out once per page / name and kept while the record lives (records are replaced, never changed,
// when a file is read again). Cleared when the date order changes.
let pageCache = new WeakMap<object, PagePrep>();
let nameCache = new WeakMap<FileRec, {name: Prep; path: Prep; day: DayKey | null}>();
let monthFirst = false;
export function setDateOrder(mf: boolean): void {
  if (mf === monthFirst) return;
  monthFirst = mf;
  setMonthFirst(mf);
  pageCache = new WeakMap();
  nameCache = new WeakMap();
}

function pagePrep(pg: {created: string; text?: string; boxes: string}, kw: string, mtime: number): PagePrep {
  let c = pageCache.get(pg);
  if (!c) {
    const text = pg.text ?? '';
    const body = [pg.boxes, text, kw].filter(Boolean).join('\n');
    const added = stampTime(pg.created);
    const near = added ?? new Date(mtime);
    c = {...prep(body), body, added, heading: headingDate(pg.boxes, near) ?? headingDate(text, near), mentions: Array.from(new Set(findAllDates(body, near)))};
    pageCache.set(pg, c);
  }
  return c;
}
function namePrep(f: FileRec) {
  let c = nameCache.get(f);
  if (!c) {
    const name = stem(f.path, f.dir).replace(/[_.-]+/g, ' ');
    c = {name: prep(name), path: prep(folderOf(f.path).replace(/[/_.-]+/g, ' ') + ' ' + name), day: nameDay(baseName(f.path), new Date(f.mtime))};
    nameCache.set(f, c);
  }
  return c;
}
const kwText = (kws: {p: number; kw: string}[], p: number) =>
  kws
    .filter(k => k.p === p)
    .map(k => k.kw)
    .join('\n');

// ------------------------------------------------------------------ matching words
interface Terms {
  words: string[];
  phrases: string[];
}
/** Words, and phrases: words in quotes, or joined like "to-do" or "e-ink", which must come together. */
function parseTerms(s: string): Terms {
  const phrases: string[] = [];
  const words: string[] = [];
  const asWords = (t: string) => fold(t).match(WORD) ?? [];
  const rest = s.replace(/["“”]([^"“”]+)["“”]/g, (_, p) => {
    phrases.push(asWords(p).join(' '));
    return ' ';
  });
  for (const tok of rest.split(/\s+/)) {
    const w = asWords(tok);
    if (w.length > 1) phrases.push(w.join(' '));
    else words.push(...w);
  }
  return {words: Array.from(new Set(words)), phrases: phrases.filter(Boolean)};
}

/** Edit distance of at most `max`, giving up early. */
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

/** One search's word matching: a word that starts with what was typed, or (Close matches) a word a
 *  letter or two out. Inside pages, a word of 4 letters or more is also found in the middle of a longer
 *  one, because the handwriting recognition sometimes runs words together ("areincomplete"); that
 *  counts as a close match. The same test finds a page and marks the words in its preview line. */
export interface Matcher {
  /** How a text matches every word and phrase: 2 exact, 1 with close words, 0 not all there.
   *  `inside`: a page's contents, where a word may sit inside a longer one. */
  test(p: Prep, inside?: boolean): number;
  /** Whether a word (folded) is one of the words searched for (`inside`: also within it, as on pages). */
  hit(w: string, inside?: boolean): boolean;
  phrases: string[];
}
function matcher(t: Terms, fuzzy: boolean): Matcher {
  const memo = t.words.map(() => new Map<string, number>());
  const phraseWords = new Set(t.phrases.flatMap(p => p.match(WORD) ?? []));
  const one = (i: number, w: string): number => {
    let h = memo[i].get(w);
    if (h === undefined) {
      const term = t.words[i];
      h = CJK.test(term) ? (w.includes(term) ? 2 : 0) : w.startsWith(term) ? 2 : 0;
      if (!h && fuzzy && term.length >= 4) {
        const max = term.length >= 8 ? 2 : 1;
        if (near(term, w.slice(0, term.length), max) || near(term, w, max)) h = 1;
      }
      memo[i].set(w, h);
    }
    return h;
  };
  /** A word inside a longer one ("incomplete" in "areincomplete"): pages only, 4 letters or more. */
  const within = (i: number, w: string): number => {
    const term = t.words[i];
    return term.length >= 4 && w.length > term.length && !CJK.test(term) && w.includes(term) ? 1 : 0;
  };
  return {
    phrases: t.phrases,
    test(p, inside) {
      for (const ph of t.phrases) if (!p.flat.includes(' ' + ph)) return 0;
      let worst = 2;
      for (let i = 0; i < t.words.length; i++) {
        let best = 0;
        for (const w of p.words) {
          const h = one(i, w) || (inside ? within(i, w) : 0);
          if (h > best) best = h;
          if (best === 2) break;
        }
        if (!best) return 0;
        if (best < worst) worst = best;
      }
      return worst;
    },
    hit: (w, inside) => t.words.some((_, i) => one(i, w) > 0 || (!!inside && within(i, w) > 0)) || phraseWords.has(w),
  };
}

/** A piece of a line, marked when it is one of the words searched for. */
export interface Seg {
  t: string;
  hit?: boolean;
}
/** The first line holding a searched word (or the day searched for), cut to a readable length around
 *  it, with the words marked. Made only for results on screen. */
export function snippet(body: string, m: Matcher | null, dayWords: string[] = []): Seg[] {
  const lines = body.split('\n').map(x => x.trim()).filter(Boolean);
  if (!lines.length) return [];
  const where = (l: string): number => {
    const f = fold(l);
    if (m) for (const x of f.matchAll(WORD)) if (m.hit(x[0], true)) return x.index!;
    for (const d of dayWords) {
      const i = f.indexOf(d);
      if (i >= 0) return i;
    }
    return -1;
  };
  let line = lines.find(l => where(l) >= 0);
  if (!line) line = lines.slice(0, 3).join(' · ');
  if (line.length > 180) {
    const at = Math.max(0, where(line) - 60);
    line = (at > 0 ? '…' : '') + line.slice(at, at + 170) + (at + 170 < line.length ? '…' : '');
  }
  const out: Seg[] = [];
  let last = 0;
  if (m)
    for (const x of line.matchAll(WORD)) {
      if (!m.hit(fold(x[0]), true)) continue;
      if (x.index! > last) out.push({t: line.slice(last, x.index)});
      out.push({t: x[0], hit: true});
      last = x.index! + x[0].length;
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
  mtime: number;
  /** 0 the exact name, 1 words in the name, 2 close words in the name, 3 words in its folder and name. */
  rank: number;
  why?: string;
}
export interface PageHit {
  p: number;
  chips: Chip[];
  body: string;
  close?: boolean;
}
export interface FileHit {
  path: string;
  name: string;
  folder: string;
  /** The file to open (a PDF for its notes), and a note on the file as a whole. */
  open: string;
  note?: string;
  pages: PageHit[];
  rank: number;
  recent: number;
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
  scope: string | null;
  folders: NameHit[];
  files: NameHit[];
  pages: FileHit[];
  pdf: FileHit[];
  mentions: FileHit[];
  keywords: ListHit[];
  headings: ListHit[];
  match: Matcher | null;
  /** How the day searched for may be written, to mark it in preview lines. */
  dayWords: string[];
}

export type Filter = 'all' | 'folders' | 'notes' | 'docs' | 'pictures' | 'pages';
export const KIND_FILTER: Record<Kind, Filter> = {folder: 'folders', note: 'notes', doc: 'docs', picture: 'pictures', other: 'pictures'};
export function countOf(r: Results): Record<Filter, number> {
  const c: Record<Filter, number> = {all: 0, folders: r.folders.length, notes: 0, docs: 0, pictures: 0, pages: 0};
  for (const f of r.files) c[KIND_FILTER[f.kind]]++;
  for (const h of r.pdf) c.docs += Math.max(1, h.pages.length);
  for (const h of [...r.pages, ...r.mentions]) c.pages += h.pages.length;
  c.pages += r.keywords.length + r.headings.length;
  c.all = c.folders + c.notes + c.docs + c.pictures + c.pages;
  return c;
}

const hm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const dm = (d: Date) => `${d.getDate()} ${MONTH_NAMES[d.getMonth()].slice(0, 3)}`;
/** "14:05" when the search is for that one day, else "21 Nov, 14:05". */
const when = (d: Date, r: Range | null) => (r && r.from === r.to && keyOf(d) === r.from ? hm(d) : `${dm(d)}, ${hm(d)}`);

/** A page's dates, when no time is searched: written (or added) and last changed. */
function dateChips(pg: PageRec, c: PagePrep): Chip[] {
  const first = pg.first ? new Date(pg.first) : null, last = pg.last ? new Date(pg.last) : null;
  const chips: Chip[] = [];
  if (first) chips.push({t: `Written ${when(first, null)}`});
  else if (c.added) chips.push({t: `Added ${when(c.added, null)}`});
  if (last && (!first || keyOf(last) !== keyOf(first))) chips.push({t: `Changed ${when(last, null)}`});
  return chips;
}

/** Why a page belongs to the time searched (empty = it doesn't). */
function reasonChips(pg: PageRec, c: PagePrep, r: Range, s: Settings): Chip[] {
  const chips: Chip[] = [];
  const first = pg.first ? new Date(pg.first) : null, last = pg.last ? new Date(pg.last) : null;
  if (inR(c.heading, r)) chips.push({t: `Dated ${dm(dateOf(c.heading!))} on the page`, strong: true});
  const fIn = !!first && inR(keyOf(first), r), lIn = !!last && inR(keyOf(last), r);
  if (c.added && inR(keyOf(c.added), r) && (s.added || fIn || lIn || chips.length)) chips.push({t: `Page added ${when(c.added, r)}`});
  if (fIn && lIn && r.from === r.to) chips.push({t: last!.getTime() - first!.getTime() > 60000 ? `Written ${hm(first!)}–${hm(last!)}` : `Written ${hm(first!)}`});
  else {
    if (fIn) chips.push({t: `First written ${when(first!, r)}`});
    if (last && (fIn || lIn) && (!first || keyOf(last) !== keyOf(first))) chips.push({t: `Last changed ${when(last, r)}`});
  }
  return chips;
}
/** A page's stars, first among its chips. */
const starChip = (pg: {stars?: number}, chips: Chip[]): Chip[] => (pg.stars ? [{t: pg.stars > 1 ? `⛤ ${pg.stars} stars` : '⛤ Starred', strong: true}, ...chips] : chips);
const rankOf = (chips: Chip[]) => (chips.some(c => c.strong) ? 0 : chips.some(c => /^(Written|First)/.test(c.t)) ? 1 : chips.some(c => /^Last/.test(c.t)) ? 2 : 3);

/** How a day may be written, folded, for marking it in a line ("21 nov", "nov 21", "21/11"). */
function dayWords(k: DayKey): string[] {
  const d = dateOf(k);
  const mon = MONTH_NAMES[d.getMonth()].toLowerCase();
  const n = `${d.getDate()}`;
  return [`${n} ${mon}`, `${mon} ${n}`, `${n} ${mon.slice(0, 3)}`, `${mon.slice(0, 3)} ${n}`, `${n}/${d.getMonth() + 1}`, k];
}

export interface SearchOptions {
  when: When;
  settings: Settings;
  /** Headings already read by the host plugin, to search too. */
  headings?: ListHit[];
  /** Only inside this folder. */
  scope?: string | null;
  /** Only pages with a drawn star. */
  starred?: boolean;
}

/** One search. The query may hold words, a day, or both ("banana nov 21"); a day typed or tapped is
 *  searched whatever the When menu says, otherwise When limits the search to its time. */
export function search(index: Index, query: string, o: SearchOptions): Results {
  const s = o.settings;
  const starred = !!o.starred;
  const split = splitQuery(query);
  const terms = parseTerms(split.rest);
  const words = terms.words.length > 0 || terms.phrases.length > 0;
  const r = split.day ? {from: split.day, to: split.day} : whenRange(o.when);
  const m = words ? matcher(terms, s.fuzzy) : null;
  const res: Results = {
    query,
    words,
    day: split.day,
    range: r,
    scope: o.scope ?? null,
    folders: [],
    files: [],
    pages: [],
    pdf: [],
    mentions: [],
    keywords: [],
    headings: [],
    match: m,
    dayWords: r && r.from === r.to ? dayWords(r.from) : [],
  };
  if (!words && !r && !starred) return res;
  const inScope = (p: string) => (!o.scope || p.startsWith(o.scope + '/')) && !isLeftOut(p, s.leftOut);
  const wanted = fold(split.rest).replace(/[\s_.-]+/g, ' ').trim();

  // ---- names: folders, then files (not when only starred pages are wanted)
  for (const f of starred ? [] : index.files) {
    if (!inScope(f.path)) continue;
    const c = namePrep(f);
    let rank = 0, why: string | undefined;
    if (m) {
      const inName = m.test(c.name);
      if (inName) rank = c.name.lower === wanted ? 0 : inName === 2 ? 1 : 2;
      else if (m.test(c.path) && c.name.words.some(w => m.hit(w))) rank = 3;
      else continue;
    }
    if (r) {
      if (inR(c.day, r)) why = `Named for ${dm(dateOf(c.day!))}`;
      else if (m && inR(keyOf(new Date(f.mtime)), r)) why = `Changed ${when(new Date(f.mtime), r)}`;
      else continue;
    }
    const hit: NameHit = {path: f.path, name: baseName(f.path), folder: folderOf(f.path), kind: kindOf(f.path, f.dir), mtime: f.mtime, rank, why};
    (f.dir ? res.folders : res.files).push(hit);
  }
  const KORDER: Record<Kind, number> = {folder: 0, note: 1, doc: 2, picture: 3, other: 4};
  const byName =
    s.sort === 'newest' ? (a: NameHit, b: NameHit) => b.mtime - a.mtime : (a: NameHit, b: NameHit) => a.rank - b.rank || KORDER[a.kind] - KORDER[b.kind] || a.name.localeCompare(b.name);
  res.folders.sort(byName);
  res.files.sort(byName);

  // ---- notebook pages
  for (const [path, rec] of Object.entries(index.notes)) {
    if (!inScope(path)) continue;
    const base = {path, name: stem(path), folder: folderOf(path), open: path};
    const hit: FileHit = {...base, pages: [], rank: 9, recent: 0};
    const ment: FileHit = {...base, pages: [], rank: 9, recent: 0};
    for (const pg of rec.pages) {
      if (pg.blank || (starred && !pg.stars)) continue;
      const c = pagePrep(pg, kwText(rec.kws, pg.p), rec.mtime);
      const got = m ? m.test(c, true) : 2;
      if (!got) continue;
      const at = pg.last || pg.first || c.added?.getTime() || rec.mtime;
      if (r) {
        const chips = reasonChips(pg, c, r, s);
        if (!chips.length) {
          if (c.mentions.some(k => inR(k, r))) {
            ment.pages.push({p: pg.p, chips: starChip(pg, dateChips(pg, c)), body: c.body, close: got === 1});
            ment.recent = Math.max(ment.recent, at);
          }
          continue;
        }
        hit.pages.push({p: pg.p, chips: starChip(pg, chips), body: c.body, close: got === 1});
        hit.rank = Math.min(hit.rank, rankOf(chips) + (got === 1 ? 4 : 0));
      } else {
        hit.pages.push({p: pg.p, chips: starChip(pg, dateChips(pg, c)), body: c.body, close: got === 1});
        hit.rank = Math.min(hit.rank, got === 2 ? 0 : 1);
      }
      hit.recent = Math.max(hit.recent, at);
    }
    if (hit.pages.length) res.pages.push(hit);
    if (ment.pages.length) res.mentions.push(ment);
    if (m && !starred)
      for (const k of rec.kws) {
        if (!m.test(prep(k.kw))) continue;
        const pg = rec.pages.find(x => x.p === k.p);
        if (r && (!pg || !reasonChips(pg, pagePrep(pg, kwText(rec.kws, pg.p), rec.mtime), r, s).length)) continue;
        res.keywords.push({path, name: base.name, p: k.p, t: k.kw});
      }
  }

  // ---- headings (SuperHubOne passes the ones it has read)
  if (m && !starred)
    for (const h of o.headings ?? []) {
      if (!inScope(h.path) || !m.test(prep(h.t))) continue;
      const rec = index.notes[h.path];
      const pg = rec?.pages.find(x => x.p === h.p);
      if (r && (!pg || !reasonChips(pg, pagePrep(pg, kwText(rec.kws, pg.p), rec.mtime), r, s).length)) continue;
      res.headings.push(h);
    }

  // ---- writing on PDFs and books
  for (const [path, rec] of Object.entries(index.marks)) {
    const doc = path.replace(/\.mark$/i, '');
    if (!inScope(doc)) continue;
    const hit: FileHit = {path, name: baseName(doc), folder: folderOf(doc), open: doc, pages: [], rank: 9, recent: rec.mtime};
    for (const pg of rec.pages) {
      if (pg.blank || (starred && !pg.stars)) continue;
      const c = pagePrep(pg, kwText(rec.kws, pg.p), rec.mtime);
      const got = m ? m.test(c, true) : 2;
      if (!got) continue;
      if (r && !(c.added && inR(keyOf(c.added), r))) continue;
      hit.pages.push({p: pg.p, chips: starChip(pg, c.added ? [{t: `Writing started ${when(c.added, r)}`}] : []), body: c.body, close: got === 1});
      hit.rank = Math.min(hit.rank, got === 2 ? 0 : 1);
    }
    if (!m && !starred && r && !hit.pages.length && inR(keyOf(new Date(rec.mtime)), r)) hit.note = `Writing last changed ${when(new Date(rec.mtime), r)}`;
    if (hit.pages.length || hit.note) res.pdf.push(hit);
    if (m && !starred) for (const k of rec.kws) if (m.test(prep(k.kw))) res.keywords.push({path: doc, name: baseName(doc), p: k.p, t: k.kw});
  }

  const byHit = s.sort === 'newest' ? (a: FileHit, b: FileHit) => b.recent - a.recent : (a: FileHit, b: FileHit) => a.rank - b.rank || b.recent - a.recent;
  res.pages.sort(byHit);
  res.pdf.sort(byHit);
  res.mentions.sort(byHit);
  return res;
}

/** The days that have something, for the dots on the calendar (pages only added don't count). */
export function busyDays(index: Index): Set<DayKey> {
  const out = new Set<DayKey>();
  for (const [path, rec] of Object.entries(index.notes)) {
    const nd = nameDay(baseName(path), new Date(rec.mtime));
    if (nd) out.add(nd);
    for (const pg of rec.pages) {
      if (pg.blank) continue;
      const c = pagePrep(pg, kwText(rec.kws, pg.p), rec.mtime);
      if (c.heading) out.add(c.heading);
      if (pg.first) out.add(keyOf(new Date(pg.first)));
      if (pg.last) out.add(keyOf(new Date(pg.last)));
    }
  }
  for (const rec of Object.values(index.marks))
    for (const pg of rec.pages) {
      const k = stampDay(pg.created);
      if (k && !pg.blank) out.add(k);
    }
  return out;
}

/** Numbers for the status line and settings. */
export function indexStats(i: Index) {
  return {
    notebooks: Object.keys(i.notes).length,
    pages: Object.values(i.notes).reduce((a, n) => a + n.pages.length, 0),
    files: i.files.length,
    pdfs: Object.keys(i.marks).length,
  };
}
