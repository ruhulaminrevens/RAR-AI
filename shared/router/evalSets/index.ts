/** The versioned evaluation sets (T105). A result is reproducible from (version, SHA-256). */
import { sha256Hex } from '../../crypto';
import { canonicalJson } from '../../validation/devices';
import type { EvalSet, TaskClass } from '../evals';
import { BANGLA_GENERAL_V1 } from './bangla_general.v1';
import { TECHNICAL_V1 } from './technical.v1';

export const EVAL_SETS: Readonly<Record<string, EvalSet>> = Object.freeze({
  [BANGLA_GENERAL_V1.version]: BANGLA_GENERAL_V1,
  [TECHNICAL_V1.version]: TECHNICAL_V1,
});

export const CURRENT_SET: Readonly<Record<TaskClass, string>> = Object.freeze({
  bangla_general: BANGLA_GENERAL_V1.version,
  technical: TECHNICAL_V1.version,
});

/** SHA-256 of the canonical JSON of the whole set: prompts, checks and order. */
export function evalSetSha256(set: EvalSet): Promise<string> {
  return sha256Hex(canonicalJson(set));
}
