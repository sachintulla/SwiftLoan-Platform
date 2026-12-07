import { redirect } from 'next/navigation';

// Cost analysis opens on its first tab. More tabs (messaging, data lookups, calls) are added to components/costs/CostTabs.tsx.
export default function CostsPage() {
  redirect('/costs/meta');
}
