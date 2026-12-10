import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "apps/api/test/**/*.test.ts",
      "apps/ingest-worker/test/**/*.test.ts",
      "tools/ingest/test/**/*.test.ts",
      "scripts/test/**/*.test.ts",
    ],
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["apps/api/src/customs/**/*.ts", "tools/ingest/src/**/*.ts"],
      reporter: ["text", "json-summary"],
    },
  },
});
