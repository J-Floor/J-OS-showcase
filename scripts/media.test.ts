import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const VIDEOS = ["*.mp4", "*.webm", "*.mov", "*.m4v"];

// A `?video` import of a file in src/videos gives each screen its own size.
// A video anywhere else, public/ above all, is sent to every screen as it is.
test("every video in the repository is an original the build encodes", () => {
	// oxlint-disable-next-line no-os-command-from-path -- the developer's own git, as every repo script uses
	const listed = spawnSync("git", ["ls-files", "--", ...VIDEOS], {
		cwd: ROOT,
		encoding: "utf8",
	});
	expect(listed.status).toBe(0);
	const videos = listed.stdout.split("\n").filter(Boolean);
	expect(videos).not.toBeEmpty();
	expect(videos.filter((file) => !file.includes("/src/videos/"))).toEqual([]);
});
