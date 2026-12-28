import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, within } from '@testing-library/svelte';
import { DEFAULT_INPUT, planConfig, type ConfigInput, type ConfigPlan } from '../../src/config/model';
import { outputFiles, type Target } from '../../src/config/outputs';
import ConfigPage from '../../src/ui/config/ConfigPage.svelte';

const FIELD = {
  cpu: 'CPU', mem: 'Memória disponível (MiB)',
  live: 'Heap vivo depois de um GC completo (MiB)', offHeap: 'Pico de memória fora do heap (MiB)',
};

function open(search = '?lang=pt') {
  const r = render(ConfigPage, { props: { search } });
  const field = (name: string) => r.getByLabelText(name) as HTMLInputElement;
  return {
    ...r,
    field,
    type: (name: string, value: string) => fireEvent.input(field(name), { target: { value } }),
    pick: (role: 'radio' | 'tab' | 'checkbox' | 'button', name: string) => fireEvent.click(r.getByRole(role, { name })),
    files: () => r.queryAllByTestId('config-file'),
    fileNames: () => r.queryAllByTestId('config-file').map((f) => f.dataset.name),
    fileText: (i = 0) => r.getAllByTestId('config-file')[i].querySelector('pre')!.textContent,
    ids: (testid: string) => r.queryAllByTestId(testid).map((e) => e.dataset.id),
    warning: (id: string) => r.queryAllByTestId('config-warning').find((e) => e.dataset.id === id)?.textContent ?? null,
    reason: (id: string) => r.getAllByTestId('config-reason').find((e) => e.dataset.id === id)!,
  };
}
const expected = (target: Target, over: Partial<ConfigInput> = {}, lang: 'pt' | 'en' = 'pt') => {
  const i = { ...DEFAULT_INPUT, ...over };
  return outputFiles(target, i, planConfig(i) as ConfigPlan, lang).map((f) => f.text);
};

describe('the configuration page', () => {
  it('shows the starting-point note under the title', () => {
    const p = open();
    const note = p.getByText('Ponto de partida, não benchmark · modelo: JDK 25');
    expect(note.previousElementSibling).toBe(p.getByRole('heading', { level: 1 }));
    expect(note.closest('footer')).toBeNull();
  });

  it('renders without Svelte warnings', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const p = open();
    await p.pick('tab', 'Helm');
    expect(warn.mock.calls).toEqual([]);
    warn.mockRestore();
  });

  it('starts with the default sizing and its Kubernetes file', () => {
    const p = open();
    expect(p.getByTestId('config-summary').textContent).toMatch(/1536.*512.*2048/s);
    expect(p.fileNames()).toEqual(['deployment.yaml']);
    expect(p.fileText()).toBe(expected('kubernetes')[0]);
    expect(p.queryByTestId('config-refusal')).toBeNull();
  });

  it('starts from what the URL says, without the measurements', () => {
    const p = open('?lang=en&app=native&cpu=0.5&mem=256&priority=latency&limitCpu=0&waits=1&live=100');
    expect((p.getByLabelText('Available memory (MiB)') as HTMLInputElement).value).toBe('256');
    expect(p.fileText()).toBe(expected('kubernetes', {
      app: 'native', cpu: 0.5, memMb: 256, priority: 'latency', limitCpu: false, waits: true,
    }, 'en')[0]);
  });

  it('each language shows its own note, title and document language', async () => {
    const p = open();
    expect(p.getByText('Ponto de partida, não benchmark · modelo: JDK 25')).toBeTruthy();
    expect(document.documentElement.lang).toBe('pt');
    await p.pick('button', 'EN');
    expect(p.getByText('A starting point, not a benchmark · model: JDK 25')).toBeTruthy();
    expect(p.getByRole('heading', { level: 1 }).textContent).toBe('Configuration generator');
    expect(p.fileText()).toBe(expected('kubernetes', {}, 'en')[0]);
    expect(document.documentElement.lang).toBe('en');
    expect(document.title).toBe('Configuration generator');
  });
});

