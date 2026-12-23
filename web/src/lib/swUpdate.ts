/**
 * Service worker registration and update signal. Production builds only; the
 * worker caches public assets only (see web/sw-template.js).
 */
type Listener = (waiting: ServiceWorker | null) => void;

let waitingWorker: ServiceWorker | null = null;
const listeners = new Set<Listener>();

function publish(worker: ServiceWorker | null) {
  waitingWorker = worker;
  for (const l of listeners) l(worker);
}

export function onUpdateAvailable(listener: Listener): () => void {
  listeners.add(listener);
  listener(waitingWorker);
  return () => listeners.delete(listener);
}

/** Activates the waiting worker and reloads once it controls the page. */
export function applyUpdate(): void {
  if (!waitingWorker) return;
  navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), {
    once: true,
  });
  waitingWorker.postMessage({ type: 'SKIP_WAITING' });
}

/** Asks the server for a newer build now. 'found' also shows the update popup (T149). */
export async function checkForUpdate(): Promise<'found' | 'latest' | 'unavailable'> {
  if (!navigator.onLine) return 'unavailable';
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (!registration) return 'unavailable';
    await registration.update();
    if (registration.waiting) publish(registration.waiting);
    return registration.waiting || registration.installing ? 'found' : 'latest';
  } catch {
    return 'unavailable'; // no connection, or the sign-in has expired
  }
}

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(
      (registration) => {
        if (registration.waiting && navigator.serviceWorker.controller) publish(registration.waiting);
        registration.addEventListener('updatefound', () => {
          const installing = registration.installing;
          installing?.addEventListener('statechange', () => {
            if (installing.state === 'installed' && navigator.serviceWorker.controller) publish(installing);
          });
        });
      },
      () => undefined, // Registration failure only disables offline shell and install.
    );
  });
}
