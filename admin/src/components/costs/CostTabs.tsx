'use client';
// The tabs of Cost analysis: one per outside service we pay. Only Meta ads today; a new service = one entry here and its page
// under app/(dash)/costs/<key>.
import Link from 'next/link';

export const COST_TABS: { key: string; label: string; href: string }[] = [
  { key: 'meta', label: 'Meta ads', href: '/costs/meta' },
];

export default function CostTabs({ active }: { active: string }) {
  return (
    <nav className="adm-mc-tabs" aria-label="Cost analysis">
      {COST_TABS.map((t) => (
        <Link key={t.key} href={t.href} className={`adm-mc-tab${t.key === active ? ' active' : ''}`} aria-current={t.key === active ? 'page' : undefined}>{t.label}</Link>
      ))}
    </nav>
  );
}
