import type { Scenario } from '../engine/types';
import { orders } from './orders/scenario';

export const SCENARIOS: Record<string, Scenario> = { [orders.id]: orders };
export const DEFAULT_SCENARIO_ID = 'orders';
