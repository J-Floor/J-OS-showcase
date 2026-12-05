import { readdirSync, readFileSync } from "node:fs";

import { toError } from "@j-os/result";
import { Result } from "neverthrow";

import { bundleProblems } from "./bundles.ts";

const SOURCE = new URL("../src/", import.meta.url);
const COMPONENTS = new URL("components/", SOURCE);

const readDirectories = Result.fromThrowable(
	() =>
		readdirSync(COMPONENTS, { withFileTypes: true })
			.filter((entry) => entry.isDirectory())
			.map(
				(entry) =>
					[
						entry.name,
						readdirSync(new URL(`${entry.name}/`, COMPONENTS)),
					] as const
			),
	toError
);
const readIndex = Result.fromThrowable(
	() => readFileSync(new URL("index.ts", SOURCE), "utf8"),
	toError
);

const report = Result.combine([readDirectories(), readIndex()]).map(
	([directories, index]) =>
		bundleProblems(Object.fromEntries(directories), index)
);

if (report.isErr()) {
	process.stderr.write(`${report.error.message}\n`);
	process.exitCode = 1;
} else if (report.value.length > 0) {
	process.stderr.write(
		[
			"Component bundles are incomplete (X.tsx, X.demo.tsx, X.test.tsx, exported from index.ts):",
			...report.value.map((problem) => `  ${problem}`),
		].join("\n") + "\n"
	);
	process.exitCode = 1;
}
