import React from 'react';
import { render, fireEvent, screen } from '@testing-library/react-native';
import { StoreProvider } from '../src/state/store';
import LenderStillChecking from '../src/components/LenderStillChecking';
import { stillOnSameScreen, STEP_WAIT_MAX_MS } from '../src/utils/lenderFrame';

describe('"still checking" card over a lender page that never answers', () => {
  it('names the lender and offers both ways on', () => {
    const keep = jest.fn();
    const leave = jest.fn();
    render(<StoreProvider><LenderStillChecking lender="mPokket" onKeepWaiting={keep} onLeave={leave} /></StoreProvider>);
    expect(screen.getByText('Still checking your details')).toBeTruthy();
    expect(screen.getByText(/mPokket has not confirmed this step yet/)).toBeTruthy();
    fireEvent.press(screen.getByText('Keep waiting'));
    fireEvent.press(screen.getByText('Go to My Loans'));
    expect(keep).toHaveBeenCalledTimes(1);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('only counts as waiting while their page is on the screen it was on when the step closed', () => {
    expect(stillOnSameScreen('/ondc/loanoffer', '/ondc/loanoffer/')).toBe(true);
    expect(stillOnSameScreen('/ondc/loanoffer', '/ondc/bankdetails')).toBe(false);
    expect(stillOnSameScreen(null, '/ondc/loanoffer')).toBe(false);
  });

  it('waits a couple of minutes before showing, never seconds', () => {
    expect(STEP_WAIT_MAX_MS).toBeGreaterThanOrEqual(120_000);
    expect(STEP_WAIT_MAX_MS).toBeLessThanOrEqual(300_000);
  });
});
