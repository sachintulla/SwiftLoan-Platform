import React from 'react';
import { render, fireEvent, screen } from '@testing-library/react-native';
import { StoreProvider } from '../src/state/store';
import RevasureBankForm from '../src/components/RevasureBankForm';
import { isSensitiveField } from '../src/voice/sensitive';

const mount = (props: Partial<React.ComponentProps<typeof RevasureBankForm>> = {}) => {
  const onSubmit = jest.fn();
  render(
    <StoreProvider>
      <RevasureBankForm lender="Chinmay Finlease" sending={false} retry={false} onSubmit={onSubmit} {...props} />
    </StoreProvider>,
  );
  return onSubmit;
};

describe('our bank-details form over the lender page', () => {
  it('shows the form in our words, naming the lender', () => {
    mount();
    expect(screen.getByText('Bank account for your loan')).toBeTruthy();
    expect(screen.getByText('Chinmay Finlease will send the loan amount to this account.')).toBeTruthy();
    expect(screen.getByText('Your bank details go straight to Chinmay Finlease. SwiftLoan does not store them.')).toBeTruthy();
  });

  it('Continue with nothing filled sends nothing and says what is missing', () => {
    const onSubmit = mount();
    fireEvent.press(screen.getByText('Continue with Chinmay Finlease'));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByText('Enter the name on the account (at least 2 letters).')).toBeTruthy();
    expect(screen.getByText('Choose the account type.')).toBeTruthy();
    expect(screen.getByText('Enter a valid 11-character IFSC code.')).toBeTruthy();
    expect(screen.getByText('Enter a valid account number (9 to 18 digits).')).toBeTruthy();
  });

  it('hands over tidied details once everything is valid', () => {
    const onSubmit = mount();
    const inputs = screen.UNSAFE_getAllByType(require('react-native').TextInput);
    fireEvent.changeText(inputs[0], ' Asha  Rao ');
    fireEvent.press(screen.getByText('Savings'));
    fireEvent.changeText(inputs[1], 'hdfc0001234');
    fireEvent.changeText(inputs[2], '0012-3456-789');
    fireEvent.press(screen.getByText('Continue with Chinmay Finlease'));
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Asha Rao', type: 'Saving', ifsc: 'HDFC0001234', account: '00123456789' });
  });

  it('while sending, shows progress instead of the button', () => {
    mount({ sending: true });
    expect(screen.getByText('Sending your details to Chinmay Finlease…')).toBeTruthy();
    expect(screen.queryByText('Continue with Chinmay Finlease')).toBeNull();
  });

  it('back on this step after an attempt, says the account could not be verified', () => {
    mount({ retry: true });
    expect(screen.getByText('Chinmay Finlease could not verify that account. Please check the details and try again.')).toBeTruthy();
  });

  it('the voice assistant treats the account number as sensitive, the holder name as not', () => {
    expect(isSensitiveField('Bank account number', {})).toBe(true);
    expect(isSensitiveField('Account holder name', {})).toBe(false);
    expect(isSensitiveField('Pin code', {})).toBe(false);
  });
});
