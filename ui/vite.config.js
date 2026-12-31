import { svelte } from '@sveltejs/vite-plugin-svelte';
import { svelteTesting } from '@testing-library/svelte/vite';
import { defineConfig } from 'vitest/config';

// Tauri expects a fixed port and wants Vite to keep its own console output.
// https://tauri.app/start/frontend/vite/
export default defineConfig({
  plugins: [svelte(), svelteTesting()],
  clearScreen: false, // keep Rust/Tauri errors visible in the terminal
  server: { port: 1420, strictPort: true },
  test: {
    environment: 'jsdom',
    environmentOptions: { jsdom: { url: 'http://localhost:1420' } }, // gives us localStorage
    include: ['tests/**/*.test.js'],
    setupFiles: ['tests/setup.js'],
    restoreMocks: true,
    coverage: {
      include: ['src/**/*.{js,svelte}'],
      exclude: ['src/main.js'],
      reporter: ['text-summary', 'text'],
      // A floor, not a target: raise it when coverage rises, never lower it to pass.
      thresholds: { lines: 85, statements: 80, functions: 80, branches: 70 },
    },
  },
});
