<script lang="ts">
  import { onDestroy, tick, untrack } from 'svelte';
  import { formQuery, LIMITS, type NumberField } from '../../config/form';
  import { simulationQuery } from '../../config/links';
  import {
    LIVE_FACTOR, planConfig, type ConfigInput, type ConfigPlan, type ConfigRefusal, type Origin, type Warning,
  } from '../../config/model';
  import { APP_NAME, outputFiles, type Target } from '../../config/outputs';
  import { ct, type ConfigKey } from '../../config/strings';
  import type { Lang } from '../../i18n/types';
  import Panel from '../panels/Panel.svelte';
  import CodeText from './CodeText.svelte';

  /** `input` is null while a field is in error; `messages` then says why. */
  let { input, messages, lang }: {
    input: ConfigInput | null; messages: Partial<Record<NumberField, string>>; lang: Lang;
  } = $props();

  const uid = $props.id();
  const TARGETS: Target[] = ['kubernetes', 'helm', 'systemd'];
  const HELM_NOTES: ConfigKey[] = ['helm.values', 'helm.template'];

  let target = $state<Target>('kubernetes');

  const plan = $derived(input && planConfig(input));
  const problems = $derived.by(() => {
    if (plan?.ok) return [];
    if (plan) return [refusal(plan)];
    return (Object.keys(messages) as NumberField[]).map((f) => `${ct(f, lang)}: ${messages[f]}`);
  });

  /** What a screen reader hears: the short summary or the reason, only once the typing stops. */
  const ANNOUNCE_MS = 600;
  const announcement = $derived(plan?.ok
    ? `${ct('heap', lang)}: ${plan.heapMb} MiB. ${ct('reserve', lang)}: ${plan.reserveMb} MiB. ${ct('limit', lang)}: ${plan.limitMb} MiB.`
    : problems.join(' '));
  let announced = $state(untrack(() => announcement));
  $effect(() => {
    void messages; // new on every keystroke, even when the text stays the same: each one restarts the wait
    const text = announcement;
    const wait = setTimeout(() => (announced = text), ANNOUNCE_MS);
    return () => clearTimeout(wait);
  });

  const files = $derived(input && plan?.ok ? outputFiles(target, input, plan, lang) : []);

  const simulation = $derived(input && plan?.ok ? simulationQuery(input, plan, lang) : null);
  /** This page with the form in its query. The measurements are not in formQuery. */
  const shareLink = $derived.by(() => {
    if (!input || !plan?.ok) return '';
    const url = new URL(location.href);
    url.search = formQuery(input, lang);
    return url.href;
  });
  /** The link the clipboard refused: it is shown to be copied by hand while it is still the link. */
  let refused = $state<string | null>(null);
  let linkField = $state<HTMLInputElement>();

  async function showLink() {
    refused = shareLink;
    await tick();
    linkField?.focus();
    linkField?.select();
  }

  function selectFile(name: string) {
    const block = blocks[name];
    if (!block) return;
    block.focus();
    getSelection()?.selectAllChildren(block);
  }

  function refusal({ reason, minMemMb }: ConfigRefusal): string {
    const over = minMemMb > LIMITS.memMb.jvm[1];
    return ct(over ? `refusal.${reason}.over` : `refusal.${reason}`, lang, { mb: minMemMb });
  }

  function warningText({ id, mb = 0 }: Warning, i: ConfigInput): string {
    const native = i.app === 'native' && (id === 'one-cpu' || id === 'one-cpu-latency' || id === 'cpu-throttled');
    return ct(native ? `warning.${id}.native` : `warning.${id}`, lang, { mb });
  }

  interface Source { key: ConfigKey; href: string }
  interface Reason { id: string; label: ConfigKey; value: string; origin: Origin; text: string; source?: Source }

  const SOURCES = {
    collectors: { key: 'source.collectors', href: 'https://docs.oracle.com/en/java/javase/25/gctuning/available-collectors.html' },
    native: { key: 'source.native', href: 'https://www.graalvm.org/latest/reference-manual/native-image/optimizations-and-performance/MemoryManagement/' },
    cpus: { key: 'source.cpus', href: 'https://github.com/openjdk/jdk/blob/jdk-25-ga/src/hotspot/os/linux/cgroupUtil_linux.cpp' },
  } satisfies Record<string, Source>;

  function reasons(i: ConfigInput, p: ConfigPlan): Reason[] {
    const native = i.app === 'native';
    const option = (prefix: string) => p.options.find((o) => o.startsWith(prefix)) ?? '';
    // A measured reserve below the floor is ours: it is not "the peak you measured".
    const reserve = p.origins.reserve === 'measured' ? 'reason.reserve.measured' : native ? 'reason.reserve.native' : 'reason.reserve';
    const list: Reason[] = [
      {
        id: 'heap', label: 'heap', value: option('-Xmx'), origin: p.origins.heap,
        text: ct(p.origins.heap === 'measured' ? 'reason.heap.measured' : 'reason.heap', lang, { factor: LIVE_FACTOR[i.priority] }),
      },
      { id: 'reserve', label: 'reserve', value: `${p.reserveMb} MiB`, origin: p.origins.reserve, text: ct(reserve, lang) },
      { id: 'limit', label: 'limit', value: `${p.limitMb} MiB`, origin: p.origins.limit, text: ct('reason.limit', lang) },
      {
        id: 'collector', label: 'why.collector', value: native ? 'Serial GC' : option('-XX:+Use'), origin: p.origins.collector,
        text: ct(`collector.${p.collectorWhy}`, lang),
        // Our own choice gets no link: it would read as if the guide said it.
        source: p.origins.collector !== 'guide' ? undefined : native ? SOURCES.native : SOURCES.collectors,
      },
      {
        id: 'oom', label: 'why.oom', value: option('-XX:+Exit'), origin: 'ours',
        text: ct(native ? 'reason.oom.native' : 'reason.oom', lang),
      },
    ];
    if (native) return list;
    const seen = i.limitCpu ? 'cpus' : 'processors';
    return [
      ...list,
      {
        id: seen, label: 'why.cpus', value: i.limitCpu ? String(p.cpus) : option('-XX:Active'),
        origin: i.limitCpu ? 'jvm' : 'ours',
        text: ct(`reason.${seen}`, lang), source: SOURCES.cpus,
      },
    ];
  }

  function onTabKey(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return; // the browser's own, like Alt+Left to go back
    const at = TARGETS.indexOf(target);
    const last = TARGETS.length - 1;
    const to = { ArrowRight: at === last ? 0 : at + 1, ArrowLeft: at === 0 ? last : at - 1, Home: 0, End: last }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    target = TARGETS[to];
    (e.currentTarget as HTMLElement).querySelectorAll<HTMLElement>('[role="tab"]')[to].focus();
  }

  /** The text last copied, so that a file that changed since does not say "copied". */
  let copied = $state<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onDestroy(() => clearTimeout(timer));
  const blocks: Record<string, HTMLElement | undefined> = $state({});

  /** `byHand` leaves the text selected when the clipboard cannot take it. */
  async function copy(text: string, byHand: () => void) {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch { /* fall through to manual selection */ }
    if (!ok) {
      byHand();
      return;
    }
    copied = text;
    clearTimeout(timer);
    timer = setTimeout(() => (copied = null), 2000);
  }
