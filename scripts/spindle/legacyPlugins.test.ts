import { afterEach, describe, expect, test } from "bun:test";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { ensureLegacySuperpowersDisabled } from "./fetch.ts";
import {
	type CommandExecution,
	disableAgyLegacySuperpowers,
	disableLegacySuperpowers,
	isLegacySuperpowersPluginKey,
	userClaudeSettingsPath,
} from "./legacyPlugins.ts";

const temporaryRoots: string[] = [];

function makeTemporaryDirectory(): string {
	const root = mkdtempSync(path.join(tmpdir(), "jos-legacy-plugins-"));
	temporaryRoots.push(root);
	return root;
}

afterEach(() => {
	while (temporaryRoots.length > 0) {
		const directory = temporaryRoots.pop();
		if (directory !== undefined) {
			rmSync(directory, { recursive: true, force: true });
		}
	}
});

describe("isLegacySuperpowersPluginKey", () => {
	test("matches official and custom superpowers across any marketplace", () => {
		expect(
			isLegacySuperpowersPluginKey("superpowers@claude-plugins-official")
		).toBe(true);
		expect(
			isLegacySuperpowersPluginKey("superpowers@superpowers-marketplace")
		).toBe(true);
		expect(isLegacySuperpowersPluginKey("superpowers@official")).toBe(true);
		expect(isLegacySuperpowersPluginKey("superpowers@acme-internal")).toBe(
			true
		);
		expect(
			isLegacySuperpowersPluginKey(
				"superpowers-custom@superpowers-custom"
			)
		).toBe(true);
		expect(
			isLegacySuperpowersPluginKey("superpowers-custom@team-fork")
		).toBe(true);
		expect(isLegacySuperpowersPluginKey("superpowers")).toBe(true);
		expect(isLegacySuperpowersPluginKey("superpowers-custom")).toBe(true);
	});

	test("ignores unrelated plugin keys", () => {
		expect(isLegacySuperpowersPluginKey("spindle@official")).toBe(false);
		expect(isLegacySuperpowersPluginKey("superpowers-extra@official")).toBe(
			false
		);
		expect(isLegacySuperpowersPluginKey("my-superpowers@official")).toBe(
			false
		);
		expect(isLegacySuperpowersPluginKey("other@superpowers")).toBe(false);
		expect(isLegacySuperpowersPluginKey("")).toBe(false);
	});
});

describe("userClaudeSettingsPath", () => {
	test("uses CLAUDE_CONFIG_DIR when set and falls back to ~/.claude", () => {
		const fakeHome = path.join("users", "example");
		const customConfig = path.join("users", "example", "custom-claude");
		expect(userClaudeSettingsPath({}, fakeHome)).toBe(
			path.join(fakeHome, ".claude", "settings.json")
		);
		expect(
			userClaudeSettingsPath({ CLAUDE_CONFIG_DIR: "   " }, fakeHome)
		).toBe(path.join(fakeHome, ".claude", "settings.json"));
		expect(
			userClaudeSettingsPath(
				{ CLAUDE_CONFIG_DIR: customConfig },
				fakeHome
			)
		).toBe(path.join(customConfig, "settings.json"));
	});
});

