'use client';
import { useEffect, useState } from 'react';
import { Card } from '@/components/ui';
import { getAdmin } from '@/lib/api';

/** Shown on a super-admin page to anyone else (the API refuses them too). */
export function SuperAdminOnly({ title, what = 'this page' }: { title: string; what?: string }) {
  return (
    <div className="page">
      <h1 className="page-title">{title}</h1>
      <div style={{ marginTop: 16 }}>
        <Card><div className="empty"><b>Super admins only</b><p style={{ marginTop: 8 }}>Ask a super admin if you need to see {what}.</p></div></Card>
      </div>
    </div>
  );
}

/**
 * The signed-in admin's role, read AFTER the page has loaded (localStorage does not exist on the server, so reading it
 * while rendering makes the server and browser draw different things: a hydration error). `undefined` until then.
 */
export function useAdminRole(): string | null | undefined {
  const [role, setRole] = useState<string | null | undefined>(undefined);
  useEffect(() => { setRole(getAdmin()?.role ?? null); }, []);
  return role;
}
