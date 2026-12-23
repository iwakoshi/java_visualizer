<script lang="ts">
  import type { LaneId } from '../../engine/types';
  import { t } from '../../i18n/i18n';
  import { getJv } from '../context';
  import Icon from '../Icon.svelte';

  let { lane, block }: { lane: LaneId; block: 'classloading' | 'engine' } = $props();

  const jv = getJv();
  const lang = $derived(jv.lang);
</script>

<section class="moved" data-testid="moved-to-build" aria-label={t('movedToBuild.title', lang)}>
  <h3><Icon name="build" />{t('movedToBuild.title', lang)}</h3>
  <p>{t(`movedToBuild.${block}`, lang)}</p>
  {#if block === 'engine'}<p>{t('movedToBuild.engineBets', lang)}</p>{/if}
  <button type="button" onclick={() => jv.zoomTo(lane, 'native-image')}>
    {t('movedToBuild.open', lang)} <span aria-hidden="true">→</span>
  </button>
</section>

<style>
  .moved {
    display: flex; flex-direction: column; align-items: flex-start; gap: 8px;
    background: #1f2937; border: 1px dashed #fb7185; border-radius: 8px; padding: 14px 16px;
  }
  h3 { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12px; text-transform: uppercase; letter-spacing: .05em; color: #fb7185; }
  p { margin: 0; max-width: 60ch; color: #e5e7eb; font-size: 13px; }
  button {
    font: inherit; font-size: 12px; cursor: pointer; color: #0b1120; background: #fb7185;
    border: 0; border-radius: 6px; padding: 5px 10px; font-weight: 600;
  }
  button:focus-visible { outline: 2px solid #93c5fd; outline-offset: 2px; }
</style>
