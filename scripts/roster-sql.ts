/**
 * Turns a pasted class list into SQL that creates the groups + roster entries.
 * Usage: npx tsx scripts/roster-sql.ts "<section>" <file>
 * (The Groups page has the same import built in; this is for loading lists from the command line.)
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseRoster } from '../src/lib/roster';

const [section, file] = process.argv.slice(2);
if (!section || !file) {
  console.error('usage: tsx scripts/roster-sql.ts "<section>" <file>');
  process.exit(1);
}
const q = (s: string | null) => (s === null ? 'null' : `'${s.replace(/'/g, "''")}'`);
const { groups, warnings } = parseRoster(readFileSync(file, 'utf8'));
for (const w of warnings) console.error(`-- warning: ${w}`);
const out = ['begin;'];
for (const g of groups) {
  const id = randomUUID();
  out.push(`insert into public.groups (id, name, section) values (${q(id)}, ${q(g.name)}, ${q(section)});`);
  for (const m of g.members)
    out.push(`insert into public.roster_entries (group_id, last_name, given_names, note) values (${q(id)}, ${q(m.last_name)}, ${q(m.given_names)}, ${q(m.note)});`);
}
out.push('-- link anyone who already signed up', "select public.claim_roster_entry(id) from public.profiles where role = 'student' and group_id is null;", 'commit;');
console.log(out.join('\n'));
