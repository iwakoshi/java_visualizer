import { mount } from 'svelte';
import { parseConfig, startHeightReporter } from './embed/params';
import { whenVisible } from './embed/visibility';
import { SCENARIOS } from './scenarios';
import App from './ui/App.svelte';

const target = document.getElementById('app')!;
const config = parseConfig(new URLSearchParams(location.search), Object.keys(SCENARIOS));
// Autoplay waits until the iframe is scrolled into view (reduced motion keeps it off: see App).
mount(App, { target, props: { embed: true, config, autoplayGate: whenVisible } });
startHeightReporter(target);
