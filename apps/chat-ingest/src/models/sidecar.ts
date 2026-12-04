import { spawn } from "node:child_process";

export type SpanRequest = {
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
	async function run<T>(op: "spans" | "dates", items: unknown[]): Promise<T> {
		const [program, ...args] = command;
		if (!program) throw new Error("sidecar command is empty");
		const output = await new Promise<string>((resolve, reject) => {
			const child = spawner(program, args, {
				stdio: ["pipe", "pipe", "ignore"],
			});
			let collected = "";
			const timer = setTimeout(() => {
				child.kill();
				reject(new Error(`sidecar ${op} timed out`));
			}, timeoutMs);
			function fail(error: NodeJS.ErrnoException) {
				clearTimeout(timer);
				reject(
					new Error(
						`sidecar ${op} failed: ${error.code ?? "unknown error"}`
					)
				);
			}
			child.on("error", fail);
			child.stdin.on("error", fail);
			child.stdout
				.setEncoding("utf8")
				.on("data", (chunk: string) => (collected += chunk));
			child.on("close", (code: number | null) => {
				clearTimeout(timer);
				if (code === 0) resolve(collected);
				else reject(new Error(`sidecar ${op} exited ${code}`));
			});
			child.stdin.end(JSON.stringify({ op, items }));
		});
		try {
			return JSON.parse(output) as T;
		} catch {
			throw new Error(`sidecar ${op} returned invalid JSON`);
		}
	}
	return {
		spans: (requests: SpanRequest[]) =>
			run<Record<string, Spans>>("spans", requests),
		dates: (requests: DateRequest[]) =>
			run<Record<string, string | null>>("dates", requests),
	};
}
