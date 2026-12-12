import { err, ok, type Result } from "neverthrow";

/** One `legacy:start` … `legacy:end` block. Lines are 1-based. */
export type Block = {
	name: string;
	start: number;
	end: number;
	replacement: string[];
};

export type MarkerError = { line: number; message: string };

type Scan = { blocks: Block[]; open: Block | null };

const MARKER = /^\/\/ legacy:(start|replace|end)(?: (.*))?$/;

function startBlock(
	scan: Scan,
	name: string,
	line: number
): MarkerError | null {
	if (scan.open !== null)
		return {
			line,
			message: `start ${name} inside block ${scan.open.name}`,
		};
	scan.open = { name, start: line, end: 0, replacement: [] };
	return null;
}

function addReplacement(
	scan: Scan,
	code: string,
	line: number
): MarkerError | null {
	if (scan.open === null) return { line, message: "replace outside a block" };
	scan.open.replacement.push(code);
	return null;
}

function endBlock(scan: Scan, name: string, line: number): MarkerError | null {
	const open = scan.open;
	if (open === null) return { line, message: `end ${name} without start` };
	if (name !== open.name)
		return { line, message: `end ${name} closes start ${open.name}` };
	scan.blocks.push({ ...open, end: line });
	scan.open = null;
	return null;
}

/** Reads one line; returns the marker error it causes, if any. */
function scanLine(scan: Scan, raw: string, line: number): MarkerError | null {
	const text = raw.replace(/\r$/, "");
	const trimmed = text.trimStart();
	const match = MARKER.exec(trimmed);
	if (match === null) return null;
	const kind = match[1];
	const rest = match[2];
	if (kind === "start") return startBlock(scan, rest, line);
	if (kind === "end") return endBlock(scan, rest, line);
	const indent = text.slice(0, text.length - trimmed.length);
	return addReplacement(scan, `${indent}${rest}`, line);
}

/** The legacy blocks of one file's lines, or the first marker error. */
export function findBlocks(lines: string[]): Result<Block[], MarkerError> {
	const scan: Scan = { blocks: [], open: null };
	for (const [index, raw] of lines.entries()) {
		const error = scanLine(scan, raw, index + 1);
		if (error !== null) return err(error);
	}
	if (scan.open !== null)
		return err({
			line: scan.open.start,
			message: `start ${scan.open.name} has no end`,
		});
	return ok(scan.blocks);
}

/** The file with every block of `name` replaced by its replacement lines. */
export function removeBlocks(
	text: string,
	name: string
): Result<string, MarkerError> {
	const lines = text.split("\n");
	const found = findBlocks(lines);
	if (found.isErr()) return err(found.error);
	const eol = text.includes("\r\n") ? "\r" : "";
	const out: string[] = [];
	let cursor = 0;
	for (const block of found.value) {
		if (block.name !== name) continue;
		const replacement = block.replacement.map((code) => code + eol);
		out.push(...lines.slice(cursor, block.start - 1), ...replacement);
		cursor = block.end;
	}
	out.push(...lines.slice(cursor));
	return ok(out.join("\n"));
}

/** The tracked roots whose files may hold `legacy:` markers. */
export const MARKED_ROOTS = ["apps/web", "packages"];

/** Marker text lives here as data, not as legacy code. */
const MARKER_TEXT_FILES = new Set([
	"apps/web/convex/legacy/markers.ts",
	"apps/web/convex/legacy/markers.test.ts",
	"apps/web/convex/legacy/registry.test.ts",
]);
const CODE_FILE = /\.(ts|tsx|scss)$/;

/** Whether a tracked repo-relative path may hold markers. `.d.ts` files match
 *  through `.ts`. */
export function isMarkerCandidate(path: string): boolean {
	return CODE_FILE.test(path) && !MARKER_TEXT_FILES.has(path);
}
