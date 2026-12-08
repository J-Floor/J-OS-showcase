import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

type RunSummary = {
	tasks: {
		taskId: string;
		cache: { status: string };
		execution?: { startTime: number; endTime: number };
	}[];
};

const MS_PER_SECOND = 1000;
const RUNS_DIR = ".turbo/runs";

export function renderSummary(summary: RunSummary): string {
	const rows = summary.tasks
		.map((task) => ({
			id: task.taskId,
			cache: task.cache.status,
			seconds:
				task.execution === undefined
					? undefined
					: (task.execution.endTime - task.execution.startTime) /
						MS_PER_SECOND,
		}))
		.toSorted(
			(first, second) => (second.seconds ?? -1) - (first.seconds ?? -1)
		)
		.map(
			(row) =>
				`| ${row.id} | ${row.cache} | ${row.seconds === undefined ? "-" : row.seconds.toFixed(1)} |`
		);
	return ["| task | cache | seconds |", "| --- | --- | --- |", ...rows].join(
		"\n"
	);
}

if (import.meta.main) {
	if (existsSync(RUNS_DIR)) {
		const latest = readdirSync(RUNS_DIR)
			.filter((name) => name.endsWith(".json"))
			.map((name) => join(RUNS_DIR, name))
			.toSorted(
				(first, second) =>
					statSync(second).mtimeMs - statSync(first).mtimeMs
			)
			.at(0);
		if (latest !== undefined) {
			const summary = JSON.parse(
				readFileSync(latest, "utf8")
			) as RunSummary;
			console.log(renderSummary(summary));
		}
	}
}
