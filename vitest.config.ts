import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  // Tests run in Node. A .tsx test that needs a browser page (e.g. to click
  // a dropdown) starts with: // @vitest-environment jsdom
  test: { environment: "node", include: ["tests/unit/**/*.test.{ts,tsx}"] },
});