</script>

{#snippet warning(id: string, text: string)}
  <li data-testid="config-warning" data-id={id}><span aria-hidden="true">⚠</span><span><CodeText {text} /></span></li>
{/snippet}

<Panel title={ct('result', lang)} color="#34d399" icon="flag" testid="config-result">
  <div class="result">
    <p class="announced" aria-live="polite" aria-atomic="true">{announced}</p>
    {#if plan?.ok}
      <dl class="summary" data-testid="config-summary">
        <div><dt>{ct('heap', lang)}</dt><dd>{plan.heapMb} <small>MiB</small></dd></div>
        <div><dt>{ct('reserve', lang)}</dt><dd>{plan.reserveMb} <small>MiB</small></dd></div>
        <div><dt>{ct('limit', lang)}</dt><dd>{plan.limitMb} <small>MiB</small></dd></div>
      </dl>
    {:else}
      <div class="refusal" data-testid="config-refusal">
        {#each problems as problem (problem)}<p><span aria-hidden="true">⚠</span><span>{problem}</span></p>{/each}
      </div>
    {/if}

    {#if input && plan?.ok}
      {@const general = plan.warnings.filter((w) => w.id !== 'collector-set')}
      {@const inContainer = target !== 'systemd'}
      {#if general.length > 0}
        <section aria-labelledby="{uid}-warnings">
          <h3 id="{uid}-warnings">{ct('warnings', lang)}</h3>
          <ul class="warnings">
            {#each general as w (w.id)}{@render warning(w.id, warningText(w, input))}{/each}
          </ul>
        </section>
      {/if}

      <div>
        <!-- svelte-ignore a11y_interactive_supports_focus (the tabs take the focus) -->
        <div class="tabs" role="tablist" aria-label={ct('targets', lang)} onkeydown={onTabKey}>
          {#each TARGETS as id (id)}
            <button
              type="button" role="tab" id="{uid}-tab-{id}" aria-controls="{uid}-files"
              aria-selected={target === id} tabindex={target === id ? 0 : -1} onclick={() => (target = id)}
            >{ct(`target.${id}`, lang)}</button>
          {/each}
        </div>
        <div class="files" role="tabpanel" id="{uid}-files" aria-labelledby="{uid}-tab-{target}">
          {#if inContainer && plan.warnings.some((w) => w.id === 'collector-set')}
            <ul class="warnings">
              {@render warning('collector-set', ct('warning.collector-set', lang))}
              {@render warning('image-heap', ct('warning.image-heap', lang))}
            </ul>
          {/if}
          {#if inContainer && input.app === 'native'}<p><CodeText text={ct('native-args', lang)} /></p>{/if}
          <!-- the Helm files have no name, image or path to replace -->
          {#if target !== 'helm'}<p>{ct(`placeholder.${target}`, lang, { app: APP_NAME[lang] })}</p>{/if}
          {#each files as file, n (file.name)}
            <div class="file" data-testid="config-file" data-name={file.name}>
              {#if target === 'helm'}<p><CodeText text={ct(HELM_NOTES[n], lang, { field: input.app === 'native' ? 'args' : 'env' })} /></p>{/if}
              <div class="file-head">
                <span class="name" id="{uid}-file-{n}">{file.name}</span>
                <span class="copied" role="status">{copied === file.text ? ct('copied', lang) : ''}</span>
                <button type="button" aria-label="{ct('copy', lang)} {file.name}" onclick={() => copy(file.text, () => selectFile(file.name))}>{ct('copy', lang)}</button>
              </div>
              <!-- focusable so that the keyboard can scroll it sideways -->
              <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
              <pre tabindex="0" role="region" aria-labelledby="{uid}-file-{n}" bind:this={blocks[file.name]}>{file.text}</pre>
            </div>
          {/each}
        </div>
      </div>

      <div class="links">
        {#if simulation}
          <!-- a new tab: inside an iframe the visualizer would not fit in this frame -->
          <a class="action" href="index.html?{simulation.query}" target="_blank" rel="noopener">{ct('link.simulate', lang)}</a>
          <p>{simulation.approx ? ct('link.simulate.approx', lang) : ''}{ct('link.simulate.note', lang, { ram: simulation.ramGb })}</p>
        {/if}
        <div class="copy-link">
          <button type="button" onclick={() => copy(shareLink, showLink)}>{ct('link.copy', lang)}</button>
          <span class="copied" role="status">{copied === shareLink ? ct('copied', lang) : ''}</span>
        </div>
        <p>{ct('link.copy.note', lang)}</p>
        {#if refused === shareLink}
          <input type="text" readonly aria-label={ct('link.field', lang)} value={shareLink} bind:this={linkField} />
        {/if}
      </div>

      <section aria-labelledby="{uid}-why">
        <h3 id="{uid}-why">{ct('why', lang)}</h3>
        <ul class="reasons">
          {#each reasons(input, plan) as r (r.id)}
            <li data-testid="config-reason" data-id={r.id}>
              <div class="reason-head">
                <strong>{ct(r.label, lang)}</strong>
                <code>{r.value}</code>
                <span class="origin">{ct(`origin.${r.origin}`, lang)}</span>
              </div>
              <p>
                {r.text}
                {#if r.source}<a href={r.source.href} target="_blank" rel="noopener noreferrer">{ct(r.source.key, lang)} ↗</a>{/if}
              </p>
            </li>
          {/each}
        </ul>
      </section>
    {/if}
  </div>
</Panel>

<style>
  .result { position: relative; display: flex; flex-direction: column; gap: 12px; }
  p, ul, dl, dd, h3 { margin: 0; }
  p { overflow-wrap: anywhere; }
  /* only for screen readers */
  .announced { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  ul { padding: 0; list-style: none; }
  h3 { margin-bottom: 6px; font-size: 13px; }
  .summary { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
  .summary > div { background: #111827; border: 1px solid #374151; border-radius: 6px; padding: 6px 8px; }
  dt { color: #9ca3af; }
  dd { font-size: 18px; font-weight: 600; font-variant-numeric: tabular-nums; }
  small { font-size: 11px; font-weight: 400; color: #9ca3af; }
  .refusal { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: #fca5a5; }
  .warnings { display: flex; flex-direction: column; gap: 4px; color: #fcd34d; }
  .warnings li, .refusal p { display: flex; gap: 6px; }
  .warnings li > span:last-child, .refusal p > span:last-child { min-width: 0; }
  .tabs { display: flex; flex-wrap: wrap; gap: 2px; margin-bottom: 8px; }
  button {
    font: inherit; color: #e5e7eb; background: #374151; border: 0; border-radius: 6px; padding: 4px 10px; cursor: pointer;
  }
  button:hover { background: #4b5563; }
  button[aria-selected='true'] { background: #2563eb; color: #fff; }
  .files { display: flex; flex-direction: column; gap: 8px; }
  .files p { color: #d1d5db; }
  .file { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .file-head { display: flex; align-items: center; gap: 8px; }
  .name, pre, .reasons code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .copied { color: #34d399; }
  pre {
    margin: 0; overflow-x: auto; background: #0b1120; border: 1px solid #374151; border-radius: 6px;
    padding: 8px; font-size: 11px; line-height: 1.5;
  }
  .links { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; }
  .links p { color: #9ca3af; }
  .action { background: #374151; color: #e5e7eb; border-radius: 6px; padding: 4px 10px; text-decoration: none; }
  .action:hover { background: #4b5563; }
  .copy-link { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
  .links input {
    width: 100%; font: 11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #e5e7eb;
    background: #111827; border: 1px solid #374151; border-radius: 4px; padding: 5px 6px;
  }
  .reasons { display: flex; flex-direction: column; gap: 8px; }
  .reasons li { border-top: 1px solid #374151; padding-top: 8px; }
  .reason-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; }
  .reasons code { min-width: 0; overflow-wrap: anywhere; }
  .origin { border: 1px solid #4b5563; border-radius: 999px; padding: 0 7px; font-size: 11px; color: #d1d5db; }
  .reasons p { color: #9ca3af; margin-top: 2px; }
  a { color: #93c5fd; }
  button:focus-visible, pre:focus-visible, a:focus-visible, input:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
</style>
