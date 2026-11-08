import { describe, expect, it } from 'vitest';
import type { LoopOutcome } from '../../companion/src/loop';
import { DeviceRevoked, PairingError } from '../../companion/src/pairing';
import { runService, SERVICE_TIMING, type ServiceDeps, type ServiceEvent } from '../../companion/src/service';

// T44 unit checks of the service loop with a fake clock: order of work, the local emergency
// stop, a removed computer, a changed offer, offline retries and the heartbeat during a long
// task. The task loop itself (T38/T39) is covered by the integration tests against the Worker.

const idle: LoopOutcome = { outcome: 'idle', modelCalls: 0, toolAttempts: 0, steps: [] };
const done = (taskId = 't1'): LoopOutcome => ({
  outcome: 'final_answer',
  taskId,
  modelCalls: 1,
  toolAttempts: 0,
  steps: [],
});

function rig(over: Partial<ServiceDeps> = {}) {
  const trace: string[] = [];
  const events: ServiceEvent[] = [];
  let clock = 1_000_000;
  let quit = false;
  let stopped = false;
  const state = {
    set stopped(v: boolean) {
      stopped = v;
    },
    set quit(v: boolean) {
      quit = v;
    },
  };
  const deps: ServiceDeps = {
    heartbeat: async (stop) => {
      trace.push(`beat:${stop ? 'stop' : 'go'}`);
    },
    recover: async () => {
      trace.push('recover');
      return { settled: 0, revoked: false };
    },
    runOne: async () => {
      trace.push('run');
      return idle;
    },
    isStopped: () => stopped,
    isQuit: () => quit,
    sleep: async (ms) => {
      trace.push(`sleep:${ms}`);
      clock += ms;
    },
    now: () => clock,
    log: (e) => events.push(e),
    ...over,
  };
  return { deps, trace, events, state, advance: (ms: number) => (clock += ms) };
}

