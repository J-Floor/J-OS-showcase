/**
 * Conservative transitive affected test planner and git-change collector.
 */
import { spawnSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import path from "node:path";

import {
	buildReverseGraph,
	CODE_EXTENSIONS,
	STYLE_EXTENSIONS,
} from "./graph.ts";
import { discoverWorkspaces, type WorkspacePackage } from "./workspaces.ts";

const TEST_FILE_PATTERN = /\.(?:test|spec)\.(?:[cm]?[jt]sx?)$/;
const ROOT_GLOBAL_FILES = new Set(["package.json", "bun.lock", "turbo.json"]);
const ROOT_GLOBAL_PREFIXES = [
	"patches/",
	"packages/config-vite/",
	"packages/native/",
	"packages/sass-native/",
];
const PACKAGE_GLOBAL_PATTERNS = [
	/^package\.json$/,
	/^tsconfig(?:\.[^/]+)?\.json$/,
	/^vite\.config\./,
	/^vitest\.config\./,
	/^setup[^/]*\.[cm]?[jt]sx?$/,
	/^src\/test\//,
	/^test-stubs\//,
	/^convex\/schema\.ts$/,
	/^convex\/_generated\//,
];

export type PackageTestPlan =
	| {
			pkgDir: string;
			pkgName: string;
			mode: "full";
			reason: string;
			files: [];
	  }
	| {
			pkgDir: string;
			pkgName: string;
			mode: "files";
			reason: string;
			files: string[];
	  };

export type AffectedTestPlan =
	| {
			mode: "fallback-all";
			reason: string;
			scriptsChanged: boolean;
			packages: [];
	  }
	| {
			mode: "planned";
			scriptsChanged: boolean;
			packages: PackageTestPlan[];
	  };

function toPosix(filePath: string): string {
	return filePath.split(path.sep).join("/");
}

function isDocOnlyFile(relativePath: string): boolean {
	const base = path.posix.basename(relativePath);
	return (
		base === "README.md" || base === "AGENTS.md" || base === "CHANGELOG.md"
	);
}

function ownerWorkspace(
	relativePath: string,
	workspaces: WorkspacePackage[]
): WorkspacePackage | undefined {
	return workspaces.find(
		(ws) => relativePath === ws.dir || relativePath.startsWith(`${ws.dir}/`)
	);
}

function isRootGlobalTrigger(relativePath: string): boolean {
	if (
		ROOT_GLOBAL_FILES.has(relativePath) ||
		/^tsconfig(?:\.[^/]+)?\.json$/.test(relativePath)
	) {
		return true;
	}
	return ROOT_GLOBAL_PREFIXES.some((prefix) =>
		relativePath.startsWith(prefix)
	);
}

function isPackageGlobalTrigger(relativeInPackage: string): boolean {
	return PACKAGE_GLOBAL_PATTERNS.some((pattern) =>
		pattern.test(relativeInPackage)
	);
}

function collectTransitiveDownstream(
	seedNames: Set<string>,
	workspaces: WorkspacePackage[]
): Set<string> {
	const result = new Set(seedNames);
	let hasChanged = true;
	while (hasChanged) {
		hasChanged = false;
		for (const ws of workspaces) {
			if (result.has(ws.name)) continue;
			const doesDependOnSeed = [...ws.workspaceDeps].some((dependency) =>
				result.has(dependency)
			);
			if (doesDependOnSeed) {
				result.add(ws.name);
				hasChanged = true;
			}
		}
	}
	return result;
}

function classifyChangedFile(
	changed: string,
	workspaces: WorkspacePackage[],
	reverseDeps: Map<string, Set<string>>
): { fullPkg?: WorkspacePackage; reason?: string; seed?: string } {
	if (isDocOnlyFile(changed)) return {};
	const owner = ownerWorkspace(changed, workspaces);
	if (owner === undefined) return {};
	const relativeInPackage = changed.slice(owner.dir.length + 1);
	if (isPackageGlobalTrigger(relativeInPackage)) {
		return {
			fullPkg: owner,
			reason: `package config/setup changed (${changed})`,
		};
	}
	const extension = path.posix.extname(changed);
	const isCodeOrStyle =
		CODE_EXTENSIONS.has(extension) || STYLE_EXTENSIONS.has(extension);
	if (!isCodeOrStyle && (reverseDeps.get(changed)?.size ?? 0) === 0) {
		return {
			fullPkg: owner,
			reason: `untracked asset changed (${changed})`,
		};
	}
	return { seed: changed };
}

function addDownstreamFullPackages(
	fullPackageNames: Set<string>,
	workspaces: WorkspacePackage[],
	fullPackages: Map<string, string>
): void {
	if (fullPackageNames.size === 0) return;
	const downstream = collectTransitiveDownstream(
		fullPackageNames,
		workspaces
	);
	for (const ws of workspaces) {
		if (downstream.has(ws.name) && !fullPackages.has(ws.dir)) {
			fullPackages.set(ws.dir, "upstream workspace package changed");
		}
	}
}

function classifyChanges(
	changedFiles: string[],
	deletedFiles: string[],
	workspaces: WorkspacePackage[],
	reverseDeps: Map<string, Set<string>>
): { fullPackages: Map<string, string>; bfsSeeds: string[] } {
	const fullPackages = new Map<string, string>();
	const fullPackageNames = new Set<string>();
	const bfsSeeds: string[] = [];

	for (const deleted of deletedFiles) {
		const owner = ownerWorkspace(deleted, workspaces);
		if (owner !== undefined && !isDocOnlyFile(deleted)) {
			fullPackages.set(owner.dir, `deleted file (${deleted})`);
			fullPackageNames.add(owner.name);
		}
	}

	for (const changed of changedFiles) {
		const hit = classifyChangedFile(changed, workspaces, reverseDeps);
		if (hit.fullPkg !== undefined && hit.reason !== undefined) {
			fullPackages.set(hit.fullPkg.dir, hit.reason);
			fullPackageNames.add(hit.fullPkg.name);
		} else if (hit.seed !== undefined) {
			bfsSeeds.push(hit.seed);
		}
	}

	addDownstreamFullPackages(fullPackageNames, workspaces, fullPackages);
	return { fullPackages, bfsSeeds };
}

function recordTestHit(
	file: string,
	workspaces: WorkspacePackage[],
	packageFiles: Map<string, Set<string>>
): void {
	if (!TEST_FILE_PATTERN.test(file)) return;
	const owner = ownerWorkspace(file, workspaces);
	if (owner === undefined) return;
	let set = packageFiles.get(owner.dir);
	if (set === undefined) {
		set = new Set();
		packageFiles.set(owner.dir, set);
	}
	set.add(file.slice(owner.dir.length + 1));
}

function collectReachableTests(
	bfsSeeds: string[],
	workspaces: WorkspacePackage[],
	reverseDeps: Map<string, Set<string>>
): Map<string, Set<string>> {
	const visited = new Set<string>(bfsSeeds);
	const queue = [...bfsSeeds];
	const packageFiles = new Map<string, Set<string>>();

	while (queue.length > 0) {
		const current = queue.shift();
		if (current === undefined) break;
		recordTestHit(current, workspaces, packageFiles);
		const importers = reverseDeps.get(current) ?? [];
		for (const importer of importers) {
			if (!visited.has(importer)) {
				visited.add(importer);
				queue.push(importer);
			}
		}
	}
	return packageFiles;
}

function buildPackagePlans(
	workspaces: WorkspacePackage[],
	fullPackages: Map<string, string>,
	packageFiles: Map<string, Set<string>>
): PackageTestPlan[] {
	const plans: PackageTestPlan[] = [];
	for (const ws of workspaces) {
		if (ws.testScript === undefined) continue;
		const fullReason = fullPackages.get(ws.dir);
		if (fullReason !== undefined) {
			plans.push({
				pkgDir: ws.dir,
				pkgName: ws.name,
				mode: "full",
				reason: fullReason,
				files: [],
			});
			continue;
		}
		const matched = packageFiles.get(ws.dir);
		if (matched === undefined || matched.size === 0) continue;
		if (!ws.supportsFileArgs) {
			plans.push({
				pkgDir: ws.dir,
				pkgName: ws.name,
				mode: "full",
				reason: "package test runner runs full package suite",
				files: [],
			});
			continue;
		}
		plans.push({
			pkgDir: ws.dir,
			pkgName: ws.name,
			mode: "files",
			reason: `${matched.size} transitively affected test file(s)`,
			files: [...matched].sort((left, right) =>
				left.localeCompare(right)
			),
		});
	}
	return plans;
}

export function planAffectedTests(options: {
	repoRoot: string;
	changedFiles: string[];
	deletedFiles: string[];
	workspaces?: WorkspacePackage[];
}): AffectedTestPlan {
	const workspaces =
		options.workspaces ?? discoverWorkspaces(options.repoRoot);
	const changedFiles = options.changedFiles.map((file) => toPosix(file));
	const deletedFiles = options.deletedFiles.map((file) => toPosix(file));
	const allTouched = [...changedFiles, ...deletedFiles];
	const hasScriptsChanged = allTouched.some(
		(file) => file === "scripts" || file.startsWith("scripts/")
	);

	const rootTrigger = allTouched.find((file) => isRootGlobalTrigger(file));
	if (rootTrigger !== undefined) {
		return {
			mode: "fallback-all",
			reason: `root/shared infrastructure changed (${rootTrigger})`,
			scriptsChanged: hasScriptsChanged,
			packages: [],
		};
	}

	const reverseDeps = buildReverseGraph(options.repoRoot, workspaces);
	const { fullPackages, bfsSeeds } = classifyChanges(
		changedFiles,
		deletedFiles,
		workspaces,
		reverseDeps
	);
	const packageFiles = collectReachableTests(
		bfsSeeds,
		workspaces,
		reverseDeps
	);

	return {
		mode: "planned",
		scriptsChanged: hasScriptsChanged,
		packages: buildPackagePlans(workspaces, fullPackages, packageFiles),
	};
}

function runGitLines(
	repositoryRoot: string,
	args: string[]
): string[] | undefined {
	const gitBinary = Bun.which("git") ?? "/usr/bin/git";
	const result = spawnSync(gitBinary, args, {
		cwd: repositoryRoot,
		encoding: "utf8",
	});
	if (result.status !== 0 || result.error !== undefined) return undefined;
	return result.stdout
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
}

function reconcileDiskExistence(
	repositoryRoot: string,
	changed: Set<string>,
	deleted: Set<string>
): void {
	const all = new Set([...changed, ...deleted]);
	changed.clear();
	deleted.clear();
	for (const file of all) {
		const abs = path.join(repositoryRoot, file);
		if (existsSync(abs) && statSync(abs).isFile()) changed.add(file);
		else deleted.add(file);
	}
}

export function collectGitChanges(
	repositoryRoot: string,
	baseReference: string
):
	| { ok: true; changedFiles: string[]; deletedFiles: string[] }
	| { ok: false; reason: string } {
	const branchChanged = runGitLines(repositoryRoot, [
		"diff",
		"--name-only",
		"--diff-filter=ACMRTUXB",
		`${baseReference}...HEAD`,
	]);
	if (branchChanged === undefined) {
		return {
			ok: false,
			reason: `git diff against ${baseReference} failed`,
		};
	}

	const changed = new Set<string>([
		...branchChanged,
		...(runGitLines(repositoryRoot, [
			"diff",
			"--name-only",
			"--cached",
			"--diff-filter=ACMRTUXB",
		]) ?? []),
		...(runGitLines(repositoryRoot, [
			"diff",
			"--name-only",
			"--diff-filter=ACMRTUXB",
		]) ?? []),
		...(runGitLines(repositoryRoot, [
			"ls-files",
			"--others",
			"--exclude-standard",
		]) ?? []),
	]);
	const deleted = new Set<string>([
		...(runGitLines(repositoryRoot, [
			"diff",
			"--name-only",
			"--diff-filter=D",
			`${baseReference}...HEAD`,
		]) ?? []),
		...(runGitLines(repositoryRoot, [
			"diff",
			"--name-only",
			"--cached",
			"--diff-filter=D",
		]) ?? []),
		...(runGitLines(repositoryRoot, [
			"diff",
			"--name-only",
			"--diff-filter=D",
		]) ?? []),
	]);

	reconcileDiskExistence(repositoryRoot, changed, deleted);
	return {
		ok: true,
		changedFiles: [...changed].sort((left, right) =>
			left.localeCompare(right)
		),
		deletedFiles: [...deleted].sort((left, right) =>
			left.localeCompare(right)
		),
	};
}
