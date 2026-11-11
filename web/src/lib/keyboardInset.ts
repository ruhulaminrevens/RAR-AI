/**
 * T126 — keeps the docked composer above the on-screen keyboard.
 *
 * Root cause (Android Chrome 108+ and the installed PWA): by default the keyboard resizes only the
 * *visual* viewport. The layout viewport, `100dvh` and `position: sticky; bottom: 0` keep the full
 * screen height, so the composer's bottom row (model chip, Send) sits behind the keyboard and the
 * page jumps when it closes. index.html now asks for `interactive-widget=resizes-content`, which
 * makes Chrome shrink the layout viewport instead. Browsers that ignore that hint (and Chrome
 * versions before 108) still resize only the visual viewport; for them this module measures the
 * part of the layout viewport the keyboard covers and exposes it as `--keyboard-inset` on <html>,
 * which the composer uses as its sticky `bottom`. With resizes-content the measured inset is 0,
 * so the two paths never add up. No Node or React import; DOM only through the given window.
 */

/** Below this, a change is the browser's address bar, not a keyboard. */
export const KEYBOARD_MIN_PX = 80;

export interface ViewportLike {
  height: number;
  offsetTop: number;
}

/** Pixels of the layout viewport hidden below the visual viewport (0 when nothing is covered). */
export function keyboardInset(layoutHeight: number, visual: ViewportLike | null): number {
  if (!visual) return 0;
  const covered = Math.round(layoutHeight - (visual.height + visual.offsetTop));
  return covered >= KEYBOARD_MIN_PX ? covered : 0;
}

interface WindowLike {
  innerHeight: number;
  visualViewport: (ViewportLike & EventTarget) | null;
  document: {
    documentElement: {
      style: { setProperty(name: string, value: string): void };
      dataset: Record<string, string | undefined>;
    };
  };
  requestAnimationFrame: (cb: () => void) => number;
}

/** Starts tracking; returns a function that stops it. Safe to call when visualViewport is missing. */
export function installKeyboardInset(win: WindowLike): () => void {
  const vv = win.visualViewport;
  const root = win.document.documentElement;
  if (!vv) return () => undefined;
  let queued = false;
  let last = -1;
  const apply = () => {
    queued = false;
    const inset = keyboardInset(win.innerHeight, vv);
    if (inset === last) return;
    last = inset;
    root.style.setProperty('--keyboard-inset', `${inset}px`);
    if (inset > 0) root.dataset.keyboard = 'open';
    else delete root.dataset.keyboard;
  };
  const schedule = () => {
    if (queued) return;
    queued = true;
    win.requestAnimationFrame(apply);
  };
  vv.addEventListener('resize', schedule);
  vv.addEventListener('scroll', schedule);
  apply();
  return () => {
    vv.removeEventListener('resize', schedule);
    vv.removeEventListener('scroll', schedule);
  };
}
