import { defineConfig } from 'vitest/config';

// Mirrors packages/core's and apps/mobile's Vitest setup ('node' environment,
// `src/**/*.test.ts`). `.mts` for the same reason as apps/mobile's config: this
// package.json has no `"type": "module"`, and Forge/Vite load the other config
// files here as they are. See apps/desktop/CLAUDE.md, "Tests".
//
// 'node' is enough: the only tests are for DOM-free helpers (`sheet-music-file.ts`).
// The UI itself is exercised in a real browser, not here.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
