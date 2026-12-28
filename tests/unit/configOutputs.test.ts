import { describe, it, expect } from 'vitest';
import { parse } from 'yaml';
import { DEFAULT_INPUT, planConfig, type ConfigInput, type ConfigPlan } from '../../src/config/model';
import { outputFiles, type Target } from '../../src/config/outputs';
import type { Lang } from '../../src/i18n/types';
import { configSweep } from './helpers/configSweep';

const planned = (i: ConfigInput): ConfigPlan => {
  const p = planConfig(i);
  if (!p.ok) throw new Error(`refused: ${p.reason}`);
  return p;
};
const files = (target: Target, over: Partial<ConfigInput> = {}, lang: Lang = 'pt') => {
  const i = { ...DEFAULT_INPUT, ...over };
  return outputFiles(target, i, planned(i), lang);
};
const text = (target: Target, over: Partial<ConfigInput> = {}, lang: Lang = 'pt') => files(target, over, lang)[0].text;
const names = (target: Target, lang: Lang = 'pt') => files(target, {}, lang).map((f) => f.name);

const K8S = `apiVersion: apps/v1
kind: Deployment
metadata:
  name: minha-app
spec:
  selector:
    matchLabels:
      app: minha-app
  template:
    metadata:
      labels:
        app: minha-app
    spec:
      containers:
        - name: minha-app
          image: registry.example.com/minha-app:1.0.0
          env:
            # O -Xmx foi calculado para este limite de memória: se mudar um, refaça o outro.
            - name: JAVA_TOOL_OPTIONS
              value: "-Xmx1536m -XX:+UseG1GC -XX:+ExitOnOutOfMemoryError"
          resources:
            requests:
              cpu: 2000m
              memory: 2048Mi
            limits:
              cpu: 2000m
              memory: 2048Mi
`;

const VALUES = `# O -Xmx foi calculado para este limite de memória: se mudar um, refaça o outro.
env:
  - name: JAVA_TOOL_OPTIONS
    value: "-Xmx1536m -XX:+UseG1GC -XX:+ExitOnOutOfMemoryError"
resources:
  requests:
    cpu: 2000m
    memory: 2048Mi
  limits:
    cpu: 2000m
    memory: 2048Mi
`;

const TEMPLATE = `          {{- with .Values.env }}
          env:
            {{- toYaml . | nindent 12 }}
          {{- end }}
`;

const SERVICE = `[Unit]
Description=minha-app
Wants=network-online.target
After=network-online.target

[Service]
User=minha-app
# O -Xmx foi calculado para este MemoryMax: se mudar um, refaça o outro.
ExecStart=/usr/bin/java -Xmx1536m -XX:+UseG1GC -XX:+ExitOnOutOfMemoryError -jar /opt/minha-app/app.jar
MemoryMax=2048M
CPUQuota=200%
Restart=on-failure
# O processo termina com 143 quando recebe o SIGTERM do systemctl stop.
SuccessExitStatus=143

[Install]
WantedBy=multi-user.target
`;

describe('JVM', () => {
  it('writes the Kubernetes file', () => {
    expect(files('kubernetes')).toEqual([{ name: 'deployment.yaml', text: K8S }]);
  });
  it('writes the Helm values and the template lines', () => {
    expect(files('helm')).toEqual([
      { name: 'values.yaml', text: VALUES },
      { name: 'templates/deployment.yaml', text: TEMPLATE },
    ]);
  });
  it('writes the systemd unit', () => {
    expect(files('systemd')).toEqual([{ name: 'minha-app.service', text: SERVICE }]);
  });
});

const NATIVE_K8S = K8S.replace(
  /          env:\n[\s\S]*?(?=          resources:)/,
  `          # O -Xmx foi calculado para este limite de memória: se mudar um, refaça o outro.
          args:
            - "-Xmx1632m"
            - "-XX:+ExitOnOutOfMemoryError"
`,
);
const NATIVE_VALUES = VALUES.replace(
  /env:\n[\s\S]*?(?=resources:)/,
  `args:
  - "-Xmx1632m"
  - "-XX:+ExitOnOutOfMemoryError"
`,
);
const NATIVE_TEMPLATE = TEMPLATE.replace('.Values.env', '.Values.args').replace('env:', 'args:');
const NATIVE_SERVICE = SERVICE.replace(/ExecStart=.*/, 'ExecStart=/opt/minha-app/minha-app -Xmx1632m -XX:+ExitOnOutOfMemoryError');

