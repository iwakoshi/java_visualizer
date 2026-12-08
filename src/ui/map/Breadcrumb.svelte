<script lang="ts">
  import type { BlockId } from '../../engine/types';
  import { t } from '../../i18n/i18n';
  import { getJv } from '../context';

  let { block, onRoot }: { block: BlockId | null; onRoot: () => void } = $props();

  const jv = getJv();
  const lang = $derived(jv.lang);
</script>

<nav aria-label={t('map.nav', lang)} data-testid="breadcrumb">
  <ol>
    <li>
      {#if block}
        <button type="button" onclick={onRoot}>JVM</button>
      {:else}
        <span aria-current="page">JVM</span>
      {/if}
    </li>
    {#if block}
      <li aria-current="page"><span class="sep" aria-hidden="true">{' › '}</span>{t(`block.${block}`, lang)}</li>
    {/if}
  </ol>
</nav>

<style>
  ol { display: flex; flex-wrap: wrap; align-items: baseline; margin: 0; padding: 0; list-style: none; font-family: ui-monospace, Menlo, monospace; font-size: 12px; color: #93c5fd; }
  li[aria-current='page'], span[aria-current='page'] { color: #e5e7eb; }
  .sep { color: #6b7280; white-space: pre; }
  button { font: inherit; color: #93c5fd; background: none; border: 0; padding: 0; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
  button:focus-visible { outline: 2px solid #93c5fd; outline-offset: 2px; border-radius: 2px; }
</style>
