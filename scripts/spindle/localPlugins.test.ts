import { afterEach, describe, expect, test } from "bun:test";
import {
	cpSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { locateInstalledSpindle } from "./locate.ts";

type SkillManifestEntry = {
	name: string;
	path: string;
	description?: string;
	when?: string[];
};

type PluginManifest = {
	api_version?: number;
	name?: string;
	version?: string;
	description?: string;
	matches?: string[];
	skills?: SkillManifestEntry[];
};

type SpindleConfig = {
	plugins?: {
		dirs?: string[];
	};
};

type ExpectedSkill = {
	name: string;
	when: string[];
};

type ExpectedPlugin = {
	name: string;
	matches: string[];
	skills: ExpectedSkill[];
	positivePaths: string[];
	negativePaths: string[];
};

const REPO_ROOT = path.resolve(import.meta.dir, "..", "..");
const MAX_POINTER_STUB_LINES = 15;
const PLUGIN_WARNING_PATTERN =
	/^(?:warn|error):.*(?:jos-backend|jos-solid-ui|plugins\/|\.spindle\.toml|plugin\.toml|manifest)/im;
const STATUS_WARNING_PATTERN = /warn|error|invalid.*plugin|failed.*plugin/i;
const temporaryDirectories: string[] = [];

function git(cwd: string, ...args: string[]): string {
	const result = Bun.spawnSync([
		"git",
		"-C",
		cwd,
		"-c",
		"user.name=Test",
		"-c",
		"user.email=test@example.com",
		"-c",
		"commit.gpgsign=false",
		...args,
	]);
	if (result.exitCode !== 0) {
		throw new Error(new TextDecoder().decode(result.stderr));
	}
	return new TextDecoder().decode(result.stdout).trim();
}

function resolveSpindleBinary(): string {
	const located = locateInstalledSpindle(REPO_ROOT);
	if (!located.ok) {
		throw new Error(
			`Expected pinned spindle binary to be installed: ${located.reason}`
		);
	}
	return located.binary;
}

function cleanSpindleEnvironment(): Record<string, string | undefined> {
	const environment: Record<string, string | undefined> = { ...process.env };
	delete environment.SPINDLE_JOB;
	delete environment.SPINDLE_RUN;
	delete environment.SPINDLE_STEP;
	delete environment.SPINDLE_OWNER;
	return environment;
}

function createCleanCheckout(): string {
	const cleanRepository = mkdtempSync(
		path.join(tmpdir(), "jos-local-plugins-")
	);
	temporaryDirectories.push(cleanRepository);

	git(cleanRepository, "init", "-q");
	cpSync(
		path.join(REPO_ROOT, ".spindle.toml"),
		path.join(cleanRepository, ".spindle.toml")
	);
	cpSync(
		path.join(REPO_ROOT, "plugins"),
		path.join(cleanRepository, "plugins"),
		{ recursive: true }
	);
	mkdirSync(path.join(cleanRepository, ".cache", "spindle-plugins"), {
		recursive: true,
	});
	mkdirSync(path.join(cleanRepository, "apps", "web", "convex"), {
		recursive: true,
	});
	mkdirSync(path.join(cleanRepository, "apps", "web", "src"), {
		recursive: true,
	});
	writeFileSync(
		path.join(cleanRepository, "apps", "web", "convex", "ping.ts"),
		""
	);
	writeFileSync(
		path.join(cleanRepository, "apps", "web", "src", "App.tsx"),
		""
	);
	git(cleanRepository, "add", ".");
	git(cleanRepository, "commit", "-qm", "init");

	return cleanRepository;
}

afterEach(() => {
	while (temporaryDirectories.length > 0) {
		const directory = temporaryDirectories.pop();
		if (directory !== undefined) {
			rmSync(directory, { recursive: true, force: true });
		}
	}
});

const EXPECTED_PLUGINS: readonly ExpectedPlugin[] = [
	{
		name: "jos-backend",
		matches: ["apps/web/convex/**", "apps/chat-ingest/**"],
		skills: [
			{
				name: "backend-owns-rules",
				when: ["brainstorming", "building", "reviewing"],
			},
			{
				name: "security-review",
				when: ["reviewing"],
			},
		],
		positivePaths: [
			"apps/web/convex/events.ts",
			"apps/web/convex/lib/permissions.ts",
			"apps/chat-ingest/src/index.ts",
		],
		negativePaths: [
			"scripts/leaks.ts",
			"apps/cli/src/index.ts",
			"apps/web/src/App.tsx",
		],
	},
	{
		name: "jos-solid-ui",
		matches: [
			"apps/web/src/**",
			"apps/landing-page/**",
			"apps/tv/**",
			"packages/design-system/**",
			"packages/tv-player/**",
		],
		skills: [
			{
				name: "thin-view",
				when: ["brainstorming", "building", "reviewing"],
			},
			{
				name: "design-system",
				when: ["brainstorming", "planning", "building", "reviewing"],
			},
			{
				name: "ark-solid-composition",
				when: ["building", "reviewing"],
			},
			{
				name: "solid-testing-pitfalls",
				when: ["building", "reviewing"],
			},
			{
				name: "real-app-testing",
				when: ["building", "reviewing"],
			},
			{
				name: "jfloor-tv-slides",
				when: ["brainstorming", "building"],
			},
		],
		positivePaths: [
			"apps/web/src/App.tsx",
			"apps/landing-page/src/index.astro",
			"apps/tv/src/App.tsx",
			"packages/design-system/src/Button.tsx",
			"packages/tv-player/src/index.ts",
		],
		negativePaths: [
			"scripts/leaks.ts",
			"apps/cli/src/index.ts",
			"apps/web/convex/events.ts",
		],
	},
];

function parsePluginManifest(pluginName: string): {
	pluginDirectory: string;
	manifest: PluginManifest;
} {
	const pluginDirectory = path.join(REPO_ROOT, "plugins", pluginName);
	const manifestPath = path.join(pluginDirectory, "plugin.toml");
	const raw = readFileSync(manifestPath, "utf8");
	const manifest = Bun.TOML.parse(raw) as PluginManifest;
	return { pluginDirectory, manifest };
}

function matchesAnyGlob(
	patterns: readonly string[],
	candidate: string
): boolean {
	return patterns.some((pattern) => new Bun.Glob(pattern).match(candidate));
}

describe("local Spindle plugins", () => {
	test(".spindle.toml registers both built-in and repo-local plugin directories", () => {
		const raw = readFileSync(path.join(REPO_ROOT, ".spindle.toml"), "utf8");
		const config = Bun.TOML.parse(raw) as SpindleConfig;
		const directories = config.plugins?.dirs ?? [];

		expect(directories).toContain(".cache/spindle-plugins");
		expect(directories).toContain("plugins");
	});

	for (const expected of EXPECTED_PLUGINS) {
		describe(expected.name, () => {
			test("parses cleanly with expected metadata, matches, and skill phases", () => {
				const { manifest } = parsePluginManifest(expected.name);

				expect(manifest.api_version).toBe(1);
				expect(manifest.name).toBe(expected.name);
				expect(manifest.version).toBe("0.1.0");
				expect(manifest.description?.trim().length).toBeGreaterThan(0);
				expect(manifest.matches).toEqual(expected.matches);

				const skills = manifest.skills ?? [];
				expect(skills.map((skill) => skill.name)).toEqual(
					expected.skills.map((skill) => skill.name)
				);

				for (const expectedSkill of expected.skills) {
					const entry = skills.find(
						(skill) => skill.name === expectedSkill.name
					);
					expect(entry).toBeDefined();
					expect(entry?.when).toEqual(expectedSkill.when);
					expect(entry?.description?.trim().length).toBeGreaterThan(
						0
					);
				}
			});

			test("resolves every skill to an in-plugin pointer stub referencing .agents/skills", () => {
				const { pluginDirectory, manifest } = parsePluginManifest(
					expected.name
				);
				const canonicalPluginDirectory = realpathSync(pluginDirectory);
				const skills = manifest.skills ?? [];

				for (const skill of skills) {
					const resolvedPath = path.resolve(
						pluginDirectory,
						skill.path
					);
					expect(existsSync(resolvedPath)).toBe(true);

					const canonicalSkillPath = realpathSync(resolvedPath);
					expect(
						canonicalSkillPath.startsWith(
							`${canonicalPluginDirectory}${path.sep}`
						)
					).toBe(true);

					const stubContent = readFileSync(
						canonicalSkillPath,
						"utf8"
					);
					const expectedReference = `.agents/skills/${skill.name}/SKILL.md`;
					expect(stubContent).toContain(expectedReference);

					const lineCount = stubContent.trim().split("\n").length;
					expect(lineCount).toBeLessThanOrEqual(
						MAX_POINTER_STUB_LINES
					);

					expect(
						existsSync(path.join(REPO_ROOT, expectedReference))
					).toBe(true);
				}
			});

			test("matches expected repo paths and rejects unrelated paths", () => {
				const { manifest } = parsePluginManifest(expected.name);
				const patterns = manifest.matches ?? [];

				for (const candidate of expected.positivePaths) {
					expect(matchesAnyGlob(patterns, candidate)).toBe(true);
				}

				for (const candidate of expected.negativePaths) {
					expect(matchesAnyGlob(patterns, candidate)).toBe(false);
				}
			});
		});
	}

	test("spindle hook session-start loads jos-backend and jos-solid-ui in a clean checkout without .spindle/task/", () => {
		const spindleBinary = resolveSpindleBinary();
		const cleanRepository = createCleanCheckout();

		const result = Bun.spawnSync([spindleBinary, "hook", "session-start"], {
			cwd: cleanRepository,
			env: cleanSpindleEnvironment(),
			stdin: new TextEncoder().encode(
				JSON.stringify({
					session_id: "verify-local-plugins",
					conversationId: "verify-local-plugins",
				})
			),
			stdout: "pipe",
			stderr: "pipe",
		});

		const stdout = new TextDecoder().decode(result.stdout);
		const stderr = new TextDecoder().decode(result.stderr);

		expect(result.exitCode).toBe(0);
		expect(stderr).toBe("");
		expect(stdout).toContain("## Active repository plugins");
		expect(stdout).toContain("`jos-backend`");
		expect(stdout).toContain("`jos-solid-ui`");

		// Spindle's hook session-start intentionally surfaces only skills with
		// "brainstorming" or "planning" in `when`. Building/reviewing-only
		// skills are attached during those phases and verified by the manifest
		// and stub tests above.
		expect(stdout).toContain(
			"plugins/jos-backend/skills/backend-owns-rules.md"
		);
		expect(stdout).toContain("plugins/jos-solid-ui/skills/thin-view.md");
		expect(stdout).toContain(
			"plugins/jos-solid-ui/skills/design-system.md"
		);
		expect(stdout).toContain(
			"plugins/jos-solid-ui/skills/jfloor-tv-slides.md"
		);

		expect(stdout).not.toContain(
			"plugins/jos-backend/skills/security-review.md"
		);
		expect(stdout).not.toContain(
			"plugins/jos-solid-ui/skills/ark-solid-composition.md"
		);
		expect(stdout).not.toContain(
			"plugins/jos-solid-ui/skills/solid-testing-pitfalls.md"
		);
		expect(stdout).not.toContain(
			"plugins/jos-solid-ui/skills/real-app-testing.md"
		);
	});

	test("negative controls: broken manifest or missing skill omits the plugin and warning matchers catch synthetic warnings", () => {
		const spindleBinary = resolveSpindleBinary();
		const environment = cleanSpindleEnvironment();
		const stdinPayload = new TextEncoder().encode(
			JSON.stringify({
				session_id: "verify-local-plugins-negative",
				conversationId: "verify-local-plugins-negative",
			})
		);

		// 1. Broken api_version in jos-backend causes session-start to omit jos-backend.
		const brokenManifestRepository = createCleanCheckout();
		const backendManifestPath = path.join(
			brokenManifestRepository,
			"plugins",
			"jos-backend",
			"plugin.toml"
		);
		writeFileSync(
			backendManifestPath,
			readFileSync(backendManifestPath, "utf8").replace(
				"api_version = 1",
				"api_version = 999"
			)
		);
		const brokenManifestResult = Bun.spawnSync(
			[spindleBinary, "hook", "session-start"],
			{
				cwd: brokenManifestRepository,
				env: environment,
				stdin: stdinPayload,
				stdout: "pipe",
				stderr: "pipe",
			}
		);
		const brokenManifestStdout = new TextDecoder().decode(
			brokenManifestResult.stdout
		);
		expect(brokenManifestStdout).not.toContain("`jos-backend`");
		expect(brokenManifestStdout).toContain("`jos-solid-ui`");

		// 2. Missing skill pointer file causes session-start to omit jos-solid-ui.
		const missingSkillRepository = createCleanCheckout();
		rmSync(
			path.join(
				missingSkillRepository,
				"plugins",
				"jos-solid-ui",
				"skills",
				"thin-view.md"
			)
		);
		const missingSkillResult = Bun.spawnSync(
			[spindleBinary, "hook", "session-start"],
			{
				cwd: missingSkillRepository,
				env: environment,
				stdin: stdinPayload,
				stdout: "pipe",
				stderr: "pipe",
			}
		);
		const missingSkillStdout = new TextDecoder().decode(
			missingSkillResult.stdout
		);
		expect(missingSkillStdout).not.toContain("`jos-solid-ui`");
		expect(missingSkillStdout).toContain("`jos-backend`");

		// 3. Warning patterns catch synthetic plugin/manifest warnings while ignoring unrelated trust warnings.
		expect(
			"warn: plugins/jos-backend/plugin.toml: invalid manifest"
		).toMatch(PLUGIN_WARNING_PATTERN);
		expect("error: failed to load jos-solid-ui").toMatch(
			PLUGIN_WARNING_PATTERN
		);
		expect("warn: Claude Code does not trust /tmp/repo").not.toMatch(
			PLUGIN_WARNING_PATTERN
		);
		expect("warn: failed to load plugin jos-backend").toMatch(
			STATUS_WARNING_PATTERN
		);
	});

	test("spindle status exits 0 with zero plugin warnings", () => {
		const spindleBinary = resolveSpindleBinary();
		const cleanRepository = createCleanCheckout();
		const environment = cleanSpindleEnvironment();

		const cleanResult = Bun.spawnSync([spindleBinary, "status"], {
			cwd: cleanRepository,
			env: environment,
			stdout: "pipe",
			stderr: "pipe",
		});
		const cleanStdout = new TextDecoder().decode(cleanResult.stdout);
		const cleanStderr = new TextDecoder().decode(cleanResult.stderr);

		expect(cleanResult.exitCode).toBe(0);
		expect(cleanStderr).toBe("");
		expect(cleanStdout).not.toMatch(STATUS_WARNING_PATTERN);

		const repositoryResult = Bun.spawnSync([spindleBinary, "status"], {
			cwd: REPO_ROOT,
			env: environment,
			stdout: "pipe",
			stderr: "pipe",
		});
		const repositoryStdout = new TextDecoder().decode(
			repositoryResult.stdout
		);
		const repositoryStderr = new TextDecoder().decode(
			repositoryResult.stderr
		);

		expect(repositoryResult.exitCode).toBe(0);
		expect(repositoryStderr).toBe("");
		expect(repositoryStdout).not.toMatch(PLUGIN_WARNING_PATTERN);
	});

	test("spindle doctor reports zero repo-plugin or manifest warnings", () => {
		const spindleBinary = resolveSpindleBinary();

		const result = Bun.spawnSync([spindleBinary, "doctor"], {
			cwd: REPO_ROOT,
			env: cleanSpindleEnvironment(),
			stdout: "pipe",
			stderr: "pipe",
		});

		const stdout = new TextDecoder().decode(result.stdout);
		const stderr = new TextDecoder().decode(result.stderr);

		expect(stderr).toBe("");
		expect(stdout).toContain("ok: spindle ");
		expect(stdout).not.toMatch(PLUGIN_WARNING_PATTERN);
	});
});
