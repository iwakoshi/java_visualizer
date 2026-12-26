// Sizing result → text of each file. Pure. The app name, image and paths are obvious placeholders.
import type { Lang } from '../i18n/types';
import type { ConfigInput, ConfigPlan } from './model';

export type Target = 'kubernetes' | 'helm' | 'systemd';
export interface OutputFile { name: string; text: string }  // text ends with one newline

export const APP_NAME: Record<Lang, string> = { pt: 'minha-app', en: 'my-app' };

const COMMENTS: Record<Lang, { memoryLimit: string; memoryMax: string; exit143: string }> = {
  pt: {
    memoryLimit: '# O -Xmx foi calculado para este limite de memória: se mudar um, refaça o outro.',
    memoryMax: '# O -Xmx foi calculado para este MemoryMax: se mudar um, refaça o outro.',
    exit143: '# O processo termina com 143 quando recebe o SIGTERM do systemctl stop.',
  },
  en: {
    memoryLimit: '# -Xmx was computed for this memory limit: if you change one, redo the other.',
    memoryMax: '# -Xmx was computed for this MemoryMax: if you change one, redo the other.',
    exit143: '# The process exits with 143 when systemctl stop sends SIGTERM.',
  },
};

const lines = (all: string[]): string => `${all.join('\n')}\n`;
const indent = (by: number, all: string[]): string[] => all.map((line) => ' '.repeat(by) + line);

/** The options as the container receives them: an env variable on the JVM, args on native. */
function optionLines(i: ConfigInput, p: ConfigPlan): string[] {
  return i.app === 'jvm'
    ? ['env:', '  - name: JAVA_TOOL_OPTIONS', `    value: "${p.options.join(' ')}"`]
    : ['args:', ...p.options.map((o) => `  - "${o}"`)];
}

function resourceLines(i: ConfigInput, p: ConfigPlan): string[] {
  const cpu = `    cpu: ${Math.round(i.cpu * 1000)}m`;
  const memory = `    memory: ${p.limitMb}Mi`;
  return [
    'resources:',
    '  requests:', cpu, memory,
    '  limits:', ...(i.limitCpu ? [cpu] : []), memory,
  ];
}

function kubernetes(i: ConfigInput, p: ConfigPlan, lang: Lang): OutputFile[] {
  const name = APP_NAME[lang];
  const comment = COMMENTS[lang].memoryLimit;
  const [key, ...value] = optionLines(i, p);
  // On the JVM the comment sits inside env, next to the variable it is about.
  const options = i.app === 'jvm' ? [key, `  ${comment}`, ...value] : [comment, key, ...value];
  return [{
    name: 'deployment.yaml',
    text: lines([
      'apiVersion: apps/v1',
      'kind: Deployment',
      'metadata:',
      `  name: ${name}`,
      'spec:',
      '  selector:',
      '    matchLabels:',
      `      app: ${name}`,
      '  template:',
      '    metadata:',
      '      labels:',
      `        app: ${name}`,
      '    spec:',
      '      containers:',
      `        - name: ${name}`,
      `          image: registry.example.com/${name}:1.0.0`,
      ...indent(10, [...options, ...resourceLines(i, p)]),
    ]),
  }];
}

function helm(i: ConfigInput, p: ConfigPlan, lang: Lang): OutputFile[] {
  const key = i.app === 'jvm' ? 'env' : 'args';
  return [
    { name: 'values.yaml', text: lines([COMMENTS[lang].memoryLimit, ...optionLines(i, p), ...resourceLines(i, p)]) },
    // `helm create` renders resources, but neither env nor args.
    {
      name: 'templates/deployment.yaml',
      text: lines(indent(10, [`{{- with .Values.${key} }}`, `${key}:`, '  {{- toYaml . | nindent 12 }}', '{{- end }}'])),
    },
  ];
}

function systemd(i: ConfigInput, p: ConfigPlan, lang: Lang): OutputFile[] {
  const name = APP_NAME[lang];
  const jvm = i.app === 'jvm';
  const options = p.options.join(' ');
  return [{
    name: `${name}.service`,
    text: lines([
      '[Unit]',
      `Description=${name}`,
      'Wants=network-online.target',
      'After=network-online.target',
      '',
      '[Service]',
      `User=${name}`,
      COMMENTS[lang].memoryMax,
      jvm ? `ExecStart=/usr/bin/java ${options} -jar /opt/${name}/app.jar` : `ExecStart=/opt/${name}/${name} ${options}`,
      `MemoryMax=${p.limitMb}M`,
      ...(i.limitCpu ? [`CPUQuota=${Math.round(i.cpu * 100)}%`] : []),
      'Restart=on-failure',
      // Native too: GraalVM 25 installs exit handlers by default.
      COMMENTS[lang].exit143,
      'SuccessExitStatus=143',
      '',
      '[Install]',
      'WantedBy=multi-user.target',
    ]),
  }];
}

const WRITERS = { kubernetes, helm, systemd };

/** Helm returns two: values.yaml, then the lines for deployment.yaml. The others return one. */
export function outputFiles(target: Target, i: ConfigInput, p: ConfigPlan, lang: Lang): OutputFile[] {
  return WRITERS[target](i, p, lang);
}
