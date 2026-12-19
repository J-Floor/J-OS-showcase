/**
 * Runs the workspace `jos-quality` binary.
 * In CI, executes the prebuilt `target/release/jos-quality` directly when present
 * so jobs with a cached binary do not need Rust or Cargo on PATH. Locally, runs
 * through `cargo run` so edits under `crates/` are always rebuilt.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";

const REPOSITORY_ROOT = path.resolve(import.meta.dirname, "..", "..");
const BINARY_NAME =
	process.platform === "win32" ? "jos-quality.exe" : "jos-quality";
const RELEASE_BINARY = path.join(
	REPOSITORY_ROOT,
	"target",
	"release",
	BINARY_NAME
);
const TOOL_ERROR_EXIT = 2;

const args = process.argv.slice(2);
const shouldUsePrebuilt =
	process.env.CI === "true" && existsSync(RELEASE_BINARY);

const command = shouldUsePrebuilt ? RELEASE_BINARY : "cargo";
const commandArgs = shouldUsePrebuilt
	? args
	: [
			"run",
			"--quiet",
			"--release",
			"--locked",
			"-p",
			"jos-quality",
			"--",
			...args,
		];

const outcome = spawnSync(command, commandArgs, {
	cwd: process.cwd(),
	stdio: "inherit",
});

if (outcome.error !== undefined) {
	console.error(
		`jos-quality: failed to execute ${command}: ${outcome.error.message}`
	);
	process.exit(TOOL_ERROR_EXIT);
}

process.exit(outcome.status ?? TOOL_ERROR_EXIT);
