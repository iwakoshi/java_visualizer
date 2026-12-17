import { describe, expect, it } from 'vitest';
import { AOT_PROFILED_TIER4_THRESHOLD, TIER4_INVOCATION_THRESHOLD } from '../../src/engine/constants';
import { counterZones, pendingCompiler } from '../../src/ui/map/jitView';

const tiered = { tieredCompilation: true, tieredStopAtLevel: 4 as const };

describe('jitView with the AOT cache profile', () => {
  it('a profiled method counts to the lower tier 4 threshold', () => {
    const zones = counterZones({ tier: 2, invocations: 1700, profiled: true }, 200, tiered);
    expect(zones[1].threshold).toBe(AOT_PROFILED_TIER4_THRESHOLD);
    expect(zones[1].fill).toBeCloseTo(1500 / AOT_PROFILED_TIER4_THRESHOLD, 6);
  });
  it('an unprofiled method keeps the usual threshold', () => {
    expect(counterZones({ tier: 3, invocations: 200, profiled: false }, 200, tiered)[1].threshold).toBe(TIER4_INVOCATION_THRESHOLD);
  });
  it('tier 2 waits for C2', () => {
    expect(pendingCompiler(2, tiered)).toBe('c2');
  });
});
