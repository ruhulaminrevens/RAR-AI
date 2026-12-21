import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  clamp,
  glideStep,
  GLIDE_TAU_MS,
  installWheelGlide,
  LINE_PX,
  NOTCH_MIN_PX,
  notchDistance,
} from '../../../web/src/lib/motion';

/** UI02 — Apple-style motion: pure easing/gating plus the wheel glide wired to a fake window. */

const wheel = (
  deltaY: number,
  extra: Partial<{ deltaX: number; deltaMode: number; ctrlKey: boolean }> = {},
) => ({
  deltaX: 0,
  deltaMode: 0,
  ctrlKey: false,
  ...extra,
  deltaY,
});

describe('notchDistance', () => {
  it('glides whole mouse-wheel notches and line deltas', () => {
    expect(notchDistance(wheel(100))).toBe(100);
    expect(notchDistance(wheel(-120))).toBe(-120);
    expect(notchDistance(wheel(3, { deltaMode: 1 }))).toBe(3 * LINE_PX);
  });

  it('leaves trackpads, zoom, horizontal and page deltas native', () => {
    expect(notchDistance(wheel(NOTCH_MIN_PX - 1))).toBeNull();
    expect(notchDistance(wheel(64.5))).toBeNull();
    expect(notchDistance(wheel(100, { ctrlKey: true }))).toBeNull();
    expect(notchDistance(wheel(100, { deltaX: 80 }))).toBeNull();
    expect(notchDistance(wheel(1, { deltaMode: 2 }))).toBeNull();
  });
});

describe('glideStep', () => {
  it('eases toward the target and snaps when within half a pixel', () => {
    const after = glideStep(0, 100, GLIDE_TAU_MS);
    expect(after).toBeCloseTo(100 * (1 - Math.exp(-1)), 5);
    expect(glideStep(99.8, 100, 16)).toBe(100);
    expect(glideStep(0, 100, -5)).toBe(0);
    let pos = 0;
    for (let i = 0; i < 30; i += 1) pos = glideStep(pos, 100, 16);
    expect(pos).toBe(100);
  });

  it('clamps', () => {
    expect(clamp(-4, 0, 10)).toBe(0);
    expect(clamp(14, 0, 10)).toBe(10);
  });
});

type Handler = (event: Record<string, unknown>) => void;

describe('installWheelGlide (fake window)', () => {
  const saved: Record<string, unknown> = {};
  let handlers: Record<string, Handler[]>;
  let frames: ((now: number) => void)[];
  let now: number;
  let reduce: boolean;
  let dialogOpen: boolean;
  const win = { scrollY: 0, innerHeight: 800 } as Record<string, unknown> & { scrollY: number };

  beforeEach(() => {
    handlers = {};
    frames = [];
    now = 0;
    reduce = false;
    dialogOpen = false;
    win.scrollY = 0;
    for (const key of ['window', 'document', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'])
      saved[key] = (globalThis as Record<string, unknown>)[key];
    Object.assign(win, {
      matchMedia: () => ({ matches: reduce }),
      addEventListener: (type: string, fn: Handler) => (handlers[type] ??= []).push(fn),
      removeEventListener: (type: string, fn: Handler) => {
        handlers[type] = (handlers[type] ?? []).filter((h) => h !== fn);
      },
      scrollTo: ({ top }: { top: number }) => {
        win.scrollY = top;
      },
    });
    const g = globalThis as Record<string, unknown>;
    g.window = win;
    g.document = {
      documentElement: { scrollHeight: 3000 },
      hidden: false,
      querySelector: () => (dialogOpen ? {} : null),
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    g.requestAnimationFrame = (fn: (t: number) => void) => frames.push(fn);
    g.cancelAnimationFrame = () => {
      frames = [];
    };
    g.performance = { now: () => now };
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(saved)) (globalThis as Record<string, unknown>)[key] = value;
  });

  const fire = (type: string, event: Record<string, unknown>) => {
    for (const h of handlers[type] ?? []) h(event);
  };
  const runFrames = (count: number) => {
    for (let i = 0; i < count && frames.length; i += 1) {
      now += 16;
      const next = frames.shift();
      next?.(now);
    }
  };
  const notch = (deltaY: number) => {
    const event = { ...wheel(deltaY), defaultPrevented: false, target: null, prevented: false };
    Object.assign(event, {
      preventDefault: () => {
        event.prevented = true;
      },
    });
    fire('wheel', event);
    return event;
  };

  it('turns a notch into an eased glide that lands exactly on the target', () => {
    const uninstall = installWheelGlide();
    const event = notch(100);
    expect(event.prevented).toBe(true);
    runFrames(1);
    expect(win.scrollY).toBeGreaterThan(0);
    expect(win.scrollY).toBeLessThan(100);
    runFrames(60);
    expect(win.scrollY).toBe(100);
    uninstall();
    expect(handlers.wheel).toHaveLength(0);
  });

  it('adds notches to the running target and stops at the page end', () => {
    installWheelGlide();
    win.scrollY = 2150;
    notch(100);
    notch(100);
    runFrames(80);
    expect(win.scrollY).toBe(2200); // 3000 − 800
    const atEnd = notch(100);
    expect(atEnd.prevented).toBe(false);
  });

  it('gives way when anything else scrolls the page', () => {
    installWheelGlide();
    notch(300);
    runFrames(2);
    win.scrollY = 2200; // chat follow / "latest" jumped to the end
    runFrames(5);
    expect(win.scrollY).toBe(2200);
    expect(frames).toHaveLength(0);
  });

  it('stays native under reduced motion and with a dialog open', () => {
    installWheelGlide();
    reduce = true;
    expect(notch(100).prevented).toBe(false);
    reduce = false;
    dialogOpen = true;
    expect(notch(100).prevented).toBe(false);
  });

  it('stops on a key, pointer or touch press', () => {
    installWheelGlide();
    notch(300);
    runFrames(2);
    const at = win.scrollY;
    fire('keydown', {});
    runFrames(5);
    expect(win.scrollY).toBe(at);
  });
});
