'use client';
// Installs from Meta ads, counted two ways, side by side with the same names on every page (Dashboard, Cost analysis,
// App Downloads). The team kept comparing App Downloads with Ads Manager; this says which number is which and why they differ.
import { count, META_COUNT_HELP, META_COUNT_LABEL, OUR_COUNT_HELP, OUR_COUNT_LABEL, twoCountsText, type TwoCounts } from '@/lib/metaCosts';
import './metaCosts.css';

export default function MetaTwoCounts({ counts }: { counts: TwoCounts }) {
  const ours = counts.ours + counts.estimated;
  return (
    <div className="adm-mc-two">
      <div className="adm-mc-two-nums">
        <div>
          <span className="adm-mc-two-label">{META_COUNT_LABEL}</span>
          <b>{counts.meta == null ? '—' : count(counts.meta)}</b>
          <small>{META_COUNT_HELP}</small>
        </div>
        <div>
          <span className="adm-mc-two-label">{OUR_COUNT_LABEL}</span>
          <b>{count(ours)}</b>
          <small>{OUR_COUNT_HELP}{counts.estimated ? ` Includes ${count(counts.estimated)} estimated.` : ''}</small>
        </div>
      </div>
      {twoCountsText(counts).map((l) => <p key={l}>{l}</p>)}
    </div>
  );
}
