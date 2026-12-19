/**
 * Agentic green gate: runs affected lint and typecheck, then conservative
 * transitive affected tests (file-level when safe, full-package fallback on
 * config/setup/shared changes), dead-code/duplication (fallow), and Rust dryer
 * without short-circuiting so an agent sees every failure in one pass.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

import {
	collectGitChanges,
	planAffectedTests,
	type PackageTestPlan,
} from "./affected/plan.ts";

const TOOL_ERROR_EXIT = 2;

type CheckStep = {
	name: string;
	command: string;
	arguments: string[];
	cwd?: string;
};

const repositoryRoot = process.cwd();
const baseReference = process.env.TURBO_SCM_BASE ?? "origin/main";
const environment: NodeJS.ProcessEnv = {
	...process.env,
	TURBO_SCM_BASE: baseReference,
};

function scriptCheckSteps(): CheckStep[] {
	return [
		{
			name: "lint scripts",
			command: "bun",
			arguments: ["run", "lint:scripts"],
		},
		{
			name: "typecheck scripts",
			command: "bun",
			arguments: ["run", "typecheck:scripts"],
		},
		{
			name: "test scripts",
			command: "bun",
			arguments: ["test", "scripts"],
		},
	];
}

function stepForPackage(packagePlan: PackageTestPlan): CheckStep {
	if (packagePlan.mode === "full") {
		console.log(
			`check:affected: ${packagePlan.pkgName} -> full suite (${packagePlan.reason})`
		);
		return {
			name: `tests (${packagePlan.pkgName} full)`,
			command: "bunx",
			arguments: [
				"--bun",
				"turbo",
				"run",
				"test",
				`--filter=${packagePlan.pkgName}`,
				"--continue",
			],
		};
	}
	console.log(
		`check:affected: ${packagePlan.pkgName} -> ${packagePlan.files.length} transitive test file(s)`
	);
	return {
		name: `tests (${packagePlan.pkgName}: ${packagePlan.files.length} file(s))`,
		command: "bun",
		arguments: ["run", "test", ...packagePlan.files],
		cwd: path.join(repositoryRoot, packagePlan.pkgDir),
	};
}

function turboAffectedTestSteps(label: string): CheckStep[] {
	return [
		{
			name: label,
			command: "bunx",
			arguments: [
				"--bun",
				"turbo",
				"run",
				"test",
				"--concurrency=1",
				"--affected",
				"--filter=!@j-os/lint-typed",
				"--continue",
			],
		},
		{
			name: `${label} (@j-os/lint-typed)`,
			command: "bunx",
			arguments: [
				"--bun",
				"turbo",
				"run",
				"test",
				"--affected",
				"--filter=@j-os/lint-typed",
				"--continue",
			],
		},
	];
}

function buildTestSteps(): CheckStep[] {
	const changes = collectGitChanges(repositoryRoot, baseReference);
	if (!changes.ok) {
		console.log(
			`check:affected: ${changes.reason}; falling back to turbo affected tests`
		);
		return turboAffectedTestSteps("affected tests (turbo fallback)");
	}

	const plan = planAffectedTests({
		repoRoot: repositoryRoot,
		changedFiles: changes.changedFiles,
		deletedFiles: changes.deletedFiles,
	});
	const steps: CheckStep[] = plan.scriptsChanged ? scriptCheckSteps() : [];

	if (plan.mode === "fallback-all") {
		console.log(
			`check:affected: ${plan.reason}; running turbo affected tests`
		);
		steps.push(...turboAffectedTestSteps("affected tests (turbo)"));
		return steps;
	}

	if (plan.packages.length === 0) {
		console.log("check:affected: no affected package tests");
		return steps;
	}
	for (const packagePlan of plan.packages) {
		steps.push(stepForPackage(packagePlan));
	}
	return steps;
}

// Lint and typecheck run before tests so read-only static checks never race
// with tests that create temporary fixtures inside a package's src/ tree.
const STEPS: CheckStep[] = [
	{
		name: "affected lint + typecheck",
		command: "bunx",
		arguments: [
			"--bun",
			"turbo",
			"run",
			"lint",
			"typecheck",
			"--affected",
			"--continue",
		],
	},
	...buildTestSteps(),
	{
		name: "dead code + duplication (fallow)",
		command: "bun",
		arguments: ["run", "fallow"],
	},
	{
		name: "duplication (jos-quality dry)",
		command: "cargo",
		arguments: [
			"run",
			"--quiet",
			"--release",
			"--locked",
			"-p",
			"jos-quality",
			"--",
			"dry",
		],
	},
];

let hasFailure = false;

for (const step of STEPS) {
	const outcome = spawnSync(step.command, step.arguments, {
		cwd: step.cwd ?? repositoryRoot,
		stdio: "inherit",
		env: environment,
	});
	const status = outcome.status ?? TOOL_ERROR_EXIT;
	if (outcome.error !== undefined) {
		console.error(
			`check:affected: ${step.name} failed to start: ${outcome.error.message}`
		);
		hasFailure = true;
	} else if (status !== 0) {
		console.error(`check:affected: ${step.name} failed (exit ${status})`);
		hasFailure = true;
	}
}

process.exit(hasFailure ? 1 : 0);
