/**
 * The companion's long-running service loop (T44; docs/04_TRD.md "T44 implementation").
 * Order is fixed and every effect is injected, so it is tested without Windows or a network:
 *
 *   heartbeat -> settle the journal's unacknowledged steps (T39) -> repeat: heartbeat every
 *   15 s, and when the local emergency stop is off and the app accepted this computer's
 *   offer, run one task attempt (T38) -> idle wait.
 *
 * The local emergency stop is read from disk before every claim and sent in every
 * heartbeat; it never depends on the app. A removed computer (DEVICE_REVOKED) deletes its
 * key (done by the heartbeat) and ends the service. A changed offer waits for the owner's
 * review in the app and runs nothing meanwhile. No Node import.
 */
import type { LoopOutcome } from './loop';
import { DeviceRevoked, PairingError } from './pairing';

export interface ServiceDeps {
  heartbeat(localStop: boolean): Promise<void>;
  recover(): Promise<{ settled: number; revoked: boolean }>;
  runOne(): Promise<LoopOutcome>;
  isStopped(): boolean;
  isQuit(): boolean;
  sleep(ms: number): Promise<void>;
  now(): number;
  log(event: ServiceEvent): void;
}

export type ServiceEvent =
  | { kind: 'recovered'; settled: number }
  | { kind: 'offline' }
  | { kind: 'review' }
  | { kind: 'stopped' }
  | { kind: 'task'; taskId: string; outcome: string }
  | { kind: 'revoked' }
  | { kind: 'end' };

export const SERVICE_TIMING = {
  heartbeatEveryMs: 15_000,
  idleWaitMs: 5_000,
  retryWaitMs: 5_000,
  stoppedWaitMs: 1_000,
} as const;

/** 0 normal end, 3 the computer was removed in the app. */
export async function runService(deps: ServiceDeps, opts: { once: boolean }): Promise<number> {
  let accepted = false; // the last heartbeat was accepted (not offline, not under review)
  let lastBeat = Number.NEGATIVE_INFINITY;
  let recovered = false;

  const beat = async (): Promise<'ok' | 'revoked'> => {
    try {
      await deps.heartbeat(deps.isStopped());
      lastBeat = deps.now();
      accepted = true;
      return 'ok';
    } catch (err) {
      lastBeat = deps.now();
      accepted = false;
      if (err instanceof DeviceRevoked) return 'revoked';
      if (err instanceof PairingError && err.reason === 'manifest_changed') deps.log({ kind: 'review' });
      else deps.log({ kind: 'offline' });
      return 'ok';
    }
  };

  try {
    while (!deps.isQuit()) {
      if (deps.now() - lastBeat >= SERVICE_TIMING.heartbeatEveryMs && (await beat()) === 'revoked') {
        deps.log({ kind: 'revoked' });
        return 3;
      }
      if (accepted && !recovered) {
        const r = await deps.recover();
        if (r.revoked) {
          deps.log({ kind: 'revoked' });
          return 3;
        }
        recovered = true;
        if (r.settled > 0) deps.log({ kind: 'recovered', settled: r.settled });
      }
      if (!accepted) {
        if (opts.once) return 0;
        await deps.sleep(SERVICE_TIMING.retryWaitMs);
        continue;
      }
      if (deps.isStopped()) {
        deps.log({ kind: 'stopped' });
        if (opts.once) return 0;
        await deps.sleep(SERVICE_TIMING.stoppedWaitMs);
        continue;
      }
      // A task can run for minutes: the heartbeat keeps going meanwhile, so the app does not
      // show this computer as offline while it works.
      const running = deps.runOne();
      let finished = false;
      const settled = running.then(
        () => undefined,
        () => undefined,
      );
      void settled.then(() => {
        finished = true;
      });
      let revokedDuring = false;
      while (!finished) {
        await Promise.race([settled, deps.sleep(SERVICE_TIMING.heartbeatEveryMs)]);
        if (!finished && (await beat()) === 'revoked') revokedDuring = true;
      }
      const outcome = await running;
      if (revokedDuring) {
        deps.log({ kind: 'revoked' });
        return 3;
      }
      if (outcome.taskId) deps.log({ kind: 'task', taskId: outcome.taskId, outcome: outcome.outcome });
      if (outcome.outcome === 'error' && outcome.code === 'DEVICE_REVOKED') {
        deps.log({ kind: 'revoked' });
        return 3;
      }
      if (opts.once) return 0;
      await deps.sleep(
        outcome.outcome === 'idle'
          ? SERVICE_TIMING.idleWaitMs
          : outcome.outcome === 'error'
            ? SERVICE_TIMING.retryWaitMs
            : 0,
      );
    }
    return 0;
  } finally {
    deps.log({ kind: 'end' });
  }
}
