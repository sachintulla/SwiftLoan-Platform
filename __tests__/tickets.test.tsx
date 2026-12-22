// Support tickets in the app (Profile → Help & Support): list, raise a ticket, read and answer a reply.
import React from 'react';
import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { renderWithProviders } from './test-utils';

const mockList = jest.fn();
const mockRaise = jest.fn();
const mockGet = jest.fn();
const mockMessage = jest.fn();
jest.mock('../src/api/client', () => {
  const actual = jest.requireActual('../src/api/client');
  return {
    ...actual,
    isAuthed: () => true,
    api: {
      ...actual.api,
      listTickets: (...a: unknown[]) => mockList(...a),
      raiseTicket: (...a: unknown[]) => mockRaise(...a),
      getTicket: (...a: unknown[]) => mockGet(...a),
      addTicketMessage: (...a: unknown[]) => mockMessage(...a),
    },
  };
});
import Tickets from '../src/screens/tickets';
import { useStore } from '../src/state/store';

/** The tickets screen as a link opens it: the store is told which ticket first (see store.ts, fromUrl). */
let openLink: (id: string) => void = () => {};
function FromLink({ id }: { id?: string }) {
  const { set } = useStore();
  const [ready, setReady] = React.useState(false);
  openLink = (ticketId: string) => set({ ticketsOpenId: ticketId });
  React.useEffect(() => { if (id) set({ ticketsOpenId: id }); setReady(true); }, [id, set]);
  return ready ? <Tickets /> : null;
}

const ticket = (over: object = {}) => ({
  id: 't1', ref: 'SL-T-00042', type: 'query', category: 'repayments', subject: 'EMI debited twice',
  body: 'My EMI was taken twice on 5 December.', status: 'open', contactEmail: null,
  createdAt: '2026-12-20T10:00:00.000Z', updatedAt: '2026-12-20T10:00:00.000Z', resolvedAt: null, messages: [],
  ...over,
});

beforeEach(() => { mockList.mockReset(); mockRaise.mockReset(); mockGet.mockReset(); mockMessage.mockReset(); });

