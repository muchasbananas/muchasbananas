import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["apps/web/test/**/*.test.ts", "scripts/test/**/*.test.ts"],
    environment: "node",
    coverage: {
      provider: "v8",
      include: ["apps/web/src/reference/**/*.ts"],
      reporter: ["text", "json-summary"],
    },
  },
});
