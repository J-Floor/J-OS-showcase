/**
 * Workspace package discovery and export-map parsing for affected test planning.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export type WildcardExport = {
	prefix: string;
	targetPrefix: string;
};

export type WorkspacePackage = {
	dir: string;
	name: string;
	testScript: string | undefined;
	supportsFileArgs: boolean;
	exportsMap: Map<string, string>;
	wildcardExports: WildcardExport[];
	workspaceDeps: Set<string>;
};

function extractExportTarget(value: unknown): string | undefined {
	if (typeof value === "string") return value;
	if (value === null || typeof value !== "object") return undefined;
	const record = value as Record<string, unknown>;
	for (const key of ["bun", "import", "default", "module", "types"]) {
		const nested = extractExportTarget(record[key]);
		if (nested !== undefined) return nested;
	}
	return undefined;
}

function addExportEntry(entry: {
	packageDirectory: string;
	name: string;
	subpath: string;
	resolved: string;
	exportsMap: Map<string, string>;
	wildcardExports: WildcardExport[];
}): void {
	const {
		packageDirectory,
		name,
		subpath,
		resolved,
		exportsMap,
		wildcardExports,
	} = entry;
	if (subpath === ".") {
		exportsMap.set(
			name,
			path.posix.normalize(path.posix.join(packageDirectory, resolved))
		);
		return;
	}
	if (subpath.endsWith("/*") && resolved.endsWith("/*")) {
		wildcardExports.push({
			prefix: `${name}/${subpath.slice(2, -1)}`,
			targetPrefix: path.posix.normalize(
				path.posix.join(packageDirectory, resolved.slice(0, -1))
			),
		});
		return;
	}
	if (subpath.startsWith("./")) {
		exportsMap.set(
			`${name}/${subpath.slice(2)}`,
			path.posix.normalize(path.posix.join(packageDirectory, resolved))
		);
	}
}

function collectExports(
	raw: Record<string, unknown>,
	packageDirectory: string,
	name: string
): { exportsMap: Map<string, string>; wildcardExports: WildcardExport[] } {
	const exportsMap = new Map<string, string>();
	const wildcardExports: WildcardExport[] = [];
	const rawExports = raw.exports;
	if (typeof rawExports === "string") {
		exportsMap.set(
			name,
			path.posix.normalize(path.posix.join(packageDirectory, rawExports))
		);
	} else if (rawExports !== null && typeof rawExports === "object") {
		for (const [subpath, target] of Object.entries(
			rawExports as Record<string, unknown>
		)) {
			const resolved = extractExportTarget(target);
			if (resolved !== undefined) {
				addExportEntry({
					packageDirectory,
					name,
					subpath,
					resolved,
					exportsMap,
					wildcardExports,
				});
			}
		}
	}
	if (!exportsMap.has(name)) {
		const mainField =
			typeof raw.main === "string" ? raw.main : "src/index.ts";
		exportsMap.set(
			name,
			path.posix.normalize(path.posix.join(packageDirectory, mainField))
		);
	}
	return { exportsMap, wildcardExports };
}

function collectWorkspaceDeps(raw: Record<string, unknown>): Set<string> {
	const workspaceDeps = new Set<string>();
	for (const field of [
		"dependencies",
		"devDependencies",
		"peerDependencies",
	]) {
		const deps = raw[field];
		if (deps === null || typeof deps !== "object") continue;
		for (const [dependencyName, version] of Object.entries(
			deps as Record<string, unknown>
		)) {
			if (
				typeof version === "string" &&
				version.startsWith("workspace:")
			) {
				workspaceDeps.add(dependencyName);
			}
		}
	}
	return workspaceDeps;
}

function parsePackageJson(
	repositoryRoot: string,
	packageDirectory: string
): WorkspacePackage | undefined {
	const packageJsonPath = path.join(
		repositoryRoot,
		packageDirectory,
		"package.json"
	);
	if (!existsSync(packageJsonPath)) return undefined;

	const raw = JSON.parse(readFileSync(packageJsonPath, "utf8")) as Record<
		string,
		unknown
	>;
	const name = typeof raw.name === "string" ? raw.name : packageDirectory;
	const scripts =
		raw.scripts !== null && typeof raw.scripts === "object"
			? (raw.scripts as Record<string, unknown>)
			: {};
	const testScript =
		typeof scripts.test === "string" ? scripts.test : undefined;
	const hasFileArgumentSupport =
		testScript !== undefined &&
		(/\bvitest\b/.test(testScript) ||
			/\bturbo-test\b/.test(testScript) ||
			testScript.includes("config-vite/src/cli.ts"));
	const { exportsMap, wildcardExports } = collectExports(
		raw,
		packageDirectory,
		name
	);

	return {
		dir: packageDirectory,
		name,
		testScript,
		supportsFileArgs: hasFileArgumentSupport,
		exportsMap,
		wildcardExports,
		workspaceDeps: collectWorkspaceDeps(raw),
	};
}

export function discoverWorkspaces(repositoryRoot: string): WorkspacePackage[] {
	const results: WorkspacePackage[] = [];
	for (const group of ["apps", "packages"]) {
		const groupPath = path.join(repositoryRoot, group);
		if (!existsSync(groupPath)) continue;
		const entries = readdirSync(groupPath, { withFileTypes: true });
		for (const entry of entries) {
			if (!entry.isDirectory()) continue;
			const parsed = parsePackageJson(
				repositoryRoot,
				`${group}/${entry.name}`
			);
			if (parsed !== undefined) results.push(parsed);
		}
	}
	results.sort((left, right) => left.dir.localeCompare(right.dir));
	return results;
}