describe("disableLegacySuperpowers", () => {
	test("is a zero-write no-op when no superpowers plugins are enabled", () => {
		const root = makeTemporaryDirectory();
		const home = makeTemporaryDirectory();
		const globalPath = path.join(home, ".claude", "settings.json");
		mkdirSync(path.dirname(globalPath), { recursive: true });
		writeFileSync(
			globalPath,
			JSON.stringify({
				enabledPlugins: {
					"superpowers@claude-plugins-official": false,
					"superpowers-custom@superpowers-custom": false,
					"context7@official": true,
				},
			})
		);

		const result = disableLegacySuperpowers(root, { env: {}, home });
		expect(result).toEqual({
			ok: true,
			changed: false,
			disabled: [],
			settingsPath: path.join(root, ".claude", "settings.local.json"),
		});
		expect(existsSync(path.join(root, ".claude"))).toBe(false);
	});

	test("disables globally enabled official and custom superpowers without mutating global settings", () => {
		const root = makeTemporaryDirectory();
		const configDirectory = makeTemporaryDirectory();
		const globalPath = path.join(configDirectory, "settings.json");
		const originalGlobal = JSON.stringify(
			{
				enabledPlugins: {
					"superpowers@claude-plugins-official": true,
					"superpowers@custom-marketplace": true,
					"superpowers-custom@team-fork": true,
					"superpowers@already-disabled": false,
					"context7@official": true,
				},
			},
			null,
			2
		);
		writeFileSync(globalPath, originalGlobal);

		const result = disableLegacySuperpowers(root, {
			env: { CLAUDE_CONFIG_DIR: configDirectory },
			home: makeTemporaryDirectory(),
		});

		expect(result).toEqual({
			ok: true,
			changed: true,
			disabled: [
				"superpowers-custom@team-fork",
				"superpowers@claude-plugins-official",
				"superpowers@custom-marketplace",
			],
			settingsPath: path.join(root, ".claude", "settings.local.json"),
		});

		expect(readFileSync(globalPath, "utf8")).toBe(originalGlobal);

		const localParsed = JSON.parse(
			readFileSync(
				path.join(root, ".claude", "settings.local.json"),
				"utf8"
			)
		) as Record<string, unknown>;
		expect(localParsed).toEqual({
			enabledPlugins: {
				"superpowers-custom@team-fork": false,
				"superpowers@claude-plugins-official": false,
				"superpowers@custom-marketplace": false,
			},
		});

		// Atomic write leaves no staging temp files behind.
		expect(readdirSync(path.join(root, ".claude"))).toEqual([
			"settings.local.json",
		]);
	});

	test("preserves existing local keys, disables locally enabled keys, preserves permissions, and skips second write", () => {
		const root = makeTemporaryDirectory();
		const home = makeTemporaryDirectory();
		const globalPath = path.join(home, ".claude", "settings.json");
		mkdirSync(path.dirname(globalPath), { recursive: true });
		writeFileSync(
			globalPath,
			JSON.stringify({
				enabledPlugins: {
					"superpowers@any-marketplace": true,
				},
			})
		);

		const localPath = path.join(root, ".claude", "settings.local.json");
		mkdirSync(path.dirname(localPath), { recursive: true });
		writeFileSync(
			localPath,
			JSON.stringify({
				env: { CLOUDFLARE_API_TOKEN: "keep-me" },
				permissions: { allow: ["Bash(bun test:*)"] },
				enabledPlugins: {
					"local-helper@internal": true,
					"superpowers-custom@superpowers-custom": true,
				},
			})
		);
		chmodSync(localPath, 0o600);

		const first = disableLegacySuperpowers(root, { env: {}, home });
		expect(first).toEqual({
			ok: true,
			changed: true,
			disabled: [
				"superpowers-custom@superpowers-custom",
				"superpowers@any-marketplace",
			],
			settingsPath: localPath,
		});

		const updated = JSON.parse(readFileSync(localPath, "utf8")) as Record<
			string,
			unknown
		>;
		expect(updated).toEqual({
			env: { CLOUDFLARE_API_TOKEN: "keep-me" },
			permissions: { allow: ["Bash(bun test:*)"] },
			enabledPlugins: {
				"local-helper@internal": true,
				"superpowers-custom@superpowers-custom": false,
				"superpowers@any-marketplace": false,
			},
		});
		if (process.platform !== "win32") {
			expect(statSync(localPath).mode & 0o777).toBe(0o600);
		}

		// Replace file with custom formatting containing the same disabled keys
		// to prove the second run performs zero disk writes.
		const customFormatted =
			'{"env":{"CLOUDFLARE_API_TOKEN":"keep-me"},"enabledPlugins":{"superpowers@any-marketplace":false,"superpowers-custom@superpowers-custom":false}}';
		writeFileSync(localPath, customFormatted);

		const second = disableLegacySuperpowers(root, { env: {}, home });
		expect(second).toEqual({
			ok: true,
			changed: false,
			disabled: [],
			settingsPath: localPath,
		});
		expect(readFileSync(localPath, "utf8")).toBe(customFormatted);
	});

	test("refuses to overwrite malformed local settings and tolerates malformed global settings", () => {
		const root = makeTemporaryDirectory();
		const home = makeTemporaryDirectory();
		const globalPath = path.join(home, ".claude", "settings.json");
		mkdirSync(path.dirname(globalPath), { recursive: true });
		writeFileSync(globalPath, "{not valid json");

		const localPath = path.join(root, ".claude", "settings.local.json");
		mkdirSync(path.dirname(localPath), { recursive: true });
		writeFileSync(localPath, "{broken local json");

		const badLocal = disableLegacySuperpowers(root, { env: {}, home });
		expect(badLocal.ok).toBe(false);
		expect(readFileSync(localPath, "utf8")).toBe("{broken local json");

		const wrapped = ensureLegacySuperpowersDisabled(root, {
			env: {},
			home,
			which: () => null,
		});
		expect(wrapped.isErr()).toBe(true);

		// Valid local settings still disables locally enabled superpowers even if global settings is malformed.
		writeFileSync(
			localPath,
			JSON.stringify({
				enabledPlugins: { "superpowers@local-only": true },
			})
		);
		const fixed = ensureLegacySuperpowersDisabled(root, {
			env: {},
			home,
			which: () => null,
		});
		expect(fixed.isOk()).toBe(true);
		if (fixed.isOk()) {
			expect(fixed.value).toEqual({
				claude: ["superpowers@local-only"],
				agy: [],
			});
		}
	});
});

