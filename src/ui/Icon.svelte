<script lang="ts" module>
  /** 24×24 stroke paths; inline so the embed bundle needs no icon library. */
  const PATHS = {
    play: 'M7 4l13 8-13 8z',
    pause: 'M7 4h3v16H7zM14 4h3v16h-3z',
    step: 'M5 4l10 8-10 8zM18 4v16',
    reset: 'M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5',
    share: 'M12 3v12M7 8l5-5 5 5M5 14v6h14v-6',
    eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
    sliders: 'M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4',
    flag: 'M5 21V4M5 4h12l-2 4 2 4H5',
    info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 11v6M12 7.5v.5',
    map: 'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15',
    compare: 'M4 6h12M4 12h16M4 18h8',
    timeline: 'M3 12h18M7 8v8M12 5v14M17 9v6',
    expand: 'M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7',
    build: 'M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z',
  } as const;
  export type IconName = keyof typeof PATHS;
</script>

<script lang="ts">
  let { name, size = 14 }: { name: IconName; size?: number } = $props();
</script>

<svg
  class="icon"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="2"
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
  focusable="false"
><path d={PATHS[name]} /></svg>

<style>
  .icon { flex: none; display: inline-block; vertical-align: -2px; }
</style>
