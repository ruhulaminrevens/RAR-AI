/**
 * R07 install support. Chromium browsers (Chrome, Edge, Samsung Internet) fire
 * `beforeinstallprompt` once the manifest and service worker qualify; we keep
 * that event so the Help page can offer a real "Install app" button. Safari and
 * Firefox never fire it, so InstallHelp always shows manual steps as well.
 * Nothing here sends data anywhere.
 */

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type InstallState = 'installed' | 'available' | 'manual';
export type InstallPlatform = 'ios' | 'android' | 'desktop';

type Listener = (state: InstallState) => void;

let deferred: BeforeInstallPromptEvent | null = null;
let installedNow = false;
const listeners = new Set<Listener>();

export function isStandalone(win: Window = window): boolean {
  const nav = win.navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    win.matchMedia?.('(display-mode: standalone)').matches === true ||
    win.matchMedia?.('(display-mode: window-controls-overlay)').matches === true
  );
}

export function installState(win: Window = window): InstallState {
  if (installedNow || isStandalone(win)) return 'installed';
  return deferred ? 'available' : 'manual';
}

function publish() {
  const state = installState();
  for (const l of listeners) l(state);
}

export function onInstallState(listener: Listener): () => void {
  listeners.add(listener);
  listener(installState());
  return () => listeners.delete(listener);
}

/** Shows the browser's own install dialog. Resolves true only when the user accepted. */
export async function promptInstall(): Promise<boolean> {
  const event = deferred;
  if (!event) return false;
  // A prompt event can be used only once.
  deferred = null;
  await event.prompt();
  const { outcome } = await event.userChoice;
  publish();
  return outcome === 'accepted';
}

/** Best-effort platform guess, used only to order the manual steps. */
export function detectPlatform(nav: Navigator = navigator): InstallPlatform {
  const ua = nav.userAgent;
  // iPadOS reports a Mac user agent; touch points tell them apart.
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && nav.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

/** Call once at startup, before React renders: the event can fire very early. */
export function captureInstallPrompt(win: Window = window): void {
  win.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    publish();
  });
  win.addEventListener('appinstalled', () => {
    deferred = null;
    installedNow = true;
    publish();
  });
}
