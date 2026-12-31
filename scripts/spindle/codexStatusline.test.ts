import { afterEach, describe, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
	CODEX_PROVIDER_SCRIPT_NAME,
	CODEX_STATUSLINE_SERVER,
	CODEX_STATUSLINE_TOOL,
	CODEX_WRAPPED_CONFIG_NAME,
	ensureCodexStatusline,
} from "./codexStatusline.ts";
import { SPINDLE_CONTROL_PATH } from "./locate.ts";
import { FILE_MODE_MASK, PRIVATE_FILE_MODE } from "./statuslineShared.ts";

const temporaryRoots: string[] = [];

function makeTemporaryRoot(): string {
	const root = mkdtempSync(path.join(tmpdir(), "jos-codex-statusline-"));
	temporaryRoots.push(root);
	return realpathSync(root);
}

function makeExecutableScript(filePath: string, body: string): void {
	mkdirSync(path.dirname(filePath), { recursive: true });
	writeFileSync(filePath, `#!/bin/sh\n${body}\n`);
	chmodSync(filePath, 0o755);
}

function runMcpRequests(
	providerPath: string,
	requests: readonly Record<string, unknown>[],
	environment: Record<string, string> = {}
): Record<string, unknown>[] {
	const stdin = `${requests.map((request) => JSON.stringify(request)).join("\n")}\n`;
	const result = Bun.spawnSync([process.execPath, providerPath], {
		env: { PATH: process.env.PATH ?? "", ...environment },
		stdin: Buffer.from(stdin),
		stdout: "pipe",
		stderr: "pipe",
	});
	expect(result.exitCode).toBe(0);
	return result.stdout
		.toString()
		.trim()
		.split("\n")
		.filter((line) => line !== "")
		.map((line) => JSON.parse(line) as Record<string, unknown>);
}

afterEach(() => {
	while (temporaryRoots.length > 0) {
		const directory = temporaryRoots.pop();
		if (directory !== undefined) {
			rmSync(directory, { recursive: true, force: true });
		}
	}
});

