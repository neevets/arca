import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// Unit tests for the frontend's pure helpers (formatting, dates). The engine is tested in Rust.
export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve(import.meta.dirname, 'src/shared'),
      '@': resolve(import.meta.dirname, 'src'),
    },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
})
