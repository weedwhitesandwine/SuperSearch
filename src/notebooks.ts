/**
 * Daytrace's notebook index: for every .note in the Note folder, each page's hidden dates and the first
 * lines of its recognised handwriting (read by the native side), remembered per notebook and re-read only
 * when a notebook changes. Kept in the plugin host's private storage, so it never syncs between tablets.
 */
import {NativeModules} from 'react-native';
import {DayKey, headingDate, keyOf, nameDay, stampDay} from './dates';

const N = NativeModules.DaytraceNative;
export const NOTE_ROOT = '/storage/emulated/0/Note';
const VERSION = 1;

export interface PageRec {
  p: number;
  /** When the page was added: "yyyyMMddHHmmss", local time. */
  created: string;
  /** When its handwriting was first recognised / last changed (ms, 0 = not a recognition notebook). */
  first: number;
  last: number;
  /** Its recognised handwriting (first 600 characters). */
  text: string;
}
interface NoteRec {
  mtime: number;
  size: number;
  pages: PageRec[];
}
export interface Index {
  v: number;
  notes: Record<string, NoteRec>;
}

export interface Settings {
  /** Also list pages that were only added (not written on) that day. */
  added: boolean;
}
export const DEFAULT_SETTINGS: Settings = {added: true};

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

export async function loadIndex(): Promise<Index> {
  const i = await readJson<Index>('index.json');
  return i && i.v === VERSION && i.notes ? i : {v: VERSION, notes: {}};
}

/** Bring the index up to date: read new and changed notebooks, forget deleted ones. */
export async function updateIndex(index: Index, onProgress: (done: number, total: number) => void, fresh = false): Promise<Index> {
  const files: {path: string; mtime: number; size: number}[] = (await N.listNotes(NOTE_ROOT)) ?? [];
  const notes: Record<string, NoteRec> = {};
  const todo = files.filter(f => {
    const old = !fresh && index.notes[f.path];
    if (old && old.mtime === f.mtime && old.size === f.size) {
      notes[f.path] = old;
      return false;
    }
    return true;
  });
  for (let i = 0; i < todo.length; i++) {
    onProgress(i, todo.length);
    const f = todo[i];
    try {
      notes[f.path] = {mtime: f.mtime, size: f.size, pages: (await N.scanNote(f.path)) ?? []};
    } catch {
      /* unreadable or half-synced: try again next time */
    }
  }
  onProgress(todo.length, todo.length);
  const next = {v: VERSION, notes};
  if (todo.length || Object.keys(index.notes).length !== files.length) await writeJson('index.json', next);
  return next;
}

// ------------------------------------------------------------------ searching
export type Reason = 'written' | 'first' | 'last' | 'added' | 'named';
export interface PageHit {
  p: number;
  reasons: {kind: Reason; at?: number; until?: number}[];
  snippet: string;
}
export interface NoteHit {
  path: string;
  name: string;
  folder: string;
  pages: PageHit[];
}

const stampTime = (s: string) => new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12)).getTime();
const RANK: Record<Reason, number> = {written: 0, named: 1, first: 2, last: 3, added: 4};

/** Every page connected with a day, strongest connection first: dated that day on the page, in a
 *  notebook named for that day, first written that day, last changed that day, added that day. */
export function search(index: Index, day: DayKey, s: Settings): NoteHit[] {
  const out: NoteHit[] = [];
  for (const [path, rec] of Object.entries(index.notes)) {
    const name = path.slice(path.lastIndexOf('/') + 1).replace(/\.note$/i, '');
    const folder = path.slice(NOTE_ROOT.length + 1, path.lastIndexOf('/') + 1).replace(/\/$/, '') || 'Note';
    const named = nameDay(name) === day;
    const pages: PageHit[] = [];
    for (const pg of rec.pages) {
      const reasons: PageHit['reasons'] = [];
      const near = pg.created ? new Date(stampTime(pg.created)) : new Date(rec.mtime);
      if (headingDate(pg.text, near) === day) reasons.push({kind: 'written'});
      if (named && pg.p === 1) reasons.push({kind: 'named'});
      // written on that day: from the first time (and to the last, when that was the same day)
      const fd = pg.first ? keyOf(new Date(pg.first)) : null, ld = pg.last ? keyOf(new Date(pg.last)) : null;
      if (fd === day) reasons.push({kind: 'first', at: pg.first, until: ld === day ? pg.last : undefined});
      else if (ld === day) reasons.push({kind: 'last', at: pg.last});
      if (s.added && stampDay(pg.created) === day) reasons.push({kind: 'added', at: stampTime(pg.created)});
      if (reasons.length)
        pages.push({p: pg.p, reasons, snippet: pg.text.split('\n').map(x => x.trim()).filter(Boolean).join(' · ').slice(0, 160)});
    }
    if (pages.length) out.push({path, name, folder, pages});
  }
  const best = (h: NoteHit) => Math.min(...h.pages.flatMap(p => p.reasons.map(r => RANK[r.kind])));
  return out.sort((a, b) => best(a) - best(b) || a.name.localeCompare(b.name));
}

/** The days that have something, for the dots on the calendar (pages only added don't count). */
export function busyDays(index: Index): Set<DayKey> {
  const s = new Set<DayKey>();
  for (const [path, rec] of Object.entries(index.notes)) {
    const nd = nameDay(path.slice(path.lastIndexOf('/') + 1));
    if (nd) s.add(nd);
    for (const pg of rec.pages) {
      const near = pg.created ? new Date(stampTime(pg.created)) : new Date(rec.mtime);
      const h = headingDate(pg.text, near);
      if (h) s.add(h);
      if (pg.first) s.add(keyOf(new Date(pg.first)));
      if (pg.last) s.add(keyOf(new Date(pg.last)));
    }
  }
  return s;
}
