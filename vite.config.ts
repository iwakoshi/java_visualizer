import { defineConfig } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { svelteTesting } from '@testing-library/svelte/vite';

export default defineConfig({
  base: './',
  plugins: [svelte(), svelteTesting()],
  build: {
    rollupOptions: {
      input: { index: 'index.html', embed: 'embed.html', config: 'config.html' },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['tests/unit/**/*.test.ts'],
    // Some sweeps and full renders pass the 5 s default on a slow CI machine.
    testTimeout: 20_000,
  },
});
