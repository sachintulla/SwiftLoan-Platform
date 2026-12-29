'use client';

import Link from 'next/link';
import { ChevronRight, CreditCard } from 'lucide-react';
import { useCopy } from '@/lib/i18n';
import { cardCopy } from '@/i18n/card';
import { useCardOffer } from '@/lib/cardOffer';
import { cardPageHref } from '@/lib/cardOfferLogic';

/** A compact pointer to the card page on the account dashboard, under the applications. Only when the offer is on. */
export function CardAccountCard() {
  const t = useCopy(cardCopy);
  const { ready, cardOffer } = useCardOffer();
  if (!ready || !cardOffer) return null;
  return (
    <Link
      href={cardPageHref('web_account')}
      data-testid="card-account-card"
      className="border-border mt-6 flex items-center gap-3.5 rounded-2xl border bg-card p-4"
    >
      <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-[#0B0B0D] text-[#F5C563]">
        <CreditCard className="h-5 w-5" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-sm font-bold">{t.account.title}</div>
        <div className="text-muted-foreground mt-0.5 text-xs">{t.account.body}</div>
      </div>
      <span className="text-primary flex shrink-0 items-center gap-0.5 text-sm font-bold whitespace-nowrap">
        {t.account.cta}
        <ChevronRight className="h-4 w-4" aria-hidden="true" />
      </span>
    </Link>
  );
}
