import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname, "src") } },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    setupFiles: ["src/test-setup.ts"],
    // (many of them draw whole pictures without a graphics card: on a busy machine the default 5 s measures the machine)
    testTimeout: 20_000,
  },
});
