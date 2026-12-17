<script lang="ts">
  import type { LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';

  let { lane, text }: { lane: LaneId; text: string } = $props();
  const jv = getJv();
  const lang = $derived(jv.lang);
</script>

<div class="from-build">
  <strong>{t('mem.fromBuild', lang)}</strong>
  <p>{text}</p>
  <button type="button" onclick={() => jv.zoomTo(lane, 'native-image')}>{t('movedToBuild.open', lang)} <span aria-hidden="true">→</span></button>
</div>

<style>
  .from-build { border: 1px dashed #fb7185; border-radius: 6px; padding: 6px 8px; }
  strong { color: #fb7185; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; }
  p { margin: 4px 0; font-size: 12px; color: #e5e7eb; }
  button { font: inherit; font-size: 11px; cursor: pointer; color: #0b1120; background: #fb7185; border: 0; border-radius: 6px; padding: 3px 8px; font-weight: 600; }
  button:focus-visible { outline: 2px solid #93c5fd; outline-offset: 2px; }
</style>
