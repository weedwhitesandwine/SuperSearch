/**
 * SuperSearch's date reading: what someone types in the search box, a date written at the top of a
 * page, dates mentioned anywhere on a page, and dates in file names. Days are "YYYY-MM-DD" keys in
 * the tablet's own time zone. Number dates are read day first (21/11) unless month first is set
 * (11/21); ISO (2026-11-21), month names (21 Nov, Nov 21st) and Japanese (11月21日) are unambiguous.
 *
 * Shared with SuperHubOne (copied by its tools/sync-supersearch.sh): change it here.
 */
export type DayKey = string; // YYYY-MM-DD

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export const p2 = (n: number) => String(n).padStart(2, '0');
export const keyOf = (d: Date): DayKey => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const dateOf = (k: DayKey): Date => new Date(Number(k.slice(0, 4)), Number(k.slice(5, 7)) - 1, Number(k.slice(8, 10)));
export const firstOfMonth = (d: Date = new Date()) => new Date(d.getFullYear(), d.getMonth(), 1);

export function addDays(k: DayKey, n: number): DayKey {
  const d = dateOf(k);
  d.setDate(d.getDate() + n);
  return keyOf(d);
}

/** "Thursday 27 November 2026". */
export function longDay(k: DayKey): string {
  const d = dateOf(k);
  return `${DAY_NAMES[d.getDay()]} ${d.getDate()} ${MONTH_NAMES[d.getMonth()]} ${d.getFullYear()}`;
}

/** "21 Nov"; the year is added when it isn't this year, or always / never. */
export function shortDay(k: DayKey, year: 'auto' | 'always' | 'never' = 'auto'): string {
  const d = dateOf(k);
  const show = year === 'always' || (year === 'auto' && d.getFullYear() !== new Date().getFullYear());
  return `${d.getDate()} ${MONTH_NAMES[d.getMonth()].slice(0, 3)}${show ? ' ' + d.getFullYear() : ''}`;
}

/** A page's "added" stamp ("yyyyMMddHHmmss", local time) as a date, or null. */
export function stampTime(s: string | undefined): Date | null {
  if (!s || !/^\d{14}$/.test(s)) return null;
  const d = new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10), +s.slice(10, 12), +s.slice(12, 14));
  return isNaN(d.getTime()) ? null : d;
}
export const stampDay = (s: string | undefined): DayKey | null => {
  const d = stampTime(s);
  return d ? keyOf(d) : null;
};

// ------------------------------------------------------------------ reading dates in text
/** Read 11/21 as 21 November (day first, the default) or as 21 November with the month first. */
let monthFirst = false;
export function setMonthFirst(on: boolean): void {
  monthFirst = on;
}

function key(y: number, m: number, d: number): DayKey | null {
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1990 || y > 2100) return null;
  const t = new Date(y, m - 1, d);
  return t.getMonth() === m - 1 && t.getDate() === d ? `${y}-${p2(m)}-${p2(d)}` : null;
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
const ymd = (y: number | null, mo: number, d: number, near: Date) => (y ? key(y, mo, d) : nearestYear(mo, d, near));
const year2 = (s: string) => (s.length === 2 ? 2000 + Number(s) : Number(s));

// Month names only as whole words ("Nov", "November", "Sept."), so "novel" or "marks" are not months.
const MON = `(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?(?![a-z])`;
const ORD = `(?:st|nd|rd|th)?`;
const monthOf = (s: string) => ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(s.slice(0, 3).toLowerCase()) + 1;
/** Two numbers in the order the reader set: [month, day]. */
const md = (a: string, b: string): [number, number] => (monthFirst ? [Number(a), Number(b)] : [Number(b), Number(a)]);

