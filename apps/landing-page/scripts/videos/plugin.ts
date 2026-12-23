import path from "node:path";

import type { Plugin } from "vite";

import { encodeVideo, versions } from "./encode.ts";
import { thisHost } from "./ffmpeg.ts";

const QUERY = "?video";

/** The module of a video: the URL of the file at each of `paths`, one for each of `versions`. */
export function moduleOf(paths: string[]) {
	const urls = paths.map((file) => JSON.stringify(`${file}?url`));
	const imports = urls.map((url, index) => `import v${index} from ${url};`);
	const entries = versions.map(
		({ size, codec }, index) => `files.${size}.${codec} = v${index};`
	);
	return [
		...imports,
		"const files = { phone: {}, wide: {} };",
		...entries,
		"export default files;",
	].join("\n");
}

/**
 * `import files from "./clip.mp4?video"` gives the URLs of the clip in every
 * size and codec. A build encodes them, once: they stay in `.cache/videos`.
 * The dev server and the tests never encode, they get the original.
 */
export function videos(repository: string): Plugin {
	let isBuild = false;
	const cache = path.join(repository, ".cache");
	return {
		name: "videos",
		enforce: "pre",
		configResolved(config) {
			isBuild = config.command === "build";
		},
		async load(id) {
			if (!id.endsWith(QUERY)) return;
			const file = id.slice(0, -QUERY.length);
			this.addWatchFile(file);
			if (!isBuild) return moduleOf(versions.map(() => file));
			const encoded = await encodeVideo(file, {
				cache: path.join(cache, "videos"),
				ffmpeg: thisHost(path.join(cache, "ffmpeg")),
				report: (message) => {
					this.info(message);
				},
			});
			if (encoded.isErr()) return this.error(encoded.error);
			return moduleOf(encoded.value);
		},
	};
}
