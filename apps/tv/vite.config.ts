import { readFileSync } from "node:fs";
import { codeHealthCoverage, codeHealthReporters } from "@j-os/config-vite";
import legacy from "@vitejs/plugin-legacy";
import { loadEnv, defineConfig, type Plugin } from "vite";

const REQUIRED = ["VITE_TV_API_URL", "VITE_TV_APP_URL"] as const;

/** The Tizen runtime loads index.html from a file origin, where module scripts are blocked: emit a classic script. */
function tizenPackaging(): Plugin {
	return {
		name: "tizen-packaging",
		transformIndexHtml: {
			order: "post",
			handler: (html) =>
				html
					.replace(
						/<script type="module" crossorigin/g,
						"<script defer"
					)
					.replace(
						/<link rel="stylesheet" crossorigin/g,
						'<link rel="stylesheet"'
					),
		},
		generateBundle() {
			this.emitFile({
				type: "asset",
				fileName: "config.xml",
				source: readFileSync(new URL("config.xml", import.meta.url)),
			});
		},
	};
}

// Tests pin the zone before any Date is used, so the DST test runs in a DST zone whatever the host TZ (workers inherit it).
if (process.env.VITEST) process.env.TZ = "Europe/Berlin";

export default defineConfig(({ command, mode }) => {
	if (command === "build" && mode === "check") {
		// CI compile check (`bun run build`): placeholders only, never a release package.
		process.env.VITE_TV_API_URL ??= "https://api.example.com";
		process.env.VITE_TV_APP_URL ??= "https://app.example.com";
	}
	if (command === "build" && mode !== "check") {
		const env = loadEnv(mode, process.cwd(), "VITE_");
		for (const name of REQUIRED) {
			if (!env[name])
				// eslint-disable-next-line no-restricted-syntax -- Vite stops a build only on a throw from its config
				throw new Error(`${name} must be set to build the TV app`);
		}
	}
	return {
		base: "./",
		plugins: [
			// Chrome 76: modernTargets sets the esbuild and CSS (LightningCSS) targets; modernPolyfills adds core-js for the ES APIs the code uses. Chrome 76 runs ES modules, so no legacy bundle. The polyfill chunk is a classic, sloppy-mode `<script defer>` (Tizen packaging) whose top-level vars become window globals, so no other code may rely on those names.
			legacy({
				modernTargets: "chrome >= 76",
				modernPolyfills: true,
				renderLegacyChunks: false,
			}),
			tizenPackaging(),
		],
		build: {
			modulePreload: false,
			rollupOptions: { output: { format: "iife" } },
		},
		test: {
			environment: "happy-dom",
			reporters: codeHealthReporters,
			coverage: codeHealthCoverage({ include: ["src/**/*.{ts,tsx}"] }),
			setupFiles: ["src/chrome76.setup.ts"],
			globals: true,
			env: {
				VITE_TV_API_URL: "https://api.example.com",
				VITE_TV_APP_URL: "https://app.example.com",
			},
		},
	};
});