describe('service loop', () => {
  it('beats, settles the journal, then runs a task — in that order, once', async () => {
    const r = rig({
      recover: async () => {
        r.trace.push('recover');
        return { settled: 2, revoked: false };
      },
      runOne: async () => {
        r.trace.push('run');
        return done();
      },
    });
    expect(await runService(r.deps, { once: true })).toBe(0);
    expect(r.trace.filter((x) => !x.startsWith('sleep'))).toEqual(['beat:go', 'recover', 'run']);
    expect(r.events).toEqual([
      { kind: 'recovered', settled: 2 },
      { kind: 'task', taskId: 't1', outcome: 'final_answer' },
      { kind: 'end' },
    ]);
  });

  it('settles the journal only once, and waits when idle', async () => {
    const r = rig();
    let runs = 0;
    r.deps.runOne = async () => {
      runs += 1;
      if (runs === 3) r.state.quit = true;
      return idle;
    };
    expect(await runService(r.deps, { once: false })).toBe(0);
    expect(r.trace.filter((x) => x === 'recover').length).toBe(1);
    expect(r.trace.filter((x) => x === `sleep:${SERVICE_TIMING.idleWaitMs}`).length).toBe(3);
  });

  it('the local emergency stop runs nothing, is sent in the heartbeat and needs no app', async () => {
    const r = rig();
    r.state.stopped = true;
    let beats = 0;
    r.deps.sleep = async (ms) => {
      r.advance(ms);
      beats += 1;
      if (beats === 20) r.state.quit = true; // 20 s of stopped time
    };
    expect(await runService(r.deps, { once: false })).toBe(0);
    expect(r.trace).not.toContain('run');
    expect(r.trace.filter((x) => x === 'beat:stop').length).toBeGreaterThanOrEqual(2);
    expect(r.trace).not.toContain('beat:go');
    expect(r.events.some((e) => e.kind === 'stopped')).toBe(true);
    const once = rig();
    once.state.stopped = true;
    expect(await runService(once.deps, { once: true })).toBe(0);
    expect(once.trace).not.toContain('run');
  });

  it('a removed computer ends the service at once, before settling or running anything', async () => {
    const r = rig({
      heartbeat: async () => {
        throw new DeviceRevoked();
      },
    });
    expect(await runService(r.deps, { once: false })).toBe(3);
    expect(r.trace).toEqual([]);
    expect(r.events).toEqual([{ kind: 'revoked' }, { kind: 'end' }]);
  });

  it('a revocation seen while settling the journal also ends it', async () => {
    const r = rig({ recover: async () => ({ settled: 0, revoked: true }) });
    expect(await runService(r.deps, { once: false })).toBe(3);
    expect(r.trace).toEqual(['beat:go'] as string[]);
  });

  it('a changed offer waits for the owner’s review and runs nothing', async () => {
    const r = rig({
      heartbeat: async () => {
        throw new PairingError('manifest_changed');
      },
    });
    expect(await runService(r.deps, { once: true })).toBe(0);
    expect(r.events).toEqual([{ kind: 'review' }, { kind: 'end' }]);
    const waiting = rig({
      heartbeat: async () => {
        throw new PairingError('manifest_changed');
      },
    });
    let sleeps = 0;
    waiting.deps.sleep = async (ms) => {
      waiting.advance(ms);
      sleeps += 1;
      if (sleeps === 5) waiting.state.quit = true;
    };
    expect(await runService(waiting.deps, { once: false })).toBe(0);
    expect(waiting.trace).not.toContain('run');
    expect(waiting.trace).not.toContain('recover');
  });

  it('offline: keeps retrying, then settles the journal before the first task', async () => {
    let fails = 2;
    const r = rig({
      heartbeat: async () => {
        r.trace.push('beat');
        if (fails > 0) {
          fails -= 1;
          throw new Error('network');
        }
      },
      runOne: async () => {
        r.trace.push('run');
        r.state.quit = true;
        return done();
      },
    });
    expect(await runService(r.deps, { once: false })).toBe(0);
    const order = r.trace.filter((x) => !x.startsWith('sleep'));
    expect(order).toEqual(['beat', 'beat', 'beat', 'recover', 'run']);
    expect(r.events.filter((e) => e.kind === 'offline').length).toBe(2);
  });

  it('keeps the heartbeat going during a long task and ends when the computer is removed', async () => {
    let finish!: () => void;
    const long = new Promise<LoopOutcome>((res) => {
      finish = () => res(done('long'));
    });
    let beats = 0;
    let revokeAt = 0;
    const r = rig({
      heartbeat: async () => {
        beats += 1;
        if (revokeAt && beats >= revokeAt) throw new DeviceRevoked();
      },
      runOne: () => long,
    });
    let slept = 0;
    r.deps.sleep = async (ms) => {
      r.advance(ms);
      slept += 1;
      if (slept === 3) finish();
    };
    expect(await runService(r.deps, { once: true })).toBe(0);
    expect(beats).toBeGreaterThanOrEqual(3); // first beat + beats while the task ran
    expect(r.events).toContainEqual({ kind: 'task', taskId: 'long', outcome: 'final_answer' });

    // Removal noticed during the task: the task is not abandoned mid-step, the service ends after.
    let release!: () => void;
    const task2 = new Promise<LoopOutcome>((res) => {
      release = () => res(done('t2'));
    });
    beats = 0;
    revokeAt = 2;
    const r2 = rig({
      heartbeat: async () => {
        beats += 1;
        if (revokeAt && beats >= revokeAt) throw new DeviceRevoked();
      },
      runOne: () => task2,
    });
    let slept2 = 0;
    r2.deps.sleep = async (ms) => {
      r2.advance(ms);
      slept2 += 1;
      if (slept2 === 2) release(); // the first wait ends in the removal, the task finishes later
    };
    expect(await runService(r2.deps, { once: true })).toBe(3);
    expect(r2.events).toContainEqual({ kind: 'revoked' });
  });

  it('a device-revoked error from the task loop also ends the service', async () => {
    const r = rig({
      runOne: async () => ({
        outcome: 'error',
        code: 'DEVICE_REVOKED',
        modelCalls: 0,
        toolAttempts: 0,
        steps: [],
      }),
    });
    expect(await runService(r.deps, { once: false })).toBe(3);
  });

  it('other task errors wait before the next attempt and do not end the service', async () => {
    const r = rig();
    let n = 0;
    r.deps.runOne = async () => {
      n += 1;
      if (n === 2) r.state.quit = true;
      return { outcome: 'error', code: 'NETWORK', modelCalls: 0, toolAttempts: 0, steps: [] };
    };
    expect(await runService(r.deps, { once: false })).toBe(0);
    expect(r.trace.filter((x) => x === `sleep:${SERVICE_TIMING.retryWaitMs}`).length).toBe(2);
  });
});
