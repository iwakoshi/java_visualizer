import { describe, expect, it } from 'vitest';
import { DEFAULT_PARAMS } from '../../src/embed/params';
import { STACK_RESERVED_MB } from '../../src/engine/constants';
import { simulate } from '../../src/engine/simulate';
import { stateAt } from '../../src/engine/state';
import { toStory } from '../../src/engine/timescale';
import type { LaneId, Scenario } from '../../src/engine/types';
import { SCENARIOS } from '../../src/scenarios';
import { activeMethodId } from '../../src/ui/map/activeMethod';
import { threadStacks } from '../../src/ui/map/stacks';
import { busyCompilerThreads } from '../../src/ui/map/threads';

const s = SCENARIOS.orders;
const tl = simulate(s, DEFAULT_PARAMS);
const laneOf = (id: LaneId) => tl.lanes.find((l) => l.lane === id)!;
const stateRun = (simMs: number) => stateAt(tl, s, toStory('run', simMs, tl) + 1);

describe('threadStacks', () => {
  it('shows only main before the lane is ready, on the current startup step', () => {
    const lane = laneOf('traditional');
    const scan = lane.segments.find((x) => x.phase === 'run' && x.kind === 'cl.scan')!;
    const st = stateRun((scan.start + scan.end) / 2);
    const stacks = threadStacks(st, 'traditional', s, tl);
    expect(stacks).toHaveLength(1);
    expect(stacks[0]).toMatchObject({ thread: 'main', kind: 'main', reservedMb: STACK_RESERVED_MB });
    expect(stacks[0].frames.at(-1)!.label).toBe('cl.scan');
  });

  it('has one stack per thread once ready, each with 1 MB reserved', () => {
    const st = stateRun(60000);
    const stacks = threadStacks(st, 'traditional', s, tl);
    expect(stacks).toHaveLength(st.lanes.traditional.threads.length);
    stacks.forEach((x) => expect(x.reservedMb).toBe(STACK_RESERVED_MB));
  });

  it('gives workers the request frames ending in the active method', () => {
    const st = stateRun(60000);
    const id = activeMethodId(s, st.lanes.traditional.lastEvents);
    const hot = s.hotMethods.find((h) => h.id === id)!;
    const worker = threadStacks(st, 'traditional', s, tl).find((x) => x.kind === 'app')!;
    expect(worker.frames.map((f) => f.label)).toEqual([...(hot.stack ?? []), hot.id]);
    expect(worker.frames.every((f) => f.kind === 'app')).toBe(true);
  });

  it('gives busy compiler threads one compile frame and leaves idle ones empty', () => {
    const lane = laneOf('traditional');
    const busySample = lane.samples.find((x) => x.compilingThreads > 0 && x.t > lane.readyMs)!;
    const st = stateRun(busySample.t);
    const busy = busyCompilerThreads(lane, st.phase, st.simMs);
    expect(busy).toBeGreaterThan(0);
    const jit = threadStacks(st, 'traditional', s, tl).filter((x) => x.kind === 'jit-c1' || x.kind === 'jit-c2');
    expect(jit.filter((x) => x.frames.length === 1 && x.frames[0].kind === 'compile')).toHaveLength(busy);
    expect(jit.filter((x) => x.frames.length === 0)).toHaveLength(jit.length - busy);
  });

  it('gives idle carriers no frames and busy ones the request', () => {
    const virtual = simulate(s, { ...DEFAULT_PARAMS, threads: 'virtual', ioMs: 50, load: 10000 });
    const st = stateAt(virtual, s, 30000);
    const idle = st.lanes.traditional.threads.filter((x) => x.idle).map((x) => x.name);
    expect(idle).toHaveLength(3);
    const app = threadStacks(st, 'traditional', s, virtual).filter((x) => x.kind === 'app');
    expect(app).toHaveLength(4);
    for (const x of app) expect(x.frames.length > 0, x.thread).toBe(!idle.includes(x.thread));
  }, 20000);

  it('has no compiler threads on native', () => {
    const st = stateRun(60000);
    expect(threadStacks(st, 'native', s, tl).some((x) => x.kind === 'jit-c1' || x.kind === 'jit-c2')).toBe(false);
  });

  it('shows only the method itself when it has no stack', () => {
    const flat: Scenario = { ...s, hotMethods: s.hotMethods.map(({ stack: _stack, ...h }) => h) };
    const st = stateRun(60000);
    const id = activeMethodId(flat, st.lanes.traditional.lastEvents);
    const worker = threadStacks(st, 'traditional', flat, tl).find((x) => x.kind === 'app')!;
    expect(worker.frames.map((f) => f.label)).toEqual([id]);
  });

  it('declares the request frames in the orders scenario', () => {
    const byId = new Map(s.hotMethods.map((h) => [h.id, h]));
    expect(byId.get('PriceCalculator.total')!.stack).toEqual(['OrderService.process']);
    expect(byId.get('Item.price')!.stack).toEqual(['OrderService.process', 'PriceCalculator.total']);
    expect(byId.get('OrderService.process')!.stack).toBeUndefined();
  });
});
