import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import type { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";
import { describe as suite, expect, it } from "vitest";

import { CliError } from "./cliError.ts";
import { EXIT_OUT_OF_DATE } from "./exitCodes.ts";
import { fixtureManifest } from "./fixtures/manifest.fixture.ts";
import {
	cachePath,
	checkVersion,
	compareVersions,
	loadManifest,
	parseManifest,
} from "./manifest.ts";
import { CLI_VERSION } from "./version.ts";
import { err, ok } from "neverthrow";

suite("parseManifest", () => {
	it("reads the fixture copied from the generated manifest", () => {
		const parsed = parseManifest(JSON.parse(JSON.stringify(fixtureManifest)));
		expect(parsed.isOk()).toBe(true);
		expect(parsed._unsafeUnwrap().modules.map((module) => module.id)).toContain("perks");
		expect(parsed._unsafeUnwrap().commands).toHaveLength(3);
	});

	it("refuses a command with an unknown kind", () => {
		const broken: unknown = {
			...fixtureManifest,
			commands: [{ ...fixtureManifest.commands[0], kind: "subscription" }],
		};
		expect(parseManifest(broken).isErr()).toBe(true);
	});

	it("refuses a payload that is not a manifest", () => {
		expect(parseManifest({ hello: "world" }).isErr()).toBe(true);
	});
});

suite("versions", () => {
	it("keeps the CLI version equal to package.json", () => {
		const packageJson = JSON.parse(
			readFileSync(new URL("../package.json", import.meta.url), "utf8")
		) as { version: string };
		expect(CLI_VERSION).toBe(packageJson.version);
	});

	it("compares numeric parts, not text", () => {
		expect(compareVersions("0.10.0", "0.9.0")).toBeGreaterThan(0);
		expect(compareVersions("0.1.0", "0.1.0")).toBe(0);
		expect(compareVersions("0.1.0", "0.2.0")).toBeLessThan(0);
	});

	it("exits 4 when the server needs a newer CLI", () => {
		const newer = { ...fixtureManifest, minCliVersion: "99.0.0" };
		const refused = checkVersion(newer);
		expect(refused.isErr()).toBe(true);
		expect(refused._unsafeUnwrapErr().exitCode).toBe(EXIT_OUT_OF_DATE);
		expect(refused._unsafeUnwrapErr().message).toContain("needs 99.0.0 or newer");
	});

	it("accepts a manifest this CLI meets", () => {
		expect(checkVersion(fixtureManifest).isOk()).toBe(true);
	});
});

suite("loadManifest", () => {
	const home = mkdtempSync(join(tmpdir(), "jfloor-manifest-"));
	const path = cachePath("dev", home);

	it("caches a fresh manifest, and falls back to the cache when J-OS cannot be reached", async () => {
		const client = {
			query: () => Promise.resolve(JSON.parse(JSON.stringify(fixtureManifest))),
		} as unknown as ConvexHttpClient;
		const fresh = await loadManifest(ok(client), path);
		expect(fresh.isOk()).toBe(true);

		const offline = await loadManifest(
			err(new CliError("no session", 2)),
			path
		);
		expect(offline._unsafeUnwrap().version).toBe(fixtureManifest.version);
	});

	it("reports the first error when there is no cache", async () => {
		const empty = cachePath("prod", mkdtempSync(join(tmpdir(), "jfloor-empty-")));
		const failed = await loadManifest(err(new CliError("no session", 2)), empty);
		expect(failed._unsafeUnwrapErr().exitCode).toBe(2);
	});

	it("ignores a cache file that is not JSON", async () => {
		const broken = cachePath("dev", mkdtempSync(join(tmpdir(), "jfloor-bad-")));
		mkdirSync(dirname(broken), { recursive: true });
		writeFileSync(broken, "not json");
		const failed = await loadManifest(err(new CliError("offline", 5)), broken);
		expect(failed.isErr()).toBe(true);
	});

	it("keeps refusals as server errors when the manifest call is refused", async () => {
		const client = {
			query: () =>
				Promise.reject(
					new ConvexError({ code: "CliNotExposed", message: "not for you" })
				),
		} as unknown as ConvexHttpClient;
		const refused = await loadManifest(
			ok(client),
			cachePath("dev", mkdtempSync(join(tmpdir(), "jfloor-refused-")))
		);
		expect(refused._unsafeUnwrapErr().code).toBe("CliNotExposed");
		expect(refused._unsafeUnwrapErr().exitCode).toBe(1);
	});
});
