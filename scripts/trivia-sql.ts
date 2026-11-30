/** Prints SQL that seeds the Project 7–17 trivia into activities titled "Project N · …" (skips activities that already have questions). */
import { arrangeTrivia, PROJECT_TRIVIA, TRIVIA_POINTS } from '../src/data/trivia';

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const rows: string[] = [];
for (const p of Object.keys(PROJECT_TRIVIA).map(Number)) {
  arrangeTrivia(p).forEach((t, i) => {
    rows.push(`(${p}, ${i + 1}, ${q(t.question)}, array[${t.choices.map(q).join(', ')}], ${t.correct_index})`);
  });
}
console.log(`insert into public.trivia_questions (activity_id, position, question, choices, correct_index, points)
select a.id, v.pos, v.question, v.choices, v.correct, ${TRIVIA_POINTS}
from (values
${rows.join(',\n')}
) v(project, pos, question, choices, correct)
join public.activities a on a.title like 'Project ' || v.project || ' · %'
where not exists (select 1 from public.trivia_questions t where t.activity_id = a.id)
returning activity_id;`);
