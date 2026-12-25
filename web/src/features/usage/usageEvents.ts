/** T160: window event that asks the usage ring to read GET /api/v1/usage again (after an answer). */
export const USAGE_CHANGED = 'rar:usage-changed';

export function notifyUsageChanged(): void {
  window.dispatchEvent(new Event(USAGE_CHANGED));
}
