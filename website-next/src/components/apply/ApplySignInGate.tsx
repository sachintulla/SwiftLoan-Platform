'use client';

import { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ApplyShell } from './ApplyShell';
import { checkSignedIn } from '@/lib/session';
import { useCopy } from '@/lib/i18n';
import { applyFlowCopy } from '@/i18n/apply-flow';

/** The two apply pages that ARE the sign-in; every other one needs a login. */
const SIGN_IN_PATHS = ['/apply', '/apply/verify'];

export function needsSignIn(pathname: string): boolean {
  return !SIGN_IN_PATHS.includes(pathname.replace(/\/+$/, ''));
}

/**
 * Sends a signed-out visitor who opens an application step directly (a saved link, a login that ran out) to
 * the sign-in page. Without it they could fill in the steps while nothing they entered was saved.
 * The step is shown as usual while we ask, so a signed-in visitor sees no difference.
 */
export function ApplySignInGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? '';
  const router = useRouter();
  const t = useCopy(applyFlowCopy).phone;
  // The path we found to be signed out: tied to the path, so the sign-in page itself is never hidden.
  const [blockedPath, setBlockedPath] = useState<string | null>(null);

  useEffect(() => {
    setBlockedPath(null);
    if (!needsSignIn(pathname)) return;
    let alive = true;
    checkSignedIn().then((state) => {
      if (!alive || state !== 'out') return;
      setBlockedPath(pathname);
      router.replace('/apply');
    });
    return () => {
      alive = false;
    };
  }, [pathname, router]);

  if (blockedPath !== null && blockedPath === pathname) {
    return (
      <ApplyShell stepLabel={t.stepLabel} center>
        <div className="text-muted-foreground py-16 text-center text-sm" aria-busy="true">{t.loading}</div>
      </ApplyShell>
    );
  }
  return <>{children}</>;
}
