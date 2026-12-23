export { AUTO_MODEL, autoOrder, isHardQuestion } from '../../../../shared/autoModel';

/** "Z.ai: GLM 5.3 (free)" -> "GLM 5.3"; "openai/gpt-oss-120b" -> "GPT OSS 120B". */
export function shortModelName(m: { id: string; label: string }): string {
  if (m.label !== m.id) return m.label.replace(/\s*\(free\)$/i, '').replace(/^[^:]{1,30}:\s+/, '');
  return (m.id.split('/').pop() ?? m.id)
    .replace(/:free$/, '')
    .split('-')
    .map((p) =>
      /^(?:gpt|oss|glm)$|^\d+b$/.test(p) ? p.toUpperCase() : p.charAt(0).toUpperCase() + p.slice(1),
    )
    .join(' ');
}
