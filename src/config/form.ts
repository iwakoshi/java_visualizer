// What the reader typed ↔ a valid input, and the page's URL. Pure. The measurements never enter the URL.
import type { Lang } from '../i18n/types';
import { DEFAULT_INPUT, type AppKind, type ConfigInput, type Priority } from './model';

/** What the reader typed: numbers stay text until they are valid. */
export interface RawInput {
  app: AppKind; cpu: string; limitCpu: boolean; memMb: string; priority: Priority; waits: boolean;
  liveMb: string; offHeapMb: string;
}
export type NumberField = 'cpu' | 'memMb' | 'liveMb' | 'offHeapMb';
export type FieldError = 'number' | 'range' | 'step';
export type FormErrors = Partial<Record<NumberField, FieldError>>;

export const PRIORITIES: Priority[] = ['balanced', 'throughput', 'latency', 'footprint'];

const CPU_STEP = 0.25;
export const LIMITS: { cpu: [number, number]; memMb: Record<AppKind, [number, number]>; measured: [number, number] } = {
  cpu: [CPU_STEP, 64],
  memMb: { jvm: [512, 65536], native: [128, 65536] },
  measured: [1, 65536],
};

const DEFAULT_RAW: RawInput = {
  app: DEFAULT_INPUT.app, cpu: String(DEFAULT_INPUT.cpu), limitCpu: DEFAULT_INPUT.limitCpu,
  memMb: String(DEFAULT_INPUT.memMb), priority: DEFAULT_INPUT.priority, waits: DEFAULT_INPUT.waits,
  liveMb: '', offHeapMb: '',
};

const DECIMAL = /^\d+([.,]\d+)?$/;
const WHOLE = /^\d+$/;

export function readForm(raw: RawInput): { input: ConfigInput | null; errors: FormErrors } {
  const errors: FormErrors = {};
  /** The number in a field, or null after noting its error. */
  const read = (field: NumberField, shape: RegExp, [min, max]: [number, number]): number | null => {
    const text = raw[field].trim();
    const n = Number(text.replace(',', '.'));
    if (!shape.test(text)) errors[field] = 'number';
    else if (n < min || n > max) errors[field] = 'range';
    else return n;
    return null;
  };
  const measured = (field: 'liveMb' | 'offHeapMb') => (raw[field].trim() === '' ? null : read(field, WHOLE, LIMITS.measured));

  const cpu = read('cpu', DECIMAL, LIMITS.cpu);
  if (cpu !== null && cpu % CPU_STEP !== 0) errors.cpu = 'step';
  const memMb = read('memMb', WHOLE, LIMITS.memMb[raw.app]);
  const liveMb = measured('liveMb');
  const offHeapMb = measured('offHeapMb');

  if (cpu === null || memMb === null || Object.keys(errors).length > 0) return { input: null, errors };
  const { app, limitCpu, priority, waits } = raw;
  return { input: { app, cpu, limitCpu, memMb, priority, waits, liveMb, offHeapMb }, errors };
}

export function parseForm(q: URLSearchParams): { raw: RawInput; lang: Lang | null } {
  const raw: RawInput = {
    ...DEFAULT_RAW,
    app: q.get('app') === 'native' ? 'native' : 'jvm',
    cpu: q.get('cpu') ?? DEFAULT_RAW.cpu,
    limitCpu: q.get('limitCpu') !== '0',
    memMb: q.get('mem') ?? DEFAULT_RAW.memMb,
    priority: PRIORITIES.find((p) => p === q.get('priority')) ?? DEFAULT_RAW.priority,
    waits: q.get('waits') === '1',
  };
  const { errors } = readForm(raw);
  if (errors.cpu) raw.cpu = DEFAULT_RAW.cpu;
  if (errors.memMb) raw.memMb = DEFAULT_RAW.memMb;
  const lang = q.get('lang');
  return { raw, lang: lang === 'pt' || lang === 'en' ? lang : null };
}

/** No leading '?'. Only what differs from the default, plus the language; never the measurements. */
export function formQuery(i: ConfigInput, lang: Lang): string {
  const d = DEFAULT_INPUT;
  const q = new URLSearchParams();
  if (i.app !== d.app) q.set('app', i.app);
  if (i.cpu !== d.cpu) q.set('cpu', String(i.cpu));
  if (!i.limitCpu) q.set('limitCpu', '0');
  if (i.memMb !== d.memMb) q.set('mem', String(i.memMb));
  if (i.priority !== d.priority) q.set('priority', i.priority);
  if (i.waits) q.set('waits', '1');
  q.set('lang', lang);
  return q.toString();
}
