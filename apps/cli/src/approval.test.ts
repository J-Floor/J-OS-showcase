import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ConvexHttpClient } from "convex/browser";
import { getFunctionName, makeFunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { ok } from "neverthrow";
import { describe, expect, it } from "vitest";

import { type ApprovalDeps, runHeld, runShow, runWait } from "./approval.ts";
import { plainRunner, type ItemRunner } from "./approvalProgress.ts";
import { saveRecord } from "./approvalRecord.ts";
import { type HeldItem, type ItemOutcome } from "./approvalMachine.ts";
import { fixtureManifest } from "./fixtures/manifest.fixture.ts";
import { MANIFEST_FUNCTION, parseManifest } from "./manifest.ts";
import { type RunEnvironment, runCli } from "./router.ts";

const REQUEST = "cli/approvals:request";
const STATUS = "cli/approvals:status";
const DECIDE = "perks:decideRequest";
const NOW_MS = Date.parse("2026-12-12T13:00:00Z");
const EXPIRES_MS = Date.parse("2026-12-12T13:10:00Z");
const URL = "https://example.com/cli/approve?id=a1";
const ARGV = ["perks", "decide", "--request-id", "p1", "--approve"];
const ITEM_ONE: HeldItem = { command: "perks.decide", args: { requestId: "p1", approve: true } };
const ITEM_TWO: HeldItem = { command: "perks.decide", args: { requestId: "p2", approve: true } };
const ITEMS_ONE: HeldItem[] = [ITEM_ONE];
const ITEMS_TWO: HeldItem[] = [ITEM_ONE, ITEM_TWO];

const NOTHING: ItemOutcome = { label: "", ok: false, message: "no outcome" };

/** Refuses the second perk's call, as a call that is not the approved one is refused. */
function perkRefusal(args: unknown): null {
	const perk = (args as { requestId: string }).requestId;
	if (perk === "p2") throw new ConvexError({ code: "CliApprovalMismatch", message: "Not the approved call" });
	return null;
}

type Handler = (args: unknown) => unknown;
type Recorded = { name: string; args: unknown };

/** A fake Convex client: a handler per function; each handler may throw to refuse. */
function fakeClient(handlers: Record<string, Handler>): { client: ConvexHttpClient; calls: Recorded[] } {
	const calls: Recorded[] = [];
	function call(reference: unknown, args: unknown): Promise<unknown> {
		const name = getFunctionName(reference as never);
		calls.push({ name, args });
		const handler = handlers[name];
		if (handler === undefined) return Promise.reject(new Error(`no handler for ${name}`));
		return new Promise((resolve, reject) => {
			try {
				resolve(handler(args));
			} catch (cause) {
				reject(cause instanceof Error ? cause : new Error(String(cause)));
			}
		});
	}
	return { client: { query: call, mutation: call } as unknown as ConvexHttpClient, calls };
}

/** Status answers in order; the last one repeats. */
function statusQueue(...answers: unknown[]): Handler {
	let index = 0;
	return () => {
		const answer = answers[Math.min(index, answers.length - 1)];
		index++;
		return answer;
	};
}

function statusOf(state: string, items: { label: string; status: string }[]): unknown {
	return { state, items, expiresAt: EXPIRES_MS };
}

const APPROVED_TWO = statusOf("approved", [
	{ label: "Perk p1", status: "open" },
	{ label: "Perk p2", status: "open" },
]);

function manifest() {
	return parseManifest(fixtureManifest)._unsafeUnwrap();
}

function newHome(): string {
	return mkdtempSync(join(tmpdir(), "jfloor-approval-"));
}

type Harness = {
	deps: ApprovalDeps;
	calls: Recorded[];
	sleeps: number[];
	live: string[];
};

/** Deps for one run: the fake client's calls, a clock that stays put unless told, and recorded sleeps. */
function harness(handlers: Record<string, Handler>, options: Partial<ApprovalDeps> = {}, home = newHome()): Harness {
	const fake = fakeClient({ [REQUEST]: () => ({ id: "a1", url: URL, expiresAt: EXPIRES_MS }), ...handlers });
	const sleeps: number[] = [];
	const live: string[] = [];
	const deps: ApprovalDeps = {
		client: fake.client,
		manifest: manifest(),
		home,
		tty: false,
		json: false,
		now: () => NOW_MS,
		sleep: (ms) => {
			sleeps.push(ms);
			return Promise.resolve();
		},
		live: (line) => {
			live.push(line);
		},
		call: (entry, args) => fake.client.mutation(makeFunctionReference<"mutation">(entry.functionPath), args),
		...options,
	};
	return { deps, calls: fake.calls, sleeps, live };
}

/** A decided call, as the run's own runner sees it: each call runs in order and its outcome is printed. */
function recordingRunner(seen: ItemOutcome[]): ItemRunner {
	return async (labels, runOne) => {
		for (const index of labels.keys()) seen.push(await runOne(index));
	};
}

function saved(home: string, items: HeldItem[] = ITEMS_TWO, expiresAtMs = EXPIRES_MS) {
	return saveRecord(home, { id: "a1", url: URL, expiresAtMs, argv: ARGV, items });
}

function environment(client: ConvexHttpClient, home: string, stdin?: string): RunEnvironment {
	return {
		tty: false,
		noColor: false,
		home,
		environment: {},
		connect: () => Promise.resolve(ok(client)),
		...(stdin === undefined ? {} : { readStdin: () => Promise.resolve(stdin) }),
	};
}

function lastOf(lines: readonly string[]): string {
	return lines[lines.length - 1] ?? "";
}

describe("approval wait: pending to approved with mixed results", () => {
	it("polls every 2 s, runs each call with approvalId, and prints ✔ and ✖ with a summary", async () => {
		const home = newHome();
		saved(home);
		const rig = harness(
			{
				[STATUS]: statusQueue(statusOf("pending", []), APPROVED_TWO),
				[DECIDE]: perkRefusal,
			},
			{},
			home
		);
		const outcome = await runWait(rig.deps, "a1");
		expect(rig.sleeps).toEqual([2000]);
		const decides = rig.calls.filter((call) => call.name === DECIDE);
		expect(decides.map((call) => call.args)).toEqual([
			{ requestId: "p1", approve: true, approvalId: "a1" },
			{ requestId: "p2", approve: true, approvalId: "a1" },
		]);
		expect(outcome.stdout).toEqual([
			"✔ Perk p1",
			"✖ Perk p2: Not the approved call",
			"1 ok · 1 failed",
			"next: jfloor approval show a1",
		]);
		expect(outcome.exitCode).toBe(1);
	});

	it("exits 0 when every call is ok", async () => {
		const home = newHome();
		saved(home, ITEMS_ONE);
		const rig = harness({ [STATUS]: statusQueue(statusOf("approved", [{ label: "Perk p1", status: "open" }])), [DECIDE]: () => null }, {}, home);
		const outcome = await runWait(rig.deps, "a1");
		expect(outcome.exitCode).toBe(0);
		expect(outcome.stdout).toContain("1 ok · 0 failed");
	});
});

describe("approval wait: the other decisions", () => {
	it("denied exits 1 with the denial and approval show as next, and runs nothing", async () => {
		const home = newHome();
		saved(home);
		const rig = harness({ [STATUS]: statusQueue(statusOf("denied", [])), [DECIDE]: () => null }, {}, home);
		const outcome = await runWait(rig.deps, "a1");
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr).toEqual(["Denied by you. Nothing ran.", "next: jfloor approval show a1"]);
		expect(rig.calls.some((call) => call.name === DECIDE)).toBe(false);
	});

	it("expired from the server exits 1 with the original command as next", async () => {
		const home = newHome();
		saved(home);
		const rig = harness({ [STATUS]: statusQueue(statusOf("expired", [])) }, {}, home);
		const outcome = await runWait(rig.deps, "a1");
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr).toEqual(["Approval expired. Nothing ran.", "next: jfloor perks decide --request-id p1 --approve"]);
	});

	it("polls once even past the deadline, and declares expiry only when that last poll is still pending", async () => {
		const home = newHome();
		saved(home, ITEMS_ONE, NOW_MS - 1);
		const rig = harness({ [STATUS]: statusQueue(statusOf("pending", [])), [DECIDE]: () => null }, {}, home);
		const outcome = await runWait(rig.deps, "a1");
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr[0]).toBe("Approval expired. Nothing ran.");
		expect(rig.calls.filter((call) => call.name === STATUS)).toHaveLength(1);
		expect(rig.calls.some((call) => call.name === DECIDE)).toBe(false);
	});

	it("reports the server's result past the deadline and never says expired when the approval is done", async () => {
		const home = newHome();
		saved(home, ITEMS_TWO, NOW_MS - 1);
		const rig = harness(
			{
				[STATUS]: statusQueue(statusOf("done", [
					{ label: "Perk p1", status: "used" },
					{ label: "Perk p2", status: "used" },
				])),
			},
			{},
			home
		);
		const outcome = await runWait(rig.deps, "a1");
		expect(outcome.stdout).toEqual(["✔ Perk p1", "✔ Perk p2", "2 ok · 0 failed", "next: jfloor approval show a1"]);
		expect(outcome.exitCode).toBe(0);
		expect([...outcome.stdout, ...outcome.stderr].join("\n")).not.toContain("expired");
		expect(rig.calls.some((call) => call.name === DECIDE)).toBe(false);
	});

	it("exits 0 past the deadline when the done approval's calls all went through", async () => {
		const home = newHome();
		saved(home, ITEMS_ONE, NOW_MS - 1);
		const rig = harness({ [STATUS]: statusQueue(statusOf("done", [{ label: "Perk p1", status: "used" }])) }, {}, home);
		const outcome = await runWait(rig.deps, "a1");
		expect(outcome.exitCode).toBe(0);
		expect(outcome.stdout).toEqual(["✔ Perk p1", "1 ok · 0 failed", "next: jfloor approval show a1"]);
	});

	it("resumes an approved run: runs only the open calls and reports the used ones as already ran", async () => {
		const home = newHome();
		saved(home);
		const rig = harness(
			{
				[STATUS]: statusQueue(statusOf("approved", [
					{ label: "Perk p1", status: "used" },
					{ label: "Perk p2", status: "open" },
				])),
				[DECIDE]: () => null,
			},
			{},
			home
		);
		const outcome = await runWait(rig.deps, "a1");
		const decides = rig.calls.filter((call) => call.name === DECIDE);
		expect(decides.map((call) => call.args)).toEqual([{ requestId: "p2", approve: true, approvalId: "a1" }]);
		expect(outcome.stdout).toEqual(["✔ Perk p1: already ran", "✔ Perk p2", "2 ok · 0 failed", "next: jfloor approval show a1"]);
		expect(outcome.exitCode).toBe(0);
	});

	it("expired after some calls ran lists each call, says how many ran, and points at show, not a rerun", async () => {
		const home = newHome();
		saved(home);
		const rig = harness(
			{
				[STATUS]: statusQueue(statusOf("expired", [
					{ label: "Perk p1", status: "used" },
					{ label: "Perk p2", status: "open" },
				])),
			},
			{},
			home
		);
		const outcome = await runWait(rig.deps, "a1");
		expect(outcome.stdout).toEqual(["✔ Perk p1", "✖ Perk p2: not run"]);
		expect(outcome.stderr).toEqual(["Approval expired after 1 of 2 calls ran.", "next: jfloor approval show a1"]);
		expect(outcome.exitCode).toBe(1);
	});

	it("expired with a stdin command says to re-pipe the same input to the rerun", async () => {
		const home = newHome();
		saveRecord(home, { id: "a2", url: URL, expiresAtMs: EXPIRES_MS, argv: ["perks", "decide", "--approve", "--stdin"], items: ITEMS_ONE });
		const rig = harness({ [STATUS]: statusQueue(statusOf("expired", [{ label: "Perk p1", status: "open" }])) }, {}, home);
		const outcome = await runWait(rig.deps, "a2");
		expect(outcome.stderr).toEqual([
			"Approval expired. Nothing ran.",
			"Re-pipe the same input to the rerun.",
			"next: jfloor perks decide --approve --stdin",
		]);
	});

	it("stops with the server's sign-in error, exit 2, and does not keep polling", async () => {
		const home = newHome();
		saved(home, ITEMS_ONE);
		const rig = harness({ [STATUS]: () => { throw new ConvexError({ code: "NotAuthenticated", message: "x" }); } }, {}, home);
		const outcome = await runWait(rig.deps, "a1");
		expect(outcome.exitCode).toBe(2);
		expect(outcome.stderr).toEqual(["Your sign-in has ended. Run jfloor login.", "next: jfloor login"]);
		expect(rig.calls.filter((call) => call.name === STATUS)).toHaveLength(1);
	});

	it("stops with the unreadable-status error when the status has a shape this CLI does not know", async () => {
		const home = newHome();
		saved(home, ITEMS_ONE);
		const rig = harness({ [STATUS]: statusQueue({ state: "maybe", items: [] }) }, {}, home);
		const outcome = await runWait(rig.deps, "a1");
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr[0]).toBe("J-OS sent an approval this CLI cannot read.");
	});

	it("retries a poll that could not reach J-OS, and goes on to the decision", async () => {
		const home = newHome();
		saved(home, ITEMS_ONE);
		let polls = 0;
		const rig = harness(
			{
				[STATUS]: () => {
					polls++;
					if (polls === 1) throw new TypeError("fetch failed");
					return statusOf("approved", [{ label: "Perk p1", status: "open" }]);
				},
				[DECIDE]: () => null,
			},
			{},
			home
		);
		const outcome = await runWait(rig.deps, "a1");
		expect(rig.sleeps).toEqual([2000]);
		expect(outcome.exitCode).toBe(0);
	});

	it("fails with exit 5 and the wait as the retry when the last poll before the deadline could not reach J-OS", async () => {
		const home = newHome();
		saved(home, ITEMS_ONE, NOW_MS - 1);
		const rig = harness({ [STATUS]: () => { throw new TypeError("fetch failed"); } }, {}, home);
		const outcome = await runWait(rig.deps, "a1");
		expect(outcome.exitCode).toBe(5);
		expect(outcome.stderr[outcome.stderr.length - 1]).toBe("next: jfloor approval wait a1");
		expect(outcome.stderr.join("\n")).not.toContain("expired");
	});

	it("says J-OS does not know the approval when the status is null", async () => {
		const home = newHome();
		saved(home);
		const rig = harness({ [STATUS]: statusQueue(null) }, {}, home);
		const outcome = await runWait(rig.deps, "a1");
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr[0]).toBe("J-OS does not know this approval for this login.");
	});

	it("exits 1 when no record of the approval is stored on this machine", async () => {
		const rig = harness({ [STATUS]: statusQueue(statusOf("approved", [])) });
		const outcome = await runWait(rig.deps, "missing1");
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr[0]).toBe("No stored approval for that id on this machine.");
	});
});