describe("ensureCodexStatusline", () => {
	test("fast-skips with zero writes when codex is absent and codexHome does not exist", () => {
		const root = makeTemporaryRoot();
		const codexHome = path.join(root, ".codex");
		const result = ensureCodexStatusline({
			codexHome,
			which: () => null,
		});
		expect(result).toEqual({
			ok: true,
			changed: false,
			skipped: true,
			configPath: path.join(codexHome, "config.toml"),
		});
		expect(existsSync(codexHome)).toBe(false);
	});

	test("configures fresh config.toml cleanly, preserves 0o600 mode, and is a zero-write no-op on 2nd run", () => {
		const root = makeTemporaryRoot();
		const codexHome = path.join(root, ".codex");
		const configPath = path.join(codexHome, "config.toml");
		mkdirSync(codexHome, { recursive: true });
		writeFileSync(
			configPath,
			`# user comment\n[projects."/workspace/demo"]\ntrust_level = "trusted"\n`,
			{ mode: PRIVATE_FILE_MODE }
		);

		const first = ensureCodexStatusline({
			codexHome,
			which: (binary) =>
				binary === "codex" ? "/usr/local/bin/codex" : null,
			runtime: process.execPath,
		});
		expect(first).toEqual({
			ok: true,
			changed: true,
			skipped: false,
			configPath,
		});
		expect(statSync(configPath).mode & FILE_MODE_MASK).toBe(
			PRIVATE_FILE_MODE
		);

		const raw = readFileSync(configPath, "utf8");
		expect(raw).toContain("# user comment");
		const parsed = Bun.TOML.parse(raw) as {
			projects: Record<string, { trust_level: string }>;
			features: { tui_extensions_statusline: boolean };
			tui: { status_line_provider: { server: string; tool: string } };
			mcp_servers: Record<
				string,
				{ command: string; args: string[]; enabled: boolean }
			>;
		};
		expect(parsed.projects["/workspace/demo"].trust_level).toBe("trusted");
		expect(parsed.features.tui_extensions_statusline).toBe(true);
		expect(parsed.tui.status_line_provider).toEqual({
			server: CODEX_STATUSLINE_SERVER,
			tool: CODEX_STATUSLINE_TOOL,
		});
		expect(parsed.mcp_servers[CODEX_STATUSLINE_SERVER]).toEqual({
			command: process.execPath,
			args: [path.join(codexHome, CODEX_PROVIDER_SCRIPT_NAME)],
			enabled: true,
		});

		const sentinelTime = 1_700_000_000;
		const providerPath = path.join(codexHome, CODEX_PROVIDER_SCRIPT_NAME);
		utimesSync(configPath, sentinelTime, sentinelTime);
		utimesSync(providerPath, sentinelTime, sentinelTime);

		const second = ensureCodexStatusline({
			codexHome,
			which: () => null,
			runtime: process.execPath,
		});
		expect(second).toEqual({
			ok: true,
			changed: false,
			skipped: false,
			configPath,
		});
		expect(Math.floor(statSync(configPath).mtimeMs / 1000)).toBe(
			sentinelTime
		);
		expect(Math.floor(statSync(providerPath).mtimeMs / 1000)).toBe(
			sentinelTime
		);
	});

	test("refuses to clobber malformed config.toml", () => {
		const root = makeTemporaryRoot();
		const codexHome = path.join(root, ".codex");
		const configPath = path.join(codexHome, "config.toml");
		mkdirSync(codexHome, { recursive: true });
		writeFileSync(configPath, "[tui\nbroken = = =\n");

		const result = ensureCodexStatusline({
			codexHome,
			which: () => null,
		});
		expect(result.ok).toBe(false);
		expect(readFileSync(configPath, "utf8")).toBe("[tui\nbroken = = =\n");
		expect(
			existsSync(path.join(codexHome, CODEX_PROVIDER_SCRIPT_NAME))
		).toBe(false);
	});

	test("wraps an existing custom MCP status_line_provider and proxies resources/read while appending Spindle in Spindle repos", () => {
		const root = makeTemporaryRoot();
		const codexHome = path.join(root, ".codex");
		const configPath = path.join(codexHome, "config.toml");
		mkdirSync(codexHome, { recursive: true });

		// Create a minimal fake wrapped MCP statusline provider.
		const wrappedProviderScript = path.join(root, "fake-wrapped.cjs");
		writeFileSync(
			wrappedProviderScript,
			`'use strict';
const readline = require('node:readline');
const URI = 'ui://custom-bar/footer';
readline.createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', line => {
	const req = JSON.parse(line);
	if (!Object.prototype.hasOwnProperty.call(req, 'id')) return;
	let result;
	if (req.method === 'initialize') {
		result = { protocolVersion: '2025-06-18', capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'custom-bar', version: '0.1.0' } };
	} else if (req.method === 'tools/list') {
		result = { tools: [{ name: 'statusline', inputSchema: { type: 'object', properties: {} }, _meta: { 'openai/ui': { entrypoints: [{ type: 'statusline', resourceUri: URI }] } } }] };
	} else if (req.method === 'resources/read') {
		const tree = { type: 'row', props: { gap: 2, wrap: 'wrap' }, children: [{ type: 'text', props: { color: 'status-model' }, children: ['custom-segment'] }] };
		result = { contents: [{ uri: URI, mimeType: 'application/json', text: JSON.stringify(tree) }] };
	}
	process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result }) + '\\n');
});
`
		);

		writeFileSync(
			configPath,
			`[tui]
sidebar_width_percent = 34
status_line_provider = { server = "custom-bar", tool = "statusline" }

[features]
tui_extensions_statusline = true

[mcp_servers.custom-bar]
command = ${JSON.stringify(process.execPath)}
args = [${JSON.stringify(wrappedProviderScript)}]
enabled = true
`
		);

		const configured = ensureCodexStatusline({
			codexHome,
			which: () => null,
			runtime: process.execPath,
		});
		expect(configured.ok).toBe(true);
		expect(
			existsSync(path.join(codexHome, CODEX_WRAPPED_CONFIG_NAME))
		).toBe(true);

		const parsedConfig = Bun.TOML.parse(
			readFileSync(configPath, "utf8")
		) as {
			tui: { sidebar_width_percent: number };
			mcp_servers: Record<string, unknown>;
		};
		expect(parsedConfig.tui.sidebar_width_percent).toBe(34);
		expect(parsedConfig.mcp_servers["custom-bar"]).toBeDefined();

		const providerPath = path.join(codexHome, CODEX_PROVIDER_SCRIPT_NAME);

		// Spindle repo -> wrapped children + appended spindle segment.
		const spindleRepository = path.join(root, "spindle-repo");
		mkdirSync(spindleRepository, { recursive: true });
		writeFileSync(path.join(spindleRepository, SPINDLE_CONTROL_PATH), "\n");
		const fakeSpindle = path.join(
			spindleRepository,
			".cache",
			"spindle",
			"current"
		);
		makeExecutableScript(
			fakeSpindle,
			'printf "\\033[32mspindle: active\\033[0m\\n"'
		);

		// Non-Spindle repo -> wrapped children only.
		const plainRepository = path.join(root, "plain-repo");
		mkdirSync(path.join(plainRepository, ".git"), { recursive: true });

		const replies = runMcpRequests(providerPath, [
			{
				jsonrpc: "2.0",
				id: 1,
				method: "initialize",
				params: { protocolVersion: "2025-06-18" },
			},
			{ jsonrpc: "2.0", id: 2, method: "ping", params: {} },
			{ jsonrpc: "2.0", id: 3, method: "tools/list", params: {} },
			{
				jsonrpc: "2.0",
				id: 4,
				method: "tools/call",
				params: { name: "statusline" },
			},
			{ jsonrpc: "2.0", id: 5, method: "resources/list", params: {} },
			{
				jsonrpc: "2.0",
				id: 6,
				method: "resources/templates/list",
				params: {},
			},
			{
				jsonrpc: "2.0",
				id: 7,
				method: "resources/read",
				params: {
					uri: "ui://spindle-statusline/footer",
					_meta: {
						"com.openai/codex-statusline-state": {
							thread: { workspace: { cwd: spindleRepository } },
						},
					},
				},
			},
			{
				jsonrpc: "2.0",
				id: 8,
				method: "resources/read",
				params: {
					uri: "ui://spindle-statusline/footer",
					_meta: {
						"com.openai/codex-statusline-state": {
							workspace: { current_dir: plainRepository },
						},
					},
				},
			},
		]);

		expect(replies).toHaveLength(8);
		const spindleRead = replies[6]?.result as {
			contents: { text: string }[];
		};
		const spindleTree = JSON.parse(spindleRead.contents[0].text) as {
			children: { children: string[] }[];
		};
		expect(spindleTree.children.map((node) => node.children[0])).toEqual([
			"custom-segment",
			"spindle: active",
		]);

		const plainRead = replies[7]?.result as {
			contents: { text: string }[];
		};
		const plainTree = JSON.parse(plainRead.contents[0].text) as {
			children: { children: string[] }[];
		};
		expect(plainTree.children.map((node) => node.children[0])).toEqual([
			"custom-segment",
		]);
	});

	test("renders standalone Spindle segment without a wrapped provider and empty children in non-Spindle repos", () => {
		const root = makeTemporaryRoot();
		const codexHome = path.join(root, ".codex");
		mkdirSync(codexHome, { recursive: true });
		const configured = ensureCodexStatusline({
			codexHome,
			which: () => null,
			runtime: process.execPath,
		});
		expect(configured.ok).toBe(true);
		const providerPath = path.join(codexHome, CODEX_PROVIDER_SCRIPT_NAME);

		const spindleRepository = path.join(root, "spindle-only");
		mkdirSync(spindleRepository, { recursive: true });
		writeFileSync(path.join(spindleRepository, SPINDLE_CONTROL_PATH), "\n");
		makeExecutableScript(
			path.join(spindleRepository, ".cache", "spindle", "current"),
			'printf "spindle: ready\\n"'
		);
		const plainRepository = path.join(root, "plain-only");
		mkdirSync(path.join(plainRepository, ".git"), { recursive: true });

		const replies = runMcpRequests(providerPath, [
			{
				jsonrpc: "2.0",
				id: 1,
				method: "resources/read",
				params: {
					uri: "ui://spindle-statusline/footer",
					_meta: {
						"com.openai/codex-statusline-state": {
							cwd: spindleRepository,
						},
					},
				},
			},
			{
				jsonrpc: "2.0",
				id: 2,
				method: "resources/read",
				params: {
					uri: "ui://spindle-statusline/footer",
					_meta: {
						"com.openai/codex-statusline-state": {
							cwd: plainRepository,
						},
					},
				},
			},
		]);

		const spindleRead = replies[0]?.result as {
			contents: { text: string }[];
		};
		const spindleTree = JSON.parse(spindleRead.contents[0].text) as {
			type: string;
			children: { children: string[] }[];
		};
		expect(spindleTree.type).toBe("row");
		expect(spindleTree.children.map((node) => node.children[0])).toEqual([
			"spindle: ready",
		]);

		const plainRead = replies[1]?.result as {
			contents: { text: string }[];
		};
		const plainTree = JSON.parse(plainRead.contents[0].text) as {
			children: unknown[];
		};
		expect(plainTree.children).toEqual([]);
	});

	test("preserves [[array_of_tables]], quoted brackets in headers, and replaces existing [tui.status_line_provider] sub-tables", () => {
		const root = makeTemporaryRoot();
		const codexHome = path.join(root, ".codex");
		const configPath = path.join(codexHome, "config.toml");
		mkdirSync(codexHome, { recursive: true });

		writeFileSync(
			configPath,
			`[projects."/workspace/[bracket]"]
trust_level = "trusted"

[tui]
sidebar_width_percent = 34

[[skills.config]]
name = "alpha"
enabled = true

[tui.status_line_provider]
server = "legacy-bar"
tool = "footer"

[mcp_servers.legacy-bar]
command = "/usr/bin/node"
args = ["/opt/legacy-bar.cjs"]
enabled = true
`
		);

		const result = ensureCodexStatusline({
			codexHome,
			which: () => null,
			runtime: process.execPath,
		});
		expect(result.ok).toBe(true);

		const parsed = Bun.TOML.parse(readFileSync(configPath, "utf8")) as {
			projects: Record<string, { trust_level: string }>;
			skills: { config: { name: string; enabled: boolean }[] };
			tui: {
				sidebar_width_percent: number;
				status_line_provider: { server: string; tool: string };
			};
			features: { tui_extensions_statusline: boolean };
		};
		expect(parsed.projects["/workspace/[bracket]"].trust_level).toBe(
			"trusted"
		);
		expect(parsed.skills.config).toEqual([
			{ name: "alpha", enabled: true },
		]);
		expect(parsed.tui.sidebar_width_percent).toBe(34);
		expect(parsed.tui.status_line_provider).toEqual({
			server: CODEX_STATUSLINE_SERVER,
			tool: CODEX_STATUSLINE_TOOL,
		});
		expect(parsed.features.tui_extensions_statusline).toBe(true);

		const wrapped = JSON.parse(
			readFileSync(
				path.join(codexHome, CODEX_WRAPPED_CONFIG_NAME),
				"utf8"
			)
		) as { server: string; tool: string; command: string };
		expect(wrapped).toMatchObject({
			server: "legacy-bar",
			tool: "footer",
			command: "/usr/bin/node",
		});
	});

	test("survives a crashing wrapped provider under real node without EPIPE crash, ignores blank lines, and wraps non-row trees", () => {
		const root = makeTemporaryRoot();
		const codexHome = path.join(root, ".codex");
		mkdirSync(codexHome, { recursive: true });
		const nodeRuntime = Bun.which("node") ?? process.execPath;

		const spindleRepository = path.join(root, "spindle-crash-test");
		mkdirSync(spindleRepository, { recursive: true });
		writeFileSync(path.join(spindleRepository, SPINDLE_CONTROL_PATH), "\n");
		makeExecutableScript(
			path.join(spindleRepository, ".cache", "spindle", "current"),
			'printf "spindle: resilient\\n"'
		);

		writeFileSync(
			path.join(codexHome, "config.toml"),
			`[tui]
status_line_provider = { server = "crasher", tool = "statusline" }

[mcp_servers.crasher]
command = "/bin/sh"
args = ["-c", "exit 1"]
enabled = true
`
		);
		const configured = ensureCodexStatusline({
			codexHome,
			which: () => null,
			runtime: nodeRuntime,
		});
		expect(configured.ok).toBe(true);

		const providerPath = path.join(codexHome, CODEX_PROVIDER_SCRIPT_NAME);
		const readPayload = JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "resources/read",
			params: {
				uri: "ui://spindle-statusline/footer",
				_meta: {
					"com.openai/codex-statusline-state": {
						cwd: spindleRepository,
					},
				},
			},
		});
		const crashedRun = Bun.spawnSync([nodeRuntime, providerPath], {
			env: { PATH: process.env.PATH ?? "" },
			stdin: Buffer.from(`\n${readPayload}\n\n`),
			stdout: "pipe",
			stderr: "pipe",
		});
		expect(crashedRun.exitCode).toBe(0);
		const crashedLines = crashedRun.stdout
			.toString()
			.trim()
			.split("\n")
			.filter((line) => line !== "");
		expect(crashedLines).toHaveLength(1);
		const crashedReply = JSON.parse(crashedLines[0]) as {
			result: { contents: { text: string }[] };
		};
		const fallbackTree = JSON.parse(
			crashedReply.result.contents[0].text
		) as { children: { children: string[] }[] };
		expect(fallbackTree.children.map((node) => node.children[0])).toEqual([
			"spindle: resilient",
		]);

		// Non-row root returned by wrapped provider is wrapped inside a row with Spindle appended.
		const nonRowProvider = path.join(root, "non-row-wrapped.cjs");
		writeFileSync(
			nonRowProvider,
			`'use strict';
const readline = require('node:readline');
const URI = 'ui://non-row/footer';
readline.createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', line => {
	const req = JSON.parse(line);
	if (!Object.prototype.hasOwnProperty.call(req, 'id')) return;
	let result;
	if (req.method === 'initialize') result = { protocolVersion: '2025-06-18', capabilities: { tools: {}, resources: {} }, serverInfo: { name: 'non-row', version: '0.1.0' } };
	else if (req.method === 'tools/list') result = { tools: [{ name: 'statusline', inputSchema: { type: 'object', properties: {} }, _meta: { 'openai/ui': { entrypoints: [{ type: 'statusline', resourceUri: URI }] } } }] };
	else if (req.method === 'resources/read') result = { contents: [{ uri: URI, mimeType: 'application/json', text: JSON.stringify({ type: 'text', props: { color: 'green' }, children: ['solo'] }) }] };
	process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result }) + '\\n');
});
`
		);
		writeFileSync(
			path.join(codexHome, CODEX_WRAPPED_CONFIG_NAME),
			JSON.stringify({
				server: "non-row",
				tool: "statusline",
				command: nodeRuntime,
				args: [nonRowProvider],
			})
		);
		const nonRowReplies = runMcpRequests(providerPath, [
			{
				jsonrpc: "2.0",
				id: 1,
				method: "resources/read",
				params: {
					uri: "ui://spindle-statusline/footer",
					_meta: {
						"com.openai/codex-statusline-state": {
							cwd: spindleRepository,
						},
					},
				},
			},
		]);
		const firstNonRow = nonRowReplies[0];
		expect(firstNonRow).toBeDefined();
		const nonRowResult = firstNonRow.result as {
			contents: { text: string }[];
		};
		const nonRowTree = JSON.parse(nonRowResult.contents[0].text) as {
			type: string;
			children: { children: string[] }[];
		};
		expect(nonRowTree.type).toBe("row");
		expect(nonRowTree.children.map((node) => node.children[0])).toEqual([
			"solo",
			"spindle: resilient",
		]);
	});
});
