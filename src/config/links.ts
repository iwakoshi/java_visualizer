// Sizing result → the visualizer's URL that comes closest to it. Pure: only the address goes there, nothing comes back.
import { parseConfig, toQuery } from '../embed/params';
import type { RamGb } from '../engine/types';
import type { Lang } from '../i18n/types';
import type { ConfigInput, ConfigPlan } from './model';

/** The memory sizes the simulation has, smallest first. */
const RAMS: RamGb[] = [1, 2, 4, 8, 16];

/** Query for the visualizer, closest to this plan. `approx`: the simulated machine has another memory size than the limit. */
export function simulationQuery(i: ConfigInput, p: ConfigPlan, lang: Lang): { query: string; ramGb: RamGb; approx: boolean } {
  const gb = p.limitMb / 1024;
  // Strictly closer, so that a tie stays with the smaller size.
  const ramGb = RAMS.reduce((best, r) => (Math.abs(r - gb) < Math.abs(best - gb) ? r : best));
  const lane = i.app === 'jvm' ? 'traditional' : 'native';
  const view = parseConfig(new URLSearchParams(), []);
  const query = toQuery({
    ...view,
    lanes: [lane],
    lane,
    lang,
    params: {
      ...view.params,
      cores: p.cpus,
      containerCpuLimit: i.limitCpu ? i.cpu : null,
      gc: i.app === 'jvm' ? p.collector : 'default',
      ramGb,
    },
  });
  return { query, ramGb, approx: ramGb * 1024 !== p.limitMb };
}
