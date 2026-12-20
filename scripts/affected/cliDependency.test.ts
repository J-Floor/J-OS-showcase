/**
 * The CLI's tests import web files (the generated manifest and the spec), and
 * `@j-os/cli` declares `@j-os/web` as a dev dependency, so turbo's own graph
 * runs the CLI's typecheck, type-aware lint and tests when those files change.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";

const REPOSITORY_ROOT = path.resolve(import.meta.dir, "../..");

describe("apps/cli depends on @j-os/web", () => {
	test("the CLI package declares the web workspace as a dev dependency", () => {
		const manifest = JSON.parse(
			readFileSync(
				path.join(REPOSITORY_ROOT, "apps/cli/package.json"),
				"utf8"
			)
		) as { devDependencies?: Record<string, string> };
		expect(manifest.devDependencies?.["@j-os/web"]).toBe("workspace:*");
	});

	test("turbo's cached test results end when a dependency's source changes", () => {
		const turbo = JSON.parse(
			readFileSync(path.join(REPOSITORY_ROOT, "turbo.json"), "utf8")
		) as { tasks: { test: { dependsOn?: string[] } } };
		expect(turbo.tasks.test.dependsOn).toContain("^transit");
	});
});
