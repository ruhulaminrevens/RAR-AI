import { describe, expect, it } from 'vitest';
import { installKeyboardInset, keyboardInset, KEYBOARD_MIN_PX } from '../../web/src/lib/keyboardInset';

/** T126 — on-screen keyboard inset (pure computation and the DOM wiring with a fake window). */

describe('keyboardInset', () => {
  it('is the covered part of the layout viewport, and 0 when the layout itself shrank', () => {
    // resizes-visual (fallback path): layout 780, keyboard leaves 430 visible.
    expect(keyboardInset(780, { height: 430, offsetTop: 0 })).toBe(350);
    // Page scrolled while the keyboard is open: offsetTop counts as visible area above.
    expect(keyboardInset(780, { height: 430, offsetTop: 40 })).toBe(310);
    // resizes-content (Chrome with the viewport hint): layout and visual are the same.
    expect(keyboardInset(430, { height: 430, offsetTop: 0 })).toBe(0);
    // Address bar showing/hiding or pinch-zoom noise below the threshold is ignored.
    expect(keyboardInset(780, { height: 780 - (KEYBOARD_MIN_PX - 1), offsetTop: 0 })).toBe(0);
    expect(keyboardInset(780, { height: 900, offsetTop: 0 })).toBe(0);
    expect(keyboardInset(780, null)).toBe(0);
  });
});

function fakeWindow(innerHeight: number, vvHeight: number) {
  const vv = Object.assign(new EventTarget(), { height: vvHeight, offsetTop: 0 });
  const props = new Map<string, string>();
  const dataset: Record<string, string | undefined> = {};
  const style = { setProperty: (k: string, v: string) => void props.set(k, v) };
  const win = {
    innerHeight,
    visualViewport: vv,
    document: { documentElement: { style, dataset } },
    requestAnimationFrame: (cb: () => void) => {
      cb();
      return 1;
    },
  };
  return { win, vv, props, dataset };
}

describe('installKeyboardInset', () => {
  it('publishes --keyboard-inset and data-keyboard, and follows visual viewport changes', () => {
    const f = fakeWindow(780, 780);
    const stop = installKeyboardInset(f.win);
    expect(f.props.get('--keyboard-inset')).toBe('0px');
    expect(f.dataset.keyboard).toBeUndefined();
    f.vv.height = 430; // keyboard opens
    f.vv.dispatchEvent(new Event('resize'));
    expect(f.props.get('--keyboard-inset')).toBe('350px');
    expect(f.dataset.keyboard).toBe('open');
    f.vv.height = 780; // keyboard closes: no leftover blank space
    f.vv.dispatchEvent(new Event('resize'));
    expect(f.props.get('--keyboard-inset')).toBe('0px');
    expect(f.dataset.keyboard).toBeUndefined();
    stop();
    f.vv.height = 300;
    f.vv.dispatchEvent(new Event('resize'));
    expect(f.props.get('--keyboard-inset')).toBe('0px'); // stopped listening
  });

  it('does nothing without visualViewport', () => {
    const f = fakeWindow(780, 780);
    const stop = installKeyboardInset({ ...f.win, visualViewport: null });
    expect(f.props.size).toBe(0);
    stop();
  });
});
