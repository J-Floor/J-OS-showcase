import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { codeHealthCoverage, codeHealthReporters } from "@j-os/config-vite";
import solid from "vite-plugin-solid";

// A bare specifier: Vite's config loader cannot run `import.meta.resolve` under
// Bun, and `createRequire().resolve` picks jest-dom's CJS build, which cannot
// import Vitest.
const jestDomSetup = "@testing-library/jest-dom/vitest";
const resizeObserverSetup = fileURLToPath(
  new URL("./vitest.setup.ts", import.meta.url),
);
const domStorageSetup = fileURLToPath(
  new URL("./test-dom-storage.ts", import.meta.url),
);

export default defineConfig({
  plugins: [solid({ hot: false })],
  resolve: { conditions: ["development", "browser"] },
  test: {
    environment: "jsdom",
    reporters: codeHealthReporters,
    maxWorkers: "100%",
    globals: true,
    coverage: {
      ...codeHealthCoverage,
      provider: "v8",
      reportOnFailure: true,
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["**/*.test.*"],
    },
    setupFiles: [jestDomSetup, resizeObserverSetup, domStorageSetup],
    // vite-plugin-solid inlines solid-js and the Solid libraries it finds in
    // this package.json. Their own Solid dependencies (such as
    // @solid-primitives/utils or @tanstack/solid-store) stay external and load
    // Solid's server build, where listeners and effects do nothing.
    server: {
      deps: {
        inline: [/[\\/]node_modules[\\/](@solid-primitives|@tanstack[\\/]solid-)/],
      },
    },
  },
});
