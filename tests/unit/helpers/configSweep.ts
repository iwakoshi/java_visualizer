import type { AppKind, ConfigInput, Priority } from '../../../src/config/model';

const PRIORITIES: Priority[] = ['balanced', 'throughput', 'latency', 'footprint'];

/** Every combination of a few values per field; 128 MiB only exists for native. */
export function configSweep(): ConfigInput[] {
  const inputs: ConfigInput[] = [];
  for (const app of ['jvm', 'native'] as AppKind[])
    for (const cpu of [0.25, 1, 2, 64])
      for (const limitCpu of [true, false])
        for (const memMb of app === 'native' ? [128, 512, 1000, 2048, 65536] : [512, 1000, 2048, 65536])
          for (const priority of PRIORITIES)
            for (const liveMb of [null, 1, 200, 5000])
              for (const offHeapMb of [null, 1, 300])
                inputs.push({ app, cpu, limitCpu, memMb, priority, waits: false, liveMb, offHeapMb });
  return inputs;
}
