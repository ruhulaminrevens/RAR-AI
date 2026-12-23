/**
 * Children (T152, ADR17): the bots inside the owner's own sites. A child asks RAR-AI only what its own
 * rules cannot answer; RAR-AI answers from the knowledge notes the owner shared with the bots.
 */
export const CHILDREN = [
  { id: 'finance', name: 'NABIAD Finance Suite' },
  { id: 'nabiad-staff', name: 'nabiad.com staff' },
  { id: 'smartdocs', name: 'SmartDocs' },
] as const;
export type ChildId = (typeof CHILDREN)[number]['id'];

export function isChildId(value: unknown): value is ChildId {
  return CHILDREN.some((c) => c.id === value);
}

/** GET /api/v1/admin/children. */
export interface ChildDto {
  id: ChildId;
  name: string;
  /** The operator has configured this child's own service token. */
  connected: boolean;
  enabled: boolean;
  daily_limit: number;
  used_today: number;
  revision: number;
}
export interface ChildListDto {
  children: ChildDto[];
  /** Notes the owner shared with the bots. */
  shared_notes: number;
}

/** POST /api/v1/children/ask. */
export interface ChildAskRequest {
  question: string;
  lang: 'bn' | 'en';
}
export interface ChildAskResult {
  /** null: no shared note matches, so no AI was asked. */
  answer: string | null;
  /** Titles of the notes sent with the question. */
  notes: string[];
  model: string | null;
}
