import { nativeToolFetches } from "./tools.ts";

/**
 * Installs the released addons pinned in pin.json for this machine: each
 * archive is downloaded from its fork's release (or read from a local file
 * with `--archive <addon>=<path>`) and installed by `installArchive`, which
 * checks it before `loadReleased` can see it. Then every source tool gets its
 * pinned prebuilt file through `fetchSourceTool`. The steps come from
 * `nativeToolFetches` in `tools.ts`, which `scripts/install-tools.ts` also
 * runs. A failure is reported and the rest still run; the exit code is 1 when
 * any download or check failed.
 *
 * `--only <tool>` fetches that tool alone; an unknown name fails.
 *
 *   bun run native:fetch
 *   bun run native:fetch --only leakproof
 *   bun run native:fetch --archive solid-compiler=out/dom-expressions-compiler-linux-x64-gnu.tar.gz
 */

function localArchives(argv: string[]): Map<string, string> {
	const archives = new Map<string, string>();
	argv.forEach((argument, index) => {
		if (argument !== "--archive") return;
		const [name, path] = (argv[index + 1] ?? "").split("=", 2);
		if (name !== undefined && path !== undefined) archives.set(name, path);
	});
	return archives;
}

const argv = process.argv.slice(2);
const onlyIndex = argv.indexOf("--only");
const only = onlyIndex === -1 ? undefined : (argv[onlyIndex + 1] ?? "");
const tools = nativeToolFetches(localArchives(argv)).filter(
	(tool) => only === undefined || tool.name === only
);
let hasFailed = false;
if (tools.length === 0) {
	console.error(`no tool "${only ?? ""}" in pin.json`);
	hasFailed = true;
}
for (const tool of tools) {
	const outcome = await tool.fetch();
	if (outcome.isErr()) {
		console.error(outcome.error);
		hasFailed = true;
		continue;
	}
	console.log(outcome.value.line);
}
if (hasFailed) process.exit(1);
