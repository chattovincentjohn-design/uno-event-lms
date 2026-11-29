import { canSubmit, type Team } from '../lib/team';

export default function TeamCard({ team, compact }: { team: Team; compact?: boolean }) {
  if (!team.group)
    return (
      <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
        <b>You're not in a lab group yet.</b> All labs are group work, so you can explore lessons and the simulator, but you can't submit until your instructor adds you to a group.
      </div>
    );
  return (
    <div className={`card ${compact ? 'px-3 py-2' : 'px-4 py-3'}`}>
      <div className="text-xs text-slate-400">Your lab group</div>
      <div className="font-semibold text-slate-100">{team.group.name}</div>
      <div className="mt-1 flex flex-wrap gap-1">
        {team.members.map((m) => (
          <span key={m.id} className={`chip ${m.id === team.me.id ? 'bg-uno-500/20 text-uno-300' : 'bg-slate-800 text-slate-300'}`}>
            {team.representative?.student_id === m.id && <span className="mr-0.5 text-amber-300" title="Group representative">★</span>}
            {m.full_name}
            {m.id === team.me.id ? ' (you)' : ''}
          </span>
        ))}
      </div>
      {team.representative && (
        <div className={`mt-1.5 text-xs ${canSubmit(team) ? 'text-amber-300' : 'text-slate-400'}`}>
          {team.representative.student_id === team.me.id ? (
            <>★ You are the group representative: you submit for the group.</>
          ) : (
            <>
              ★ Representative: <b className="text-slate-200">{team.representative.display_name}</b>
              {team.representative.student_id ? '' : ' (not signed up yet)'}. Only they can submit for the group.
            </>
          )}
        </div>
      )}
    </div>
  );
}
