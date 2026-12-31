/**
 * Comment- and table-preserving TOML patching helpers for Codex CLI's
 * `config.toml`, using Bun's built-in `Bun.TOML.parse` for strict validation.
 */
import {
	CODEX_STATUSLINE_SERVER,
	CODEX_STATUSLINE_TOOL,
} from "./codexProviderTemplate.ts";
import { isPlainObject } from "./locate.ts";

const FEATURE_KEY_PATTERN = /^\s*tui_extensions_statusline\s*=/u;
const PROVIDER_KEY_PATTERN = /^\s*status_line_provider(?:\.[\w-]+)?\s*=/u;
const ROOT_DOTTED_MANAGED_PATTERN =
	/^\s*(?:features\.tui_extensions_statusline|tui\.status_line_provider(?:\.[\w-]+)?)\s*=/u;
const PROVIDER_SUBTABLE_HEADERS = new Set([
	"tui.status_line_provider",
	'tui."status_line_provider"',
	'"tui".status_line_provider',
	'"tui"."status_line_provider"',
]);
const PROVIDER_ASSIGNMENT = `status_line_provider = { server = "${CODEX_STATUSLINE_SERVER}", tool = "${CODEX_STATUSLINE_TOOL}" }`;

type TomlSection = {
	header: string | undefined;
	isArray: boolean;
	lines: string[];
};

export function parseTomlDocument(
	rawText: string,
	configPath: string
):
	| { ok: true; parsed: Record<string, unknown> }
	| { ok: false; reason: string } {
	if (rawText.trim() === "") {
		return { ok: true, parsed: {} };
	}
	let parsed: unknown;
	// oxlint-disable-next-line no-try -- builtins only; refuse to clobber malformed config.toml
	try {
		parsed = Bun.TOML.parse(rawText);
	} catch (cause) {
		const detail = cause instanceof Error ? cause.message : String(cause);
		return {
			ok: false,
			reason: `could not parse ${configPath}: ${detail}`,
		};
	}
	if (!isPlainObject(parsed)) {
		return {
			ok: false,
			reason: `${configPath} must parse to a TOML table`,
		};
	}
	return { ok: true, parsed };
}

function isTrailingCommentOrSpace(text: string): boolean {
	const trimmed = text.trim();
	return trimmed === "" || trimmed.startsWith("#");
}

function advanceBasicString(text: string, openIndex: number): number {
	let isEscaped = false;
	for (let index = openIndex + 1; index < text.length; index += 1) {
		const char = text[index];
		if (isEscaped) isEscaped = false;
		else if (char === "\\") isEscaped = true;
		else if (char === '"') return index;
	}
	return text.length;
}

function findHeaderClosingIndex(text: string, isArray: boolean): number {
	let index = isArray ? 2 : 1;
	while (index < text.length) {
		const char = text[index];
		if (char === '"') {
			index = advanceBasicString(text, index) + 1;
			continue;
		}
		if (char === "'") {
			const end = text.indexOf("'", index + 1);
			if (end === -1) return -1;
			index = end + 1;
			continue;
		}
		if (char === "]" && (!isArray || text[index + 1] === "]")) {
			return index;
		}
		index += 1;
	}
	return -1;
}

function parseTomlHeaderLine(
	line: string
): { header: string; isArray: boolean } | undefined {
	const trimmedStart = line.trimStart();
	if (!trimmedStart.startsWith("[")) return undefined;
	const isArray = trimmedStart.startsWith("[[");
	const closeIndex = findHeaderClosingIndex(trimmedStart, isArray);
	if (closeIndex === -1) return undefined;
	const afterClose = trimmedStart.slice(closeIndex + (isArray ? 2 : 1));
	if (!isTrailingCommentOrSpace(afterClose)) return undefined;
	const header = trimmedStart.slice(isArray ? 2 : 1, closeIndex).trim();
	return header === "" ? undefined : { header, isArray };
}

