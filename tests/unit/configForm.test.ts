import { describe, it, expect } from 'vitest';
import { formQuery, parseForm, readForm, type RawInput } from '../../src/config/form';
import { DEFAULT_INPUT, type ConfigInput } from '../../src/config/model';

const RAW: RawInput = {
  app: 'jvm', cpu: '2', limitCpu: true, memMb: '2048', priority: 'balanced', waits: false, liveMb: '', offHeapMb: '',
};
const read = (over: Partial<RawInput>) => readForm({ ...RAW, ...over });
const parse = (query: string) => parseForm(new URLSearchParams(query));

describe('readForm', () => {
  it('reads the default text as the default input', () => {
    expect(readForm(RAW)).toEqual({ input: DEFAULT_INPUT, errors: {} });
  });

  it.each([['1,5', 1.5], ['1.5', 1.5], [' 2 ', 2], ['0.25', 0.25], ['64', 64]])('CPU %j is %d', (cpu, value) => {
    expect(read({ cpu })).toMatchObject({ input: { cpu: value }, errors: {} });
  });

  it.each([
    ['0.3', 'step'], ['1.1', 'step'], ['0', 'range'], ['0.1', 'range'], ['64.25', 'range'], ['65', 'range'],
    ['1.5.0', 'number'], ['1,000.5', 'number'], ['.5', 'number'], ['1.', 'number'], ['+1', 'number'],
  ])('CPU %j is a %s error', (cpu, error) => {
    expect(read({ cpu })).toEqual({ input: null, errors: { cpu: error } });
  });

  it.each(['', '  ', '-1', '1e3', 'abc'])('%j is not a number for CPU nor memory', (text) => {
    expect(read({ cpu: text, memMb: text })).toEqual({ input: null, errors: { cpu: 'number', memMb: 'number' } });
  });

  it.each(['2.048', '2,048', '2048.0', '2 048'])('memory %j is an error, never another number', (memMb) => {
    expect(read({ memMb })).toEqual({ input: null, errors: { memMb: 'number' } });
  });

  it.each([
    ['jvm', '511', false], ['jvm', '512', true], ['jvm', '256', false], ['native', '256', true],
    ['native', '127', false], ['native', '128', true], ['jvm', '65536', true], ['jvm', '65537', false],
    ['native', '65537', false],
  ] as const)('%s with %s MiB: valid is %s', (app, memMb, valid) => {
    const { input, errors } = read({ app, memMb });
    expect(errors).toEqual(valid ? {} : { memMb: 'range' });
    expect(input?.memMb ?? null).toBe(valid ? Number(memMb) : null);
  });

  it('empty measurements are null, typed ones are numbers', () => {
    expect(read({ liveMb: ' ', offHeapMb: '' }).input).toMatchObject({ liveMb: null, offHeapMb: null });
    expect(read({ liveMb: '200', offHeapMb: ' 65536 ' }).input).toMatchObject({ liveMb: 200, offHeapMb: 65536 });
  });

  it.each([['0', 'range'], ['65537', 'range'], ['1.5', 'number'], ['-1', 'number']])('measurement %j is a %s error', (text, error) => {
    expect(read({ liveMb: text })).toEqual({ input: null, errors: { liveMb: error } });
    expect(read({ offHeapMb: text })).toEqual({ input: null, errors: { offHeapMb: error } });
  });
});

describe('the URL', () => {
  const FULL: ConfigInput = {
    app: 'native', cpu: 0.75, limitCpu: false, memMb: 256, priority: 'latency', waits: true, liveMb: null, offHeapMb: null,
  };

  it('writes only what is not the default, and the language always', () => {
    expect(formQuery(DEFAULT_INPUT, 'en')).toBe('lang=en');
    expect(Object.fromEntries(new URLSearchParams(formQuery(FULL, 'pt')))).toEqual({
      app: 'native', cpu: '0.75', limitCpu: '0', mem: '256', priority: 'latency', waits: '1', lang: 'pt',
    });
  });

  it('comes back as the same input', () => {
    const { raw, lang } = parse(formQuery(FULL, 'pt'));
    expect(readForm(raw).input).toEqual(FULL);
    expect(lang).toBe('pt');
  });

  it('never carries the measurements', () => {
    const query = formQuery({ ...FULL, liveMb: 31337, offHeapMb: 41443 }, 'en');
    expect(query).toBe(formQuery(FULL, 'en'));
    expect(query).not.toMatch(/live|offHeap|31337|41443/i);
  });

  it('ignores measurements that someone put in it', () => {
    expect(parse('live=200&liveMb=200&offHeap=100&offHeapMb=100').raw).toEqual(RAW);
  });

  it('falls back to the default on anything invalid', () => {
    expect(parse('cpu=abc&mem=9&priority=x&app=y&limitCpu=x&waits=x&lang=fr')).toEqual({ raw: RAW, lang: null });
    expect(parse('')).toEqual({ raw: RAW, lang: null });
    expect(parse('app=jvm&mem=256').raw.memMb).toBe('2048');
  });
});