describe("approval show", () => {
	it("prints the state and each call's status, and does not wait", async () => {
		const rig = harness({ [STATUS]: statusQueue(APPROVED_TWO) });
		const outcome = await runShow(rig.deps, "a1");
		expect(outcome.stdout).toEqual(["state: approved", "  Perk p1: open", "  Perk p2: open", "next: jfloor approval show a1"]);
		expect(outcome.exitCode).toBe(0);
		expect(rig.sleeps).toEqual([]);
	});

	it("refuses an id that cannot name a stored approval, without calling J-OS", async () => {
		const rig = harness({ [STATUS]: statusQueue(APPROVED_TWO) });
		const outcome = await runShow(rig.deps, "../etc");
		expect(outcome.exitCode).toBe(1);
		expect(rig.calls).toHaveLength(0);
	});
});

describe("held request without a TTY", () => {
	it("prints the block with the Zurich time and exits 3 with the wait as next", async () => {
		const home = newHome();
		const rig = harness({}, {}, home);
		const outcome = await runHeldRequest(rig);
		expect(outcome.exitCode).toBe(3);
		expect(outcome.stdout).toEqual([
			"◆ Approval needed · nothing ran yet",
			"Kick out 2 calls",
			URL,
			"valid until 14:10 Zurich time",
			"next: jfloor approval wait a1",
		]);
	});

	it("stores the calls with mode 0600", async () => {
		const home = newHome();
		const rig = harness({}, {}, home);
		await runHeldRequest(rig);
		const path = join(home, ".cache", "jfloor", "approvals", "a1.json");
		expect(statSync(path).mode & 0o777).toBe(0o600);
		const stored = JSON.parse(readFileSync(path, "utf8")) as { items: HeldItem[]; argv: string[] };
		expect(stored.items).toEqual(ITEMS_TWO);
		expect(stored.argv).toEqual(ARGV);
	});
});

