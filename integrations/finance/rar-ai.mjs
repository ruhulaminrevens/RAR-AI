// Supply a dedicated slot. Re-render it on sign-out, role changes and preview transitions.
export function renderRarAi(slot, { role, preview } = {}) {
  slot.replaceChildren();
  if (role !== 'admin' || preview !== false) return;
  const link = slot.ownerDocument.createElement('a');
  link.href = 'https://rar-ai.sunmark.workers.dev/chat#finance';
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.textContent = 'RAR-AI ↗';
  slot.append(link);
}
