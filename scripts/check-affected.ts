/**
 * Agentic green gate: runs the affected lint and typecheck, the scripts' checks,
 * dead-code and duplication (fallow, jos-quality dry) at the same time, then the
 * tests that could have changed their result since they last passed. Lint,
 * typecheck and fallow report every failure in one pass; the tests run after them.
 *
 * Tests that a pass record vouches for are skipped (scripts/affected/passed.ts).
 * `CHECK_ALL=1` runs every candidate and still records the passes.
 */
import { baseReaderOf } from "./affected/dependencyChanges.ts";
import { buildGraph, type ImportGraph } from "./affected/graph.ts";
import { buildTestJobs, readOnlySteps } from "./affected/jobs.ts";
import { createPassRecord } from "./affected/passed.ts";
import {
	type AffectedTestPlan,
	collectGitChanges,
	planAffectedTests,
} from "./affected/plan.ts";
import {
	installInterruptHandler,
	interruption,
	spawnCommand,
	turboBaseReference,
} from "./affected/process.ts";
import { isFailure, runAffectedChecks, summaryLines } from "./affected/run.ts";
import {
	openRepositoryScanCache,
	saveScanCache,
} from "./affected/scanCache.ts";
import { typedLintFilesOf } from "./affected/typeReach.ts";
import {
	discoverWorkspaces,
	type WorkspacePackage,
} from "./affected/workspaces.ts";
import {
	detectUnregisteredAgentSession,
	notifySessionRestart,
} from "./spindle/sessionMarker.ts";

const FAILED_EXIT = 1;

const repositoryRoot = process.cwd();
const baseReference = turboBaseReference();

function print(text: string): void {
	process.stdout.write(text);
}

type GitChanges = ReturnType<typeof collectGitChanges>;

function planFor(
	changes: GitChanges,
	workspaces: WorkspacePackage[],
	graph: ImportGraph
): AffectedTestPlan | undefined {
	if (!changes.ok) {
		console.log(
			`check:affected: ${changes.reason}; falling back to turbo affected tests`
		);
		return undefined;
	}
	return planAffectedTests({
		repoRoot: repositoryRoot,
		changedFiles: changes.changedFiles,
		deletedFiles: changes.deletedFiles,
		workspaces,
		graph,
		readBase: baseReaderOf(repositoryRoot, baseReference),
	});
}

/** True when a file under `scripts/` changed, or when git cannot tell: then the scripts' steps run. */
function hasScriptsChangedIn(changes: GitChanges): boolean {
	if (!changes.ok) return true;
	return [...changes.changedFiles, ...changes.deletedFiles].some(
		(file) => file === "scripts" || file.startsWith("scripts/")
	);
}

/** The files the typed lint reads, or `undefined` for all of them (git failed, a change needs every file, or CHECK_ALL). */
async function typedLintFilesFor(
	changes: GitChanges,
	isCheckAll: boolean
): Promise<string[] | undefined> {
	if (isCheckAll || !changes.ok) return undefined;
	return typedLintFilesOf({
		repositoryRoot,
		changedFiles: changes.changedFiles,
		deletedFiles: changes.deletedFiles,
		workspaces: discoverWorkspaces(repositoryRoot),
		baseReference,
	});
}

async function main(): Promise<number> {
	const isCheckAll = process.env.CHECK_ALL === "1";
	// Git answers in about 0.1 s. The read-only steps need only this, so they start before planning.
	const changes = collectGitChanges(repositoryRoot, baseReference);
	const typedLintFiles = await typedLintFilesFor(changes, isCheckAll);
	const steps = readOnlySteps(repositoryRoot, {
		hasScriptsChanged: hasScriptsChangedIn(changes),
		typedLintFiles,
	});
	const checks = await runAffectedChecks({
		steps,
		plan: async () => {
			const workspaces = discoverWorkspaces(repositoryRoot);
			await Bun.sleep(0);
			const scanCache = openRepositoryScanCache(repositoryRoot);
			const graph = buildGraph(repositoryRoot, workspaces, scanCache);
			await Bun.sleep(0);
			const record = createPassRecord({
				repositoryRoot,
				dependencies: graph.dependencies,
				globDependencies: graph.globDependencies,
				onDemandDependencies: graph.onDemandDependencies,
				workspaces,
				barrels: graph.barrels,
				broadDependencies: graph.broadDependencies,
				mockCandidates: graph.mockCandidates,
				scanCache,
				keepsReads: true,
			});
			await Bun.sleep(0);
			const plan = planFor(changes, workspaces, graph);
			await Bun.sleep(0);
			return {
				record,
				jobs: buildTestJobs(repositoryRoot, plan),
				finish: () => {
					record.prune();
					// The decisions and the records parse files too, so the cache is saved last.
					if (scanCache !== undefined) saveScanCache(scanCache);
				},
			};
		},
		spawn: spawnCommand,
		print,
		checkAll: isCheckAll,
		isAborted: () => interruption.isInterrupted,
	});

	const hasStepFailed = checks.stepOutcomes.some((outcome) =>
		isFailure(outcome)
	);
	const hasTestFailed = checks.results.some((result) => result.failed);
	const timed = [
		...steps.map((step, index) => ({
			name: step.name,
			milliseconds: checks.stepOutcomes[index]?.milliseconds ?? 0,
		})),
		...checks.results.map((result) => ({
			name: result.name,
			milliseconds: result.milliseconds,
		})),
	];
	const summary = summaryLines({
		steps: timed,
		filesRun: checks.results.reduce(
			(total, result) => total + result.ran,
			0
		),
		filesSkipped: checks.results.reduce(
			(total, result) => total + result.skipped,
			0
		),
		aborted: interruption.isInterrupted,
	});
	for (const line of summary) console.log(line);
	if (interruption.isInterrupted) return interruption.exitCode;
	return hasStepFailed || hasTestFailed ? FAILED_EXIT : 0;
}

installInterruptHandler();
const unregisteredSession = detectUnregisteredAgentSession(
	repositoryRoot,
	process.env
);
if (unregisteredSession === undefined) {
	process.exitCode = await main();
} else {
	console.error(
		notifySessionRestart(repositoryRoot, unregisteredSession.agent, {
			env: process.env,
		})
	);
	process.exitCode = FAILED_EXIT;
}
