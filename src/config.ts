import { mount } from 'svelte';
import { startHeightReporter } from './embed/resize';
import ConfigPage from './ui/config/ConfigPage.svelte';

const target = document.getElementById('app')!;
mount(ConfigPage, { target });
startHeightReporter(target);
