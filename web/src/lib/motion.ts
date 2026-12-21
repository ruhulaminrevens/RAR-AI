import { useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * UI02 — Apple-style motion (owner request 2026-12-21, docs/03_UI_Spec.md "UI02").
 * - Screen change: the main landmark fades in and settles from 98.5 % scale (top-anchored, so it
 *   never adds scrollable height or fires a scroll) with motion.emphasized.
 * - Mouse-wheel glide: one wheel notch on the page scroller becomes an eased glide.
 *   Trackpads, touch, keyboard, inner scrollers, zoom and open dialogs keep native scrolling.
 * Both are off under prefers-reduced-motion. Nothing here moves layout or changes scroll targets
 * chosen by the chat (T127): any scroll the glide did not make cancels the glide at once.
 */

/** Same curve as --motion-ease in tokens.css (spec token motion.ease). */
export const MOTION_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** Same duration as --motion-emphasized in tokens.css (spec token motion.emphasized). */
export const MOTION_EMPHASIZED_MS = 280;
/** Screen-change start scale. A shrink anchored at the top never grows the page's scroll area. */
export const SCREEN_START_SCALE = 0.985;

/** Time constant of the wheel glide: about 95 % of a notch is covered in 3 × TAU. */
export const GLIDE_TAU_MS = 90;
/** Smallest pixel wheel delta treated as a mouse notch (trackpads send many small deltas). */
export const NOTCH_MIN_PX = 50;
/** Pixels per line when a browser reports wheel deltas in lines (Firefox). */
export const LINE_PX = 40;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  );
}

export interface WheelLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  metaKey?: boolean;
}

/**
 * Pixel distance for a vertical mouse-wheel notch, or null when the event should keep native
 * scrolling (trackpad-like small or fractional deltas, horizontal, pinch-zoom, page mode).
 */
export function notchDistance(event: WheelLike): number | null {
  if (event.ctrlKey || event.metaKey) return null;
  if (Math.abs(event.deltaX) > Math.abs(event.deltaY) / 2) return null;
  if (event.deltaMode === 1) return event.deltaY * LINE_PX;
  if (event.deltaMode !== 0) return null;
  if (Math.abs(event.deltaY) < NOTCH_MIN_PX || !Number.isInteger(event.deltaY)) return null;
  return event.deltaY;
}

/** Position after `dt` ms of exponential easing from `from` toward `to`. */
export function glideStep(from: number, to: number, dt: number, tau = GLIDE_TAU_MS): number {
  const next = from + (to - from) * (1 - Math.exp(-Math.max(0, dt) / tau));
  return Math.abs(to - next) < 0.5 ? to : next;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** True when `node` or an ancestor below <body> scrolls vertically on its own. */
function insideOwnScroller(node: EventTarget | null): boolean {
  if (typeof Element === 'undefined') return false;
  let el = node instanceof Element ? node : null;
  while (el && el !== document.body && el !== document.documentElement) {
    const style = window.getComputedStyle(el);
    if (/(auto|scroll|overlay)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1) return true;
    if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
    el = el.parentElement;
  }
  return false;
}

/**
 * Installs the page wheel glide. Returns the uninstall function. Safe to call once per app.
 */
export function installWheelGlide(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  let target = 0;
  let position = 0;
  let frame = 0;
  let last = 0;

  const stop = () => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
  };

  const tick = (now: number) => {
    // Someone else (chat follow, "latest", keyboard, scrollbar drag) moved the page: give way.
    if (Math.abs(window.scrollY - Math.round(position)) > 3) {
      stop();
      return;
    }
    position = glideStep(position, target, now - last);
    last = now;
    window.scrollTo({ top: position, behavior: 'instant' as ScrollBehavior });
    frame = position === target ? 0 : requestAnimationFrame(tick);
  };

  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented || prefersReducedMotion()) return;
    const distance = notchDistance(event);
    if (distance === null) return;
    if (document.querySelector('dialog[open]') || insideOwnScroller(event.target)) return;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    if (max <= 0) return;
    const from = frame ? target : window.scrollY;
    const next = clamp(from + distance, 0, max);
    if (next === from && !frame) return;
    event.preventDefault();
    target = next;
    if (!frame) {
      position = window.scrollY;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    }
  };

  const onVisibility = () => {
    if (document.hidden) stop();
  };

  window.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('keydown', stop, true);
  window.addEventListener('pointerdown', stop, true);
  window.addEventListener('touchstart', stop, { capture: true, passive: true });
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    stop();
    window.removeEventListener('wheel', onWheel);
    window.removeEventListener('keydown', stop, true);
    window.removeEventListener('pointerdown', stop, true);
    window.removeEventListener('touchstart', stop, true);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

/**
 * Plays the screen-change animation on `ref` when `screenKey` changes. A replace navigation
 * (for example /chat → /chat/:id after the first send) is the same screen and never animates,
 * and neither does the first render.
 */
export function useScreenTransition(ref: RefObject<HTMLElement | null>, screenKey: string, replace: boolean) {
  const previous = useRef(screenKey);
  useLayoutEffect(() => {
    if (previous.current === screenKey) return;
    previous.current = screenKey;
    const el = ref.current;
    if (!el || replace || prefersReducedMotion() || typeof el.animate !== 'function') return;
    el.animate(
      [
        { opacity: 0, transform: `scale(${SCREEN_START_SCALE})`, transformOrigin: '50% 0' },
        { opacity: 1, transform: 'none', transformOrigin: '50% 0' },
      ],
      { duration: MOTION_EMPHASIZED_MS, easing: MOTION_EASE },
    );
  }, [ref, screenKey, replace]);
}
