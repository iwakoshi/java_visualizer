#!/usr/bin/env node
// Gera src/scenarios/orders/generated/*.json a partir do projeto Java/Quarkus real.
// Uso (da raiz do repositório): node content-src/scripts/extract.mjs
// Requer JDK 25 (java, javap, jar) e Maven no PATH. Node 22+, sem dependências.

import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTENT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(CONTENT, '..', 'src', 'scenarios', 'orders', 'generated');
const APP = join(CONTENT, 'orders-app');
const APP_SRC = join(APP, 'src', 'main', 'java');
const APP_CLASSES = join(APP, 'target', 'classes');
const AP_GENERATED = join(APP, 'target', 'generated-sources', 'annotations');
const GENERATED_JAR = join(APP, 'target', 'quarkus-app', 'quarkus', 'generated-bytecode.jar');
const DRIVER_CLASSES = join(CONTENT, 'warmup-driver', 'target', 'classes');

const PACKAGE_DIR = 'com/example/orders';
const SCENARIO_CLASSES = ['Order', 'Item', 'DiscountedItem', 'OrderService', 'PriceCalculator'];
const JIT_RUN_MS = 10_000;

// As 3 classes geradas pelo Quarkus que valem mostrar com bytecode.
const DIDACTIC_ARTIFACTS = [
  'com.example.orders.OrderService_Bean',
  'com.example.orders.OrderService_ClientProxy',
  'io.quarkus.runtime.ApplicationConfig$$CMImpl',
];
const SUMMARY_MAX_INSTRUCTIONS = 24;
const SUMMARY_SKIPPED_METHODS = /\b(equals|hashCode|toString)\(|^\s*static \{\};/;

function run(cmd, args, options = {}) {
  const result = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    throw new Error(`${cmd} ${args.join(' ')} terminou com código ${result.status}`);
  }
  return result.stdout + result.stderr;
}

function writeJson(name, value) {
  writeFileSync(join(OUT, name), JSON.stringify(value, null, 2) + '\n');
  console.log(`  ${name}`);
}

const sourcePath = (cls) => `${PACKAGE_DIR}/${cls}.java`;

// ---------------------------------------------------------------- build

function build() {
  console.log('mvn clean package (javac com -XprintRounds + Quarkus augmentation)…');
  // Build limpo: o javac só imprime as rodadas de AP quando de fato recompila.
  return run('mvn', ['-B', 'clean', 'package', '-DskipTests'], { cwd: CONTENT });
}

// ---------------------------------------------------------------- sources.json

function extractSources(classes) {
  return classes.map((cls) => ({
    path: sourcePath(cls),
    code: readFileSync(join(APP_SRC, sourcePath(cls)), 'utf8'),
  }));
}

// ---------------------------------------------------------------- bytecode.json

/** Nome do método a partir da assinatura do javap ("public long total(...)" → "total"). */
function methodName(signature, fqcn) {
  if (/^\s*static \{\};/.test(signature)) return '<clinit>';
  const beforeParen = signature.slice(0, signature.indexOf('('));
  const name = beforeParen.trim().split(/\s+/).pop();
  return name === fqcn ? '<init>' : name;
}

/** Parseia `javap -c -l -p` de uma classe em MethodBytecode[] com `line` por instrução. */
export function parseJavap(text, className, fqcn) {
  const methods = [];
  let current = null;
  let section = null;
  const finish = () => {
    if (current && current.instructions.length > 0) {
      const lines = current.lineTable.sort((a, b) => a.start - b.start);
      for (const instr of current.instructions) {
        const entry = lines.filter((l) => l.start <= instr.offset).pop();
        instr.line = entry ? entry.line : 0;
      }
      methods.push({ className, method: current.name, instructions: current.instructions });
    }
    current = null;
  };

  for (const raw of text.split('\n')) {
    if (/^ {2}\S/.test(raw)) {
      finish();
      if (raw.includes('(') || /static \{\};/.test(raw)) {
        current = { name: methodName(raw, fqcn), instructions: [], lineTable: [] };
      }
      section = null;
      continue;
    }
    if (!current) continue;
    const header = raw.trim();
    if (header === 'Code:') { section = 'code'; continue; }
    if (header === 'LineNumberTable:') { section = 'lines'; continue; }
    if (/^[A-Za-z]+.*:$/.test(header)) { section = null; continue; }

    if (section === 'code') {
      const m = raw.match(/^\s+(\d+): (.+)$/);
      if (m) current.instructions.push({ offset: Number(m[1]), text: m[2].replace(/\s+/g, ' ').trim(), line: 0 });
    } else if (section === 'lines') {
      const m = raw.match(/^\s+line (\d+): (\d+)$/);
      if (m) current.lineTable.push({ line: Number(m[1]), start: Number(m[2]) });
    }
  }
  finish();
  return methods;
}

function extractBytecode(classes) {
  return classes.flatMap((cls) => {
    const classFile = join(APP_CLASSES, PACKAGE_DIR, `${cls}.class`);
    const text = run('javap', ['-c', '-l', '-p', classFile]);
    return parseJavap(text, cls, `com.example.orders.${cls}`);
  });
}

// ---------------------------------------------------------------- ap-rounds.json

/** Lê as rodadas impressas por `javac -XprintRounds` no log do Maven. */
export function parsePrintRounds(log) {
  const rounds = [];
  let current = null;
  for (const raw of log.split('\n')) {
    const line = raw.replace(/^\[\w+\]\s*(\[stderr\]\s*)?/, '').trim();
    let m;
    if ((m = line.match(/^Round (\d+):$/))) {
      current = { round: Number(m[1]), inputFiles: [], annotations: [] };
      rounds.push(current);
    } else if (current && (m = line.match(/^input files: \{(.*)\}$/))) {
      current.inputFiles = m[1] ? m[1].split(',').map((s) => s.trim()) : [];
    } else if (current && (m = line.match(/^annotations: \[(.*)\]$/))) {
      current.annotations = m[1] ? m[1].split(',').map((s) => s.trim()) : [];
    }
  }
  return rounds;
}