describe('an invalid or impossible input', () => {
  it('leaves no file on screen and marks the field', async () => {
    const p = open();
    await p.type(FIELD.mem, '');
    expect(p.files()).toEqual([]);
    expect(p.queryByTestId('config-summary')).toBeNull();
    expect(p.queryAllByTestId('config-warning')).toEqual([]);
    expect(p.queryAllByTestId('config-reason')).toEqual([]);
    const input = p.field(FIELD.mem);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const error = document.getElementById(input.getAttribute('aria-describedby')!)!.textContent!;
    expect(error).toContain('Digite um número inteiro');
    expect(p.getByTestId('config-refusal').textContent).toContain('Digite um número inteiro');

    await p.type(FIELD.mem, '1024');
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(input.getAttribute('aria-describedby')).toBeNull();
    expect(p.fileText()).toBe(expected('kubernetes', { memMb: 1024 })[0]);
  });

  it('says what is wrong with the CPU in the language of the page', async () => {
    const p = open();
    await p.type(FIELD.cpu, '0,3');
    expect(p.getByTestId('config-refusal').textContent).toContain('múltiplos de 0,25');
    await p.type(FIELD.cpu, '99');
    expect(p.getByTestId('config-refusal').textContent).toContain('de 0,25 a 64');
    await p.pick('button', 'EN');
    expect(p.getByTestId('config-refusal').textContent).toContain('from 0.25 to 64');
  });

  it('256 MiB is valid only on native', async () => {
    const p = open();
    await p.type(FIELD.mem, '256');
    expect(p.files()).toEqual([]);
    await p.pick('radio', 'Executável native');
    expect(p.field(FIELD.mem).getAttribute('aria-invalid')).toBeNull();
    expect(p.fileText()).toBe(expected('kubernetes', { app: 'native', memMb: 256 })[0]);
    await p.pick('radio', 'JVM (JDK 25)');
    expect(p.field(FIELD.mem).getAttribute('aria-invalid')).toBe('true');
    expect(p.getByTestId('config-refusal').textContent).toContain('de 512 a 65536');
    expect(p.files()).toEqual([]);
  });

  it('a live heap that does not fit gives the minimum memory, which then works', async () => {
    const p = open();
    await p.type(FIELD.mem, '512');
    await p.type(FIELD.live, '300');
    const text = p.getByTestId('config-refusal').textContent!;
    expect(text).toContain('O heap vivo medido não cabe nesta memória. Mínimo para esta entrada: 768 MiB.');
    expect(p.files()).toEqual([]);
    await p.type(FIELD.mem, '768');
    expect(p.queryByTestId('config-refusal')).toBeNull();
    expect(p.files()).toHaveLength(1);
  });

  it('says when even the minimum is above what the page accepts', async () => {
    const p = open();
    await p.type(FIELD.live, '60000');
    expect(p.getByTestId('config-refusal').textContent).toMatch(/: \d+ MiB, acima do máximo desta página \(65536\)\.$/);
    await p.pick('button', 'EN');
    expect(p.getByTestId('config-refusal').textContent).toMatch(/: \d+ MiB, above this page's maximum \(65536\)\.$/);
  });

});

describe('what is announced', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const live = (p: ReturnType<typeof open>) => p.container.querySelector('[aria-live="polite"]')!.textContent;

  it('waits until the typing stops, while the screen changes at once', async () => {
    const p = open();
    const before = 'Heap: 1536 MiB. Reserva: 512 MiB. Limite: 2048 MiB.';
    expect(live(p)).toBe(before);
    // "4", "40" and "409" give the same error: each keystroke still restarts the wait
    for (const text of ['4', '40', '409']) {
      await p.type(FIELD.mem, text);
      expect(p.getByTestId('config-refusal').textContent).toContain('de 512 a 65536');
      await vi.advanceTimersByTimeAsync(400);
      expect(live(p)).toBe(before);
    }
    await p.type(FIELD.mem, '4096');
    expect(p.getByTestId('config-summary').textContent).toContain('3072');
    await vi.advanceTimersByTimeAsync(400);
    expect(live(p)).toBe(before);
    await vi.advanceTimersByTimeAsync(300);
    expect(live(p)).toBe('Heap: 3072 MiB. Reserva: 1024 MiB. Limite: 4096 MiB.');
  });

  it('is the reason when there is no result', async () => {
    const p = open();
    await p.type(FIELD.mem, 'x');
    await vi.advanceTimersByTimeAsync(700);
    expect(live(p)).toBe('Memória disponível (MiB): Digite um número inteiro, só com dígitos.');
  });

  it('leaves no timer behind', async () => {
    const p = open();
    await p.type(FIELD.mem, '4096');
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    p.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the files', () => {
  it('keep the chosen tab while the input changes, even through an error', async () => {
    const p = open();
    await p.pick('tab', 'Helm');
    expect(p.fileNames()).toEqual(['values.yaml', 'templates/deployment.yaml']);
    await p.type(FIELD.mem, '');
    await p.type(FIELD.mem, '4096');
    expect(p.getByRole('tab', { name: 'Helm' }).getAttribute('aria-selected')).toBe('true');
    expect([p.fileText(0), p.fileText(1)]).toEqual(expected('helm', { memMb: 4096 }));
  });

  it('puts each Helm instruction above its file', async () => {
    const p = open();
    await p.pick('tab', 'Helm');
    const [values, template] = p.files();
    expect(values.textContent).toMatch(/Substitua o resources que já existe.*JAVA_TOOL_OPTIONS/s);
    expect(template.textContent).toMatch(/O modelo do helm create não usa este campo.*toYaml/s);
  });

  it('the Helm template note names the field to merge, as code', async () => {
    const p = open();
    await p.pick('tab', 'Helm');
    const note = () => p.files()[1].querySelector('p')!;
    const code = () => [...note().querySelectorAll('code')].map((c) => c.textContent);
    expect(note().textContent).toContain('se o seu modelo já tem env, junte os dois:');
    expect(code()).toEqual(['helm create', 'env']);
    await p.pick('radio', 'Executável native');
    expect(code()).toEqual(['helm create', 'args']);
    await p.pick('button', 'EN');
    expect(note().textContent).toContain('if your template already has args, merge the two:');
  });

  it('tabs move with the arrow keys, Home and End', async () => {
    const p = open();
    const tab = (name: string) => p.getByRole('tab', { name });
    const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
    tab('Kubernetes').focus();
    await press('ArrowRight');
    expect(document.activeElement).toBe(tab('Helm'));
    expect(p.getByRole('tabpanel', { name: 'Helm' })).toBeTruthy();
    await press('End');
    expect(document.activeElement).toBe(tab('Servidor (systemd)'));
    expect(p.fileNames()).toEqual(['minha-app.service']);
    await press('ArrowRight');
    expect(document.activeElement).toBe(tab('Kubernetes'));
    await press('ArrowLeft');
    expect(document.activeElement).toBe(tab('Servidor (systemd)'));
    await press('Home');
    expect(document.activeElement).toBe(tab('Kubernetes'));
    expect(p.getAllByRole('tab').map((t) => t.tabIndex)).toEqual([0, -1, -1]);
  });

  it('tabs leave the arrows with a modifier to the browser', async () => {
    const p = open();
    const tab = p.getByRole('tab', { name: 'Kubernetes' });
    tab.focus();
    for (const key of ['altKey', 'ctrlKey', 'metaKey', 'shiftKey']) {
      const notPrevented = await fireEvent.keyDown(tab, { key: 'ArrowLeft', [key]: true });
      expect(notPrevented, key).toBe(true);
      expect(tab.getAttribute('aria-selected'), key).toBe('true');
    }
  });

  it('each tab names only the placeholders that its files have', async () => {
    const p = open();
    const line = () => p.queryByText(/^Troque /)?.textContent ?? null;
    expect(line()).toBe('Troque minha-app e a imagem pelos seus.');
    await p.pick('tab', 'Helm');
    expect(line()).toBeNull();
    await p.pick('tab', 'Servidor (systemd)');
    expect(line()).toBe('Troque minha-app, o usuário e os caminhos pelos seus.');
  });

  it('collector-set shows on Kubernetes and Helm, not on systemd nor on native', async () => {
    const p = open();
    expect(p.ids('config-warning')).toContain('collector-set');
    await p.pick('tab', 'Helm');
    expect(p.ids('config-warning')).toContain('collector-set');
    await p.pick('tab', 'Servidor (systemd)');
    expect(p.ids('config-warning')).not.toContain('collector-set');
    await p.pick('tab', 'Kubernetes');
    await p.pick('radio', 'Executável native');
    expect(p.ids('config-warning')).not.toContain('collector-set');
  });

  it('image-heap comes right after collector-set, on Kubernetes and Helm of the JVM only', async () => {
    const p = open();
    const afterCollector = () => {
      const ids = p.ids('config-warning');
      return ids[ids.indexOf('collector-set') + 1];
    };
    expect(afterCollector()).toBe('image-heap');
    expect(p.warning('image-heap')).toContain('Se o comando da imagem ou JDK_JAVA_OPTIONS já define -Xmx, ele vence o daqui');
    await p.pick('tab', 'Helm');
    expect(afterCollector()).toBe('image-heap');
    await p.pick('tab', 'Servidor (systemd)');
    expect(p.ids('config-warning')).not.toContain('image-heap');
    await p.pick('radio', 'Executável native');
    for (const tab of ['Kubernetes', 'Helm', 'Servidor (systemd)']) {
      await p.pick('tab', tab);
      expect(p.ids('config-warning'), tab).not.toContain('image-heap');
    }
  });

  it('native containers say that args replaces CMD', async () => {
    const p = open();
    const note = () => p.queryByText(/substitui o CMD da imagem/);
    expect(note()).toBeNull();
    await p.pick('radio', 'Executável native');
    expect(note()).toBeTruthy();
    await p.pick('tab', 'Helm');
    expect(note()).toBeTruthy();
    await p.pick('tab', 'Servidor (systemd)');
    expect(note()).toBeNull();
  });
});

describe('copying', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const clipboard = (writeText: unknown) => vi.stubGlobal('navigator', { language: 'pt-BR', clipboard: { writeText } });

  it('writes the exact text of the file and says so for a while', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard(writeText);
    const p = open();
    await p.pick('tab', 'Helm');
    await p.pick('button', 'Copiar templates/deployment.yaml');
    expect(writeText.mock.calls).toEqual([[expected('helm')[1]]]);
    await vi.advanceTimersByTimeAsync(0);
    const [values, template] = p.files();
    expect(within(template).getByRole('status').textContent).toBe('Copiado!');
    expect(within(values).getByRole('status').textContent).toBe('');
    await vi.advanceTimersByTimeAsync(2000);
    expect(within(template).getByRole('status').textContent).toBe('');
  });

  it('does not say "copied" about a file that changed since', async () => {
    clipboard(vi.fn().mockResolvedValue(undefined));
    const p = open();
    await p.pick('button', 'Copiar deployment.yaml');
    await vi.advanceTimersByTimeAsync(0);
    expect(within(p.files()[0]).getByRole('status').textContent).toBe('Copiado!');
    await p.type(FIELD.mem, '4096');
    expect(within(p.files()[0]).getByRole('status').textContent).toBe('');
  });

  it.each([
    ['refused', vi.fn().mockRejectedValue(new Error('denied'))], ['missing', undefined],
  ])('selects the text when the clipboard is %s', async (_, writeText) => {
    clipboard(writeText);
    const p = open();
    await p.pick('button', 'Copiar deployment.yaml');
    await vi.advanceTimersByTimeAsync(0);
    expect(getSelection()!.toString()).toBe(expected('kubernetes')[0]);
    expect(within(p.files()[0]).getByRole('status').textContent).toBe('');
  });
});

