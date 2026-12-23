/** Facts about the app's copy on this device (T149). Read from the browser only; nothing is sent. */
const CACHE_PREFIX = 'rar-ai-';

/** The offline shell is ready once the service worker controls the page and its cache exists. */
export async function offlineReady(): Promise<boolean> {
  try {
    if (!navigator.serviceWorker?.controller) return false;
    return (await caches.keys()).some((key) => key.startsWith(CACHE_PREFIX));
  } catch {
    return false;
  }
}

/** Bytes this site keeps on the device (an estimate by the browser), or null when it does not say. */
export async function storedBytes(): Promise<number | null> {
  try {
    return (await navigator.storage.estimate()).usage ?? null;
  } catch {
    return null;
  }
}

/** Kilobytes below 1 MB, megabytes with one decimal above it. */
export function sizeOf(bytes: number): { value: number; unit: 'KB' | 'MB' } {
  return bytes < 1_000_000
    ? { value: Math.round(bytes / 1_000), unit: 'KB' }
    : { value: Math.round(bytes / 100_000) / 10, unit: 'MB' };
}

/**
 * Removes the cached app files and their service worker, then loads everything again from the server.
 * Chats, memory and settings are on the server, and small device choices (localStorage) are kept.
 */
export async function clearAndReload(): Promise<void> {
  try {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX)).map((key) => caches.delete(key)));
    const registrations = (await navigator.serviceWorker?.getRegistrations()) ?? [];
    await Promise.all(registrations.map((registration) => registration.unregister()));
  } finally {
    window.location.reload();
  }
}
