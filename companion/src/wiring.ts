/**
 * Connects the pieces of one running companion (T44): the app address and device key, the
 * manifest this computer offers, the task loop and restart recovery. main.ts passes the real
 * journal-backed executor and clock; tests pass fakes and a fetch that goes into the Worker,
 * so the same wiring is exercised against the real routes. Node access only through inputs.
 */
import { deviceApi } from './api';
import type { CompanionConfig } from './config';
import type { CredentialStore } from './credentials';
import { runOneTask, type StepExecutor } from './loop';
import { buildManifest } from './manifest';
import { sendHeartbeat, type FetchLike } from './pairing';
import { recoverPending, type RecoverySource } from './recovery';
import type { ServiceDeps, ServiceEvent } from './service';

export interface WiringInput {
  config: CompanionConfig;
  store: CredentialStore;
  fetch: FetchLike;
  executor: StepExecutor;
  recoverySource: RecoverySource;
  isStopped(): boolean;
  isQuit(): boolean;
  now(): number;
  newId(): string;
  sleep(ms: number): Promise<void>;
  log(e: ServiceEvent): void;
}

export function manifestFor(config: CompanionConfig) {
  return buildManifest({
    workspaces: config.folders,
    webEnabled: config.webOrigins.length > 0,
    recipes: { enabled: false, reason: 'no_verified_isolation', windowsSandboxPresent: false },
  });
}

export function buildServiceDeps(i: WiringInput): ServiceDeps {
  const { config } = i;
  const manifest = manifestFor(config);
  const api = deviceApi(i.fetch, config.origin, () => i.store.read());
  return {
    heartbeat: async (localStop) => {
      await sendHeartbeat(i.fetch, config.origin, i.store, {
        manifest,
        localPolicyRevision: config.localPolicyRevision,
        localStop,
      });
    },
    recover: async () => {
      const r = await recoverPending(i.recoverySource, api);
      return { settled: r.items.length, revoked: r.revoked };
    },
    runOne: () =>
      runOneTask({
        api,
        executor: i.executor,
        profile: {
          deviceId: config.deviceId as string,
          tools: manifest.tools.map((x) => x.id),
          workspaceIds: config.folders.map((f) => f.id),
          webOrigins: config.webOrigins,
        },
        now: i.now,
        newId: i.newId,
        stopped: () => i.isQuit() || i.isStopped(),
        wait: i.sleep,
      }),
    isStopped: i.isStopped,
    isQuit: i.isQuit,
    sleep: i.sleep,
    now: i.now,
    log: i.log,
  };
}
