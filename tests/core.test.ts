import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildCurriculum } from '../src/data/curriculum';
import { auditSketch } from '../src/lib/staticAudit';
import { parseLine, LineSplitter } from '../src/lib/protocol';
import { validateSubmission } from '../src/lib/traceValidator';
import { FIRMWARE_SPECS, runScenarioHeadless } from '../src/lib/simulator/specs';
import type { EventFrame } from '../src/types/db';

const read = (p: string) => readFileSync(join(__dirname, '..', 'firmware', p), 'utf8');
const { lessons } = buildCurriculum(read);
const framesOf = (lines: string[]) =>
  lines.map(parseLine).flatMap((p) => (p.kind === 'frame' ? [p.frame as EventFrame] : []));

describe('event-driven reference sketches (static audit)', () => {
  for (const l of lessons) {
    it(`${l.title}: no errors`, () => {
      const a = auditSketch(l.event_driven_sketch, l.expected_events_json.staticRules);
      const errs = a.findings.filter((f) => f.severity === 'error');
      expect(errs, JSON.stringify(errs, null, 1)).toHaveLength(0);
      expect(a.score).toBeGreaterThanOrEqual(90);
      const warns = a.findings.filter((f) => f.severity === 'warning').map((f) => `${f.rule}@${f.line}`);
      expect(warns, warns.join(', ')).toHaveLength(0);
    });
  }
});

describe('blocking kit sketches are flagged', () => {
  for (const l of lessons) {
    it(`${l.title}: blocking reference fails`, () => {
      const a = auditSketch(l.blocking_reference_sketch, l.expected_events_json.staticRules);
      expect(a.findings.some((f) => f.severity === 'error')).toBe(true);
    });
  }
});

describe('simulator scenario traces validate against rubrics', () => {
  for (const l of lessons) {
    const spec = FIRMWARE_SPECS[l.simulator_firmware];
    it(`${l.title}: event-driven trace scores 100`, () => {
      const frames = framesOf(runScenarioHeadless(spec));
      const v = validateSubmission(l.event_driven_sketch, frames, l.expected_events_json);
      const failed = v.trace.checks.filter((c) => !c.passed);
      expect(failed, JSON.stringify({ failed, issues: v.trace.issues.slice(0, 5) }, null, 1)).toHaveLength(0);
      expect(v.score).toBeGreaterThanOrEqual(95);
    });
    if (spec.createBlocking) {
      it(`${l.title}: blocking trace scores lower`, () => {
        const frames = framesOf(runScenarioHeadless(spec, true));
        const v = validateSubmission(l.blocking_reference_sketch, frames, l.expected_events_json);
        expect(v.trace.score).toBeLessThan(90);
        expect(v.score).toBeLessThan(70);
      });
    }
  }
});

describe('button debounce', () => {
  it('a bouncy 180 ms tap yields exactly one PED_REQUEST (press + release bounce rejected)', () => {
    const spec = FIRMWARE_SPECS.lab1b_traffic;
    const frames = framesOf(runScenarioHeadless({ ...spec, scenario: [spec.scenario[0]], scenarioDurationMs: 4000 }));
    expect(frames.filter((f) => f.event === 'PED_REQUEST')).toHaveLength(1);
  });
  it('Lab 2A: three bouncy taps toggle the LED exactly three times', () => {
    const frames = framesOf(runScenarioHeadless(FIRMWARE_SPECS.lab2a_edges));
    expect(frames.filter((f) => f.event === 'LED_TOGGLED')).toHaveLength(3);
  });
});

describe('static audit rules', () => {
  it('flags non-volatile ISR variables, Serial in ISR, invalid interrupt pins', () => {
    const src = `
bool flag = false;
volatile unsigned long at = 0;
void isr() { flag = true; at = millis(); Serial.println("x"); }
void setup() { Serial.begin(9600); attachInterrupt(digitalPinToInterrupt(7), isr, RISING); }
void loop() { if (flag) { flag = false; } }`;
    const a = auditSketch(src, { requireMillis: true });
    const rules = a.findings.map((f) => f.rule);
    expect(rules).toContain('ISR_NON_VOLATILE');
    expect(rules).toContain('ISR_SERIAL');
    expect(rules).toContain('INT_PIN_INVALID');
    expect(rules).toContain('NON_ATOMIC_READ');
  });
  it('ignores delay( inside comments and strings', () => {
    const a = auditSketch('// delay(500)\nvoid loop(){ const char* s = "delay(3)"; unsigned long t = millis(); }');
    expect(a.findings.find((f) => f.rule === 'BLOCKING_DELAY')).toBeUndefined();
  });
  it('flags String, sprintf, %f, int millis, rollover-unsafe compare, bad PWM pin', () => {
    const src = `String s; char b[300]; int t = millis();
void loop(){ sprintf(b, "%f", 1.0); if (millis() > t + 100) {} analogWrite(7, 10); }`;
    const rules = auditSketch(src).findings.map((f) => f.rule);
    expect(auditSketch('unsigned long now = millis();').findings.map((f) => f.rule)).not.toContain('MILLIS_TYPE');
    for (const r of ['HEAP_STRING', 'UNBOUNDED_SPRINTF', 'AVR_NO_FLOAT_PRINTF', 'MILLIS_TYPE', 'ROLLOVER_UNSAFE', 'PWM_PIN_INVALID', 'SRAM_BUFFER'])
      expect(rules).toContain(r);
  });
  it('starter templates compile-level sanity: Lab2A starter flags non-volatile', () => {
    const l = lessons.find((x) => x.simulator_firmware === 'lab2a_edges')!;
    const rules = auditSketch(l.starter_sketch).findings.map((f) => f.rule);
    expect(rules).toContain('ISR_NON_VOLATILE');
  });
});

