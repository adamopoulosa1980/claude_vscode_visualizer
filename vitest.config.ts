import { defineConfig } from "vitest/config"

// Run tests with `npm test` (scripts/vitest.mjs): on Windows it normalises the
// drive letter of the working folder before vitest starts.
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
  },
})
