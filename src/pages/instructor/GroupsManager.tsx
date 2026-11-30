import { useEffect, useMemo, useState } from 'react';
import { useAsync } from '../../hooks/useAsync';
import { store } from '../../lib/store';
import { displayName, isEmail, nameMatches, parseRoster } from '../../lib/roster';
import { downloadText, toCsv } from '../../lib/csv';
import type { Group, Profile, RosterEntry } from '../../types/db';
import { Empty } from '../../components/ui';

const EXAMPLE = `Group 1
1. Dela Cruz, Juan Santos
2. Reyes, Maria Clara

Group 2
1. Garcia, Jose Rizal
2. Lim, Ana Marie`;

/** Instructor page: lab groups, class lists (rosters) and student assignment. All labs are group work. */
export default function GroupsManager() {
  const [data, error, reload] = useAsync(async () => {
    const [groups, profiles, subs, roster, tempPw] = await Promise.all([
      store.listGroups(),
      store.listProfiles(),
      store.listSubmissions(),
      store.listRoster(),
      store.listTempPasswords().catch(() => new Map<string, string>()),
    ]);
    return { groups, students: profiles.filter((p) => p.role === 'student'), subs, roster, tempPw };
  }, []);
  useEffect(() => store.subscribeSubmissions(reload), [reload]);
  const [section, setSection] = useState('ALL');
  const [onlyUnassigned, setOnlyUnassigned] = useState(false);
  const [q, setQ] = useState('');
  const [newName, setNewName] = useState('');
  const [newSection, setNewSection] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importSection, setImportSection] = useState('');
  const [importText, setImportText] = useState('');
  const [editEmail, setEditEmail] = useState<{ id: string; value: string } | null>(null);
  const [showPw, setShowPw] = useState(() => {
    try {
      return localStorage.getItem('groups:showPw') !== '0';
    } catch {
      return true;
    }
  });
  const togglePw = () =>
    setShowPw((v) => {
      try {
        localStorage.setItem('groups:showPw', v ? '0' : '1');
      } catch {
        /* ignore */
      }
      return !v;
    });

  const parsed = useMemo(() => (importText.trim() ? parseRoster(importText) : null), [importText]);
  const sections = useMemo(
    () => [...new Set([...(data?.students ?? []).map((s) => s.section ?? ''), ...(data?.groups ?? []).map((g) => g.section ?? '')])].filter(Boolean).sort(),
    [data],
  );

  if (error) return <div className="rounded-lg border border-rose-700/50 bg-rose-950/50 p-3 text-sm text-rose-200">Could not load groups: {error.message}</div>;
  if (!data) return <div className="text-slate-400">Loading groups…</div>;

  const inSection = (sec: string | null) => section === 'ALL' || (sec ?? '') === section;
  const groups = data.groups
    .filter((g) => inSection(g.section))
    .sort((a, b) => (a.section ?? '').localeCompare(b.section ?? '') || a.name.localeCompare(b.name, undefined, { numeric: true }));
  const groupName = new Map(data.groups.map((g) => [g.id, g.name]));
  const studentById = new Map(data.students.map((s) => [s.id, s]));
  const linkedIds = new Set(data.roster.filter((r) => r.student_id).map((r) => r.student_id!));
  const members = (gid: string) => data.students.filter((s) => s.group_id === gid).sort((a, b) => a.full_name.localeCompare(b.full_name));
  const rosterOf = (gid: string) => data.roster.filter((r) => r.group_id === gid).sort((a, b) => a.position - b.position);
  const subCount = (gid: string) => data.subs.filter((s) => s.group_id === gid).length;
  const unassigned = data.students.filter((s) => !s.group_id && inSection(s.section));
  const sectionRoster = data.roster.filter((r) => groups.some((g) => g.id === r.group_id));
  const waiting = sectionRoster.filter((r) => !r.student_id);
  const students = data.students
    .filter((s) => inSection(s.section) && (!onlyUnassigned || !s.group_id) && (!q || s.full_name.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => Number(!!a.group_id) - Number(!!b.group_id) || (a.section ?? '').localeCompare(b.section ?? '') || a.full_name.localeCompare(b.full_name));
  // Accounts that could belong to an unlinked class-list entry (not yet linked to any entry).
  const candidatesFor = (e: RosterEntry) => data.students.filter((s) => !linkedIds.has(s.id) && nameMatches(e, s.full_name));
  const linkable = data.students.filter((s) => !linkedIds.has(s.id)).sort((a, b) => a.full_name.localeCompare(b.full_name));

  const act = async (key: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(key);
    setErr(null);
    setNotice(null);
    try {
      await fn();
      if (done) setNotice(done);
      reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const createGroup = () => {
    const name = newName.trim();
    if (!name) return;
    const sec = newSection.trim() || (section !== 'ALL' ? section : '');
    act('create', () => store.upsertGroup({ id: '', name, section: sec || null, created_at: '' })).then(() => setNewName(''));
  };

  const runImport = async () => {
    if (!parsed?.groups.length) return;
    const sec = importSection.trim();
    if (!sec) {
      setErr('Enter the section for this class list (e.g. BSIT 3A).');
      return;
    }
    setBusy('import');
    setErr(null);
    setNotice(null);
    try {
      const r = await store.importRoster(sec, parsed.groups);
      setNotice(
        `Imported ${sec}: ${r.groupsCreated} new group${r.groupsCreated === 1 ? '' : 's'}, ${r.entriesAdded} class-list name${r.entriesAdded === 1 ? '' : 's'}; ${r.studentsLinked} already-registered student${r.studentsLinked === 1 ? '' : 's'} placed. Everyone else is placed automatically when they sign up.`,
      );
      setImportText('');
      setImportOpen(false);
      setSection(sec);
      reload();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const optionsFor = (st: Profile) => {
    const same = data.groups.filter((g) => (g.section ?? '') === (st.section ?? ''));
    const other = data.groups.filter((g) => (g.section ?? '') !== (st.section ?? ''));
    return { same, other };
  };
  const label = (g: Group) => (g.section ? `${g.name} (${g.section})` : g.name);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-2xl font-semibold text-slate-100">Lab groups</h1>
        <button
          className="btn-ghost"
          disabled={sectionRoster.length === 0}
          title="Class lists of the selected section with emails, representatives and sign-up status"
          onClick={() =>
            downloadText(
              `class_list_${section === 'ALL' ? 'all_sections' : section.replace(/\s+/g, '_')}.csv`,
              toCsv([
                ['Section', 'Group', 'Representative', 'Surname', 'Given names', 'Email', 'Temporary password', 'Status', 'Account name'],
                ...groups.flatMap((g) =>
                  rosterOf(g.id).map((r) => [
                    g.section ?? '',
                    g.name,
                    r.is_representative ? 'yes' : '',
                    r.last_name,
                    r.given_names,
                    r.email ?? '',
                    r.student_id ? (data.tempPw.get(r.student_id) ?? 'changed by student') : '',
                    r.student_id ? 'signed up' : 'waiting',
                    r.student_id ? (studentById.get(r.student_id)?.full_name ?? '') : '',
                  ]),
                ),
              ]),
            )
          }
        >
          ⬇ Class list CSV
        </button>
        {store.mode === 'supabase' && (
          <button className="btn-ghost" onClick={togglePw} title="Show or hide students' temporary passwords (for example before projecting this page)">
            {showPw ? '🙈 Hide passwords' : '🔑 Show passwords'}
          </button>
        )}
        <button className="btn-ghost" onClick={() => setImportOpen(!importOpen)}>
          {importOpen ? 'Close import' : '⬆ Import class list'}
        </button>
        <select className="input w-auto" value={section} onChange={(e) => setSection(e.target.value)} aria-label="Section">
          <option value="ALL">All sections</option>
          {sections.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>
      <p className="text-sm text-slate-400">
        All labs are group work: only the group representative (★) can submit, every member sees the group's submissions and your feedback, and the grade counts for every member. Only you can create groups, move students, edit emails (✎) and choose representatives.
      </p>

      {err && <div className="rounded-lg border border-rose-700/50 bg-rose-950/50 p-3 text-sm text-rose-200">{err}</div>}
      {notice && <div className="rounded-lg border border-uno-500/40 bg-uno-500/10 p-3 text-sm text-uno-300">{notice}</div>}

      {importOpen && (
        <section className="card space-y-3 p-4">
          <h2 className="font-semibold text-slate-100">Import a class list</h2>
          <p className="text-sm text-slate-400">
            Paste one section's groupings (Word, Sheets, chat). Each <b>Group N</b> heading starts a group; each line below it is <code>Surname, Given names</code>. Students are placed in their group automatically when they sign up with a matching name
            (surname + at least one given name), or with the email on their class-list name. Each name gets a sample email (<code>first.last@jhcsc.edu.ph</code>) you can edit, and the first
            name in each group becomes its representative (the only member who can submit). Students never see the list.
          </p>
          <div className="grid gap-3 md:grid-cols-[12rem_1fr]">
            <div>
              <label className="label" htmlFor="imp-section">Section</label>
              <input id="imp-section" className="input" list="sections" placeholder="BSIT 3A" value={importSection} onChange={(e) => setImportSection(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor="imp-text">Groupings</label>
              <textarea id="imp-text" className="input h-48 font-mono text-xs" placeholder={EXAMPLE} value={importText} onChange={(e) => setImportText(e.target.value)} />
            </div>
          </div>
          {parsed && (
            <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 text-sm">
              <div className="mb-1 text-slate-300">
                Preview: <b>{parsed.groups.length}</b> group{parsed.groups.length === 1 ? '' : 's'}, <b>{parsed.groups.reduce((n, g) => n + g.members.length, 0)}</b> names
              </div>
              <div className="flex flex-wrap gap-1.5">
                {parsed.groups.map((g) => (
                  <span key={g.name} className="chip bg-slate-800 text-slate-300" title={g.members.map(displayName).join('\n')}>
                    {g.name}: {g.members.length}
                  </span>
                ))}
              </div>
              {parsed.warnings.length > 0 && (
                <ul className="mt-2 list-disc pl-5 text-xs text-amber-300">
                  {parsed.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <button className="btn-primary" disabled={!parsed?.groups.length || busy === 'import'} onClick={runImport}>
            {busy === 'import' ? 'Importing…' : `Import${parsed?.groups.length ? ` ${parsed.groups.length} groups` : ''}`}
          </button>
        </section>
      )}

      {(unassigned.length > 0 || waiting.length > 0) && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
          <span>
            {sectionRoster.length > 0 && (
              <>
                <b>{sectionRoster.length - waiting.length}</b> of {sectionRoster.length} class-list names have an account.{' '}
              </>
            )}
            {unassigned.length > 0 && (
              <>
                <b>{unassigned.length}</b> signed-up student{unassigned.length === 1 ? ' is' : 's are'} not in a group yet and can't submit.
              </>
            )}
          </span>
          {sectionRoster.length > 0 && (
            <button
              className="btn-ghost ml-auto px-2 py-1 text-xs"
              disabled={busy === 'autolink'}
              onClick={() => act('autolink', async () => setNotice(`Placed ${await store.linkRosterStudents()} student(s) by name.`))}
              title="Match students without a group against the class lists again"
            >
              ↻ Link signed-up students
            </button>
          )}
        </div>
      )}

      <form
        className="card flex flex-wrap items-end gap-2 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          createGroup();
        }}
      >
        <div className="min-w-56 flex-1">
          <label className="label" htmlFor="g-name">New group name</label>
          <input id="g-name" className="input" placeholder={`e.g. Group ${data.groups.length + 1}`} value={newName} onChange={(e) => setNewName(e.target.value)} />
        </div>
        <div className="w-44">
          <label className="label" htmlFor="g-section">Section</label>
          <input id="g-section" className="input" list="sections" placeholder={section !== 'ALL' ? section : 'BSIT 3A'} value={newSection} onChange={(e) => setNewSection(e.target.value)} />
          <datalist id="sections">
            {sections.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </div>
        <button className="btn-primary" disabled={!newName.trim() || busy === 'create'}>
          + Create group
        </button>
      </form>

      <section>
        <h2 className="mb-2 font-semibold text-slate-100">
          Groups <span className="text-sm font-normal text-slate-500">({groups.length})</span>
        </h2>
        {groups.length === 0 ? (
          <Empty>No groups yet. Import a class list or create a group above.</Empty>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {groups.map((g) => {
              const ms = members(g.id);
              const roster = rosterOf(g.id);
              const rosterStudentIds = new Set(roster.map((r) => r.student_id).filter(Boolean));
              const offList = ms.filter((m) => !rosterStudentIds.has(m.id));
              return (
                <div key={g.id} className="card p-3">
                  <div className="flex items-start gap-2">
                    {renaming?.id === g.id ? (
                      <form
                        className="flex flex-1 gap-1"
                        onSubmit={(e) => {
                          e.preventDefault();
                          act(`rename:${g.id}`, () => store.upsertGroup({ ...g, name: renaming.name })).then(() => setRenaming(null));
                        }}
                      >
                        <input className="input py-1" autoFocus value={renaming.name} onChange={(e) => setRenaming({ id: g.id, name: e.target.value })} aria-label="Group name" />
                        <button className="btn-primary px-2 py-1 text-xs">Save</button>
                        <button type="button" className="btn-ghost px-2 py-1 text-xs" onClick={() => setRenaming(null)}>
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <>
                        <div className="flex-1">
                          <div className="font-medium text-slate-100">{g.name}</div>
                          <div className="text-xs text-slate-500">
                            {g.section ?? 'No section'} · {ms.length} member{ms.length === 1 ? '' : 's'}
                            {roster.length > 0 && ` of ${roster.length} on list`} · {subCount(g.id)} submission{subCount(g.id) === 1 ? '' : 's'}
                          </div>
                        </div>
                        <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => setRenaming({ id: g.id, name: g.name })}>
                          Rename
                        </button>
                        <button
                          className="btn-danger px-2 py-0.5 text-xs"
                          disabled={busy === `del:${g.id}`}
                          onClick={() =>
                            confirm(`Delete "${g.name}" and its class list? Its ${ms.length} member(s) become unassigned. Its ${subCount(g.id)} submission(s) are kept but no longer linked to a group.`) &&
                            act(`del:${g.id}`, () => store.deleteGroup(g.id))
                          }
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </div>

                  {roster.length > 0 && (
                    <ul className="mt-2 space-y-1">
                      {roster.map((r) => {
                        const acct = r.student_id ? studentById.get(r.student_id) : undefined;
                        const cands = r.student_id ? [] : candidatesFor(r);
                        return (
                          <li key={r.id} className="text-xs">
                            <div className="flex items-center gap-1.5">
                              <span className={acct ? 'text-emerald-400' : 'text-slate-600'} title={acct ? 'Has an account in this group' : 'No account linked yet'}>
                                {acct ? '✓' : '○'}
                              </span>
                              <button
                                className={r.is_representative ? 'text-amber-300' : 'text-slate-700 hover:text-amber-300'}
                                title={r.is_representative ? 'Group representative (only they can submit). Click to clear.' : 'Make group representative'}
                                aria-label={r.is_representative ? `Clear ${displayName(r)} as representative` : `Make ${displayName(r)} the representative`}
                                disabled={busy === `rep:${g.id}`}
                                onClick={() =>
                                  act(`rep:${g.id}`, () => store.setRepresentative(g.id, r.is_representative ? null : r.id), r.is_representative ? `${g.name} has no representative now: any member can submit.` : `${displayName(r)} is now the representative of ${g.name}.`)
                                }
                              >
                                {r.is_representative ? '★' : '☆'}
                              </button>
                              <span className={acct ? 'text-slate-200' : 'text-slate-400'}>{displayName(r)}</span>
                              {r.is_representative && <span className="chip bg-amber-500/15 text-[10px] text-amber-300">rep</span>}
                              {r.note && <span className="text-amber-300">({r.note})</span>}
                              {acct && acct.full_name.toLowerCase() !== displayName(r).toLowerCase() && <span className="text-slate-500">→ {acct.full_name}</span>}
                              <span className="ml-auto flex gap-1">
                                {acct ? (
                                  <button
                                    className="text-slate-500 hover:text-amber-300"
                                    title="Unlink this account from the class-list name (the student stays in the group)"
                                    disabled={busy === `rl:${r.id}`}
                                    onClick={() => act(`rl:${r.id}`, () => store.linkRosterEntry(r.id, null))}
                                  >
                                    unlink
                                  </button>
                                ) : (
                                  <select
                                    className="max-w-28 rounded border border-slate-700 bg-slate-950 px-1 text-[11px] text-slate-300"
                                    value=""
                                    disabled={busy === `rl:${r.id}` || linkable.length === 0}
                                    onChange={(e) => e.target.value && act(`rl:${r.id}`, () => store.linkRosterEntry(r.id, e.target.value), `Linked ${studentById.get(e.target.value)?.full_name} to ${g.name}.`)}
                                    aria-label={`Link an account to ${displayName(r)}`}
                                    title="Link a signed-up student to this name"
                                  >
                                    <option value="">link…</option>
                                    {linkable.map((s) => (
                                      <option key={s.id} value={s.id}>
                                        {s.full_name}
                                        {s.section ? ` (${s.section})` : ''}
                                      </option>
                                    ))}
                                  </select>
                                )}
                                <button
                                  className="text-slate-600 hover:text-rose-300"
                                  title="Remove this name from the class list"
                                  aria-label={`Remove ${displayName(r)} from the class list`}
                                  onClick={() => confirm(`Remove "${displayName(r)}" from ${g.name}'s class list?`) && act(`rd:${r.id}`, () => store.deleteRosterEntry(r.id))}
                                >
                                  ✕
                                </button>
                              </span>
                            </div>
                            <div className="ml-9 mt-0.5">
                              {editEmail?.id === r.id ? (
                                <form
                                  className="flex gap-1"
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    const v = editEmail.value.trim();
                                    if (v && !isEmail(v)) {
                                      setErr(`"${v}" is not a valid email address.`);
                                      return;
                                    }
                                    act(`em:${r.id}`, () => store.setRosterEmail(r.id, v || null)).then(() => setEditEmail(null));
                                  }}
                                >
                                  <input
                                    className="w-full rounded border border-slate-600 bg-slate-950 px-1.5 py-0.5 font-mono text-[11px] text-slate-200"
                                    autoFocus
                                    type="email"
                                    value={editEmail.value}
                                    onChange={(e) => setEditEmail({ id: r.id, value: e.target.value })}
                                    aria-label={`Email for ${displayName(r)}`}
                                  />
                                  <button className="btn-primary px-1.5 py-0 text-[11px]">Save</button>
                                  <button type="button" className="btn-ghost px-1.5 py-0 text-[11px]" onClick={() => setEditEmail(null)}>
                                    Cancel
                                  </button>
                                </form>
                              ) : (
                                <button
                                  className="group font-mono text-[11px] text-slate-500 hover:text-slate-200"
                                  onClick={() => setEditEmail({ id: r.id, value: r.email ?? '' })}
                                  title="Edit email. A student who signs up with this email is placed in this group."
                                >
                                  {r.email ?? 'add email'} <span className="text-slate-600 group-hover:text-uno-300">✎</span>
                                </button>
                              )}
                              {showPw && r.student_id && editEmail?.id !== r.id && (
                                data.tempPw.has(r.student_id) ? (
                                  <span className="ml-2 font-mono text-[11px] text-amber-300/90" title="Temporary password (only you can see this). It disappears once the student sets their own password.">
                                    🔑 {data.tempPw.get(r.student_id)}
                                  </span>
                                ) : store.mode === 'supabase' ? (
                                  <span className="ml-2 text-[11px] text-slate-600" title="The student has set their own password.">🔒 password changed</span>
                                ) : null
                              )}
                            </div>
                            {cands.length > 0 && (
                              <div className="ml-4 mt-0.5 flex flex-wrap gap-1">
                                {cands.map((c) => (
                                  <button
                                    key={c.id}
                                    className="chip cursor-pointer bg-uno-500/15 text-uno-300 hover:bg-uno-500/30"
                                    onClick={() => act(`rl:${r.id}`, () => store.linkRosterEntry(r.id, c.id), `Linked ${c.full_name} to ${g.name}.`)}
                                    title={`Signed up as "${c.full_name}"${c.group_id ? `, currently in ${groupName.get(c.group_id) ?? 'another group'}` : ''}`}
                                  >
                                    Link “{c.full_name}”{c.group_id ? ' (in another group)' : ''}
                                  </button>
                                ))}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {(roster.length === 0 ? ms : offList).length > 0 && (
                    <div className="mt-2">
                      {roster.length > 0 && <div className="mb-1 text-[11px] text-slate-500">Also in this group (not on the class list):</div>}
                      <div className="flex flex-wrap gap-1">
                        {(roster.length === 0 ? ms : offList).map((m) => (
                          <span key={m.id} className="chip gap-1 bg-slate-800 text-slate-200">
                            {m.full_name}
                            <button
                              className="text-slate-500 hover:text-rose-300"
                              title={`Remove ${m.full_name} from ${g.name}`}
                              aria-label={`Remove ${m.full_name}`}
                              disabled={busy === `mv:${m.id}`}
                              onClick={() => act(`mv:${m.id}`, () => store.setStudentGroup(m.id, null))}
                            >
                              ✕
                            </button>
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {roster.length === 0 && ms.length === 0 && <div className="mt-2 text-xs text-slate-500">No members yet.</div>}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="card p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="mr-auto font-semibold text-slate-100">Signed-up students</h2>
          <input className="input w-48 py-1" placeholder="Search name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search students" />
          <label className="flex items-center gap-1.5 text-sm text-slate-300">
            <input type="checkbox" checked={onlyUnassigned} onChange={(e) => setOnlyUnassigned(e.target.checked)} className="accent-uno-400" /> Unassigned only
          </label>
        </div>
        {students.length === 0 ? (
          <Empty>{data.students.length ? 'No students match.' : 'No students have signed up yet. Imported class-list names are placed automatically as students sign up.'}</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-slate-400">
                <tr className="border-b border-slate-800">
                  <th className="py-2 pr-3">Student</th>
                  <th className="pr-3">Section</th>
                  <th className="pr-3">Group</th>
                </tr>
              </thead>
              <tbody>
                {students.map((st) => {
                  const { same, other } = optionsFor(st);
                  return (
                    <tr key={st.id} className={`border-t border-slate-800/70 ${st.group_id ? '' : 'bg-amber-500/5'}`}>
                      <td className="py-1.5 pr-3 text-slate-200">
                        {st.full_name}
                        {linkedIds.has(st.id) && <span className="ml-1 text-[11px] text-emerald-400" title="Linked to a class-list name">✓ on list</span>}
                      </td>
                      <td className="pr-3 text-slate-400">{st.section ?? '—'}</td>
                      <td className="py-1 pr-3">
                        <select
                          className={`input w-full max-w-sm py-1 ${st.group_id ? '' : 'border-amber-500/60'}`}
                          value={st.group_id ?? ''}
                          disabled={busy === `mv:${st.id}` || data.groups.length === 0}
                          onChange={(e) => act(`mv:${st.id}`, () => store.setStudentGroup(st.id, e.target.value || null))}
                          aria-label={`Group for ${st.full_name}`}
                        >
                          <option value="">{data.groups.length ? '— Not in a group —' : 'Create a group first'}</option>
                          {same.length > 0 && (
                            <optgroup label={st.section ? `${st.section} groups` : 'Groups'}>
                              {same.map((g) => (
                                <option key={g.id} value={g.id}>
                                  {label(g)}
                                </option>
                              ))}
                            </optgroup>
                          )}
                          {other.length > 0 && (
                            <optgroup label="Other sections">
                              {other.map((g) => (
                                <option key={g.id} value={g.id}>
                                  {label(g)}
                                </option>
                              ))}
                            </optgroup>
                          )}
                        </select>
                        {st.group_id && !groupName.has(st.group_id) && <span className="ml-2 text-xs text-rose-300">group missing</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
