import { fetchUserContext, setTokens } from '../src/api/client';
import { basicDetailsForAgent } from '../src/state/store';

// The app's own allowlist dropped `prefill`, so the agent asked customers for a PAN we already held (2026-12-24).
it('the "details on record" flags survive the trip from the server to the voice agent', async () => {
  setTokens('fake-access-token');
  const body = { data: { hasHistory: true, prefill: { available: true, panAvailable: true }, profile: { name: 'MEERA IYER', dob: '1994-09-19', gender: 'female', city: 'Hyderabad', pincode: '500034', employment: 'salaried' } } };
  const spy = jest.spyOn(globalThis as any, 'fetch').mockResolvedValue({ ok: true, status: 200, headers: { get: () => null }, json: async () => body, text: async () => JSON.stringify(body) } as any);
  const ctx = await fetchUserContext();
  expect(basicDetailsForAgent(ctx)).toMatchObject({ name: 'Meera Iyer', pan_on_record: true });
  spy.mockRestore();
  setTokens(null);
});
