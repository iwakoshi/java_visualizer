<script lang="ts">
  import { onMount } from 'svelte';
  import { toQuery } from '../../embed/params';
  import { jfrEvents } from '../../engine/jfr';
  import { t } from '../../i18n/i18n';
  import { getJv } from '../context';
  import { chosenEvent } from '../timeline/selection';

  let { onClose }: { onClose: () => void } = $props();

  const jv = getJv();
  const lang = $derived(jv.lang);
  const uid = $props.id();
  const CLOSE_SCRIPT = '<' + '/script>';

  // The clock owns "now": config.t does not follow playback.
  const lane = $derived(jv.timeline.lanes.find((l) => l.lane === jv.config.lane)!);
  /** The chosen event only while the timeline shows it: a leftover one stays out of the link. */
  const ev = $derived(chosenEvent(jv.config.ev, jfrEvents(lane), jv.timeline, jv.clock.storyMs)?.id ?? null);
  const query = $derived(toQuery({ ...$state.snapshot(jv.config), ev, t: jv.clock.storyMs }));
  // A web component on a third-party page passes its own base; the app and embed pages use theirs.
  const base = jv.shareBase ?? location.href;
  const embedUrl = $derived(`${new URL('embed.html', base).href}${query ? `?${query}` : ''}`);
  const scriptUrl = new URL('wc/jvm-visualizer.js', base).href;
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

  const iframeSnippet = $derived([
    `<iframe src="${esc(embedUrl)}" style="width:100%;border:0" loading="lazy"></iframe>`,
    '<script>',
    "addEventListener('message', function (e) {",
    "  if (!e.data || e.data.type !== 'jvm-visualizer:height') return;",
    "  if (typeof e.data.height !== 'number' || !isFinite(e.data.height) || e.data.height <= 0) return;",
    "  var f = document.querySelectorAll('iframe');",
    "  for (var i = 0; i < f.length; i++) if (f[i].contentWindow === e.source) f[i].style.height = e.data.height + 'px';",
    '});',
    CLOSE_SCRIPT,
  ].join('\n'));

  const wcSnippet = $derived.by(() => {
    const attrs = [...new URLSearchParams(query)].map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
    return `<script type="module" src="${esc(scriptUrl)}">${CLOSE_SCRIPT}\n<jvm-visualizer${attrs}></jvm-visualizer>`;
  });

  const FIELDS = $derived([
    { id: 'link', label: t('share.link', lang), value: embedUrl, rows: 3 },
    { id: 'iframe', label: t('share.iframe', lang), value: iframeSnippet, rows: 8 },
    { id: 'wc', label: t('share.wc', lang), value: wcSnippet, rows: 3 },
  ]);

  let copied = $state<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let dialog: HTMLDivElement;
  let opener: Element | null = null;
  const areas: Record<string, HTMLTextAreaElement | undefined> = {};

  async function copy(id: string, value: string) {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        ok = true;
      }
    } catch { /* fall through to manual selection */ }
    if (!ok) {
      areas[id]?.focus();
      areas[id]?.select();
      return;
    }
    copied = id;
    clearTimeout(timer);
    timer = setTimeout(() => (copied = null), 2000);
  }

  function focusables(): HTMLElement[] {
    return [...dialog.querySelectorAll<HTMLElement>('button, textarea')];
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
    } else if (e.key === 'Tab') {
      const list = focusables();
      const root = dialog.getRootNode() as Document | ShadowRoot;
      const i = list.indexOf(root.activeElement as HTMLElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); list[list.length - 1]?.focus(); }
      else if (!e.shiftKey && i === list.length - 1) { e.preventDefault(); list[0]?.focus(); }
    }
  }

  onMount(() => {
    opener = (dialog.getRootNode() as Document | ShadowRoot).activeElement;
    dialog.querySelector<HTMLElement>('button')?.focus();
    return () => {
      clearTimeout(timer);
      (opener as HTMLElement | null)?.focus?.();
    };
  });
</script>

<div class="backdrop" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
  <div
    class="dialog" role="dialog" aria-modal="true" aria-labelledby="{uid}-title" tabindex="-1"
    data-testid="share-dialog" bind:this={dialog} onkeydown={onKey}
  >
    <header>
      <h2 id="{uid}-title">{t('share.title', lang)}</h2>
      <button type="button" class="btn" onclick={onClose}>{t('share.close', lang)}</button>
    </header>
    <p class="note">{t('share.note', lang)}</p>
    {#each FIELDS as f (f.id)}
      <div class="field">
        <label for="{uid}-{f.id}">{f.label}</label>
        <textarea id="{uid}-{f.id}" readonly rows={f.rows} value={f.value} bind:this={areas[f.id]} spellcheck="false"></textarea>
        <div class="row">
          <button type="button" class="btn primary" onclick={() => copy(f.id, f.value)}>{t('share.copy', lang)}</button>
          <span class="fb" role="status">{copied === f.id ? t('share.copied', lang) : ''}</span>
        </div>
      </div>
    {/each}
  </div>
</div>

<style>
  .backdrop {
    position: fixed; inset: 0; z-index: 20; display: flex; align-items: center; justify-content: center;
    background: rgba(2, 6, 23, .7); padding: 12px;
  }
  .dialog {
    width: min(640px, 100%); max-height: 100%; overflow: auto; background: #1f2937; color: #e5e7eb;
    border: 1px solid #374151; border-radius: 10px; padding: 12px 14px;
  }
  header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  h2 { margin: 0; font-size: 15px; }
  .note { margin: 6px 0 10px; color: #9ca3af; font-size: 12px; }
  .field { margin-bottom: 10px; }
  label { display: block; font-size: 12px; font-weight: 600; margin-bottom: 4px; }
  textarea {
    width: 100%; resize: vertical; background: #0b1120; color: #e5e7eb; border: 1px solid #374151;
    border-radius: 6px; padding: 6px 8px; font: 11px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  }
  .row { display: flex; align-items: center; gap: 8px; margin-top: 4px; }
  .fb { color: #34d399; font-size: 12px; }
  .btn {
    font: inherit; font-size: 12px; color: #e5e7eb; background: #374151; border: 0; border-radius: 6px;
    padding: 4px 10px; cursor: pointer;
  }
  .btn:hover { background: #4b5563; }
  .btn.primary { background: #2563eb; color: #fff; }
  .btn:focus-visible, textarea:focus-visible, .dialog:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
</style>
