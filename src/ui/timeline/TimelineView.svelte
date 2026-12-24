<script lang="ts">
  import type { WindowSec } from '../../embed/params';
  import { countRecorded, jfrEvents, type Recording } from '../../engine/jfr';
  import { t } from '../../i18n/i18n';
  import { getJv } from '../context';
  import Icon from '../Icon.svelte';
  import LaneSelector from '../map/LaneSelector.svelte';
  import EventWindow from './EventWindow.svelte';
  import { pageAt } from './window';

  const RECORDINGS: Recording[] = ['all', 'default', 'profile'];
  const WINDOWS: WindowSec[] = [2, 10, 30];
  const RECORD = 'java "-XX:StartFlightRecording:filename=app.jfr,settings=';
  /** "Everything" also zeroes the duration limits and turns on the events that are off. */
  const COMMANDS: Record<Recording, string> = {
    all: `${RECORD}default,jdk.Compilation#threshold=0ms,jdk.SafepointBegin#threshold=0ms,jdk.ClassLoad#enabled=true" -jar app.jar`,
    default: `${RECORD}default" -jar app.jar`,
    profile: `${RECORD}profile" -jar app.jar`,
  };
  const NATIVE_COMMAND = 'native-image --enable-monitoring=jfr …\n./app -XX:StartFlightRecording=filename=app.jfr';
  const NATIVE_DOCS = 'https://www.graalvm.org/latest/reference-manual/native-image/debugging-and-diagnostics/JFR/';

  const jv = getJv();
  const lang = $derived(jv.lang);
  const uid = $props.id();

  const native = $derived(jv.config.lane === 'native');
  const events = $derived(jfrEvents(jv.timeline.lanes.find((l) => l.lane === jv.config.lane)!));

  // the clock moves on every frame, the page only when it turns: `from` is a number, so nothing below re-runs until then
  const winMs = $derived(jv.config.win * 1000);
  const from = $derived(pageAt(jv.state.phase === 'run' ? jv.state.simMs : 0, winMs, jv.timeline.runEndMs).from);
  const page = $derived({ from, to: from + winMs });
  /** Id in `events`, so it does not outlive them. */
  let selected = $derived.by((): number | null => (void events, null));

  const num = (n: number) => n.toLocaleString(lang === 'pt' ? 'pt-BR' : 'en-US');
  const count = $derived.by(() => {
    const rec = jv.config.rec;
    const { recorded, left } = countRecorded(events, rec);
    if (rec === 'all') return t('timeline.count.all', lang).replace('{n}', num(recorded));
    return t('timeline.count.rec', lang).replace('{rec}', rec).replace('{n}', num(recorded)).replace('{m}', num(left));
  });
</script>

<section class="timeline" data-testid="timeline-view" aria-labelledby="{uid}-title">
  <h2 class="head" id="{uid}-title"><Icon name="timeline" />{t('mode.timeline', lang)}</h2>

  <LaneSelector />

  <div class="controls">
    <div class="seg" data-testid="timeline-rec" role="group" aria-labelledby="{uid}-rec">
      <span class="lbl" id="{uid}-rec">{t('timeline.rec', lang)}</span>
      {#each RECORDINGS as r (r)}
        <button type="button" class="btn" aria-pressed={jv.config.rec === r} onclick={() => (jv.config.rec = r)}>
          {r === 'all' ? t('timeline.rec.all', lang) : r}
        </button>
      {/each}
    </div>
    <div class="seg" data-testid="timeline-win" role="group" aria-labelledby="{uid}-win">
      <span class="lbl" id="{uid}-win">{t('timeline.win', lang)}</span>
      {#each WINDOWS as w (w)}
        <button type="button" class="btn" aria-pressed={jv.config.win === w} onclick={() => (jv.config.win = w)}>{w} s</button>
      {/each}
    </div>
  </div>

  <EventWindow {events} {page} {selected} onSelect={(id) => (selected = id)} />

  <p class="count" data-testid="timeline-count">{count}</p>
  <pre class="command" data-testid="timeline-command"><code>{native ? NATIVE_COMMAND : COMMANDS[jv.config.rec]}</code></pre>
  {#if native}
    <p class="note">
      {t('timeline.native.note', lang)}
      <a href={NATIVE_DOCS} target="_blank" rel="noopener noreferrer">{t('timeline.native.docs', lang)} ↗</a>
    </p>
  {/if}
  <span class="disclaimer">{t('disclaimer.illustrative', lang)}</span>
</section>

<style>
  .timeline {
    display: flex; flex-direction: column; gap: 8px;
    background: #1f2937; border: 1px solid #374151; border-radius: 8px; padding: 10px; min-width: 0;
    font-size: 11px;
  }
  .head {
    display: flex; align-items: center; gap: 6px; margin: 0;
    font-size: 11px; font-weight: 600; letter-spacing: .05em; text-transform: uppercase; color: #e5e7eb;
  }
  .controls { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px 12px; }
  .seg { display: flex; flex-wrap: wrap; align-items: center; gap: 2px; min-width: 0; }
  .lbl { color: #9ca3af; margin-right: 4px; }
  .btn {
    font: inherit; color: #e5e7eb; background: #374151;
    border: 0; border-radius: 6px; padding: 3px 8px; cursor: pointer;
  }
  .btn:hover { background: #4b5563; }
  .btn[aria-pressed='true'] { background: #2563eb; color: #fff; }
  .btn:focus-visible, a:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
  .count, .note { margin: 0; color: #d1d5db; }
  .note a { color: #93c5fd; }
  .command {
    margin: 0; background: #111827; border: 1px solid #374151; border-radius: 6px; padding: 6px 8px;
    white-space: pre-wrap; overflow-wrap: anywhere;
    font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #e5e7eb;
  }
  .command code { font: inherit; }
  .disclaimer { color: #9ca3af; font-style: italic; }
</style>
