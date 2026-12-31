/**
 * Shared builtins-only helpers for wiring Spindle's status line across user
 * harness configs (`agy` and `codex`) without touching `node_modules`.
 */
import { randomUUID } from "node:crypto";
import {
	chmodSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

import { isPlainObject } from "./locate.ts";

export const PRIVATE_FILE_MODE = 0o600;
export const EXECUTABLE_FILE_MODE = 0o755;
export const FILE_MODE_MASK = 0o777;

export function isMissingFileError(cause: unknown): boolean {
	return isPlainObject(cause) && cause.code === "ENOENT";
}

export type OptionalTextFileRead =
	| { ok: true; mode: number; text: string | undefined }
	| { ok: false; reason: string };

/** Reads an optional UTF-8 config file while capturing its existing POSIX mode. */
export function readOptionalTextFile(
	filePath: string,
	defaultMode: number = PRIVATE_FILE_MODE
): OptionalTextFileRead {
	// oxlint-disable-next-line no-try -- builtins only; distinguish missing file from unreadable file
	try {
		const mode = statSync(filePath).mode & FILE_MODE_MASK;
		return { ok: true, mode, text: readFileSync(filePath, "utf8") };
	} catch (cause) {
		if (isMissingFileError(cause)) {
			return { ok: true, mode: defaultMode, text: undefined };
		}
		const detail = cause instanceof Error ? cause.message : String(cause);
		return {
			ok: false,
			reason: `could not read ${filePath}: ${detail}`,
		};
	}
}

function hasIdenticalFile(
	targetPath: string,
	content: string,
	mode: number | undefined
): boolean {
	// oxlint-disable-next-line no-try -- builtins only; missing or unreadable target requires writing
	try {
		if (readFileSync(targetPath, "utf8") !== content) return false;
		if (mode === undefined) return true;
		return (statSync(targetPath).mode & FILE_MODE_MASK) === mode;
	} catch {
		return false;
	}
}

/** Atomically writes UTF-8 text only when content or file mode differs. */
export function writeTextIfChangedAtomically(
	targetPath: string,
	content: string,
	mode: number | undefined
): { ok: true; changed: boolean } | { ok: false; reason: string } {
	if (hasIdenticalFile(targetPath, content, mode)) {
		return { ok: true, changed: false };
	}
	const stagingPath = `${targetPath}.${randomUUID()}.tmp`;
	// oxlint-disable-next-line no-try -- builtins only; clean up staging file on write or rename failure
	try {
		mkdirSync(dirname(targetPath), { recursive: true });
		writeFileSync(
			stagingPath,
			content,
			mode === undefined
				? { encoding: "utf8" }
				: { encoding: "utf8", mode }
		);
		if (mode !== undefined) {
			chmodSync(stagingPath, mode);
		}
		renameSync(stagingPath, targetPath);
		return { ok: true, changed: true };
	} catch (cause) {
		// oxlint-disable-next-line no-try -- best-effort staging cleanup
		try {
			rmSync(stagingPath, { force: true });
		} catch {
			// Primary write error is returned below.
		}
		const detail = cause instanceof Error ? cause.message : String(cause);
		return {
			ok: false,
			reason: `could not write ${targetPath}: ${detail}`,
		};
	}
}

/** Resolves the JS runtime used to launch generated CommonJS status-line scripts. */
export function resolveStatuslineRuntime(
	which: (binary: string) => string | null,
	preferredRuntime?: string
): string {
	return (
		preferredRuntime ?? which("node") ?? which("bun") ?? process.execPath
	);
}

/** Safely quotes a file path for shell invocation in harness config commands. */
export function quoteShellPath(
	filePath: string,
	platform: string = process.platform
): string {
	if (platform === "win32") {
		return `"${filePath.replaceAll('"', '\\"')}"`;
	}
	return `'${filePath.replaceAll("'", "'\\''")}'`;
}

/**
 * Self-contained CommonJS helper embedded into both the `agy` wrapper and
 * `codex` MCP statusline provider to locate `.spindle.toml` and the `spindle`
 * binary (including linked git worktrees) without spawning `git`.
 */
export const SPINDLE_RESOLVER_CJS = `
function isExecutableFile(filePath) {
	try {
		if (!fs.statSync(filePath).isFile()) return false;
		if (process.platform !== 'win32') {
			fs.accessSync(filePath, fs.constants.X_OK);
		}
		return true;
	} catch {
		return false;
	}
}

function findProjectRoot(startDir) {
	let current = path.resolve(startDir || process.cwd());
	while (true) {
		const hasSpindle = fs.existsSync(path.join(current, '.spindle.toml'));
		if (hasSpindle) return { root: current, hasSpindleConfig: true };
		if (fs.existsSync(path.join(current, '.git'))) {
			return { root: current, hasSpindleConfig: false };
		}
		const parent = path.dirname(current);
		if (parent === current) return null;
		current = parent;
	}
}

function resolveMainWorktreeRoot(projectRoot) {
	try {
		const gitEntry = path.join(projectRoot, '.git');
		if (!fs.statSync(gitEntry).isFile()) return null;
		const match = /^gitdir:\\s*(.+)$/m.exec(fs.readFileSync(gitEntry, 'utf8'));
		if (!match) return null;
		const gitDir = path.resolve(projectRoot, match[1].trim());
		const commonDirFile = path.join(gitDir, 'commondir');
		if (!fs.existsSync(commonDirFile)) return null;
		const commonDir = path.resolve(gitDir, fs.readFileSync(commonDirFile, 'utf8').trim());
		return path.basename(commonDir) === '.git' ? path.dirname(commonDir) : null;
	} catch {
		return null;
	}
}

function findSpindleOnPath() {
	const name = process.platform === 'win32' ? 'spindle.exe' : 'spindle';
	const entries = (process.env.PATH || '').split(path.delimiter).filter(Boolean);
	for (const entry of entries) {
		const candidate = path.join(entry, name);
		if (isExecutableFile(candidate)) return candidate;
	}
	return null;
}

function resolveSpindleBinary(projectRoot) {
	const envBinary = (process.env.SPINDLE_BIN || '').trim();
	if (envBinary && isExecutableFile(envBinary)) return envBinary;
	const currentName = process.platform === 'win32' ? 'current.exe' : 'current';
	const roots = [projectRoot];
	const mainRoot = resolveMainWorktreeRoot(projectRoot);
	if (mainRoot && mainRoot !== projectRoot) roots.push(mainRoot);
	for (const root of roots) {
		const candidate = path.join(root, '.cache', 'spindle', currentName);
		if (isExecutableFile(candidate)) return candidate;
	}
	return findSpindleOnPath();
}
`.trim();
