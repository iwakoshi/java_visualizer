import { mount, unmount } from 'svelte';
import { CONFIG_KEYS, parseConfig, queryFromAttributes } from './embed/params';
import { whenVisible } from './embed/visibility';
import { SCENARIOS } from './scenarios';
import App from './ui/App.svelte';
import { nextTask } from './ui/opening';

// This script is served from <site>/wc/jvm-visualizer.js; share links point back at that site,
// not at the third-party page hosting the element. (A variable, so Vite leaves the URL alone.)
const scriptUrl = import.meta.url;
const SHARE_BASE = new URL('../', scriptUrl).href;

/**
 * `<jvm-visualizer scenario="orders" zoom="engine" lang="en" cpulimit="2" …>`: attributes are the
 * embed URL's query keys. Each element owns its own App (clock and state) inside a Shadow DOM.
 */
class JvmVisualizer extends HTMLElement {
  static observedAttributes = CONFIG_KEYS.map((k) => k.toLowerCase());

  #target: HTMLDivElement;
  #app: ReturnType<typeof mount> | null = null;
  #queued = false;
  #opened = false;

  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = ':host{display:block;min-width:0}:host([hidden]){display:none}';
    this.#target = document.createElement('div');
    root.append(style, this.#target);
  }

  connectedCallback() { this.#render(); }

  disconnectedCallback() {
    if (this.#app) void unmount(this.#app);
    this.#app = null;
  }

  /** Attribute changes rebuild the view (coalesced: setting several attributes renders once). */
  attributeChangedCallback() {
    if (!this.#app || this.#queued) return;
    this.#queued = true;
    queueMicrotask(() => {
      this.#queued = false;
      if (this.isConnected) this.#render();
    });
  }

  #render() {
    if (this.#app) void unmount(this.#app);
    const config = parseConfig(queryFromAttributes(this.attributes), Object.keys(SCENARIOS));
    this.#app = mount(App, {
      target: this.#target,
      props: {
        embed: true, config, autoplayGate: whenVisible, shareBase: SHARE_BASE,
        // Only the first time: later attribute changes swap the view at once, without a half-empty one.
        defer: this.#opened ? undefined : nextTask,
        onOpened: () => (this.#opened = true),
      },
    });
  }
}

if (!customElements.get('jvm-visualizer')) customElements.define('jvm-visualizer', JvmVisualizer);
