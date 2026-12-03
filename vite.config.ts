import { defineConfig } from 'vitest/config';

process.env.VITE_BUILD_DATE = new Date().toLocaleDateString('fr-FR', {
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'Europe/Brussels',
});

export default defineConfig({
  base: './',
  test: { environment: 'node' },
});
