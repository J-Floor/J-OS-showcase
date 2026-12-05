import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const WORKFLOWS = join(import.meta.dir, "..", ".github", "workflows");

type Workflow = { jobs: Record<string, { "timeout-minutes"?: number }> };

// GitHub stops a job with no limit only after 6 hours, and a hung job
// spends Actions minutes the whole time.
test("every workflow job sets timeout-minutes", () => {
	const missing = readdirSync(WORKFLOWS)
		.filter((name) => name.endsWith(".yml"))
		.flatMap((name) => {
			const workflow = Bun.YAML.parse(
				readFileSync(join(WORKFLOWS, name), "utf8")
			) as Workflow;
			return Object.entries(workflow.jobs)
				.filter(([, job]) => job["timeout-minutes"] === undefined)
				.map(([id]) => `${name}: ${id}`);
		});
	expect(missing).toEqual([]);
});
