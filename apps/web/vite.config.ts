/// <reference types="vitest/config" />
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
	codeHealthCoverage,
	sharedWorkerProjects,
	solidPlugin,
	solidTestInline,
	usedFilesPlugin,
} from "@j-os/config-vite";
import devtools from "solid-devtools/vite";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

import { buildIdOf, DEV_BUILD } from "./convex/lib/builds.ts";
import { APP_NAME } from "./src/lib/constants.ts";
import { importMapPlugin } from "./vite/importMap.ts";
import { manifestWithoutThemeColorPlugin } from "./vite/manifestThemeColor.ts";

/** The build id from this checkout's commit. Throws outside git. */
function gitBuildId(): string {
	const git = (...args: string[]) =>
		execFileSync("git", args, { encoding: "utf8" }).trim();
	const seconds = Number(git("log", "-1", "--format=%ct"));
	return buildIdOf(seconds, git("rev-parse", "--short=8", "HEAD"));
}

/** `VITE_BUILD_ID` names the deploy (the workflows set it); a production
 *  build without it names itself from git, and never falls back to a dev id. */
function buildIdFor(mode: string): string {
	const fromEnv = process.env.VITE_BUILD_ID;
	if (fromEnv) return fromEnv;
	if (mode !== "production") return DEV_BUILD;
	try {
		return gitBuildId();
	} catch (cause) {
		throw new Error(
			"A production build needs VITE_BUILD_ID or a git checkout to name it",
			{ cause }
		);
	}
}

