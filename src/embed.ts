import { mount } from 'svelte';
import { parseConfig, startHeightReporter } from './embed/params';
import { whenVisible } from './embed/visibility';
import { SCENARIOS } from './scenarios';
import App from './ui/App.svelte';
import { nextTask } from './ui/opening';

const target = document.getElementById('app')!;
const config = parseConfig(new URLSearchParams(location.search), Object.keys(SCENARIOS));
// Autoplay waits until the iframe is scrolled into view (reduced motion keeps it off: see App).
mount(App, {
  target,
  props: {
    embed: true, config, autoplayGate: whenVisible, defer: nextTask,
    // The host page gets one height, the whole page's, not one per part that shows up.
    onOpened: () => void startHeightReporter(target),
  },
});
