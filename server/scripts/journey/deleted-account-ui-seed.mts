// Sample data for looking at Admin -> Deleted accounts locally. THROWAWAY database only (refuses swiftloan_db).
// Creates a test super admin and five fake people, then deletes them through the REAL routes (app, website, admin),
// so the page shows real saved copies. Run: cd server && bash scripts/journey/run-deleted-account-ui.sh
// Test super admin for this throwaway database only. Its password comes from the env (never kept in the repo):
//   DELETED_UI_ADMIN_PASSWORD=<choose one> bash scripts/journey/run-deleted-account-ui.sh seed
export const UI_ADMIN_EMAIL = 'deleted-ui@example.test';
const UI_ADMIN_PASSWORD = process.env.DELETED_UI_ADMIN_PASSWORD ?? '';
if (UI_ADMIN_PASSWORD.length < 8) { console.error('set DELETED_UI_ADMIN_PASSWORD (8+ characters) for the test admin'); process.exit(1); }

const SRC = new URL('../../src', import.meta.url).pathname;
if (/\/swiftloan_db(\?|$)/.test(process.env.DATABASE_URL ?? '')) { console.error('refusing: this is the main local database'); process.exit(1); }
const { prisma } = await import(`${SRC}/lib/prisma.js`);
const { hash } = await import(`${SRC}/lib/crypto.js`);
const { encryptPan } = await import(`${SRC}/lib/pii.js`);
const { signAccess } = await import(`${SRC}/lib/jwt.js`);
const { signAdminAccess } = await import(`${SRC}/lib/adminJwt.js`);
const BASE = process.env.API_BASE ?? 'http://localhost:4000';

const boss = await prisma.adminUser.upsert({
  where: { email: UI_ADMIN_EMAIL },
  update: {},
  create: { email: UI_ADMIN_EMAIL, passwordHash: await hash(UI_ADMIN_PASSWORD), name: 'Test Super Admin', role: 'super_admin' },
});
const partner = await prisma.lenderPartner.upsert({ where: { name: 'Sample Lender' }, update: {}, create: { name: 'Sample Lender', baseApr: 18 } as any });

const people = [
  { phone: '9000000101', name: 'Sample Person One', way: 'app', reason: null, app: 'rejected', loan: false, pan: 'ABCPE1111K' },
  { phone: '9000000102', name: 'Sample Person Two', way: 'website', reason: 'too_many_contacts', app: 'offers_ready', loan: false, pan: 'ABCPE2222K' },
  { phone: '9000000103', name: 'Sample Person Three', way: 'website', reason: 'other', details: 'Got a loan from my bank', app: null, loan: false, pan: 'ABCPE3333K' },
  { phone: '9000000104', name: 'Sample Person Four', way: 'app', reason: null, app: 'handoff', loan: true, pan: 'ABCPE4444K' },
  { phone: '9000000105', name: 'Sample CRM Only', way: 'admin', reason: null, app: null, loan: false, pan: null },
];

for (const [i, p] of people.entries()) {
  if (p.way === 'admin') {
    const c = await prisma.customer.create({ data: { phone: p.phone, name: p.name, city: 'Hyderabad' } as any });
    await prisma.callAttempt.create({ data: { phone: p.phone, customerId: c.id, channel: 'phone_outbound', status: 'completed', summary: 'Asked to be removed.' } as any }).catch(() => undefined);
    const r = await fetch(`${BASE}/api/admin/customers/${c.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${signAdminAccess({ sub: boss.id, email: boss.email, role: 'super_admin' })}` } });
    console.log(p.name, r.status);
    continue;
  }
  const u = await prisma.user.create({ data: {
    phone: p.phone, fullName: p.name, email: `person${i + 1}@example.test`, panEnc: p.pan ? encryptPan(p.pan) : null, panOnFile: !!p.pan,
    addressLine1: `${i + 1} Sample Street`, city: 'Pune', state: 'Maharashtra', pincode: '411001', monthlyIncome: 30000 + i * 10000,
    employment: 'salaried', dob: new Date(`199${i}-0${i + 1}-1${i}`), creditScore: 640 + i * 20, phoneVerified: true,
  } as any });
  const c = await prisma.customer.create({ data: { phone: p.phone, userId: u.id, name: p.name } as any });
  await prisma.consent.create({ data: { userId: u.id, type: 'terms', granted: true } });
  await prisma.journeyEvent.create({ data: { customerId: c.id, name: 'otp_verified', channel: p.way } as any }).catch(() => undefined);
  let appId: string | null = null;
  if (p.app) {
    const a = await prisma.loanApplication.create({ data: { userId: u.id, ref: `SL-9${p.phone.slice(-5)}`, amount: 50000 + i * 25000, status: p.app, prequalifyReason: p.app === 'rejected' ? 'not_eligible' : null, offersFetchedAt: p.app === 'rejected' || p.app === 'offers_ready' ? new Date() : null } as any });
    appId = a.id;
    if (p.app !== 'rejected') await prisma.offer.create({ data: { applicationId: a.id, partnerId: partner.id, amount: 50000, apr: 18, emi: 4600, tenureMonths: 12, processingFee: 999 } as any });
  }
  if (p.loan) await prisma.loan.create({ data: { userId: u.id, applicationId: appId, firstEmiDate: new Date('2027-01-05'), ref: `LN-${p.phone.slice(-5)}`, partnerName: 'Sample Lender', principal: 100000, outstanding: 80000, emiAmount: 9200, tenureMonths: 12, apr: 18, status: 'active' } as any }).catch((e: Error) => console.log('loan skipped:', e.message.split('\n').pop()));
  await prisma.supportTicket.create({ data: { userId: u.id, category: 'other', subject: 'Please delete my data', body: 'I do not want calls.' } as any }).catch(() => undefined);
  const body = p.way === 'website' ? JSON.stringify({ reason: p.reason, details: (p as any).details, source: 'website' }) : undefined;
  const r = await fetch(`${BASE}/api/users/me`, { method: 'DELETE', headers: { authorization: `Bearer ${signAccess({ sub: u.id, phone: u.phone })}`, 'content-type': 'application/json' }, body });
  console.log(p.name, r.status);
}
console.log('saved copies:', await prisma.deletedAccount.count());
await prisma.$disconnect();