describe('native', () => {
  const native = { app: 'native' } as const;

  it('passes the options as args in Kubernetes', () => {
    expect(text('kubernetes', native)).toBe(NATIVE_K8S);
  });
  it('passes the options as args in Helm', () => {
    expect(files('helm', native).map((f) => f.text)).toEqual([NATIVE_VALUES, NATIVE_TEMPLATE]);
  });
  it('runs the executable in systemd, with the exit status of a normal stop', () => {
    expect(text('systemd', native)).toBe(NATIVE_SERVICE);
  });
});

describe('English', () => {
  const en = (s: string) => s
    .replaceAll('minha-app', 'my-app')
    .replace(/# O -Xmx.*limite de memória.*/, '# -Xmx was computed for this memory limit: if you change one, redo the other.')
    .replace(/# O -Xmx.*MemoryMax.*/, '# -Xmx was computed for this MemoryMax: if you change one, redo the other.')
    .replace(/# O processo.*/, '# The process exits with 143 when systemctl stop sends SIGTERM.');

  it('changes the app name and the comments', () => {
    expect(text('kubernetes', {}, 'en')).toBe(en(K8S));
    expect(text('helm', {}, 'en')).toBe(en(VALUES));
    expect(text('systemd', {}, 'en')).toBe(en(SERVICE));
    expect(names('systemd', 'en')).toEqual(['my-app.service']);
  });
  it('changes them on native too', () => {
    const native = { app: 'native' } as const;
    expect(text('kubernetes', native, 'en')).toBe(en(NATIVE_K8S));
    expect(files('helm', native, 'en').map((f) => f.text)).toEqual([en(NATIVE_VALUES), NATIVE_TEMPLATE]);
    expect(text('systemd', native, 'en')).toBe(en(NATIVE_SERVICE));
    expect(files('systemd', native, 'en')[0].name).toBe('my-app.service');
  });
});

describe('CPU', () => {
  it('writes a fraction of a CPU in millicores and in percent', () => {
    expect(text('kubernetes', { cpu: 0.5 }).match(/cpu: .*/g)).toEqual(['cpu: 500m', 'cpu: 500m']);
    expect(text('helm', { cpu: 0.5 }).match(/cpu: .*/g)).toEqual(['cpu: 500m', 'cpu: 500m']);
    expect(text('systemd', { cpu: 0.5 })).toContain('\nCPUQuota=50%\n');
  });
  it('drops both limits without a CPU limit and keeps the request', () => {
    const over = { limitCpu: false };
    const container = parse(text('kubernetes', over)).spec.template.spec.containers[0];
    for (const resources of [container.resources, parse(text('helm', over)).resources]) {
      expect(resources).toEqual({ requests: { cpu: '2000m', memory: '2048Mi' }, limits: { memory: '2048Mi' } });
    }
    expect(text('systemd', over)).not.toContain('CPUQuota');
    expect(text('systemd', over)).toContain('-XX:ActiveProcessorCount=2 -jar');
  });
});

describe('every planned input', () => {
  const cases = configSweep().flatMap((i) => {
    const p = planConfig(i);
    return p.ok ? (['pt', 'en'] as Lang[]).map((lang) => ({ i, p, lang })) : [];
  });

  it('gives YAML whose memory and options match the plan', () => {
    // One language: parsing is slow, and the exact texts above cover the other.
    const pt = cases.filter((c) => c.lang === 'pt');
    expect(pt.length).toBeGreaterThan(0);
    for (const { i, p, lang } of pt) {
      const container = parse(outputFiles('kubernetes', i, p, lang)[0].text).spec.template.spec.containers[0];
      for (const spec of [container, parse(outputFiles('helm', i, p, lang)[0].text)]) {
        expect(spec.resources.limits.memory).toBe(`${p.limitMb}Mi`);
        expect(spec.resources.requests.memory).toBe(`${p.limitMb}Mi`);
        const options = i.app === 'jvm' ? spec.env[0].value : spec.args.join(' ');
        expect(options).toBe(p.options.join(' '));
      }
    }
  });
  it('gives text without holes or tabs', () => {
    for (const { i, p, lang } of cases) {
      for (const target of ['kubernetes', 'helm', 'systemd'] as Target[]) {
        for (const file of outputFiles(target, i, p, lang)) {
          expect(file.text).not.toMatch(/NaN|undefined|null|\t/);
          expect(file.text).toMatch(/[^\n]\n$/);
        }
      }
    }
  });
  // systemd has no inline comments: anything after a value would become part of it.
  it('gives systemd lines that are only Key=value', () => {
    for (const { i, p, lang } of cases) {
      const directives = outputFiles('systemd', i, p, lang)[0].text
        .split('\n')
        .filter((line) => line !== '' && !/^(#|\[\w+\]$)/.test(line));
      for (const line of directives) expect(line).toMatch(/^[A-Za-z]+=[^#;]*[^#;\s]$/);
    }
  });
});
