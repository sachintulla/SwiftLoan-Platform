'use client';
// The 5-step journey (Mobile verified → PAN → Basic details → Offers → Applied) for a deleted account:
// a slim bar for list rows and a full stepper for the detail page. Rules: lib/deletedAccounts.ts journeyStage.
import { Icon } from '@/components/Icon';
import { JOURNEY_STEPS, journeyStage } from '@/lib/deletedAccounts';

export function MiniJourney({ leftOffKey }: { leftOffKey: string | null }) {
  const st = journeyStage(leftOffKey);
  return (
    <div className="da-mini" aria-label={`${st.done} of ${JOURNEY_STEPS.length} steps done`}>
      {JOURNEY_STEPS.map((s, i) => (
        <i key={s} title={s} className={i < st.done ? 'done' : i === st.at ? (st.problem ? 'bad' : 'at') : ''} />
      ))}
    </div>
  );
}

export function JourneyStepper({ leftOffKey }: { leftOffKey: string | null }) {
  const st = journeyStage(leftOffKey);
  return (
    <ol className="da-steps" style={{ listStyle: 'none', padding: 0 }}>
      {JOURNEY_STEPS.map((s, i) => {
        const done = i < st.done;
        const at = i === st.at;
        const cls = done ? 'done' : at ? (st.problem ? 'at bad' : 'at') : '';
        return (
          <li key={s} className={`da-step ${cls}`}>
            <span className="da-dot">{done ? <Icon name="check" size={16} strokeWidth={2.5} /> : at && st.problem ? '!' : i + 1}</span>
            <span className="da-step-l">{s}</span>
            {at ? <span className="da-step-tag">{st.problem ? 'Stopped here' : 'Left off here'}</span> : null}
          </li>
        );
      })}
    </ol>
  );
}
