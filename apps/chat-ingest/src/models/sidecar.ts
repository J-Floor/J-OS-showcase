import { spawn } from "node:child_process";

import { parseJson } from "@j-os/result";
import { err, ResultAsync, type Result } from "neverthrow";

import { unexpected } from "../errors.ts";

import type { ModelError } from "./errors.ts";

type SpanRequest = {
	id: string;
	text: string;
	labels: Record<string, string>;
};
/** `base` is an ISO datetime in Europe/Zurich. */
export type DateRequest = { id: string; phrase: string; base: string };
type Spans = Record<string, { text: string; start: number; end: number }[]>;

const SIDECAR_TIMEOUT_MS = 1_800_000;

/** Runs the Python sidecar once per call. A failure reports the op plus an exit code or error code only: stderr and stdout may hold chat text. */
export function createSidecar(
	command: string[],
	spawner: typeof spawn = spawn,
	timeoutMs: number = SIDECAR_TIMEOUT_MS
) {
	async function run<Value>(
		op: "spans" | "dates",
		items: unknown[]
	): Promise<Result<Value, ModelError>> {
		const [program, ...args] = command;
		if (!program) return err({ kind: "sidecar-empty-command" });
		const spawned = await ResultAsync.fromPromise(
			new Promise<string | ModelError>((resolve) => {
				const child = spawner(program, args, {
					stdio: ["pipe", "pipe", "ignore"],
				});
				let collected = "";
				const timer = setTimeout(() => {
					child.kill();
					resolve({ kind: "sidecar-timeout", op });
				}, timeoutMs);
				function fail(error: NodeJS.ErrnoException) {
					clearTimeout(timer);
					resolve({
						kind: "sidecar-failed",
						op,
						code: error.code ?? "unknown error",
					});
				}
				child.on("error", fail);
				child.stdin.on("error", fail);
				child.stdout
					.setEncoding("utf8")
					.on("data", (chunk: string) => (collected += chunk));
				child.on("close", (code: number | null) => {
					clearTimeout(timer);
					resolve(
						code === 0
							? collected
							: { kind: "sidecar-exit", op, code }
					);
				});
				child.stdin.end(JSON.stringify({ op, items }));
			}),
			unexpected
		);
		if (spawned.isErr()) return err(spawned.error);
		const output = spawned.value;
		return typeof output === "string"
			? parseJson(output)
					.map((parsed) => parsed as Value)
					.mapErr((): ModelError => ({
						kind: "sidecar-invalid-json",
						op,
					}))
			: err(output);
	}
	return {
		spans: (requests: SpanRequest[]) =>
			run<Record<string, Spans>>("spans", requests),
		dates: (requests: DateRequest[]) =>
			run<Record<string, string | null>>("dates", requests),
	};
}