describe('protocol', () => {
  it('parses frames, raw lines and malformed JSON', () => {
    expect(parseLine('{"event":"BOOT","pin":-1,"state":"X","ms":0}').kind).toBe('frame');
    expect(parseLine('Hello World!').kind).toBe('raw');
    expect(parseLine('{"event":"BOOT","pin":-1,"sta').kind).toBe('malformed');
    expect(parseLine('{"pin":1,"ms":3}').kind).toBe('malformed');
  });
  it('splits chunked serial data into lines', () => {
    const s = new LineSplitter();
    expect(s.push('{"event":"A",')).toEqual([]);
    expect(s.push('"ms":1}\r\n{"ev')).toEqual(['{"event":"A","ms":1}']);
  });
});

describe('group grading', () => {
  it('every member of a group gets the group best score; ungrouped students get blanks', async () => {
    const { gradesCsv, commonBugs } = await import('../src/lib/grading');
    const lesson = lessons[0];
    const base = { lesson_id: lesson.id, sketch_code: '', event_trace_json: [], static_audit_json: { score: 100, findings: [], isrs: [], volatileVars: [], stats: {} as never }, trace_report_json: { score: 100, checks: [], issues: [], stats: {} as never }, instructor_feedback: null, status: 'graded' as const, submitted_at: '2026-01-01', graded_at: null };
    const subs = [
      { ...base, id: 's1', student_id: 'a', group_id: 'g1', validation_score: 70, instructor_score: null },
      { ...base, id: 's2', student_id: 'b', group_id: 'g1', validation_score: 60, instructor_score: 95 },
    ];
    const people = [
      { id: 'a', full_name: 'Ann', role: 'student' as const, section: 'X', group_id: 'g1', created_at: '' },
      { id: 'b', full_name: 'Ben', role: 'student' as const, section: 'X', group_id: 'g1', created_at: '' },
      { id: 'c', full_name: 'Cy', role: 'student' as const, section: 'X', group_id: null, created_at: '' },
    ];
    const csv = gradesCsv(people, [lesson], subs, [{ id: 'g1', name: 'Team One', section: 'X', created_at: '' }]).split('\r\n');
    expect(csv[1]).toBe('Ann,X,Team One,95,1/1,95,');
    expect(csv[2]).toBe('Ben,X,Team One,95,1/1,95,');
    expect(csv[3]).toBe('Cy,X,(no group),,0/1,0,');
    expect(commonBugs(subs)).toEqual([]);
    // Ben did not contribute: individual override on the best (s2) submission applies to Ben only
    const adj = gradesCsv(people, [lesson], subs, [{ id: 'g1', name: 'Team One', section: 'X', created_at: '' }], [
      { submission_id: 's2', student_id: 'b', score: 60, note: 'absent', updated_at: '' },
    ]).split('\r\n');
    expect(adj[1]).toBe('Ann,X,Team One,95,1/1,95,');
    expect(adj[2]).toBe('Ben,X,Team One,60,1/1,60,1 individually adjusted');
  });
});