export default defineConfig(({ mode }) => ({
	plugins: [
		// Lists the files each test used, for check:affected. It changes nothing
		// unless that check sets JOS_USED_FILES_DIR.
		usedFilesPlugin({
			repositoryRoot: fileURLToPath(new URL("../..", import.meta.url)),
		}),
		// solid-devtools transforms are dev-only; skip under test to avoid touching
		// the edge-runtime/jsdom test build.
		...(mode === "test" ? [] : [devtools({ autoname: true })]),
		solidPlugin(mode),
		importMapPlugin(),
		// PWA: only in real builds/dev, never under Vitest (edge-runtime has no
		// service-worker/DOM globals the plugin's virtual modules assume).
		...(mode === "test"
			? []
			: [
					VitePWA({
						// Silently swap in the new service worker and reload open tabs on
						// the next full page load. No update-prompt UI — the design system
						// has no Toast primitive yet, and the app is Convex-live so a
						// background reload loses no unsaved server state.
						registerType: "autoUpdate",
						// Register from app code (src/index.tsx, via `virtual:pwa-register`)
						// instead of an injected script: the plugin's default registration
						// only checks `sw.js` for an update on navigation or ~every 24h,
						// which leaves an installed phone PWA that stays open for days
						// running a stale build long after a deploy. Registering ourselves
						// lets src/lib/pwaUpdates.ts call `registration.update()` on focus
						// and hourly instead. The virtual module doesn't resolve under
						// Vitest (this whole plugin is skipped there, `mode === 'test'`),
						// but that's moot: the import lives only in src/index.tsx, which no
						// test renders.
						injectRegister: false,
						// The icons and favicon are precached by `globPatterns` below;
						// listing them again here would put them in the manifest twice.
						includeManifestIcons: false,
						manifest: {
							name: APP_NAME,
							short_name: APP_NAME,
							id: "/",
							start_url: "/",
							scope: "/",
							display: "standalone",
							// No theme_color: manifestWithoutThemeColorPlugin removes the
							// plugin's default.
							background_color: "#ffffff",
							icons: [
								{
									src: "pwa-64x64.png",
									sizes: "64x64",
									type: "image/png",
								},
								{
									src: "pwa-192x192.png",
									sizes: "192x192",
									type: "image/png",
								},
								{
									src: "pwa-512x512.png",
									sizes: "512x512",
									type: "image/png",
								},
								{
									src: "maskable-icon-512x512.png",
									sizes: "512x512",
									type: "image/png",
									purpose: "maskable",
								},
							],
						},
						// Our own worker (src/sw/sw.ts) instead of a generated one: it
						// precaches several files at a time and reports progress to the
						// "Updating the app…" overlay. It also holds the push handlers
						// and the reload of open tabs onto a new build.
						strategies: "injectManifest",
						srcDir: "src/sw",
						filename: "sw.ts",
						injectManifest: {
							// ttf + pdf: the inventory list's brand fonts and letterhead,
							// fetched on Print, so printing works offline and across deploys.
							globPatterns: [
								"**/*.{js,css,html,svg,png,woff2,ttf,pdf}",
							],
							// Static assets served straight from dist — never route their
							// requests through the SW app-shell fallback or precache them.
							// Also denied for navigation in src/sw/sw.ts; add a new static directory to both.
							// The signature font of the public apply letter: only that page uses it,
							// so signed-in users do not download it with the shell.
							globIgnores: [
								"agreements/**",
								"email/**",
								"assets/square-peg-*.woff2",
							],
						},
					}),
					manifestWithoutThemeColorPlugin(),
				]),
	],
	define: {
		"import.meta.env.VITE_BUILD_ID": JSON.stringify(buildIdFor(mode)),
	},
	resolve: {
		tsconfigPaths: true,
	},
	build: {
		// One stylesheet, loaded by index.html. With the chunk import map below,
		// Vite no longer loads a lazy page's own CSS when the page is imported,
		// so per-page CSS files would never be applied.
		cssCodeSplit: false,
		rolldownOptions: {
			// Chunks import each other by stable keys, and index.html maps the keys
			// to the hashed files, so one changed chunk no longer renames the rest.
			experimental: {
				chunkImportMap: { baseUrl: "/", fileName: "importmap.json" },
			},
			output: {
				codeSplitting: {
					groups: [
						// pdf-lib imports no app code, so its own chunk keeps the same
						// hash across deploys and an update never downloads it again.
						{
							name: "pdf-lib",
							test: /node_modules[\\/](pdf-lib|@pdf-lib)[\\/]/,
						},
					],
				},
			},
		},
	},
	test: {
		environment: "edge-runtime",
		coverage: codeHealthCoverage({
			include: ["convex/**/*.ts", "src/**/*.{ts,tsx}"],
			exclude: ["**/_generated/**", "**/emails/generated/**"],
		}),
		// Vitest defaults to availableParallelism - 1 workers, i.e. a single worker
		// on a 2-vCPU CI runner. Use every CPU: ~45% faster there.
		maxWorkers: "100%",
		projects: sharedWorkerProjects({
			root: import.meta.dirname,
			directories: ["src", "convex"],
		}),
		// Deterministic public env for tests. `VITE_TURNSTILE_SITE_KEY` normally
		// comes from a local `.env.local` (gitignored), which CI does not have — so
		// a test that drives the Turnstile-gated submit path (e.g. VisitorRegister)
		// passes locally but fails on CI where the site key is empty and onSubmit
		// short-circuits. Give every test a fixed key (window.turnstile is mocked).
		// `EMAIL_DEV_LOG` makes sendEmail log each email's devLog line (there is no
		// RESEND_API_KEY in tests); the Convex tests read those lines.
		env: {
			VITE_TURNSTILE_SITE_KEY: "test-turnstile-site-key",
			EMAIL_DEV_LOG: "1",
		},
		// The full suite runs 50+ files in parallel; on a loaded machine the
		// transform/import phase alone takes ~60s, so heavy interaction and
		// convex-action tests intermittently blow the 5s default. Give every test
		// headroom — this accommodates load without masking real hangs (a genuinely
		// stuck test still fails, just later).
		testTimeout: 15000,
		hookTimeout: 15000,
		// First entry: under Node 25+ (editor test runners) Node shadows the DOM environment's
		// localStorage/sessionStorage; shared with the design system's suites.
		setupFiles: [
			fileURLToPath(
				new URL(
					"../../packages/design-system/test-dom-storage.ts",
					import.meta.url
				)
			),
			fileURLToPath(new URL("./test-stubs/setup.ts", import.meta.url)),
		],
		server: { deps: { inline: ["convex-test", ...solidTestInline] } },
		// Alias canvas-confetti to a no-op stub for every test (app + the design
		// system's transitive import) — jsdom/edge-runtime has no 2D canvas context,
		// so the real animation loop throws. An alias is bulletproof where a
		// setupFile `vi.mock` did not intercept the design-system's import.
		alias: {
			"canvas-confetti": fileURLToPath(
				new URL("./test-stubs/canvas-confetti.ts", import.meta.url)
			),
		},
	},
}));
