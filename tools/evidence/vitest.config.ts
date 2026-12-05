import { defineConfig } from "vitest/config";

// Browser tests of the evidence viewer against the built site (bun run --cwd apps/web build).
export default defineConfig({
  test: {
    include: ["tools/evidence/test/**/*.test.ts"],
    environment: "node",
    testTimeout: 300_000,
    hookTimeout: 60_000,
  },
});