describe('class roster import + matching', () => {
  // Made-up names only: real class lists must never be committed to the repository.
  const fixture = () => readFileSync(join(__dirname, 'fixtures', 'sample_groupings.txt'), 'utf8');
  it('parses pasted groupings (headings, numbering, N/a, incomplete names)', async () => {
    const { parseRoster } = await import('../src/lib/roster');
    const { groups, warnings } = parseRoster(fixture());
    expect(groups.map((g) => g.name)).toEqual(['Group 1', 'Group 2', 'Group 3', 'Group 4']);
    expect(groups.map((g) => g.members.length)).toEqual([3, 3, 4, 3]);
    expect(groups[0].members[0]).toEqual({ last_name: 'Dalisay', given_names: 'A.j.mae Ka-ay', note: null });
    expect(groups[1].members[2].given_names).toBe('Ramon'); // "N/a" dropped
    expect(groups[2].members[2].last_name).toBe('Dela Rosa'); // multi-word surname
    expect(groups[3].members[2]).toEqual({ last_name: 'Mangubat', given_names: '', note: 'name incomplete' });
    expect(warnings.some((w) => w.includes('Mangubat'))).toBe(true);
  });
  it('matches sign-up names conservatively', async () => {
    const { parseRoster, findMatches } = await import('../src/lib/roster');
    const { groups } = parseRoster(fixture());
    const roster = groups.flatMap((g, gi) => g.members.map((m, i) => ({ ...m, id: `${gi}-${i}`, student_id: null as string | null })));
    const one = (name: string) => findMatches(roster, name).map((e) => `${e.last_name}, ${e.given_names}`);
    expect(one('Andres Mabini')).toEqual(['Mabini, Andres Lopez']); // siblings kept apart
    expect(one('Apolinario L. Mabini')).toEqual(['Mabini, Apolinario Lopez']);
    expect(one('Marisol Magbanua')).toEqual(['Magbanua, Marisol Lim']);
    expect(one('Nina Castaneda')).toEqual(['Castañeda, Niña Grace Tan']); // ñ typed as n
    expect(one('ajmae dalisay')).toEqual(['Dalisay, A.j.mae Ka-ay']); // dotted given name
    expect(one('Paolo Dela Rosa')).toEqual(['Dela Rosa, Paolo Cruz']); // multi-word surname
    expect(one('Paolo Rosa')).toHaveLength(0); // surname incomplete -> no match
    expect(one('Anne Villareal')).toHaveLength(2); // ambiguous -> not auto-linked
    expect(one('Mabini')).toHaveLength(0); // surname only -> no match
    expect(one('Jose Mangubat')).toHaveLength(0); // incomplete entry never auto-matches
  });
});

describe('class roster layouts + matching refinements', () => {
  const fx = (f: string) => readFileSync(join(__dirname, 'fixtures', f), 'utf8');
  it('reads bare-number headings and keeps names before the first heading', async () => {
    const { parseRoster } = await import('../src/lib/roster');
    const { groups, warnings } = parseRoster(fx('sample_bare_numbers.txt'));
    expect(groups.map((g) => [g.name, g.members.length])).toEqual([
      ['Unlabeled group', 2],
      ['Group 1', 2],
      ['Group 2', 2],
    ]);
    expect(warnings.some((w) => w.includes('Unlabeled group'))).toBe(true);
    expect(groups[2].members[1].given_names).toBe('Gina');
  });
  it('reads spreadsheet rows: "N<TAB>Surname, Given" starts a group, TAB rows continue it', async () => {
    const { parseRoster } = await import('../src/lib/roster');
    const { groups, warnings } = parseRoster(fx('sample_tabbed.txt'));
    expect(groups.map((g) => [g.name, g.members.map((m) => m.last_name)])).toEqual([
      ['Group 1', ['Garcia', 'Ibarra']],
      ['Group 2', ['Jacinto III', 'De Leon', 'Luna']],
    ]);
    expect(warnings).toEqual([]);
  });
  it('treats Jr/III as optional and accepts joined multi-word surnames', async () => {
    const { nameMatches } = await import('../src/lib/roster');
    const esteban = { last_name: 'Esteban Jr', given_names: 'Felix Uy' };
    const deleon = { last_name: 'De Leon', given_names: 'Lara Mae Go' };
    expect(nameMatches(esteban, 'Felix Esteban')).toBe(true);
    expect(nameMatches(esteban, 'Felix Esteban Jr.')).toBe(true);
    expect(nameMatches({ last_name: 'Jacinto III', given_names: 'Karlo Lim' }, 'Karlo Jacinto')).toBe(true);
    expect(nameMatches(deleon, 'Lara Mae Deleon')).toBe(true);
    expect(nameMatches(deleon, 'Lara De Leon')).toBe(true);
    expect(nameMatches(deleon, 'Lara Leon')).toBe(false);
  });
});

