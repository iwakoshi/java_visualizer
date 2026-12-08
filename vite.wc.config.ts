import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

/**
 * Builds the `<jvm-visualizer>` web component into dist/wc/jvm-visualizer.js (one ES module).
 * Styles are injected by Svelte into each element's shadow root instead of a separate .css file.
 * Runs after the main build, so it must not empty dist/.
 */
export default defineConfig({
  base: './',
  publicDir: false,
  plugins: [svelte({ compilerOptions: { css: 'injected' } })],
  build: {
    outDir: 'dist/wc',
    emptyOutDir: true,
    lib: { entry: 'src/wc.ts', formats: ['es'], fileName: () => 'jvm-visualizer.js' },
    // Lib mode keeps whitespace by default; this file is shipped as-is to third-party pages.
    rolldownOptions: { output: { minify: true } },
  },
});
