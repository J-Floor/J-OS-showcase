import { installArchive } from "./install.ts";

/**
 * Installs the released addons pinned in pin.json for this machine: each
 * archive is downloaded from its fork's release (or read from a local file
 * with `--archive <addon>=<path>`) and installed by `installArchive`, which
 * checks it before `loadReleased` can see it. A platform with no pin fails,
 * naming how to build the addon locally.
 *
 *   bun run native:fetch
 *   bun run native:fetch --archive solid-compiler=out/dom-expressions-compiler-linux-x64-gnu.tar.gz
 */
import {
	checkedReleaseEntry,
	DEFAULT_CONTEXT,
	releasePlatform,
} from "./index.js";

function localArchives(argv: string[]): Map<string, string> {
	const archives = new Map<string, string>();
	argv.forEach((argument, index) => {
		if (argument !== "--archive") return;
		const [name, path] = (argv[index + 1] ?? "").split("=", 2);
		if (name !== undefined && path !== undefined) archives.set(name, path);
	});
	return archives;
}

async function archiveBytes(
	repository: string,
	tag: string,
	asset: string,
	local: string | undefined
): Promise<Uint8Array> {
	if (local !== undefined) return Bun.file(local).bytes();
	const url = `https://github.com/${repository}/releases/download/${tag}/${asset}`;
	const response = await fetch(url);
	if (!response.ok) {
		console.error(`download of ${url} failed with HTTP ${response.status}`);
		process.exit(1);
	}
	return new Uint8Array(await response.arrayBuffer());
}

const archives = localArchives(process.argv.slice(2));
let hasFailed = false;
for (const name of Object.keys(DEFAULT_CONTEXT.pins.released)) {
	const pinned = releasePlatform(name);
	if (pinned.isErr()) {
		console.error(pinned.error);
		hasFailed = true;
		continue;
	}
	const { entry, platform } = pinned.value;
	const present = checkedReleaseEntry(name);
	if (present.isOk()) {
		console.log(`${name}: already installed`);
		continue;
	}
	const bytes = await archiveBytes(
		entry.repo,
		entry.tag,
		platform.asset,
		archives.get(name)
	);
	const installed = installArchive(name, bytes, DEFAULT_CONTEXT);
	if (installed.isErr()) {
		console.error(installed.error);
		hasFailed = true;
		continue;
	}
	console.log(
		`${name}: ${installed.value} (${entry.repo}@${entry.tag}, ${platform.asset})`
	);
}
if (hasFailed) process.exit(1);