function extractApRounds(buildLog) {
  const rounds = parsePrintRounds(buildLog);
  if (rounds.length < 2) throw new Error('rodadas de -XprintRounds não encontradas no log do Maven');
  // O que uma rodada gera vira "input files" da rodada seguinte.
  return rounds.map((round, i) => {
    const next = rounds[i + 1];
    const generated = (next ? next.inputFiles : []).map((fqcn) => {
      const path = `${fqcn.replaceAll('.', '/')}.java`;
      return { path, code: readFileSync(join(AP_GENERATED, path), 'utf8') };
    });
    return { round: round.round, annotations: round.annotations, generated };
  });
}

// ---------------------------------------------------------------- augmentation.json

export function classifyArtifact(name) {
  if (name.includes('_ClientProxy')) return 'proxy';
  if (name.includes('_Bean')) return 'di';
  if (name.includes('Config')) return 'config';
  return 'other';
}

/** `javap -c` resumido: sem índices do constant pool, sem exception tables, métodos curtos. */
export function summarizeJavap(text) {
  const out = [];
  let skipping = false;
  let count = 0;
  for (const raw of text.split('\n')) {
    if (/^\S/.test(raw)) { // cabeçalho ou "}" da classe
      skipping = false;
      if (raw === '}' && out.at(-1)?.trim() === '') out.pop();
      out.push(raw);
      continue;
    }
    if (/^ {2}\S/.test(raw)) {
      skipping = SUMMARY_SKIPPED_METHODS.test(raw);
      count = 0;
      if (!skipping) out.push(raw);
      continue;
    }
    if (skipping) continue;
    if (/^\s+Exception table:/.test(raw)) { skipping = true; continue; }
    const instr = raw.match(/^(\s+\d+: )(.*)$/);
    if (instr) {
      count++;
      if (count === SUMMARY_MAX_INSTRUCTIONS + 1) out.push('         …');
      if (count > SUMMARY_MAX_INSTRUCTIONS) continue;
      const body = instr[2].replace(/#\d+(,\s*\d+)?/, '').replace('// ', '').replace(/\s+/g, ' ').trim();
      out.push(instr[1] + body);
      continue;
    }
    if (raw.trim() === '' && out.at(-1)?.trim() === '') continue;
    out.push(raw);
  }
  return out.join('\n').trim() + '\n';
}

function extractAugmentation() {
  const classes = run('jar', ['tf', GENERATED_JAR])
    .split('\n')
    .filter((entry) => entry.endsWith('.class'))
    .map((entry) => entry.slice(0, -'.class'.length).replaceAll('/', '.'));
  for (const name of DIDACTIC_ARTIFACTS) {
    if (!classes.includes(name)) throw new Error(`${name} não está em generated-bytecode.jar`);
  }
  return classes.map((name) => ({
    name,
    kind: classifyArtifact(name),
    code: DIDACTIC_ARTIFACTS.includes(name) ? summarizeJavap(run('javap', ['-c', '-cp', GENERATED_JAR, name])) : '',
  }));
}

// ---------------------------------------------------------------- jit-order.json

/** Linhas de -XX:+PrintCompilation dos métodos do cenário (sem OSR). */
export function parsePrintCompilation(log, classes) {
  const events = [];
  const re = /^\s*(\d+)\s+\d+\s+([%sbn!]*)\s*(\d)\s+com\.example\.orders\.([\w$]+)::(\S+)\s+\(\d+ bytes\)(.*)$/;
  for (const line of log.split('\n')) {
    const m = line.match(re);
    if (!m || m[2].includes('%') || !classes.includes(m[4])) continue;
    events.push({
      method: `${m[4]}.${m[5]}`,
      tier: Number(m[3]),
      atMs: Number(m[1]),
      event: m[6].includes('made not entrant') ? 'made-not-entrant' : 'compiled',
    });
  }
  return events;
}

function extractJitOrder() {
  console.log(`WarmupDriver com -XX:+PrintCompilation por ${JIT_RUN_MS / 1000} s…`);
  const log = run('java', [
    '-XX:+PrintCompilation',
    '-cp', [DRIVER_CLASSES, APP_CLASSES].join(':'),
    'com.example.orders.WarmupDriver', String(JIT_RUN_MS),
  ]);
  return parsePrintCompilation(log, SCENARIO_CLASSES);
}

// ---------------------------------------------------------------- main

function main() {
  const buildLog = build();
  mkdirSync(OUT, { recursive: true });

  const bytecode = extractBytecode(SCENARIO_CLASSES);
  const total = bytecode.find((m) => m.className === 'PriceCalculator' && m.method === 'total');
  if (!total || total.instructions.some((i) => i.line <= 0)) {
    throw new Error('PriceCalculator.total sem bytecode ou com instrução sem linha');
  }

  console.log(`Escrevendo em ${OUT}:`);
  writeJson('sources.json', extractSources(SCENARIO_CLASSES));
  writeJson('bytecode.json', bytecode);
  writeJson('ap-rounds.json', extractApRounds(buildLog));
  writeJson('augmentation.json', extractAugmentation());
  writeJson('jit-order.json', extractJitOrder());
  // À parte: só entra no cenário quando os pedidos têm 3 tipos de item.
  writeJson('gift-item.json', { sources: extractSources(['GiftItem']), bytecode: extractBytecode(['GiftItem']) });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
