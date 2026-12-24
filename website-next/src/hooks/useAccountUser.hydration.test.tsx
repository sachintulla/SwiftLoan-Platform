// @vitest-environment jsdom
import { act } from 'react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('@/lib/applyApi', () => ({ fetchMe: () => new Promise(() => {}) }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { useAccountUser } from './useAccountUser';

function Rail() {
  const user = useAccountUser();
  return user ? <aside>{user.fullName}</aside> : <p>brand panel</p>;
}
afterEach(() => sessionStorage.clear());

// A hard reload: the server knows no user, this tab has one saved. The first client render must match the server's
// HTML (React otherwise throws the page away and redraws it), and the saved user must still be there right after.
it('reload with a saved user: matches the server HTML, then shows the user', async () => {
  const host = document.createElement('div');
  host.innerHTML = renderToString(<Rail />);
  expect(host.innerHTML).toContain('brand panel');
  sessionStorage.setItem('sl_account_user', JSON.stringify({ fullName: 'Asha Rao', firstName: 'Asha', phone: null }));
  const onRecoverableError = vi.fn();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  await act(async () => { hydrateRoot(host, <Rail />, { onRecoverableError }); });
  expect(onRecoverableError).not.toHaveBeenCalled();
  expect(host.textContent).toBe('Asha Rao');
});
