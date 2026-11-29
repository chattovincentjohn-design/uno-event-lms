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

/** Parses "Group 1 / 1. Last, Given Middle" style lists (pasted from chat, Word, Sheets). */
export function parseRoster(text: string): { groups: ParsedGroup[]; warnings: string[] } {
  const groups: ParsedGroup[] = [];
  const warnings: string[] = [];
  let current: ParsedGroup | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\t/g, ' ').trim();
    if (!line) continue;
    const header = line.match(GROUP_HEADER);
    if (header && !NUMBERED.test(line)) {
      current = { name: `Group ${header[2].toUpperCase()}`, members: [] };
      groups.push(current);
      continue;
    }
    if (!NUMBERED.test(line) && !line.includes(',')) continue; // e.g. "Section 3A groupings:"
    if (!current) {
      warnings.push(`Skipped "${line}": no "Group N" heading above it.`);
      continue;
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
export function nameMatches(entry: Pick<RosterLike, 'last_name' | 'given_names'>, fullName: string): boolean {
  const typed = new Set(normalizeName(fullName));
  const last = normalizeName(entry.last_name);
  const given = normalizeName(entry.given_names);
  return last.length > 0 && given.length > 0 && last.every((t) => typed.has(t)) && given.some((t) => typed.has(t));
}

/** Unclaimed roster entries that match a name; auto-linking only happens when exactly one matches. */
export function findMatches<T extends RosterLike>(roster: T[], fullName: string): T[] {
  return roster.filter((e) => !e.student_id && nameMatches(e, fullName));
}

export const displayName = (e: Pick<RosterLike, 'last_name' | 'given_names'>) => (e.given_names ? `${e.last_name}, ${e.given_names}` : e.last_name);
