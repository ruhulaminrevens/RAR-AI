/**
 * Children (T152, ADR17; T163, ADR18): the bots inside the owner's own sites. A child asks RAR-AI only what
 * its own rules cannot answer. Without the paid child model RAR-AI answers from the knowledge notes the owner
 * shared with the bots; with it (ADR18), also from the facts the child read from its own system for that
 * person's role and from the last few lines of the conversation.
 */
export const CHILDREN = [
  { id: 'finance', name: 'NABIAD Finance Suite' },
  { id: 'nabiad-staff', name: 'nabiad.com staff' },
  { id: 'smartdocs', name: 'SmartDocs' },
  { id: 'nabiad-shop', name: 'nabiad.com shop (customers)' },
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

/**
 * Children whose people are the public (shop customers): prices and amounts in a question are not private
 * there, and the child never sends anything but what the shop shows to everyone.
 */
export const PUBLIC_CHILDREN: readonly ChildId[] = ['nabiad-shop'];

/** Who is asking inside the child's system; the child decides it from its own sign-in. */
export const CHILD_ROLES = ['customer', 'staff', 'admin'] as const;
export type ChildRole = (typeof CHILD_ROLES)[number];

/** One line of the conversation so far, oldest first. */
export interface ChildTurn {
  who: 'user' | 'bot';
  text: string;
}

/** Something true the child read from its own system for this person, e.g. one product. */
export interface ChildFact {
  /** The child's own id for it (a product id), so that the answer can point at it. */
  id?: number;
  text: string;
}

/** POST /api/v1/children/ask. */
export interface ChildAskRequest {
  question: string;
  lang: 'bn' | 'en';
  role?: ChildRole;
  turns?: ChildTurn[];
  facts?: ChildFact[];
}
export interface ChildAskResult {
  /** null: no AI was asked (no shared note matches, or the paid child model is not set up for this child). */
  answer: string | null;
  /** Titles of the notes sent with the question. */
  notes: string[];
  model: string | null;
  /** ADR18: ids of facts the answer recommends, in its order; only ids the child sent. */
  picks?: number[];
}
