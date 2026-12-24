// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApplyShell, BottomBar } from '@/components/apply/ApplyShell';
import { collectControls, findPressable, gateOf } from './voice-dom';

vi.mock('next/navigation', () => ({
  usePathname: () => '/apply/step-1',
  useRouter: () => ({ push() {}, replace() {} }),
  useSearchParams: () => new URLSearchParams(),
}));

// The step buttons are portalled into the pinned <header>, outside <main>. The voice assistant must still see and press
// them, while the rest of the header (logo, menu, language) stays out of her reach.
beforeEach(() => {
  HTMLElement.prototype.getBoundingClientRect = () => ({ width: 20, height: 20, top: 0, left: 0, right: 20, bottom: 20, x: 0, y: 0, toJSON() {} }) as DOMRect;
});
afterEach(cleanup);

function step(actions: React.ReactNode, body: React.ReactNode = <button>Upload photo</button>) {
  return render(
    <ApplyShell backHref="/apply/offers" backLabel="Back to offers">
      {body}
      <BottomBar>{actions}</BottomBar>
    </ApplyShell>,
  );
}
const labels = () => collectControls().map((c) => c.label);

describe('voice assistant and the apply step buttons in the header', () => {
  it.each([
    ['step 1', ['Verify PAN & continue']],
    ['step 2', ['Continue']],
    ['step 3', ['Skip for now', 'See my offers']],
    ['step 2 in Hindi', ['जारी रखें']],
  ])('%s: sees and finds the button', (_name, names) => {
    const { getByText } = step(names.map((n) => <button key={n}>{n}</button>));
    for (const n of names) {
      const btn = getByText(n);
      expect(btn.closest('header')).not.toBeNull(); // the layout this guards against
      expect(findPressable(n).el).toBe(btn);
      expect(labels().filter((l) => l === n)).toHaveLength(1);
    }
  });

  it('keeps the confirmation marker, the disabled state and the content controls', () => {
    step(<button data-voice-gate="verify-pan" disabled>Verify PAN & continue</button>);
    expect(gateOf(findPressable('Verify PAN & continue').el!)).toBe('verify-pan');
    expect(collectControls().find((c) => c.label === 'Verify PAN & continue')?.enabled).toBe(false);
    expect(findPressable('Upload photo').el).not.toBeNull();
  });

  it('reaches the back link but nothing else in the header', () => {
    step(<button>Continue</button>);
    expect(findPressable('Back to offers').el).not.toBeNull();
    expect(labels().sort()).toEqual(['Back to offers', 'Continue', 'Upload photo']);
  });

  it('an open popup still hides the step buttons', () => {
    step(<button>Continue</button>, <div role="alertdialog"><p>PAN not found</p><button>OK</button></div>);
    expect(labels()).toEqual(['OK']);
    expect(findPressable('Continue').el).toBeNull();
  });
});
