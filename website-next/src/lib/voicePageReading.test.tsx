// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { collectControls, collectMessages, findPressable, labelOf, pageHeading, pageText, requiredHint, stepMarker } from './voice-dom';

// What Ruby can read and press outside the plain form fields: the account menu, translated hints, page text.
beforeEach(() => {
  // jsdom has no layout: everything counts as visible.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ width: 10, height: 10, top: 0, bottom: 10, left: 0, right: 10, x: 0, y: 0, toJSON: () => ({}) });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const buttons = () => collectControls().filter((c) => c.kind === 'button' || c.kind === 'link').map((c) => c.label);

describe('the account menu, outside the page content', () => {
  it('Log out in the side rail can be seen and pressed; the rest of the rail stays out', () => {
    render(<><aside><button>Close menu</button><nav><a href="/account">My applications</a><button data-voice-menu-control="">Log out</button></nav></aside><main><button>Apply now</button></main></>);
    expect(buttons()).toEqual(['Log out', 'Apply now']);
    expect(findPressable('Log out').el?.textContent).toBe('Log out');
  });

  it('works the same on account pages, whose content column is not a <main>', () => {
    render(<><aside><button>Close menu</button><nav><button data-voice-menu-control="">Log out</button></nav></aside><a href="/account" data-voice-page-control="">Your applications</a><div data-voice-main=""><button>Refresh status</button></div></>);
    expect(buttons()).toEqual(['Your applications', 'Log out', 'Refresh status']);
  });

  it('an opened phone menu offers its links', () => {
    render(<><main><p>x</p></main><nav data-voice-menu-control=""><a href="/account/profile">Profile</a><button>Log out</button></nav></>);
    expect(buttons()).toEqual(['Profile', 'Log out']);
  });

  it('a pop-up still hides all of it', () => {
    render(<><nav><button data-voice-menu-control="">Log out</button></nav><main /><div role="dialog"><button>Cancel</button></div></>);
    expect(buttons()).toEqual(['Cancel']);
  });
});

describe('any page language', () => {
  it('reads the whole "required to continue" hint on a Hindi page', () => {
    render(<main><p data-voice-required-hint=""><span className="text-danger">जारी रखने के लिए आवश्यक:</span> ईमेल, शहर।</p></main>);
    expect(requiredHint()).toContain('ईमेल, शहर');
    expect(collectMessages()).toEqual([requiredHint()]);
  });

  it('knows the step from the address, not from the wording', () => {
    expect(stepMarker('/apply/step-2')).toBe('Step 2 of 3');
    expect(stepMarker('/apply/offers')).toBeNull();
  });
});

describe('names and kinds', () => {
  it('a Telugu label is found without its invisible joining character', () => {
    render(<main><button>{'టికెట్\u200cను సమర్పించండి'}</button></main>);
    expect(findPressable('టికెట్ను సమర్పించండి').el).toBeTruthy();
  });

  it('a slider is named by its wrapper when the thumb has no name', () => {
    render(<main><span data-orientation="horizontal" aria-label="Loan amount"><span role="slider" tabIndex={0} aria-valuenow={1} /></span></main>);
    expect(labelOf(document.querySelector('[role="slider"]')!)).toBe('Loan amount');
  });

  it('a native radio is a choice, never a text field', () => {
    render(<main><label><input type="radio" name="r" data-voice-sensitive="delete-account" />Other</label></main>);
    expect(collectControls()).toEqual([expect.objectContaining({ kind: 'chip', label: 'Other', selected: false, sensitive: true })]);
  });
});

describe('pageText', () => {
  it('gives the text of the page without its controls, menu or header', () => {
    render(<><header>Site</header><main><h1>Status</h1><p>Under <b>review</b></p><button>Refresh</button><nav>Menu</nav></main></>);
    expect(pageText()).toBe('Status · Under review');
  });

  it('leaves out steps not reached yet, and falls back to the page title pill as heading', () => {
    render(<><span data-voice-heading="">Application status</span><main><p>Applied</p><p data-voice-skip="">Your loan has been approved</p></main></>);
    expect(pageText()).toBe('Applied');
    expect(pageHeading()).toBe('Application status');
  });

  it('is cut to the asked length', () => {
    render(<main><p>{'word '.repeat(200)}</p></main>);
    expect(pageText(50)!.length).toBe(50);
  });
});