type Read = (m: RegExpExecArray) => [number | null, number, number];
const PATTERNS: {re: RegExp; read: Read}[] = [
  // 2026-11-21, 2026/11/21, 2026.11.21
  {re: /\b(\d{4})[-./](\d{1,2})[-./](\d{1,2})\b/gi, read: m => [Number(m[1]), Number(m[2]), Number(m[3])]},
  // 2026年11月21日, 11月21日
  {re: /(?:(\d{4})\s*年\s*)?(\d{1,2})\s*月\s*(\d{1,2})\s*日/g, read: m => [m[1] ? Number(m[1]) : null, Number(m[2]), Number(m[3])]},
  // 21 Nov, 21st November 2026, Tuesday 24 November
  {re: new RegExp(`\\b(\\d{1,2})${ORD}\\s+(?:of\\s+)?${MON}(?:,?\\s+(\\d{4}))?\\b`, 'gi'), read: m => [m[3] ? Number(m[3]) : null, monthOf(m[2]), Number(m[1])]},
  // Nov 21st, November 21, 2026
  {re: new RegExp(`\\b${MON}\\s+(\\d{1,2})${ORD}(?:,?\\s+(\\d{4}))?\\b`, 'gi'), read: m => [m[3] ? Number(m[3]) : null, monthOf(m[1]), Number(m[2])]},
  // 21/11, 21/11/2026, 21/11/26
  {re: /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?\b/g, read: m => [m[3] ? year2(m[3]) : null, ...md(m[1], m[2])]},
  // 21.11.26, 21-11-2026 (a year is needed: "1.5 kg" is not 1 May, "3-4" is not a date)
  {re: /\b(\d{1,2})[.-](\d{1,2})[.-](\d{4}|\d{2})\b/g, read: m => [year2(m[3]), ...md(m[1], m[2])]},
];

interface Found {
  at: number;
  len: number;
  k: DayKey;
}
/** Every date in a text, in order of where it is. */
function scan(text: string, near: Date): Found[] {
  const out: Found[] = [];
  for (const {re, read} of PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const [y, mo, d] = read(m);
      const k = ymd(y, mo, d, near);
      if (k) out.push({at: m.index, len: m[0].length, k});
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

export const findDate = (text: string, near: Date): DayKey | null => scan(text, near)[0]?.k ?? null;
export const findAllDates = (text: string, near: Date): DayKey[] => scan(text, near).map(f => f.k);

/** The first two lines of a text. */
function topLines(text: string): string {
  let i = 0, lines = 0, start = -1;
  while (i < text.length && lines < 2) {
    const nl = text.indexOf('\n', i);
    const end = nl < 0 ? text.length : nl;
    if (text.slice(i, end).trim()) {
      if (start < 0) start = i;
      lines++;
    }
    if (lines === 2 || nl < 0) return start < 0 ? '' : text.slice(start, end);
    i = nl + 1;
  }
  return start < 0 ? '' : text.slice(start, i);
}

/** The date written at the top of a page: in its first two lines only, so a date mentioned further
 *  down ("meeting on 3/12") doesn't count. */
export function headingDate(text: string, near: Date): DayKey | null {
  const top = topLines(text);
  return top ? findDate(top, near) : null;
}

/** A file or folder named for a day: the Supernote's own names (20261121_142036), or a date in the
 *  name in any form ("nov 21", "nov_21", "21 Nov", "2026-11-21"). No year = the nearest to `near`. */
export function nameDay(name: string, near: Date): DayKey | null {
  const m = name.match(/(?:^|\D)(20\d{2})(\d{2})(\d{2})_\d{6}/);
  if (m) return key(Number(m[1]), Number(m[2]), Number(m[3]));
  return findDate(name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_+/g, ' '), near);
}

/** today, yesterday and the weekdays (the last one before today). */
function relativeDay(w: string, today: Date): DayKey | null {
  if (w === 'today') return keyOf(today);
  if (w === 'yesterday') return addDays(keyOf(today), -1);
  const wd = DAY_NAMES.findIndex(n => n.toLowerCase() === w);
  return wd < 0 ? null : addDays(keyOf(today), -((today.getDay() - wd + 7) % 7 || 7));
}

/** A search split into a day (if one is in it) and the words left over: "banana nov 21" → 21 Nov +
 *  "banana". today, yesterday and weekday names count as days only as whole words. */
export function splitQuery(q: string, today: Date = new Date()): {day: DayKey | null; rest: string} {
  const words = q.trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const k = relativeDay(words[i].toLowerCase(), today);
    if (k) return {day: k, rest: [...words.slice(0, i), ...words.slice(i + 1)].join(' ')};
  }
  const f = scan(q, today)[0];
  if (!f) return {day: null, rest: q.trim()};
  return {day: f.k, rest: (q.slice(0, f.at) + ' ' + q.slice(f.at + f.len)).replace(/\s+/g, ' ').trim()};
}
