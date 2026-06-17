import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Pure-function tests only (stats, redaction, report). The live runner
    // (src/run.ts) is NOT a test — it hits the real API and is run manually.
    include: ["__tests__/**/*.test.ts"],
    passWithNoTests: true,
  },
});
