import { mount } from 'svelte';
import App from './ui/App.svelte';
import { nextTask } from './ui/opening';

mount(App, { target: document.getElementById('app')!, props: { embed: false, defer: nextTask } });