function splitTomlSections(rawText: string): TomlSection[] {
	if (rawText === "") return [];
	const lines = rawText
		.replaceAll("\r\n", "\n")
		.replace(/\n$/u, "")
		.split("\n");
	const sections: TomlSection[] = [];
	let current: TomlSection = { header: undefined, isArray: false, lines: [] };

	for (const line of lines) {
		const parsedHeader = parseTomlHeaderLine(line);
		if (parsedHeader === undefined) {
			current.lines.push(line);
		} else {
			if (current.header !== undefined || current.lines.length > 0) {
				sections.push(current);
			}
			current = {
				header: parsedHeader.header,
				isArray: parsedHeader.isArray,
				lines: [line],
			};
		}
	}
	if (current.header !== undefined || current.lines.length > 0) {
		sections.push(current);
	}
	return sections;
}

function stripConflictingManagedKeys(sections: TomlSection[]): TomlSection[] {
	return sections
		.filter(
			(section) =>
				section.isArray ||
				section.header === undefined ||
				!PROVIDER_SUBTABLE_HEADERS.has(section.header)
		)
		.map((section) => {
			if (section.header !== undefined) return section;
			return {
				...section,
				lines: section.lines.filter(
					(line) => !ROOT_DOTTED_MANAGED_PATTERN.test(line)
				),
			};
		});
}

function upsertKeyInSection(
	sections: TomlSection[],
	sectionName: string,
	keyPattern: RegExp,
	assignment: string
): void {
	const target = sections.find(
		(section) => !section.isArray && section.header === sectionName
	);
	if (target === undefined) {
		sections.push({
			header: sectionName,
			isArray: false,
			lines: [`[${sectionName}]`, assignment],
		});
		return;
	}

	const firstIndex = target.lines.findIndex(
		(line, index) => index > 0 && keyPattern.test(line)
	);
	if (firstIndex !== -1) {
		target.lines[firstIndex] = assignment;
		for (
			let index = target.lines.length - 1;
			index > firstIndex;
			index -= 1
		) {
			if (keyPattern.test(target.lines[index])) {
				target.lines.splice(index, 1);
			}
		}
		return;
	}

	let insertAt = target.lines.length;
	while (insertAt > 1 && target.lines[insertAt - 1].trim() === "") {
		insertAt -= 1;
	}
	target.lines.splice(insertAt, 0, assignment);
}

function upsertServerSection(
	sections: TomlSection[],
	runtime: string,
	providerPath: string
): void {
	const bareHeader = `mcp_servers.${CODEX_STATUSLINE_SERVER}`;
	const quotedHeader = `mcp_servers."${CODEX_STATUSLINE_SERVER}"`;
	const nextLines = [
		`[${bareHeader}]`,
		`command = ${JSON.stringify(runtime)}`,
		`args = [${JSON.stringify(providerPath)}]`,
		"enabled = true",
	];
	const existingIndex = sections.findIndex(
		(section) =>
			!section.isArray &&
			(section.header === bareHeader || section.header === quotedHeader)
	);
	if (existingIndex !== -1) {
		sections[existingIndex] = {
			header: bareHeader,
			isArray: false,
			lines: nextLines,
		};
		return;
	}
	sections.push({ header: bareHeader, isArray: false, lines: nextLines });
}

function serializeTomlSections(sections: readonly TomlSection[]): string {
	const blocks = sections.map((section) => {
		const trimmed = [...section.lines];
		while (trimmed.length > 0 && trimmed.at(-1)?.trim() === "") {
			trimmed.pop();
		}
		return trimmed.join("\n");
	});
	return `${blocks.filter((block) => block !== "").join("\n\n")}\n`;
}

/** Patches Codex `config.toml` and validates the result with `Bun.TOML.parse`. */
export function patchCodexToml(
	rawText: string,
	runtime: string,
	providerPath: string,
	configPath: string
): { ok: true; text: string } | { ok: false; reason: string } {
	const sections = stripConflictingManagedKeys(splitTomlSections(rawText));
	upsertKeyInSection(
		sections,
		"features",
		FEATURE_KEY_PATTERN,
		"tui_extensions_statusline = true"
	);
	upsertKeyInSection(
		sections,
		"tui",
		PROVIDER_KEY_PATTERN,
		PROVIDER_ASSIGNMENT
	);
	upsertServerSection(sections, runtime, providerPath);
	const nextToml = serializeTomlSections(sections);
	const validated = parseTomlDocument(nextToml, configPath);
	if (!validated.ok) {
		return {
			ok: false,
			reason: `refusing to write invalid updated TOML (${validated.reason})`,
		};
	}
	return { ok: true, text: nextToml };
}
