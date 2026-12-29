'use client';

import { useState } from 'react';
import { useCopy } from '@/lib/i18n';
import { cardCopy } from '@/i18n/card';
import { openCardOffer } from '@/lib/cardOffer';
import { placementFromSearch } from '@/lib/cardOfferLogic';
import './card.css';

/**
 * "Apply on novio": records the tap and opens the partner's own page in a new tab (SwiftLoan never
 * collects card details). `data-voice-gate` makes the voice assistant ask before pressing it.
 */
export function ApplyOnNovio({ note }: { note?: boolean }) {
  const t = useCopy(cardCopy);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // Not `async`: openCardOffer must open its tab in the same tick as the click.
  const onClick = () => {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    openCardOffer(placementFromSearch(window.location.search))
      .then((r) => setFailed(!r.ok))
      .finally(() => setBusy(false));
  };

  return (
    <div className="nc-apply">
      <button type="button" className="nc-cta" data-voice-gate="open-card-offer" onClick={onClick} disabled={busy}>
        {busy ? t.applyOpening : t.apply}
      </button>
      {failed && <p className="nc-apply-error" role="alert">{t.applyFailed}</p>}
      {note && !failed && <p className="nc-apply-note">{t.applyNote}</p>}
    </div>
  );
}