/** Runs a held request of two calls, without a TTY. */
function runHeldRequest(rig: Harness) {
	return runHeld(rig.deps, { items: ITEMS_TWO, title: "Kick out 2 calls", argv: ARGV });
}

describe("held request in a TTY", () => {
	it("prints the block live, then waits in place and runs the calls as the list", async () => {
		const seen: ItemOutcome[] = [];
		const rig = harness(
			{
				[STATUS]: statusQueue(statusOf("pending", []), APPROVED_TWO),
				[DECIDE]: () => null,
			},
			{ tty: true, runItems: recordingRunner(seen) }
		);
		const outcome = await runHeld(rig.deps, { items: ITEMS_TWO, title: "2 calls", argv: ARGV });
		expect(rig.live[0]).toBe("◆ Approval needed · nothing ran yet");
		expect(rig.live).toContain("valid until 14:10 Zurich time");
		expect(rig.live).toContain("approval id: a1");
		expect(rig.live).toContain("next: jfloor approval wait a1");
		expect(rig.live[rig.live.length - 1]).toBe("Waiting for a board member to approve in the browser. Ctrl-C stops waiting.");
		expect(rig.sleeps).toEqual([2000]);
		expect(seen.map((outcome) => outcome.ok)).toEqual([true, true]);
		expect(outcome.stdout).toEqual(["2 ok · 0 failed", "next: jfloor approval show a1"]);
		expect(outcome.exitCode).toBe(0);
	});

	it("denied in a TTY exits 1 without running anything", async () => {
		const rig = harness({ [STATUS]: statusQueue(statusOf("denied", [])), [DECIDE]: () => null }, { tty: true });
		const outcome = await runHeld(rig.deps, { items: ITEMS_ONE, title: "1 call", argv: ARGV });
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr[0]).toBe("Denied by you. Nothing ran.");
		expect(rig.calls.some((call) => call.name === DECIDE)).toBe(false);
	});
});

