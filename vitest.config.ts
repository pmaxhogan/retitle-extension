import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Plain Node by default. A test that needs a page starts with the docblock
    // `// @vitest-environment jsdom`.
    environment: "node",
    include: ["test/unit/**/*.test.ts"],
    coverage: {
      provider: "v8",
      reportsDirectory: "coverage",
      include: ["src/**/*.ts"],
    },
  },
});
