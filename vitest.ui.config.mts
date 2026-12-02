import { defineConfig } from 'vitest/config'

/** UI tests: they click through the built app (`npm run test:ui` builds it first). */
export default defineConfig({
  test: {
    include: ['tests/ui/**/*.ui.ts'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000
  }
})
