import path from "node:path";

import {
	codeHealthCoverage,
	solidPlugin,
	solidTestInline,
} from "@j-os/config-vite";
import { imagetools } from "vite-imagetools";
import { defineConfig, type Plugin } from "vitest/config";

import { videos } from "./scripts/videos/plugin.ts";

const REPOSITORY = path.resolve(import.meta.dirname, "../..");

/** Tests read which sizes a photo has, so they get those without encoding a single image. */
function photoSizesOnly(): Plugin {
	return {
		name: "photo-sizes-only",
		enforce: "pre",
		load(id) {
			const [file, query] = id.split("?", 2);
			const directives = new URLSearchParams(query);
			if (directives.get("as") !== "picture") return;
			const widths = directives.get("w")?.split(";") ?? [];
			const srcsets = directives
				.get("format")
				?.split(";")
				.map((format) => [
					format,
					widths
						.map((width) => `${file}-${width}.${format} ${width}w`)
						.join(", "),
				]);
			const picture = {
				sources: Object.fromEntries(srcsets ?? []),
				img: { src: file, w: 4, h: 3 },
			};
			return `export default ${JSON.stringify(picture)}`;
		},
	};
}

/** Also true for the server that entry-client.test.ts starts, whose mode is "development". */
const isTesting = process.env["VITEST"] !== undefined;

export default defineConfig(({ mode }) => ({
	plugins: [
		solidPlugin(mode, { ssr: true }),
		isTesting ? photoSizesOnly() : imagetools(),
		videos(REPOSITORY),
	],
	resolve: { conditions: ["browser"] },
	test: {
		environment: "jsdom",
		coverage: codeHealthCoverage({ include: ["src/**/*.{ts,tsx}"] }),
		server: { deps: { inline: solidTestInline } },
	},
	build: { target: "es2022" },
}));
