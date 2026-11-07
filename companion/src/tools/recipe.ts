/**
 * project.run_recipe gate (T37; docs/04_TRD.md ADR06 "Recipe execution is trusted-code-only,
 * not sandboxed merely by Node or cwd", G7). A recipe could run only inside a verified
 * isolation runner (no host secret mounts, no network, fixed resource limits, owner-registered
 * executable and arguments). No such runner is verified: the T28 probe found no Windows
 * Sandbox on the owner's PC, and Windows Sandbox existing would still not be isolation
 * evidence for this app. So the capability is disabled: the companion never offers the tool
 * in its manifest (the server therefore can never plan, approve or permit it), and the
 * runner refuses with CAPABILITY_UNAVAILABLE. There is no shell and no model-generated code
 * path at all; enabling recipes is a separate, owner-approved task with isolation evidence.
 */

export const CAPABILITY_UNAVAILABLE = 'CAPABILITY_UNAVAILABLE' as const;

export class CapabilityUnavailable extends Error {
  readonly code = CAPABILITY_UNAVAILABLE;
  readonly reason: 'no_verified_isolation';
  constructor(reason: 'no_verified_isolation') {
    super('Recipes are disabled on this computer: no verified isolation runner.');
    this.name = 'CapabilityUnavailable';
    this.reason = reason;
  }
}

export interface RecipeCapability {
  enabled: false;
  reason: 'no_verified_isolation';
  /** What the probe saw, for the owner's information only; it never enables anything. */
  windowsSandboxPresent: boolean;
}

/** The only answer in v1, whatever the computer has installed. */
export function recipeCapability(probe: { windowsSandboxPresent: boolean }): RecipeCapability {
  return {
    enabled: false,
    reason: 'no_verified_isolation',
    windowsSandboxPresent: probe.windowsSandboxPresent,
  };
}

/** Always refuses. Takes no command, path or argument string by design. */
export function runRecipe(workspaceId: string, recipeId: string): never {
  void workspaceId;
  void recipeId;
  throw new CapabilityUnavailable('no_verified_isolation');
}