describe("disableAgyLegacySuperpowers", () => {
	test("fast-paths without spawning commands when agy is missing or no legacy plugin directory exists", () => {
		const home = makeTemporaryDirectory();
		let calls = 0;
		function failIfCalled(): CommandExecution {
			calls += 1;
			return { ok: false, stdout: "", stderr: "unexpected call" };
		}

		expect(
			disableAgyLegacySuperpowers({
				home,
				which: () => null,
				runCommand: failIfCalled,
			})
		).toEqual({ ok: true, changed: false, disabled: [] });

		const pluginsDirectory = path.join(
			home,
			".gemini",
			"config",
			"plugins"
		);
		mkdirSync(path.join(pluginsDirectory, "unrelated-plugin"), {
			recursive: true,
		});

		expect(
			disableAgyLegacySuperpowers({
				home,
				which: () => "/usr/local/bin/agy",
				runCommand: failIfCalled,
			})
		).toEqual({ ok: true, changed: false, disabled: [] });
		expect(calls).toBe(0);
	});

	test("disables only enabled superpowers and superpowers-custom plugins via agy CLI", () => {
		const home = makeTemporaryDirectory();
		mkdirSync(
			path.join(
				home,
				".gemini",
				"config",
				"plugins",
				"superpowers-custom"
			),
			{ recursive: true }
		);

		const invoked: string[][] = [];
		function stubRun(
			command: string,
			args: readonly string[]
		): CommandExecution {
			invoked.push([command, ...args]);
			if (args[1] === "list") {
				return {
					ok: true,
					stdout: JSON.stringify([
						{ name: "superpowers-custom", enabled: true },
						{ name: "superpowers@official", enabled: true },
						{ name: "superpowers", enabled: false },
						{ name: "context7", enabled: true },
					]),
					stderr: "",
				};
			}
			return { ok: true, stdout: "", stderr: "" };
		}

		const result = disableAgyLegacySuperpowers({
			home,
			which: () => "/usr/local/bin/agy",
			runCommand: stubRun,
		});

		expect(result).toEqual({
			ok: true,
			changed: true,
			disabled: ["superpowers-custom", "superpowers@official"],
		});
		expect(invoked).toEqual([
			["/usr/local/bin/agy", "plugin", "list", "--json"],
			["/usr/local/bin/agy", "plugin", "disable", "superpowers-custom"],
			["/usr/local/bin/agy", "plugin", "disable", "superpowers@official"],
		]);
	});

	test("reports errors from agy plugin list/disable and combines Claude + agy in ensureLegacySuperpowersDisabled", () => {
		const root = makeTemporaryDirectory();
		const home = makeTemporaryDirectory();
		mkdirSync(path.join(home, ".claude"), { recursive: true });
		writeFileSync(
			path.join(home, ".claude", "settings.json"),
			JSON.stringify({
				enabledPlugins: { "superpowers@claude-plugins-official": true },
			})
		);
		mkdirSync(
			path.join(home, ".gemini", "config", "plugins", "superpowers"),
			{ recursive: true }
		);

		const badJson = disableAgyLegacySuperpowers({
			home,
			which: () => "/usr/local/bin/agy",
			runCommand: () => ({ ok: true, stdout: "not-json", stderr: "" }),
		});
		expect(badJson.ok).toBe(false);

		const disableFailure = disableAgyLegacySuperpowers({
			home,
			which: () => "/usr/local/bin/agy",
			runCommand: (_command, args) =>
				args[1] === "list"
					? {
							ok: true,
							stdout: JSON.stringify([
								{ name: "superpowers", enabled: true },
							]),
							stderr: "",
						}
					: { ok: false, stdout: "", stderr: "permission denied" },
		});
		expect(disableFailure.ok).toBe(false);

		const combined = ensureLegacySuperpowersDisabled(root, {
			env: {},
			home,
			which: () => "/usr/local/bin/agy",
			runCommand: (_command, args) =>
				args[1] === "list"
					? {
							ok: true,
							stdout: JSON.stringify([
								{ name: "superpowers", enabled: true },
							]),
							stderr: "",
						}
					: { ok: true, stdout: "", stderr: "" },
		});
		expect(combined.isOk()).toBe(true);
		if (combined.isOk()) {
			expect(combined.value).toEqual({
				claude: ["superpowers@claude-plugins-official"],
				agy: ["superpowers"],
			});
		}
	});
});
