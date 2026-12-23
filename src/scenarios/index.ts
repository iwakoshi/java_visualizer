import type { ItemTypes, Scenario } from '../engine/types';
import { orders, ordersWithGift } from './orders/scenario';

export const SCENARIOS: Record<string, Scenario> = { [orders.id]: orders };
export const DEFAULT_SCENARIO_ID = 'orders';

/** The scenario to run; each variant is one stable object. */
export function scenarioFor(id: string, itemTypes: ItemTypes): Scenario {
  if (id === orders.id && itemTypes === 3) return ordersWithGift;
  return SCENARIOS[id] ?? SCENARIOS[DEFAULT_SCENARIO_ID];
}