describe('class-list emails + representatives', () => {
  it('builds first.last sample emails, unique, Jr dropped, joined surnames', async () => {
    const { sampleEmail } = await import('../src/lib/roster');
    const used = new Set<string>();
    expect(sampleEmail({ last_name: 'Dalisay', given_names: 'A.j.mae Ka-ay' }, used)).toBe('ajmae.dalisay@jhcsc.edu.ph');
    expect(sampleEmail({ last_name: 'Esteban Jr', given_names: 'Felix Uy' }, used)).toBe('felix.esteban@jhcsc.edu.ph');
    expect(sampleEmail({ last_name: 'De Leon', given_names: 'Lara Mae Go' }, used)).toBe('lara.deleon@jhcsc.edu.ph');
    expect(sampleEmail({ last_name: 'Castañeda', given_names: 'Niña Grace' }, used)).toBe('nina.castaneda@jhcsc.edu.ph');
    expect(sampleEmail({ last_name: 'Mangubat', given_names: '' }, used)).toBe('mangubat@jhcsc.edu.ph');
    expect(sampleEmail({ last_name: 'De Leon', given_names: 'Lara Joy' }, used)).toBe('lara.deleon2@jhcsc.edu.ph'); // duplicate -> numbered
  });
  it('only the representative may submit when one is set', async () => {
    const { canSubmit } = await import('../src/lib/team');
    const me = { id: 'a', full_name: 'A', role: 'student' as const, section: null, group_id: 'g', created_at: '' };
    const base = { me, group: { id: 'g', name: 'G', section: null, created_at: '' }, members: [me] };
    expect(canSubmit({ ...base, representative: null })).toBe(true);
    expect(canSubmit({ ...base, representative: { display_name: 'A', student_id: 'a' } })).toBe(true);
    expect(canSubmit({ ...base, representative: { display_name: 'B', student_id: 'b' } })).toBe(false);
    expect(canSubmit({ ...base, representative: { display_name: 'B', student_id: null } })).toBe(false);
    expect(canSubmit({ ...base, group: null, representative: null })).toBe(false);
  });
});

// ---------------------------------------------------------------- finish-order ranking
import { ordinal, rankScore, recomputeRanks } from '../src/lib/ranking';
import type { Activity, ActivityScore } from '../src/types/db';

describe('finish-order ranking', () => {
  const act: Activity = { id: 'a', title: 'Project 7', max_score: 100, rank_step_pct: 2, rank_floor_pct: 75, created_at: '' };
  const row = (group_id: string, finished_at: string | null, extra: Partial<ActivityScore> = {}): ActivityScore => ({
    activity_id: 'a', group_id, score: 0, remarks: null, finished_at, rank: null, manual: false, updated_at: '', ...extra,
  });
  const sec: Record<string, string> = { g1: '3A', g3: '3A', g5: '3A', g7: '3A', b2: '3B' };

  it('steps down per rank and stops at the floor', () => {
    expect([1, 2, 3, 4].map((r) => rankScore(100, r, 2, 75))).toEqual([100, 98, 96, 94]);
    expect(rankScore(100, 20, 2, 75)).toBe(75);
    expect(rankScore(50, 2, 2, 75)).toBe(49);
    expect(rankScore(100, 3, 10, 85)).toBe(85);
  });

  it('ranks by finish time within each section; manual scores are kept', () => {
    const rows = [
      row('g3', '2026-11-30T01:00:00Z'),
      row('g1', '2026-11-30T01:01:00Z', { manual: true, score: 90 }),
      row('b2', '2026-11-30T01:02:00Z'),
      row('g5', '2026-11-30T01:03:00Z'),
      row('g7', null, { manual: true, score: 80 }),
    ];
    const out = Object.fromEntries(recomputeRanks(rows, act, (g) => sec[g]).map((r) => [r.group_id, [r.rank, r.score]]));
    expect(out).toEqual({ g3: [1, 100], g1: [2, 90], b2: [1, 100], g5: [3, 96], g7: [null, 80] });
  });

  it('formats ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101].map(ordinal)).toEqual(['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '101st']);
  });
});

// ---------------------------------------------------------------- project trivia bank
import { arrangeTrivia, PROJECT_TRIVIA } from '../src/data/trivia';

describe('project trivia', () => {
  it('has 5 questions for each of Projects 7–17', () => {
    expect(Object.keys(PROJECT_TRIVIA).map(Number)).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
    for (const p of Object.keys(PROJECT_TRIVIA).map(Number)) expect(PROJECT_TRIVIA[p]).toHaveLength(5);
  });
  it('keeps the right answer when shuffling, spreads answers over A–D, no duplicate choices', () => {
    const letters = new Set<number>();
    for (const p of Object.keys(PROJECT_TRIVIA).map(Number)) {
      arrangeTrivia(p).forEach((t, i) => {
        expect(t.choices[t.correct_index]).toBe(PROJECT_TRIVIA[p][i].c[0]);
        expect(new Set(t.choices).size).toBe(4);
        letters.add(t.correct_index);
      });
    }
    expect([...letters].sort()).toEqual([0, 1, 2, 3]);
  });
});