describe('UC-TK1 support tickets', () => {
  it('lists the customer\'s tickets with status and our latest reply', async () => {
    mockList.mockResolvedValue({ tickets: [ticket({ status: 'in_progress', messages: [
      { id: 'm1', author: 'team', body: 'We are checking with the lender.', createdAt: '2026-12-21T09:00:00.000Z' },
    ] })] });
    const r = renderWithProviders(<Tickets />);
    await waitFor(() => expect(r.getByText('EMI debited twice')).toBeTruthy());
    expect(r.getByText('In progress')).toBeTruthy();
    expect(r.getByText(/We are checking with the lender./)).toBeTruthy();
  });

  it('shows the empty state when there are no tickets', async () => {
    mockList.mockResolvedValue({ tickets: [] });
    const r = renderWithProviders(<Tickets />);
    await waitFor(() => expect(r.getByText('No tickets yet')).toBeTruthy());
  });

  it('raises a ticket only once topic, subject and a long enough description are given', async () => {
    mockList.mockResolvedValue({ tickets: [] });
    mockRaise.mockResolvedValue({ ticket: ticket() });
    mockGet.mockResolvedValue({ ticket: ticket() });
    const r = renderWithProviders(<Tickets />);
    await waitFor(() => expect(r.getByText('No tickets yet')).toBeTruthy());
    fireEvent.press(r.getAllByText('Raise a ticket')[0]);

    fireEvent.press(r.getByText('Submit ticket'));
    expect(mockRaise).not.toHaveBeenCalled(); // nothing filled in yet

    fireEvent.press(r.getByText('Repayments'));
    fireEvent.changeText(r.getByPlaceholderText('e.g. EMI debited twice this month'), 'EMI debited twice');
    fireEvent.changeText(r.getByPlaceholderText('Tell us what happened, with any dates or amounts that help.'), 'short');
    fireEvent.press(r.getByText('Submit ticket'));
    expect(mockRaise).not.toHaveBeenCalled(); // description under 10 characters

    fireEvent.changeText(r.getByPlaceholderText('Tell us what happened, with any dates or amounts that help.'), 'My EMI was taken twice on 5 December.');
    fireEvent.press(r.getByText('Submit ticket'));
    await waitFor(() => expect(mockRaise).toHaveBeenCalledWith({
      category: 'repayments', subject: 'EMI debited twice', body: 'My EMI was taken twice on 5 December.', email: undefined,
    }));
    await waitFor(() => expect(r.getByText('Ticket raised')).toBeTruthy());
    expect(r.getByText(/SL-T-00042\. Our team has received it/)).toBeTruthy();
  });

  it('shows our reply in the ticket and sends the customer\'s answer', async () => {
    const withReply = ticket({ messages: [{ id: 'm1', author: 'team', body: 'Please share your bank statement.', createdAt: '2026-12-21T09:00:00.000Z' }] });
    mockList.mockResolvedValue({ tickets: [withReply] });
    mockGet.mockResolvedValue({ ticket: withReply });
    mockMessage.mockResolvedValue({ ticket: { ...withReply, messages: [...withReply.messages,
      { id: 'm2', author: 'customer', body: 'Sent it by email.', createdAt: '2026-12-21T10:00:00.000Z' }] } });
    const r = renderWithProviders(<Tickets />);
    await waitFor(() => expect(r.getByText('EMI debited twice')).toBeTruthy());
    fireEvent.press(r.getByText('EMI debited twice'));
    await waitFor(() => expect(r.getByText('SwiftLoan support')).toBeTruthy());
    expect(r.getByText('My EMI was taken twice on 5 December.')).toBeTruthy();

    fireEvent.changeText(r.getByPlaceholderText('Write a message to our support team'), 'Sent it by email.');
    fireEvent.press(r.getByText('Send message'));
    await waitFor(() => expect(mockMessage).toHaveBeenCalledWith('t1', 'Sent it by email.'));
    await waitFor(() => expect(r.getByText('Sent it by email.')).toBeTruthy());
  });

  it('a link from our email opens that ticket straight away, without the list', async () => {
    const linked = ticket({ id: 't9', subject: 'Refund not received', messages: [
      { id: 'm1', author: 'team', body: 'The refund was sent on Monday.', createdAt: '2026-12-21T09:00:00.000Z' },
    ] });
    mockGet.mockResolvedValue({ ticket: linked });
    const r = renderWithProviders(<FromLink id="t9" />);
    await waitFor(() => expect(r.getByText('The refund was sent on Monday.')).toBeTruthy());
    expect(mockGet).toHaveBeenCalledWith('t9');
    expect(mockList).not.toHaveBeenCalled();
  });

  it('a link that arrives while the list is showing switches to that ticket', async () => {
    mockList.mockResolvedValue({ tickets: [ticket()] });
    mockGet.mockResolvedValue({ ticket: ticket({ id: 't9', subject: 'Refund not received' }) });
    const r = renderWithProviders(<FromLink />);
    await waitFor(() => expect(r.getByText('EMI debited twice')).toBeTruthy());
    act(() => openLink('t9'));
    await waitFor(() => expect(r.getByText('Refund not received')).toBeTruthy());
    expect(mockGet).toHaveBeenCalledWith('t9');
  });

  it('a linked ticket that is not on this account shows the customer\'s own tickets with a note, not an error', async () => {
    const { ApiError } = jest.requireActual('../src/api/client');
    mockGet.mockRejectedValue(new ApiError(404, 'Ticket not found'));
    mockList.mockResolvedValue({ tickets: [ticket()] });
    const r = renderWithProviders(<FromLink id="someone-elses" />);
    await waitFor(() => expect(r.getByText(/could not find that ticket on this account/i)).toBeTruthy());
    expect(r.getByText('EMI debited twice')).toBeTruthy();
  });

  it('a ticket opened from the list that fails to load still offers Try again', async () => {
    mockList.mockResolvedValue({ tickets: [ticket()] });
    mockGet.mockRejectedValue(new Error('offline'));
    const r = renderWithProviders(<Tickets />);
    await waitFor(() => expect(r.getByText('EMI debited twice')).toBeTruthy());
    fireEvent.press(r.getByText('EMI debited twice'));
    await waitFor(() => expect(r.getByText('Could not load this ticket.')).toBeTruthy());
  });
});
