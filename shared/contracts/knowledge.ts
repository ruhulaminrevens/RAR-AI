/** Knowledge notes: titled notes about the person's projects, websites and work rules (T151). */
export interface KnowledgeNoteDto {
  id: string;
  title: string;
  body: string;
  updated_at: number;
  /** T152: the owner's site bots may answer from this note. Always false for a member. */
  shared: boolean;
}

export interface KnowledgeListDto {
  /** By title. */
  notes: KnowledgeNoteDto[];
  usage: { chars: number; limits: { notes: number; body_chars: number; total_chars: number } };
}

/** POST /api/v1/knowledge: notes saved; a note with an existing title replaced that note. */
export interface KnowledgeSaveResult {
  saved: number;
}