describe('why these values', () => {
  const ORIGIN = /regra da JVM|medição sua|guia oficial|recomendação nossa/;

  it('lists each value with its origin', () => {
    const p = open();
    expect(p.ids('config-reason')).toEqual(['heap', 'reserve', 'limit', 'collector', 'oom', 'cpus']);
    for (const row of p.getAllByTestId('config-reason')) expect(row.textContent, row.dataset.id).toMatch(ORIGIN);
    expect(p.reason('heap').textContent).toMatch(/-Xmx1536m.*recomendação nossa.*O que sobra da memória/s);
    expect(p.reason('collector').textContent).toMatch(/-XX:\+UseG1GC.*guia oficial/s);
    expect(p.reason('oom').textContent).toMatch(/recomendação nossa/);
    expect(p.reason('cpus').textContent).toMatch(/regra da JVM/);
    expect(within(p.reason('collector')).getByRole('link').getAttribute('href')).toContain('available-collectors.html');
    expect(within(p.reason('cpus')).getByRole('link').getAttribute('href')).toContain('cgroupUtil_linux.cpp');
  });

  it('explains ActiveProcessorCount without a CPU limit', async () => {
    const p = open();
    await p.pick('checkbox', 'Limitar CPU');
    expect(p.ids('config-reason')).toEqual(['heap', 'reserve', 'limit', 'collector', 'oom', 'processors']);
    expect(p.reason('processors').textContent).toMatch(/-XX:ActiveProcessorCount=2.*recomendação nossa/s);
    expect(within(p.reason('processors')).getByRole('link').getAttribute('href')).toContain('cgroupUtil_linux.cpp');
  });

  it.each([
    ['cpu=1&priority=latency', 'Com um processador só, preferimos o Serial'],
    ['priority=footprint', 'O Serial é o que menos gasta'],
    ['priority=latency', 'preferimos o G1'],
  ])('does not link the guide for a collector that is our choice: %s', (query, text) => {
    const row = open(`?lang=pt&${query}`).reason('collector');
    expect(row.textContent).toContain('recomendação nossa');
    expect(row.textContent).toContain(text);
    expect(within(row).queryByRole('link')).toBeNull();
  });

  it('on native lists heap, reserve, limit, collector and exit on out of memory', async () => {
    const p = open();
    await p.pick('radio', 'Executável native');
    expect(p.ids('config-reason')).toEqual(['heap', 'reserve', 'limit', 'collector', 'oom']);
    expect(p.reason('oom').textContent).toMatch(/-XX:\+ExitOnOutOfMemoryError.*recomendação nossa.*Encerra o processo.*GraalVM 25/s);
    expect(p.reason('collector').textContent).toContain('O padrão da native image é o Serial GC.');
    expect(within(p.reason('collector')).getByRole('link').getAttribute('href')).toContain('graalvm.org');
  });

  it('says what came from the measurements', async () => {
    const p = open();
    await p.type(FIELD.live, '200');
    await p.type(FIELD.offHeap, '220');
    expect(p.getByTestId('config-summary').textContent).toMatch(/608.*264.*896/s);
    expect(p.reason('heap').textContent).toMatch(/medição sua.*3 vezes o heap vivo/s);
    expect(p.reason('reserve').textContent).toMatch(/medição sua.*O pico que você mediu mais 20%/s);
    expect(p.reason('limit').textContent).toContain('medição sua');
    expect(p.warning('no-measurements')).toBeNull();
    await p.type(FIELD.offHeap, '');
    expect(p.reason('limit').textContent).toContain('recomendação nossa');
  });

  it('says that a heap smaller than wanted is only what fits', async () => {
    const p = open();
    await p.type(FIELD.mem, '1024');
    await p.type(FIELD.live, '600');
    expect(p.getByTestId('config-summary').textContent).toMatch(/768.*256.*1024/s);
    expect(p.warning('memory-short')).toBeTruthy();
    expect(p.reason('heap').textContent).toMatch(/recomendação nossa.*O que sobra da memória depois da reserva/s);
    expect(p.reason('limit').textContent).toContain('recomendação nossa');
  });

  it('does not credit the measurement for a reserve that came from the floor', async () => {
    const p = open();
    await p.type(FIELD.offHeap, '10');
    expect(p.warning('reserve-floor')).toContain('128 MiB de reserva');
    expect(p.reason('reserve').textContent).toMatch(/recomendação nossa/);
    expect(p.reason('reserve').textContent).not.toContain('O pico que você mediu');
  });
});

