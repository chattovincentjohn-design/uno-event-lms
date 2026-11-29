import { useEffect, useMemo, useState } from 'react';
import { useAsync } from '../../hooks/useAsync';
import { store } from '../../lib/store';
import type { Group, Profile } from '../../types/db';
import { Empty } from '../../components/ui';

/** Instructor page: create lab groups and assign students to them (all labs are group work). */
export default function GroupsManager() {
  const [data, error, reload] = useAsync(async () => {
    const [groups, profiles, subs] = await Promise.all([store.listGroups(), store.listProfiles(), store.listSubmissions()]);
    return { groups, students: profiles.filter((p) => p.role === 'student'), subs };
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

  const sections = useMemo(
    () => [...new Set([...(data?.students ?? []).map((s) => s.section ?? ''), ...(data?.groups ?? []).map((g) => g.section ?? '')])].filter(Boolean).sort(),
    [data],
  );

  if (error) return <div className="rounded-lg border border-rose-700/50 bg-rose-950/50 p-3 text-sm text-rose-200">Could not load groups: {error.message}</div>;
  if (!data) return <div className="text-slate-400">Loading groups…</div>;

  const inSection = (sec: string | null) => section === 'ALL' || (sec ?? '') === section;
  const groups = data.groups.filter((g) => inSection(g.section));
  const groupName = new Map(data.groups.map((g) => [g.id, g.name]));
  const members = (gid: string) => data.students.filter((s) => s.group_id === gid).sort((a, b) => a.full_name.localeCompare(b.full_name));
  const subCount = (gid: string) => data.subs.filter((s) => s.group_id === gid).length;
  const unassigned = data.students.filter((s) => !s.group_id && inSection(s.section));
  const students = data.students
    .filter((s) => inSection(s.section) && (!onlyUnassigned || !s.group_id) && (!q || s.full_name.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => Number(!!a.group_id) - Number(!!b.group_id) || (a.section ?? '').localeCompare(b.section ?? '') || a.full_name.localeCompare(b.full_name));

  const act = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    setErr(null);
    try {
      await fn();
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

  // Group choices for a student: same-section groups first.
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
        <select className="input w-auto" value={section} onChange={(e) => setSection(e.target.value)} aria-label="Section">
          <option value="ALL">All sections</option>
          {sections.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>
      <p className="text-sm text-slate-400">
        All labs are group work: any member can submit for the group, every member sees the group's submissions and your feedback, and the grade counts for every member. Only you can create groups and move students.
      </p>

      {err && <div className="rounded-lg border border-rose-700/50 bg-rose-950/50 p-3 text-sm text-rose-200">{err}</div>}
      {unassigned.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
          {unassigned.length} student{unassigned.length === 1 ? '' : 's'} {section === 'ALL' ? '' : `in ${section} `}not in a group yet. They can't submit until you assign them below.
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
          <Empty>No groups yet. Create one above, then assign students below.</Empty>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {groups.map((g) => {
              const ms = members(g.id);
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
                            {g.section ?? 'No section'} · {ms.length} member{ms.length === 1 ? '' : 's'} · {subCount(g.id)} submission{subCount(g.id) === 1 ? '' : 's'}
                          </div>
                        </div>
                        <button className="btn-ghost px-2 py-0.5 text-xs" onClick={() => setRenaming({ id: g.id, name: g.name })}>
                          Rename
                        </button>
                        <button
                          className="btn-danger px-2 py-0.5 text-xs"
                          disabled={busy === `del:${g.id}`}
                          onClick={() =>
                            confirm(`Delete "${g.name}"? Its ${ms.length} member(s) become unassigned. Its ${subCount(g.id)} submission(s) are kept but no longer linked to a group.`) &&
                            act(`del:${g.id}`, () => store.deleteGroup(g.id))
                          }
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1">
                    {ms.length === 0 && <span className="text-xs text-slate-500">No members yet.</span>}
                    {ms.map((m) => (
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
              );
            })}
          </div>
        )}
      </section>

      <section className="card p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="mr-auto font-semibold text-slate-100">Assign students</h2>
          <input className="input w-48 py-1" placeholder="Search name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search students" />
          <label className="flex items-center gap-1.5 text-sm text-slate-300">
            <input type="checkbox" checked={onlyUnassigned} onChange={(e) => setOnlyUnassigned(e.target.checked)} className="accent-uno-400" /> Unassigned only
          </label>
        </div>
        {students.length === 0 ? (
          <Empty>{data.students.length ? 'No students match.' : 'No students have signed up yet.'}</Empty>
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
                      <td className="py-1.5 pr-3 text-slate-200">{st.full_name}</td>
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