describe("plain runner", () => {
	it("prints one line per call as it finishes", async () => {
		const lines: string[] = [];
		const outcomes: ItemOutcome[] = [
			{ label: "A", ok: true, message: "done" },
			{ label: "B", ok: false, message: "nope" },
		];
		const run = plainRunner((line) => lines.push(line));
		await run(["A", "B"], (index) => Promise.resolve(outcomes[index] ?? NOTHING));
		expect(lines).toEqual(["✔ A", "✖ B: nope"]);
	});
});

describe("the approval call through the router", () => {

	it("reads JSON lines from stdin as one call each, in one request", async () => {
		const home = newHome();
		const fake = fakeClient({
			[MANIFEST_FUNCTION]: () => fixtureManifest,
			[REQUEST]: () => ({ id: "a1", url: URL, expiresAt: EXPIRES_MS }),
		});
		const stdin = '{"requestId":"p1","approve":true}\n\n{"requestId":"p2","approve":true}\n';
		const outcome = await runCli(["perks", "decide", "--approve", "--stdin"], environment(fake.client, home, stdin));
		expect(outcome.exitCode).toBe(3);
		const requests = fake.calls.filter((call) => call.name === REQUEST);
		expect(requests).toHaveLength(1);
		expect(requests[0]?.args).toEqual({ items: ITEMS_TWO });
	});

	it.each([
		["a value of the wrong kind", '{"requestId":5,"approve":true}\n', 'Line 1 of stdin: "requestId" must be an id.'],
		[
			"an argument the command does not have",
			'{"requestId":"p1","approve":true,"approvalId":"a9"}\n',
			'Line 1 of stdin: "approvalId" is not an argument of this command.',
		],
		["no required argument", '{"note":"no id"}\n', "Missing --request-id."],
	])("refuses a stdin line with %s before anything is requested", async (_label, stdin, message) => {
		const fake = fakeClient({ [MANIFEST_FUNCTION]: () => fixtureManifest, [REQUEST]: () => ({ id: "a1", url: URL, expiresAt: EXPIRES_MS }) });
		const outcome = await runCli(["perks", "decide", "--approve", "--stdin"], environment(fake.client, newHome(), stdin));
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr[0]).toBe(message);
		expect(fake.calls.some((call) => call.name === REQUEST)).toBe(false);
	});

	it("takes repeated positional targets as one request", async () => {
		const home = newHome();
		const fake = fakeClient({ [MANIFEST_FUNCTION]: () => fixtureManifest, [REQUEST]: () => ({ id: "a1", url: URL, expiresAt: EXPIRES_MS }) });
		const outcome = await runCli(["perks", "decide", "--approve", "p1", "p2"], environment(fake.client, home));
		expect(outcome.exitCode).toBe(3);
		expect(fake.calls.find((call) => call.name === REQUEST)?.args).toEqual({ items: ITEMS_TWO });
	});

	it("refuses a batch of more than 50 calls before asking J-OS", async () => {
		const home = newHome();
		const fake = fakeClient({ [MANIFEST_FUNCTION]: () => fixtureManifest, [REQUEST]: () => ({ id: "a1", url: URL, expiresAt: EXPIRES_MS }) });
		const targets = Array.from({ length: 51 }, (_target, index) => `p${index}`);
		const outcome = await runCli(["perks", "decide", "--approve", ...targets], environment(fake.client, home));
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr[0]).toBe("A request takes at most 50 calls; this one has 51.");
		expect(fake.calls.some((call) => call.name === REQUEST)).toBe(false);
	});

	it("accepts exactly 50 calls in one request", async () => {
		const home = newHome();
		const fake = fakeClient({ [MANIFEST_FUNCTION]: () => fixtureManifest, [REQUEST]: () => ({ id: "a1", url: URL, expiresAt: EXPIRES_MS }) });
		const targets = Array.from({ length: 50 }, (_target, index) => `p${index}`);
		const outcome = await runCli(["perks", "decide", "--approve", ...targets], environment(fake.client, home));
		expect(outcome.exitCode).toBe(3);
		const request = fake.calls.find((call) => call.name === REQUEST);
		const sent = (request?.args as { items?: unknown[] } | undefined)?.items ?? [];
		expect(sent).toHaveLength(50);
	});

	it("keeps the retry as one call when the request cannot reach J-OS", async () => {
		const fake = fakeClient({
			[MANIFEST_FUNCTION]: () => fixtureManifest,
			[REQUEST]: () => {
				throw new TypeError("fetch failed");
			},
		});
		const outcome = await runCli(["perks", "decide", "--request-id", "p1", "--approve"], environment(fake.client, newHome()));
		expect(outcome.exitCode).toBe(5);
		expect(lastOf(outcome.stderr)).toBe("next: jfloor perks decide --request-id p1 --approve");
	});
});
