<script lang="ts">
  import { LIMITS, parseForm, readForm, type NumberField } from '../../config/form';
  import { ct } from '../../config/strings';
  import { detectLang } from '../../i18n/i18n';
  import type { Lang } from '../../i18n/types';
  import InputForm from './InputForm.svelte';
  import ResultView from './ResultView.svelte';

  let { search = location.search }: { search?: string } = $props();

  const LANGS: Lang[] = ['pt', 'en'];
  // Initial values only: the page does not follow the URL afterwards.
  // svelte-ignore state_referenced_locally
  const start = parseForm(new URLSearchParams(search));
  let raw = $state(start.raw);
  let lang = $state<Lang>(start.lang ?? detectLang(navigator.language));

  const form = $derived(readForm(raw));
  /** The sentence of each field in error. */
  const messages = $derived.by(() => {
    const out: Partial<Record<NumberField, string>> = {};
    for (const field of Object.keys(form.errors) as NumberField[]) {
      const error = form.errors[field]!;
      const [min, max] = field === 'cpu' ? LIMITS.cpu : field === 'memMb' ? LIMITS.memMb[raw.app] : LIMITS.measured;
      const decimal = (n: number) => (lang === 'pt' ? String(n).replace('.', ',') : String(n));
      out[field] = ct(
        error === 'number' && field === 'cpu' ? 'error.cpu.number' : `error.${error}`,
        lang, { min: decimal(min), max: decimal(max) },
      );
    }
    return out;
  });

  $effect(() => { document.documentElement.lang = lang; });
</script>

<svelte:head><title>{ct('title', lang)}</title></svelte:head>

<div class="page" data-testid="config-root" {lang}>
  <header>
    <div class="title">
      <h1>{ct('title', lang)}</h1>
      <p>{ct('note', lang)}</p>
    </div>
    <!-- a new tab: inside an iframe the visualizer would not fit in this frame -->
    <a href="index.html?lang={lang}" target="_blank" rel="noopener">{ct('link.visualizer', lang)}</a>
    <div class="langs" role="group" aria-label={ct('lang', lang)}>
      {#each LANGS as l (l)}
        <button type="button" aria-pressed={lang === l} onclick={() => (lang = l)}>{l.toUpperCase()}</button>
      {/each}
    </div>
  </header>
  <main>
    <InputForm bind:raw {messages} {lang} />
    <ResultView input={form.input} {messages} {lang} />
  </main>
  <footer>{ct('private', lang)}</footer>
</div>

<style>
  .page {
    container-type: inline-size; background: #0b1120; color: #e5e7eb;
    font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; font-size: 13px; line-height: 1.4;
  }
  .page :global(*), .page :global(*::before), .page :global(*::after) { box-sizing: border-box; }
  header, main, footer { padding: 8px 8px 0; }
  header { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
  .title { flex: 1; min-width: 0; }
  h1, p { margin: 0; }
  h1 { font-size: 16px; }
  .langs { display: flex; gap: 2px; }
  button {
    font: inherit; font-size: 12px; color: #e5e7eb; background: #374151; border: 0; border-radius: 6px;
    padding: 4px 8px; cursor: pointer;
  }
  button:hover { background: #4b5563; }
  button[aria-pressed='true'] { background: #2563eb; color: #fff; }
  a { color: #93c5fd; font-size: 12px; }
  button:focus-visible, a:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
  main { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; align-items: start; }
  footer { padding-bottom: 8px; }
  p, footer { font-size: 12px; color: #9ca3af; }
  @container (min-width: 760px) {
    main { grid-template-columns: minmax(0, 300px) minmax(0, 1fr); }
  }
</style>
