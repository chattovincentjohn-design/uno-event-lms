import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useAsync } from '../../hooks/useAsync';
import { store } from '../../lib/store';
import { KIT_PROJECT_TITLES } from '../../data/curriculum';
import { pinLabel } from '../../lib/protocol';
import { Empty, Markdown } from '../../components/ui';
import CodeInspector from '../../components/CodeInspector';
import LabWorkbench from '../../components/LabWorkbench';
import SubmissionCard from '../../components/SubmissionCard';

type Tab = 'overview' | 'code' | 'lab' | 'subs';

export default function LessonPage() {
  const { lessonId } = useParams();
  const { profile } = useAuth();
  const [tab, setTab] = useState<Tab>('overview');
  const [data, , reload] = useAsync(async () => {
    const [lessons, modules] = await Promise.all([store.listLessons(), store.listModules()]);
    const lesson = lessons.find((l) => l.id === lessonId);
    const subs = profile?.role === 'student' ? await store.listSubmissions({ student_id: profile.id, lesson_id: lessonId }) : [];
    return { lesson, module: modules.find((m) => m.id === lesson?.module_id), subs };
  }, [lessonId, profile?.id]);

  if (!data) return <div className="text-slate-400">Loading…</div>;
  const { lesson, module, subs } = data;
  if (!lesson) return <Empty>Lesson not found.</Empty>;
  const ex = lesson.expected_events_json;
  const isInstructor = profile?.role === 'instructor';

  return (
    <div className="space-y-4">
      <div>
        <Link to={isInstructor ? '/instructor/curriculum' : '/student'} className="text-xs text-slate-400 hover:text-slate-200">
          ← {module?.title}
        </Link>
        <h1 className="mt-1 text-2xl font-semibold text-slate-100">{lesson.title}</h1>
        <div className="mt-2 flex flex-wrap gap-1">
          {lesson.kit_project_refs.map((r) => (
            <span key={r} className="chip bg-slate-800 text-slate-300">
              {KIT_PROJECT_TITLES[r] ?? r}
            </span>
          ))}
        </div>
      </div>
      <div className="flex gap-1 border-b border-slate-800">
        {(
          [
            ['overview', 'Overview & Pinout'],
            ['code', 'Blocking vs Event-Driven'],
            ['lab', 'Lab Workbench'],
            ...(isInstructor ? [] : [['subs', `My Submissions (${subs.length})`]]),
          ] as [Tab, string][]
        ).map(([k, label]) => (
          <button key={k} className={`tab ${tab === k ? 'tab-active' : ''}`} onClick={() => setTab(k)}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-4">
            <div className="card p-4">
              <h3 className="mb-2 font-semibold text-slate-100">Learning objectives</h3>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-300">
                {lesson.objectives.map((o, i) => (
                  <li key={i}>{o}</li>
                ))}
              </ol>
            </div>
            <div className="card p-4">
              <h3 className="mb-2 font-semibold text-slate-100">Uno pinout & wiring</h3>
              <Markdown text={lesson.uno_pinout_notes} />
            </div>
          </div>
          <div className="space-y-4">
            <div className="card p-4">
              <h3 className="mb-2 font-semibold text-slate-100">Concepts</h3>
              <Markdown text={lesson.concept_notes} />
            </div>
            <div className="card p-4">
              <h3 className="mb-2 font-semibold text-slate-100">What the validator expects</h3>
              <div className="space-y-2 text-sm">
                <div className="flex flex-wrap gap-1">
                  {ex.requiredEvents.map((r, i) => (
                    <span key={i} className="chip bg-uno-500/15 font-mono text-uno-300">
                      {r.event}
                      {r.pin !== undefined ? `@${pinLabel(r.pin)}` : ''}
                      {r.state ? `:${r.state}` : ''}
                      {(r.minCount ?? 1) > 1 ? ` ×${r.minCount}` : ''}
                    </span>
                  ))}
                </div>
                {ex.requiredTransitions.length > 0 && (
                  <div className="font-mono text-xs text-fuchsia-300">{ex.requiredTransitions.map((t) => `${t.from}→${t.to}`).join('   ')}</div>
                )}
                <ul className="list-disc pl-5 text-xs text-slate-400">
                  {ex.timing.map((t, i) => (
                    <li key={i}>{t.label}</li>
                  ))}
                  {ex.staticRules.forbidDelay && <li>No delay() calls</li>}
                  {ex.staticRules.requireEnumState && <li>Explicit enum State FSM</li>}
                  {ex.staticRules.requireAttachInterrupt && <li>attachInterrupt() on {ex.staticRules.interruptPins?.map((p) => 'D' + p).join('/') ?? 'D2/D3'}</li>}
                  {ex.staticRules.minInputs && <li>≥ {ex.staticRules.minInputs} kit inputs, ≥ {ex.staticRules.minOutputs} kit outputs</li>}
                  <li>
                    Weighting: static {ex.weights.static}% / trace {ex.weights.trace}%
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}
      {tab === 'code' && <CodeInspector lesson={lesson} canSeeSolution={isInstructor || lesson.solution_visible} />}
      {tab === 'lab' && profile && <LabWorkbench lesson={lesson} profile={profile} onSubmitted={reload} />}
      {tab === 'subs' && (
        <div className="space-y-3">
          {subs.length ? subs.map((s) => <SubmissionCard key={s.id} s={s} />) : <Empty>No submissions yet. Record a trace in the Lab Workbench and submit it.</Empty>}
        </div>
      )}
    </div>
  );
}
