/** Owner-controlled memory (docs/04_TRD.md ADR09 Memory, R31). */
export interface MemoryNoteDto {
  id: string;
  text: string;
  created_at: number;
  updated_at: number;
  revision: number;
}

export interface MemoryProfileDto {
  text: string;
  updated_at: number;
  revision: number;
}

export interface MemoryListDto {
  profile: MemoryProfileDto | null;
  /** Newest first. */
  notes: MemoryNoteDto[];
  enabled: boolean;
  usage: {
    chars: number;
    count: number;
    limits: { notes: number; note_chars: number; profile_chars: number; total_chars: number };
  };
}

/** PUT /api/v1/memories/profile result: null after the profile is cleared. */
export interface MemoryProfileResult {
  profile: MemoryProfileDto | null;
}
