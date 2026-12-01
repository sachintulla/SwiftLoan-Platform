import { Router } from 'express';
import { prisma } from '../lib/prisma.js';
import { wholeShare } from '../lib/peopleMetrics.js';
import { requireAuth } from '../middleware/auth.js';
import { ah, HttpError } from '../middleware/error.js';
import { scoped } from '../lib/log.js';

const log = scoped('loans');

export const loansRouter = Router();
loansRouter.use(requireAuth);

loansRouter.get('/', ah(async (req, res) => {
  const loans = await prisma.loan.findMany({ where: { userId: req.user!.sub }, orderBy: { disbursedAt: 'desc' } });
  res.json({ loans });
}));

loansRouter.get('/:id', ah(async (req, res) => {
  const loan = await prisma.loan.findUnique({ where: { id: req.params.id }, include: { repayments: { orderBy: { dueDate: 'asc' } } } });
  if (!loan || loan.userId !== req.user!.sub) throw new HttpError(404, 'Loan not found');
  const repaid = loan.repayments.filter(r => r.status === 'paid').reduce((s, r) => s + r.amount, 0);
  // Repaid as a share of everything due: never above 100 (an extra payment) and 0 when the schedule is empty.
  const progress = wholeShare(repaid, loan.emiAmount * loan.tenureMonths);
  res.json({ loan, summary: { repaid, outstanding: loan.outstanding, progressPct: progress } });
}));

loansRouter.get('/:id/repayments', ah(async (req, res) => {
  const loan = await prisma.loan.findUnique({ where: { id: req.params.id } });
  if (!loan || loan.userId !== req.user!.sub) throw new HttpError(404, 'Loan not found');
  const repayments = await prisma.repayment.findMany({ where: { loanId: loan.id }, orderBy: { dueDate: 'asc' } });
  res.json({ repayments });
}));

loansRouter.post('/:id/repayments/:rid/pay', ah(async (req, res) => {
  const loan = await prisma.loan.findUnique({ where: { id: req.params.id } });
  if (!loan || loan.userId !== req.user!.sub) throw new HttpError(404, 'Loan not found');
  const r = await prisma.repayment.update({ where: { id: req.params.rid }, data: { status: 'paid', paidDate: new Date() } });
  await prisma.loan.update({ where: { id: loan.id }, data: { outstanding: Math.max(0, loan.outstanding - r.amount) } });
  log.info('repayment paid', { loanId: loan.id, repaymentId: r.id, amount: r.amount });
  res.json({ repayment: r });
}));
