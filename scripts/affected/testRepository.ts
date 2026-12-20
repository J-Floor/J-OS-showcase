/**
 * Temporary repositories for the affected check's tests. Each one is removed
 * after the test that made it.
 */
import { afterEach } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const temporaryDirectories: string[] = [];

afterEach(() => {
	for (const directory of temporaryDirectories.splice(0)) {
		rmSync(directory, { recursive: true, force: true });
	}
});

/** A new empty temporary directory whose name starts with `prefix`. */
export function temporaryDirectory(prefix: string): string {
	const directory = mkdtempSync(path.join(tmpdir(), prefix));
	temporaryDirectories.push(directory);
	return directory;
}

/** A repository holding `files` (path -> content), in a new temporary directory whose name starts with `prefix`. */
export function writeRepository(
	files: Record<string, string>,
	prefix: string
): string {
	const root = temporaryDirectory(prefix);
	for (const [relativePath, content] of Object.entries(files)) {
		const full = path.join(root, relativePath);
		mkdirSync(path.dirname(full), { recursive: true });
		writeFileSync(full, content, "utf8");
	}
	return root;
}
