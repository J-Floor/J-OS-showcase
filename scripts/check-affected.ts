/**
 * Agentic green gate: runs the affected lint and typecheck, the scripts' checks,
 * dead-code and duplication (fallow, jos-quality dry) at the same time, then the
 * tests that could have changed their result since they last passed. Lint,
 * typecheck and fallow report every failure in one pass; the tests run after them.
 *
 * Tests that a pass record vouches for are skipped (scripts/affected/passed.ts).
 * `CHECK_ALL=1` runs every candidate and still records the passes.
 */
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
import {
	isFailure,
	type JobDependencies,
	type JobResult,
	runPlainJob,
	runReadOnlySteps,
	runSelectedJob,
	summaryLines,
} from "./affected/run.ts";
import {
	discoverWorkspaces,
	type WorkspacePackage,
} from "./affected/workspaces.ts";

const FAILED_EXIT = 1;

const repositoryRoot = process.cwd();
const baseReference = turboBaseReference();

function print(text: string): void {
	process.stdout.write(text);
}

function planFor(
	workspaces: WorkspacePackage[],
	graph: ImportGraph
): AffectedTestPlan | undefined {
	const changes = collectGitChanges(repositoryRoot, baseReference);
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
	});
}

async function main(): Promise<number> {
	const isCheckAll = process.env.CHECK_ALL === "1";
	const workspaces = discoverWorkspaces(repositoryRoot);
	const graph = buildGraph(repositoryRoot, workspaces);
	const record = createPassRecord({
		repositoryRoot,
		dependencies: graph.dependencies,
		globDependencies: graph.globDependencies,
		workspaces,
		barrels: graph.barrels,
		broadDependencies: graph.broadDependencies,
		mockCandidates: graph.mockCandidates,
	});
	const plan = planFor(workspaces, graph);
	const jobs = buildTestJobs(repositoryRoot, plan);
	const dependencies: JobDependencies = {
		spawn: spawnCommand,
		record,
		checkAll: isCheckAll,
		isAborted: () => interruption.isInterrupted,
		print,
	};

	const steps = readOnlySteps(repositoryRoot, plan);
	const stepOutcomes = await runReadOnlySteps(steps, spawnCommand, print);
	const results: JobResult[] = [];
	for (const job of jobs) {
		if (interruption.isInterrupted) break;
		results.push(
			job.kind === "selected"
				? await runSelectedJob(job, dependencies)
				: await runPlainJob(job, dependencies)
		);
	}
	if (!interruption.isInterrupted) record.prune();

	const hasStepFailed = stepOutcomes.some((outcome) => isFailure(outcome));
	const hasTestFailed = results.some((result) => result.failed);
	const timed = [
		...steps.map((step, index) => ({
			name: step.name,
			milliseconds: stepOutcomes[index]?.milliseconds ?? 0,
		})),
		...results.map((result) => ({
			name: result.name,
			milliseconds: result.milliseconds,
		})),
	];
	const summary = summaryLines({
		steps: timed,
		filesRun: results.reduce((total, result) => total + result.ran, 0),
		filesSkipped: results.reduce(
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
process.exitCode = await main();
