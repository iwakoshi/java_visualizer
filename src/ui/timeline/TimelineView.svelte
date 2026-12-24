<script lang="ts">
  import type { WindowSec } from '../../embed/params';
  import { countRecorded, jfrEvents, type Recording } from '../../engine/jfr';
  import { t } from '../../i18n/i18n';
  import { getJv } from '../context';
  import Icon from '../Icon.svelte';
  import LaneSelector from '../map/LaneSelector.svelte';
  import EventDetail from './EventDetail.svelte';
  import EventWindow from './EventWindow.svelte';
  import Overview from './Overview.svelte';
  import { chosenEvent, latestAt, seekTarget } from './selection';
  import { pageAt } from './window';

  const RECORDINGS: Recording[] = ['all', 'default', 'profile'];
  const WINDOWS: WindowSec[] = [2, 10, 30];
  const RECORD = 'java "-XX:StartFlightRecording:filename=app.jfr,settings=';
  /** "Everything" also zeroes the duration limits and turns on the events that are off. */
  const COMMANDS: Record<Recording, string> = {
    all: `${RECORD}default,jdk.Compilation#threshold=0ms,jdk.SafepointBegin#threshold=0ms,jdk.ClassLoad#enabled=true,jdk.CompilerInlining#enabled=true" -jar app.jar`,
    default: `${RECORD}default" -jar app.jar`,
    profile: `${RECORD}profile" -jar app.jar`,
  };
  const NATIVE_RECORD = 'native-image --enable-monitoring=jfr …\n./app -XX:StartFlightRecording=filename=app.jfr';
  /** In a native executable `settings` takes a settings file (GraalVM docs). */
  const NATIVE_COMMANDS: Record<Recording, string> = {
    all: NATIVE_RECORD,
    default: `${NATIVE_RECORD},settings=default.jfc`,
    profile: `${NATIVE_RECORD},settings=profile.jfc`,
  };
  /** A command line in pieces that stay whole while they fit: it breaks after a comma, the option's name or its end. */
  const pieces = (line: string) => line.match(/.+?(?:,|StartFlightRecording[:=]|" |$)/g) ?? [];
  const NATIVE_DOCS = 'https://www.graalvm.org/latest/reference-manual/native-image/debugging-and-diagnostics/JFR/';

  const jv = getJv();
  const lang = $derived(jv.lang);
  const uid = $props.id();

  const native = $derived(jv.config.lane === 'native');
  const lane = $derived(jv.timeline.lanes.find((l) => l.lane === jv.config.lane)!);
  const events = $derived(jfrEvents(lane));

  /** The event the reader chose, while the clock is where it starts. */
  const chosen = $derived(chosenEvent(jv.config.ev, events, jv.timeline, jv.clock.storyMs));
  function select(id: number) {
    jv.clock.pause();
    jv.clock.seek(seekTarget(events[id], jv.timeline));
    jv.config.ev = id;
  }
  const running = $derived(jv.state.phase === 'run');
  const event = $derived(chosen ?? (running ? latestAt(events, jv.state.simMs) : null));
  const prev = $derived(event && event.id > 0 ? event.id - 1 : null);
  const next = $derived((event?.id ?? -1) + 1 < events.length ? (event?.id ?? -1) + 1 : null);

  // the clock moves on every frame, the page only when it turns: `from` is a number, so nothing below re-runs until then
  const winMs = $derived(jv.config.win * 1000);
  // a chosen event keeps the page it starts in: whole story ms may put the clock a little past the turn
  const from = $derived(pageAt(chosen ? chosen.start : running ? jv.state.simMs : 0, winMs, jv.timeline.runEndMs).from);
  const page = $derived({ from, to: from + winMs });

  const command = $derived((native ? NATIVE_COMMANDS : COMMANDS)[jv.config.rec].split('\n'));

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

  <Overview {lane} {page} />

  <EventWindow {events} {page} selected={chosen?.id ?? null} onSelect={select}>
    {#snippet detail(place)}
      <EventDetail {event} recording={jv.config.rec} {place}
        onPrev={prev === null ? null : () => select(prev)} onNext={next === null ? null : () => select(next)} />
    {/snippet}
  </EventWindow>

  <p class="count" data-testid="timeline-count">{count}</p>
  <pre class="command" data-testid="timeline-command"><code>{#each command as line, i (i)}{i > 0 ? '\n' : ''}{#each pieces(line) as piece, k (k)}<span>{piece}</span>{/each}{/each}</code></pre>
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
  .command span { display: inline-block; max-width: 100%; }
  .disclaimer { color: #9ca3af; font-style: italic; }
</style>