describe('texts that differ on native', () => {
  it.each([
    ['cpu=1', 'one-cpu', 'o GC e o JIT', 'a app e o GC disputam'],
    ['cpu=1&priority=latency', 'one-cpu-latency', 'dê 2 CPUs ou mais', 'padrão da native image'],
    ['cpu=0.5', 'cpu-throttled', 'a JVM conta 1', 'Abaixo de 1 CPU, o limite freia o processo.'],
  ])('%s: %s', (query, id, jvm, native) => {
    const onJvm = open(`?lang=pt&${query}`);
    expect(onJvm.warning(id)).toContain(jvm);
    onJvm.unmount();
    const onNative = open(`?lang=pt&app=native&${query}`);
    expect(onNative.warning(id)).toContain(native);
    expect(onNative.warning(id)).not.toMatch(/JIT|JVM/);
  });

  it('reserve and the help of the measurements', async () => {
    const p = open();
    expect(p.reason('reserve').textContent).toContain('metaspace');
    expect(p.getByText(/GC\.run pausa a app/).textContent).toMatch(/Some o "used" de cada geração.*divida por 1024 se estiver em K/);
    await p.pick('radio', 'Executável native');
    expect(p.reason('reserve').textContent).toContain('Espaço para o próprio executável, pilhas e buffers.');
    expect(p.queryByText(/GC\.run pausa a app/)).toBeNull();
    expect(p.getByText(/Na native, deixe vazio se não tiver a medição/)).toBeTruthy();
    expect(p.getByText(/VmHWM/).textContent).toMatch(/em kB \(divida por 1024\) e já inclui o heap/);
  });
});

