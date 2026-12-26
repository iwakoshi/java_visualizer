<script lang="ts">
  import { PRIORITIES, type NumberField, type RawInput } from '../../config/form';
  import type { AppKind } from '../../config/model';
  import { ct, type ConfigKey } from '../../config/strings';
  import type { Lang } from '../../i18n/types';
  import Panel from '../panels/Panel.svelte';
  import CodeText from './CodeText.svelte';

  let { raw = $bindable(), messages, lang }: {
    raw: RawInput; messages: Partial<Record<NumberField, string>>; lang: Lang;
  } = $props();

  const uid = $props.id();
  const APPS: AppKind[] = ['jvm', 'native'];
</script>

{#snippet number(field: NumberField, mode: 'decimal' | 'numeric', help?: ConfigKey)}
  {@const id = `${uid}-${field}`}
  {@const error = messages[field]}
  <div class="field">
    <label for={id}>{ct(field, lang)}</label>
    <!-- autocomplete off: the browser must neither keep a measurement nor bring back an old value -->
    <input
      {id} type="text" inputmode={mode} autocomplete="off" bind:value={raw[field]}
      aria-invalid={error ? 'true' : undefined}
      aria-describedby={[error && `${id}-error`, help && `${id}-help`].filter(Boolean).join(' ') || undefined}
    />
    {#if error}<p class="error" id="{id}-error"><span aria-hidden="true">⚠</span><span>{error}</span></p>{/if}
    {#if help}<p class="help" id="{id}-help"><CodeText text={ct(help, lang)} /></p>{/if}
  </div>
{/snippet}

<Panel title={ct('form', lang)} color="#93c5fd" icon="sliders" testid="config-form">
  <div class="form">
    <fieldset>
      <legend>{ct('app', lang)}</legend>
      {#each APPS as app (app)}
        <label class="choice">
          <input type="radio" name="{uid}-app" value={app} autocomplete="off" bind:group={raw.app} />{ct(`app.${app}`, lang)}
        </label>
      {/each}
    </fieldset>

    {@render number('cpu', 'decimal')}
    <label class="choice"><input type="checkbox" autocomplete="off" bind:checked={raw.limitCpu} />{ct('limitCpu', lang)}</label>
    {@render number('memMb', 'numeric')}

    <fieldset>
      <legend>{ct('priority', lang)}</legend>
      {#each PRIORITIES as priority (priority)}
        <label class="choice">
          <input type="radio" name="{uid}-priority" value={priority} autocomplete="off" bind:group={raw.priority} />{ct(`priority.${priority}`, lang)}
        </label>
      {/each}
    </fieldset>

    <label class="choice"><input type="checkbox" autocomplete="off" bind:checked={raw.waits} />{ct('waits', lang)}</label>

    <details>
      <summary>{ct('measured', lang)}</summary>
      {@render number('liveMb', 'numeric', raw.app === 'native' ? 'help.live.native' : 'help.live')}
      {@render number('offHeapMb', 'numeric', raw.app === 'native' ? 'help.offHeap.native' : 'help.offHeap')}
    </details>
  </div>
</Panel>

<style>
  .form { display: flex; flex-direction: column; gap: 10px; }
  .field { display: flex; flex-direction: column; gap: 4px; }
  fieldset { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 0; padding: 0; border: 0; min-width: 0; }
  legend { padding: 0; margin-bottom: 4px; }
  .field label, legend { color: #9ca3af; }
  .choice { display: flex; align-items: center; gap: 6px; color: #d1d5db; }
  .choice input { flex: none; margin: 0; accent-color: #93c5fd; }
  input[type='text'] {
    font: 12px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #e5e7eb; background: #111827;
    border: 1px solid #374151; border-radius: 4px; padding: 5px 6px; width: 100%; max-width: 160px;
  }
  input[aria-invalid] { border-color: #fca5a5; }
  p { margin: 0; overflow-wrap: anywhere; }
  .error { display: flex; gap: 6px; color: #fca5a5; }
  .help { color: #9ca3af; }
  summary { cursor: pointer; color: #d1d5db; }
  details .field { margin-top: 10px; }
  input:focus-visible, summary:focus-visible { outline: 2px solid #93c5fd; outline-offset: 1px; }
</style>
