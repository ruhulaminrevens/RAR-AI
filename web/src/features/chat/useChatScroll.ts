import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isNearBottom, parseMemory, restoreTarget, type ScrollMemory } from './chatScroll';

/**
 * T127 — smart chat scrolling on the page (window) scroller, owner-approved 2026-11-11.
 * - Opening a chat: back to where the person left it if they were reading older messages and
 *   nothing new arrived; otherwise the latest message.
 * - Sending (a new turn appears): always go to the latest, so the waiting line and the answer
 *   are not hidden behind the docked composer.
 * - Streaming text and keyboard/viewport resizes: follow only while the person is at the latest;
 *   once they scroll up to read, nothing moves until they come back or press "latest".
 * Positions are kept per conversation in memory and in sessionStorage (this tab only; failures
 * are ignored, so it works with storage blocked).
 */

const STORAGE_KEY = 'rar-ai:chat-scroll:v1';
const memory = new Map<string, ScrollMemory>();

function readStored(id: string): ScrollMemory | null {
  const inMemory = memory.get(id);
  if (inMemory) return inMemory;
  try {
    const all = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    return parseMemory(all[id]);
  } catch {
    return null;
  }
}

function writeStored(id: string, value: ScrollMemory) {
  memory.set(id, value);
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    // Re-insert this chat last and keep the 50 most recent chats only.
    const entries = Object.entries(stored).filter(([k]) => k !== id);
    entries.push([id, value]);
    const all = Object.fromEntries(entries.slice(-50));
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Storage blocked or full: the in-memory copy still works for this page load.
  }
}

const measure = () => isNearBottom(window.scrollY, window.innerHeight, document.documentElement.scrollHeight);

function toBottom() {
  window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'auto' });
}

export interface ChatScrollInput {
  /** Conversation ID, or null on a new chat. */
  id: string | null;
  /** Turns are loaded and rendered for this id. */
  ready: boolean;
  turnCount: number;
  /** Length of the last turn's answer text (grows while streaming). */
  lastOutputLength: number;
}

export function useChatScroll({ id, ready, turnCount, lastOutputLength }: ChatScrollInput) {
  const atBottomRef = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  const restoredFor = useRef<string | null>(null);
  // A saved position can be deeper than the page is right after rendering (the drawer closing,
  // fonts): keep re-applying it for a short while as the page grows, until it is reached.
  const pendingRestore = useRef<{ y: number; until: number } | null>(null);
  const prevCount = useRef(0);
  const countRef = useRef(turnCount);
  countRef.current = turnCount;
  const readyRef = useRef(ready);
  readyRef.current = ready;

  const sync = useCallback(() => {
    const now = measure();
    atBottomRef.current = now;
    setAtBottom(now);
    return now;
  }, []);

  // Remember the position while scrolling, and update the "latest" button.
  useEffect(() => {
    if (!id) return undefined;
    let queued = false;
    let live = true;
    const onScroll = () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        if (!live) return; // left this chat: a clamp while the page changes is not a position
        const now = sync();
        if (restoredFor.current === id && readyRef.current)
          writeStored(id, { y: window.scrollY, turns: countRef.current, atBottom: now });
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      live = false;
      window.removeEventListener('scroll', onScroll);
    };
  }, [id, sync]);

  // Opening (or re-opening) a chat: restore or go to the latest, once per id after it rendered.
  useLayoutEffect(() => {
    if (!id || !ready || restoredFor.current === id) return;
    const target = restoreTarget(readStored(id), turnCount);
    if (target === 'bottom') toBottom();
    else {
      window.scrollTo({ top: target, behavior: 'auto' });
      if (Math.abs(window.scrollY - target) > 2)
        pendingRestore.current = { y: target, until: Date.now() + 1500 };
    }
    restoredFor.current = id;
    prevCount.current = turnCount;
    sync();
  }, [id, ready, turnCount, sync]);

  // A new turn (the person sent or retried): always show the latest.
  useLayoutEffect(() => {
    if (!ready || restoredFor.current !== id) {
      prevCount.current = turnCount;
      return;
    }
    if (turnCount > prevCount.current) {
      toBottom();
      atBottomRef.current = true;
      setAtBottom(true);
    }
    prevCount.current = turnCount;
  }, [id, ready, turnCount]);

  // Streaming text: follow only while at the latest.
  useLayoutEffect(() => {
    if (ready && atBottomRef.current) toBottom();
  }, [ready, lastOutputLength]);

  // Keyboard open/close, rotation, and content that grows after rendering (web fonts, Markdown,
  // attachment lists): keep the latest in view if that is where the person was. A later layout
  // shift fires no scroll event, so without this the newest lines could end up under the composer.
  useEffect(() => {
    const onResize = () => {
      const pending = pendingRestore.current;
      if (pending) {
        if (Date.now() > pending.until) pendingRestore.current = null;
        else {
          window.scrollTo({ top: pending.y, behavior: 'auto' });
          if (Math.abs(window.scrollY - pending.y) <= 2) pendingRestore.current = null;
          return;
        }
      }
      if (atBottomRef.current) toBottom();
    };
    window.addEventListener('resize', onResize);
    window.visualViewport?.addEventListener('resize', onResize);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(onResize) : null;
    observer?.observe(document.body);
    return () => {
      window.removeEventListener('resize', onResize);
      window.visualViewport?.removeEventListener('resize', onResize);
      observer?.disconnect();
    };
  }, []);

  // Leaving for another chat or a new chat: re-arm the restore for the next id.
  useEffect(() => {
    if (restoredFor.current && restoredFor.current !== id) restoredFor.current = null;
    if (!id) {
      atBottomRef.current = true;
      setAtBottom(true);
    }
  }, [id]);

  const scrollToLatest = useCallback(() => {
    pendingRestore.current = null;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: reduce ? 'auto' : 'smooth' });
    atBottomRef.current = true;
    setAtBottom(true);
  }, []);

  return { atBottom, scrollToLatest };
}