describe('texts with code and values', () => {
  it('the help of the JVM asks for the native memory in MB', () => {
    const code = (lang: string) => {
      const p = open(`?lang=${lang}`);
      const texts = [...p.container.querySelectorAll('.help code')].map((c) => c.textContent);
      p.unmount();
      return texts;
    };
    for (const lang of ['pt', 'en']) expect(code(lang)).toContain('jcmd <pid> VM.native_memory summary scale=MB');
  });
  it('render code as <code> and leave no mark or hole behind', () => {
    const p = open('?lang=pt&waits=1&cpu=1');
    const code = [...p.container.querySelectorAll('code')].map((c) => c.textContent);
    expect(code).toEqual(expect.arrayContaining(['jcmd <pid> GC.run', 'spring.threads.virtual.enabled=true', '@RunOnVirtualThread']));
    expect(p.container.textContent).not.toMatch(/`|\{\w+\}/);
  });
});

describe('the links', () => {
  afterEach(() => vi.unstubAllGlobals());
  const clipboard = (writeText: unknown) => vi.stubGlobal('navigator', { language: 'pt-BR', clipboard: { writeText } });
  const link = (p: ReturnType<typeof open>, name: string) => p.getByRole('link', { name }) as HTMLAnchorElement;

  it('the header opens the visualizer in a new tab, in the language of the page', async () => {
    const p = open();
    const a = link(p, 'Abrir o visualizador');
    expect(a.getAttribute('href')).toBe('index.html?lang=pt');
    expect([a.target, a.rel]).toEqual(['_blank', 'noopener']);
    await p.pick('button', 'EN');
    expect(link(p, 'Open the visualizer').getAttribute('href')).toBe('index.html?lang=en');
  });

  it('"see in the simulation" opens a new tab and says what differs', async () => {
    const p = open();
    const a = link(p, 'Ver na simulação');
    expect(a.getAttribute('href')).toBe('index.html?lanes=traditional&lane=traditional&lang=pt&cores=2&cpuLimit=2&gc=g1');
    expect([a.target, a.rel]).toEqual(['_blank', 'noopener']);
    const note = 'A simulação usa 2 GB e heap de 25% da memória; os números dela são ilustrativos.';
    expect(p.getByText(note)).toBeTruthy();
    await p.type(FIELD.mem, '896');
    expect(p.getByText(`Aproximação: ${note.replace('2 GB', '1 GB')}`)).toBeTruthy();
  });

  it('"copy link" copies this page with resources and preferences, never the measurements', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard(writeText);
    const p = open();
    await p.type(FIELD.live, '200');
    await p.type(FIELD.offHeap, '220');
    await p.type(FIELD.cpu, '4');
    await p.pick('button', 'Copiar link');
    expect(writeText).toHaveBeenCalledWith(`${location.origin}${location.pathname}?cpu=4&lang=pt`);
    await vi.waitFor(() => expect(p.getByText('Copiado!')).toBeTruthy());
    expect(p.getByText('Leva recursos e preferências. Suas medições ficam de fora.')).toBeTruthy();
    expect(p.queryByLabelText('Link desta configuração')).toBeNull();
  });

  it('shows the link selected when the clipboard is not allowed, until the input changes', async () => {
    clipboard(vi.fn().mockRejectedValue(new Error('denied')));
    const p = open();
    await p.pick('button', 'Copiar link');
    const field = await p.findByLabelText('Link desta configuração') as HTMLInputElement;
    expect(field.readOnly).toBe(true);
    expect(field.value).toBe(`${location.origin}${location.pathname}?lang=pt`);
    await vi.waitFor(() => expect(document.activeElement).toBe(field));
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, field.value.length]);
    await p.type(FIELD.cpu, '4');
    expect(p.queryByLabelText('Link desta configuração')).toBeNull();
  });

  it('an invalid or impossible input has neither link', async () => {
    const p = open();
    for (const [field, value] of [[FIELD.cpu, 'x'], [FIELD.live, '5000']]) {
      await p.type(field, value);
      expect(p.queryByRole('link', { name: 'Ver na simulação' })).toBeNull();
      expect(p.queryByRole('button', { name: 'Copiar link' })).toBeNull();
      await p.type(FIELD.cpu, '2');
    }
  });
});
