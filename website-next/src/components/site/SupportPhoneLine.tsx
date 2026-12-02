'use client';

import { useSupportPhone } from '@/lib/supportContact';

/**
 * A line that shows the support phone number as a tap-to-call link, for pages that are not client
 * components themselves. Renders NOTHING until the server gives a number (SUPPORT_PHONE env).
 */
export function SupportPhoneLine({ className, icon, after }: { className?: string; icon?: React.ReactNode; after?: string }) {
  const phone = useSupportPhone();
  if (!phone) return null;
  return (
    <div className={className}>
      {icon} <a href={`tel:${phone.tel}`}>{phone.display}</a>{after ? ` ${after}` : ''}
    </div>
  );
}
