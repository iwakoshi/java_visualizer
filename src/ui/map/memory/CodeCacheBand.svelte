<script lang="ts">
  import { CODE_SEGMENT_MB } from '../../../engine/constants';
  import type { CodeSegment, LaneId } from '../../../engine/types';
  import { t } from '../../../i18n/i18n';
  import { getJv } from '../../context';
  import Band from './Band.svelte';
  import FromBuild from './FromBuild.svelte';
  import { fmtMb, pct } from './format';

  let { lane }: { lane: LaneId } = $props();
  const jv = getJv();
  const lang = $derived(jv.lang);
  const cc = $derived(jv.state.lanes[lane].memory?.codeCache ?? null);
  const SEGMENTS: CodeSegment[] = ['non-nmethods', 'profiled', 'non-profiled'];
  const others = $derived(cc ? cc.others.profiled + cc.others['non-profiled'] : 0);
  const short = (id: string) => id.split('.').at(-1) ?? id;
</script>

<Band testid="mem-codecache" title={t('mem.codecache.title', lang)} value={cc === null ? '' : `${fmtMb(cc.reservedMb, lang)} ${t('mem.reserved', lang)}`}
  caption={t('mem.codecache.caption', lang)} href="https://openjdk.org/jeps/197">
  {#if cc === null}
    <FromBuild {lane} text={t('mem.codecache.native', lang)} />
  {:else if !cc.segmented}
    {@const used = cc.usedMb['non-nmethods'] + cc.usedMb.profiled + cc.usedMb['non-profiled']}
    <div class="seg" data-testid="segment-unified">
      <div class="head">
        <span class="name">{t('mem.seg.unified', lang)}</span>
        <span class="size">{fmtMb(used, lang)} / {fmtMb(cc.reservedMb, lang)}</span>
      </div>
      <div class="bar" aria-hidden="true"><span style:width={pct(used, cc.reservedMb)}></span></div>
      <div class="blobs">
        {#each cc.blobs as b, i (`${b.method}-${b.tier}-${i}`)}
          <span class="blob tier{b.tier}" class:discarded={b.discarded} data-testid="blob" data-segment="unified" data-tier={b.tier}
            data-discarded={String(b.discarded)}>
            {short(b.method)} <small>T{b.tier}</small>{#if b.discarded}<small> · {t('mem.discarded', lang)}</small>{/if}
          </span>
        {/each}
      </div>
      <p class="note">{t('mem.seg.unifiedNote', lang)}</p>
    </div>
    <p class="others-line" data-testid="mem-codecache-others">+ {others} {t('mem.others', lang)}</p>
  {:else}
    <div class="segments">
      {#each SEGMENTS as seg (seg)}
        <div class="seg" data-testid="segment-{seg}">
          <div class="head">
            <span class="name">{t(`mem.seg.${seg}`, lang)}</span>
            <span class="size">{fmtMb(cc.usedMb[seg], lang)} / {fmtMb(CODE_SEGMENT_MB[seg], lang)}</span>
          </div>
          <div class="bar" aria-hidden="true"><span style:width={pct(cc.usedMb[seg], CODE_SEGMENT_MB[seg])}></span></div>
          <div class="blobs">
            {#if seg === 'non-nmethods'}
              <span class="jvm">{t('mem.seg.jvm', lang)}</span>
            {:else}
              {#each cc.blobs.filter((b) => b.segment === seg) as b, i (`${b.method}-${b.tier}-${i}`)}
                <span class="blob tier{b.tier}" class:discarded={b.discarded} data-testid="blob" data-segment={b.segment} data-tier={b.tier}
                  data-discarded={String(b.discarded)} title={b.discarded ? t('mem.discarded', lang) : undefined}>
                  {short(b.method)} <small>T{b.tier}</small>{#if b.discarded}<small> · {t('mem.discarded', lang)}</small>{/if}
                </span>
              {/each}
              {#if cc.others[seg] > 0}<span class="others">+{cc.others[seg]}</span>{/if}
            {/if}
          </div>
        </div>
      {/each}
    </div>
    <p class="others-line" data-testid="mem-codecache-others">+ {others} {t('mem.others', lang)}</p>
  {/if}
</Band>

<style>
  .segments { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
  .seg { min-width: 0; background: #1f2937; border-radius: 6px; padding: 5px 6px; }
  .head { display: flex; flex-direction: column; gap: 1px; font-size: 10px; }
  .name { color: #e5e7eb; font-weight: 600; }
  .size { color: #9ca3af; font-family: ui-monospace, Menlo, monospace; }
  .bar { height: 6px; margin: 4px 0; background: #111827; border-radius: 3px; overflow: hidden; }
  .bar span { display: block; height: 100%; background: #22d3ee; }
  .blobs { display: flex; flex-wrap: wrap; gap: 3px; }
  .blob { border-radius: 4px; padding: 0 5px; font-family: ui-monospace, Menlo, monospace; font-size: 10px; color: #0b1120; }
  .blob small { font-size: 9px; }
  .tier1, .tier2, .tier3 { background: #22d3ee; }
  .tier4 { background: #a78bfa; }
  .blob.discarded { background: transparent; color: #9ca3af; border: 1px dashed #6b7280; text-decoration: line-through; }
  .jvm { color: #9ca3af; font-size: 10px; }
  .others { color: #9ca3af; font-size: 10px; }
  .note { margin: 4px 0 0; font-size: 10px; color: #9ca3af; }
  .others-line { margin: 5px 0 0; font-size: 11px; color: #9ca3af; }
  @container map (max-width: 440px) {
    .segments { grid-template-columns: minmax(0, 1fr); }
  }
</style>
