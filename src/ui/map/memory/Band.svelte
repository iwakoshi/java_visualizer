<script lang="ts">
  import type { Snippet } from 'svelte';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';

  let { title, testid, value = '', caption, href, children }:
    { title: string; testid: string; value?: string; caption: string; href: string; children?: Snippet } = $props();

  const jv = getJv();
  const lang = $derived(jv.lang);
</script>

<section class="band" data-testid={testid} aria-label={title}>
  <header>
    <h4>{title}</h4>
    {#if value}<span class="value">{value}</span>{/if}
  </header>
  {@render children?.()}
  <p class="caption">{caption} <a {href} target="_blank" rel="noopener noreferrer">{t('explain.source', lang)} ↗</a></p>
</section>

<style>
  .band { background: #111827; border: 1px solid #374151; border-radius: 8px; padding: 8px 10px; min-width: 0; }
  header { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; margin-bottom: 6px; }
  h4 { margin: 0; font-size: 11px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: #9ca3af; }
  .value { font-family: ui-monospace, Menlo, monospace; font-size: 11px; color: #e5e7eb; }
  .caption { margin: 6px 0 0; font-size: 11px; line-height: 1.45; color: #9ca3af; }
  a { color: #93c5fd; }
  a:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
</style>
