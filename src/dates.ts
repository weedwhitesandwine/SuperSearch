/**
 * SuperSearch's date reading: what someone types in the search box, and a date handwritten at the top of
 * a page ("Nov 27th", "27 Nov", "Tuesday 24 November", "2026-11-27", "27/11"). Days are "YYYY-MM-DD"
 * keys in the tablet's own time zone. Slash dates are read day first (27/11), as written in the UK,
 * Europe and Japan's English notes; ISO dates (2026-11-27) are unambiguous.
 */
export type DayKey = string; // YYYY-MM-DD

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const p2 = (n: number) => String(n).padStart(2, '0');
export const keyOf = (d: Date): DayKey => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const dateOf = (k: DayKey): Date => new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10)));

/** "Thursday 27 November 2026". */
export function longDay(k: DayKey): string {
  const d = dateOf(k);
  return `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
}

function valid(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return false;
  const t = new Date(y, m - 1, d);
  return t.getMonth() === m - 1 && t.getDate() === d;
}

function key(y: number, m: number, d: number): DayKey | null {
  return valid(y, m, d) ? `${y}-${p2(m)}-${p2(d)}` : null;
}

/** A day with no year written: the year that puts it closest to `near` (a page written in early
 *  January about "Dec 30th" means the December just gone). */
function nearestYear(m: number, d: number, near: Date): DayKey | null {
  let best: DayKey | null = null, gap = Infinity;
  for (const y of [near.getFullYear() - 1, near.getFullYear(), near.getFullYear() + 1]) {
    const k = key(y, m, d);
    if (!k) continue;
    const g = Math.abs(dateOf(k).getTime() - near.getTime());
    if (g < gap) {
      gap = g;
      best = k;
    }
  }
  return best;
}

const MON = `(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?`;
const ORD = `(?:st|nd|rd|th)?`;
const PATTERNS: {re: RegExp; read: (m: RegExpMatchArray) => [number | null, number, number]}[] = [
  // 2026-11-27, 2026/11/27, 2026.11.27
  {re: /\b(\d{4})[-./](\d{1,2})[-./](\d{1,2})\b/, read: m => [Number(m[1]), Number(m[2]), Number(m[3])]},
  // 27 Nov, 27th November 2026, Tuesday 24 November
  {re: new RegExp(`\\b(\\d{1,2})${ORD}\\s+(?:of\\s+)?${MON}(?:,?\\s+(\\d{4}))?\\b`, 'i'), read: m => [m[3] ? Number(m[3]) : null, MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, Number(m[1])]},
  // Nov 27th, November 27, 2026
  {re: new RegExp(`\\b${MON}\\s+(\\d{1,2})${ORD}(?:,?\\s+(\\d{4}))?\\b`, 'i'), read: m => [m[3] ? Number(m[3]) : null, MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, Number(m[2])]},
  // 27/11, 27/11/2026 (day first)
  {re: /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?\b/, read: m => [m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : null, Number(m[2]), Number(m[1])]},
  // 27.11.26, 27.11.2026 (day first; a year is needed, or "1.5 kg" would be 1 May)
  {re: /\b(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})\b/, read: m => [m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]), Number(m[2]), Number(m[1])]},
];

const ymd = (y: number | null, mo: number, d: number, near: Date) => (y ? key(y, mo, d) : nearestYear(mo, d, near));

/** Every date in a piece of text, in order, read with `near` for a missing year. */
export function findAllDates(text: string, near: Date): DayKey[] {
  const found: {at: number; k: DayKey}[] = [];
  for (const {re, read} of PATTERNS) {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    let m: RegExpExecArray | null;
    while ((m = g.exec(text))) {
      const [y, mo, d] = read(m);
      const k = ymd(y, mo, d, near);
      if (k) found.push({at: m.index, k});
    }
  }
  return found.sort((a, b) => a.at - b.at).map(f => f.k);
}

/** The first date in a piece of text, read with `near` for a missing year. */
export function findDate(text: string, near: Date): DayKey | null {
  let best: {at: number; k: DayKey} | null = null;
  for (const {re, read} of PATTERNS) {
    const m = text.match(re);
    if (!m || m.index === undefined) continue;
    const [y, mo, d] = read(m);
    const k = y ? key(y, mo, d) : nearestYear(mo, d, near);
    if (k && (!best || m.index < best.at)) best = {at: m.index, k};
  }
  return best?.k ?? null;
}

/** The date written at the top of a page: looked for in its first two lines of recognised text only,
 *  so a date mentioned further down ("meeting on 3/12") doesn't count. */
export function headingDate(text: string, near: Date): DayKey | null {
  const top = text.split('\n').map(s => s.trim()).filter(Boolean).slice(0, 2).join('\n');
  return top ? findDate(top, near) : null;
}

/** What the search box understands: today, yesterday, a weekday ("monday" = the last one), and
 *  any of the date forms above (no year = the nearest such day, so "1 Dec" in late November is this coming one). */
export function parseQuery(q: string, today: Date = new Date()): DayKey | null {
  const s = q.trim().toLowerCase();
  if (!s) return null;
  if (s === 'today') return keyOf(today);
  if (s === 'yesterday') {
    const d = new Date(today);
    d.setDate(d.getDate() - 1);
    return keyOf(d);
  }
  const wd = s.length >= 3 ? DAY_NAMES.findIndex(n => n.toLowerCase().startsWith(s)) : -1;
  if (wd >= 0) {
    const d = new Date(today);
    const back = (d.getDay() - wd + 7) % 7 || 7;
    d.setDate(d.getDate() - back);
    return keyOf(d);
  }
  for (const {re, read} of PATTERNS) {
    const m = s.match(re);
    if (!m) continue;
    const [y, mo, d] = read(m);
    return y ? key(y, mo, d) : nearestYear(mo, d, today);
  }
  return null;
}

/** A page's "added" stamp ("yyyyMMddHHmmss", local) as a day key. */
export function stampDay(s: string): DayKey | null {
  return /^\d{14}$/.test(s) ? key(Number(s.slice(0, 4)), Number(s.slice(4, 6)), Number(s.slice(6, 8))) : null;
}

/** A file or folder named for a day: the Supernote's own names (20261127_142036), or a date in the
 *  name in any form ("nov 21", "nov_21", "21 Nov", "2026-11-21"). No year = the nearest to `near`. */
export function nameDay(name: string, near: Date = new Date()): DayKey | null {
  const m = name.match(/(?:^|\D)(20\d{2})(\d{2})(\d{2})_\d{6}/);
  if (m) return key(Number(m[1]), Number(m[2]), Number(m[3]));
  return findDate(name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_+/g, ' '), near);
}

/** A search split into a day (if one is in it) and the words left over: "banana nov 21" → 21 Nov +
 *  "banana". Today, yesterday and weekday names count as days only as whole words. */
export function splitQuery(q: string, today: Date = new Date()): {day: DayKey | null; rest: string} {
  const words = q.trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const w = words[i].toLowerCase();
    const isDay = w === 'today' || w === 'yesterday' || DAY_NAMES.some(n => n.toLowerCase() === w);
    if (isDay) return {day: parseQuery(w, today), rest: [...words.slice(0, i), ...words.slice(i + 1)].join(' ')};
  }
  let best: {at: number; len: number; k: DayKey} | null = null;
  for (const {re, read} of PATTERNS) {
    const m = q.match(re);
    if (!m || m.index === undefined) continue;
    const [y, mo, d] = read(m);
    const k = ymd(y, mo, d, today);
    if (k && (!best || m.index < best.at)) best = {at: m.index, len: m[0].length, k};
  }
  if (!best) return {day: null, rest: q.trim()};
  return {day: best.k, rest: (q.slice(0, best.at) + ' ' + q.slice(best.at + best.len)).replace(/\s+/g, ' ').trim()};
}

/** "21 Nov" (or "21 Nov 2025" when not this year). */
export function shortDay(k: DayKey, today: Date = new Date()): string {
  const d = dateOf(k);
  return `${d.getDate()} ${MONTH_NAMES[d.getMonth()].slice(0, 3)}${d.getFullYear() === today.getFullYear() ? '' : ' ' + d.getFullYear()}`;
}

export function addDays(k: DayKey, n: number): DayKey {
  const d = dateOf(k);
  d.setDate(d.getDate() + n);
  return keyOf(d);
}
