/**
 * Class-list (roster) parsing and name matching for lab groups.
 * The SQL trigger `claim_roster_entry` implements the same matching rule server-side,
 * so a student is placed in their group the moment they sign up.
 */

export interface ParsedRosterEntry {
  last_name: string;
  given_names: string;
  note: string | null;
}
export interface ParsedGroup {
  name: string;
  members: ParsedRosterEntry[];
}

const GROUP_HEADER = /(?:^|[:\s])(group|team|grupo)\s*([0-9]+|[a-z])\b\s*:?\s*$/i;
const NUMBERED = /^\s*(?:\d+[.)]|[-*•])\s*/;
/** A line that is only a group number, e.g. "1" or "2:" */
const BARE_NUMBER = /^(\d{1,3})\s*:?\s*$/;
/** "12<TAB>Surname, Given" (number, tab, name) as copied from a spreadsheet */
const TAB_GROUP_ROW = /^\s*(\d{1,3})\t+\s*([^\t].*,.*)$/;

/** Parses "Group 1 / 1. Last, Given Middle" style lists (pasted from chat, Word, Sheets). */
export function parseRoster(text: string): { groups: ParsedGroup[]; warnings: string[] } {
  const groups: ParsedGroup[] = [];
  const warnings: string[] = [];
  let current: ParsedGroup | null = null;
  let unlabeled: ParsedGroup | null = null;
  const startGroup = (label: string) => {
    current = { name: `Group ${label.toUpperCase()}`, members: [] };
    groups.push(current);
  };
  for (const raw of text.split(/\r?\n/)) {
    // Spreadsheet layout: "3<TAB>Surname, Given" starts group 3 (continuation rows start with a TAB).
    const tabbed = raw.match(TAB_GROUP_ROW);
    if (tabbed) startGroup(tabbed[1]);
    const line = (tabbed ? tabbed[2] : raw).replace(/\t/g, ' ').trim();
    if (!line) continue;
    const header = line.match(GROUP_HEADER) ?? line.match(BARE_NUMBER);
    if (header && !tabbed && (!NUMBERED.test(line) || BARE_NUMBER.test(line))) {
      startGroup(header[header.length - 1]);
      continue;
    }
    if (!NUMBERED.test(line) && !line.includes(',')) continue; // e.g. "Section 3A groupings:"
    if (!current) {
      // names listed before any heading: keep them together so nothing is lost
      unlabeled = { name: 'Unlabeled group', members: [] };
      groups.push(unlabeled);
      current = unlabeled;
    }
    const body = line.replace(NUMBERED, '').trim();
    const comma = body.indexOf(',');
    let last = comma >= 0 ? body.slice(0, comma).trim() : body;
    let given = comma >= 0 ? body.slice(comma + 1).trim() : '';
    let note: string | null = null;
    const paren = given.match(/\(([^)]*)\)/);
    if (paren) {
      note = paren[1].trim() || null;
      given = given.replace(paren[0], '').trim();
    }
    given = given.replace(/\bN\/?A\b\.?/gi, '').replace(/\s+/g, ' ').trim(); // "N/a" = no middle name
    last = last.replace(/\s+/g, ' ');
    if (!last) {
      warnings.push(`Skipped "${line}": no surname.`);
      continue;
    }
    if (!given) {
      note = note ?? 'given name missing';
      warnings.push(`${current.name}: "${last}" has no given name. Students with that surname will need manual linking.`);
    }
    current.members.push({ last_name: last, given_names: given, note });
  }
  if (unlabeled) warnings.push(`${(unlabeled as ParsedGroup).members.length} name(s) appear before the first group heading and were put in "Unlabeled group". Add a heading (e.g. "Group 0") above them, or rename the group after importing.`);
  for (const g of groups) if (!g.members.length) warnings.push(`${g.name} has no members.`);
  return { groups: groups.filter((g) => g.members.length), warnings };
}

/** lowercase, ñ→n and accents stripped, punctuation inside a word removed ("J.d.rose"→"jdrose", "Ca-ay"→"caay"). */
export function normalizeName(s: string): string[] {
  return s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[.'’-]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

export interface RosterLike {
  id: string;
  last_name: string;
  given_names: string;
  student_id: string | null;
}

/** Same rule as SQL: every surname token typed + at least one given-name token typed. */
const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v']);
/** Surname words that must be typed: generational suffixes (Jr, III) are optional. */
export function surnameTokens(last: string): string[] {
  const all = normalizeName(last);
  const core = all.filter((t) => !SUFFIXES.has(t));
  return core.length ? core : all;
}

/** Same rule as SQL: the surname typed (word by word, or joined like "Delacruz") + at least one given-name word. */
export function nameMatches(entry: Pick<RosterLike, 'last_name' | 'given_names'>, fullName: string): boolean {
  const typed = new Set(normalizeName(fullName));
  const last = surnameTokens(entry.last_name);
  const given = normalizeName(entry.given_names);
  if (!last.length || !given.length) return false;
  const surnameOk = last.every((t) => typed.has(t)) || (last.length > 1 && typed.has(last.join('')));
  return surnameOk && given.some((t) => typed.has(t));
}

/** Unclaimed roster entries that match a name; auto-linking only happens when exactly one matches. */
export function findMatches<T extends RosterLike>(roster: T[], fullName: string): T[] {
  return roster.filter((e) => !e.student_id && nameMatches(e, fullName));
}

export const displayName = (e: Pick<RosterLike, 'last_name' | 'given_names'>) => (e.given_names ? `${e.last_name}, ${e.given_names}` : e.last_name);

export const DEFAULT_EMAIL_DOMAIN = 'jhcsc.edu.ph';

/** Sample address "first.last@domain" (first given name + surname, Jr/III dropped, spaces/dots removed).
 *  `used` collects addresses already taken so duplicates become first.last2@, first.last3@ … */
export function sampleEmail(entry: { last_name: string; given_names: string }, used: Set<string>, domain = DEFAULT_EMAIL_DOMAIN): string {
  const first = normalizeName(entry.given_names)[0] ?? '';
  const last = surnameTokens(entry.last_name).join('');
  const base = first ? `${first}.${last}` : last;
  let email = `${base}@${domain}`;
  for (let n = 2; used.has(email); n++) email = `${base}${n}@${domain}`;
  used.add(email);
  return email;
}

export const isEmail = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.trim());
