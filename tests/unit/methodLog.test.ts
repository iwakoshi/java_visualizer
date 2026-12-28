import { describe, expect, it } from 'vitest';
import { createMethodLog } from '../../src/engine/methodLog';
import type { MethodState } from '../../src/engine/types';

const live = (): MethodState[] => [
  { id: 'a', tier: 0, invocations: 1.5, compiling: false, profiled: true },
  { id: 'b', tier: 3, invocations: 7, compiling: true, profiled: false },
];

describe('method log', () => {
  it('gives back each step as it was, whatever happened to the methods later', () => {
    const methods = live();
    const log = createMethodLog(methods, 3);
    const first = log.record();
    methods[0].invocations = 200;
    const second = log.record();
    Object.assign(methods[0], { tier: 3, compiling: true, profiled: false, invocations: 0 });
    methods[1].tier = 4;
    const third = log.record();
    const [a, b] = live();
    expect(first()).toEqual([a, b]);
    expect(second()).toEqual([{ ...a, invocations: 200 }, b]);
    expect(third()).toEqual([{ id: 'a', tier: 3, invocations: 0, compiling: true, profiled: false }, { ...b, tier: 4 }]);
  });

  it('builds the list of a step once and keeps other fields out of it', () => {
    const log = createMethodLog(live().map((m) => ({ ...m, calls: 2 })), 1);
    const read = log.record();
    expect(read()).toBe(read());
    expect(Object.keys(read()[0])).toEqual(['id', 'tier', 'invocations', 'compiling', 'profiled']);
  });
});
