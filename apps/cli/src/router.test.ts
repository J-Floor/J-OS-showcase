import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";
import { getFunctionName } from "convex/server";
import { err, ok, type Result } from "neverthrow";
import { describe, expect, it } from "vitest";

import { CliError } from "./cliError.ts";
import { saveRecord } from "./approvalRecord.ts";
import { fixtureManifest } from "./fixtures/manifest.fixture.ts";
import { MANIFEST_FUNCTION } from "./manifest.ts";
import { type RunEnvironment, runCli } from "./router.ts";

const REQUEST_FUNCTION = "cli/approvals:request";

type Handler = (args: unknown) => unknown;

/** A fake Convex client: each function name gets a handler; a handler that throws rejects. */
function fakeClient(handlers: Record<string, Handler>): {
	client: ConvexHttpClient;
	calls: { name: string; args: unknown }[];
} {
	const calls: { name: string; args: unknown }[] = [];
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
	return {
		client: { query: call, mutation: call, action: call } as unknown as ConvexHttpClient,
		calls,
	};
}

function cloneFixture(): Record<string, unknown> {
	return JSON.parse(JSON.stringify(fixtureManifest)) as Record<string, unknown>;
}

function manifestHandler(): unknown {
	return cloneFixture();
}

function environmentFor(connect: Result<ConvexHttpClient, CliError>, home: string, isTty = false): RunEnvironment {
	return {
		tty: isTty,
		noColor: false,
		home,
		environment: {},
		connect: () => Promise.resolve(connect),
		connectPublic: () => connect,
	};
}

function freshHome(): string {
	return mkdtempSync(join(tmpdir(), "jfloor-router-"));
}

function lastStderr(stderr: readonly string[]): string {
	return stderr[stderr.length - 1] ?? "";
}

function lastStdout(stdout: readonly string[]): string {
	return stdout[stdout.length - 1] ?? "";
}

describe("help routing", () => {
	it("prints the root screen with no arguments", async () => {
		const { client } = fakeClient({ [MANIFEST_FUNCTION]: manifestHandler });
		const outcome = await runCli([], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(0);
		expect(outcome.stdout.join("\n")).toContain("Modules:");
		expect(lastStdout(outcome.stdout)).toBe("next: jfloor --help --all");
	});

	it("prints the module screen for a module, and the command screen for --help", async () => {
		const { client } = fakeClient({ [MANIFEST_FUNCTION]: manifestHandler });
		const moduleOutcome = await runCli(["perks"], environmentFor(ok(client), freshHome()));
		expect(moduleOutcome.stdout.join("\n")).toContain("decide");
		const commandOutcome = await runCli(["perks", "decide", "--help"], environmentFor(ok(client), freshHome()));
		expect(commandOutcome.stdout[0]).toBe("jfloor perks decide");
		expect(lastStdout(commandOutcome.stdout).startsWith("next: ")).toBe(true);
	});

	it("prints every command for --help --all", async () => {
		const { client } = fakeClient({ [MANIFEST_FUNCTION]: manifestHandler });
		const outcome = await runCli(["--help", "--all"], environmentFor(ok(client), freshHome()));
		expect(outcome.stdout.join("\n")).toContain("jfloor people list");
		expect(lastStdout(outcome.stdout)).toBe("next: jfloor --help");
	});
});

describe("unknown words", () => {
	it("suggests the close module, exit 1, with next", async () => {
		const { client } = fakeClient({ [MANIFEST_FUNCTION]: manifestHandler });
		const outcome = await runCli(["pers"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr[0]).toContain('Did you mean "perks"?');
		expect(lastStderr(outcome.stderr)).toBe("next: jfloor --help");
	});

	it("suggests the close command, exit 1, with next", async () => {
		const { client } = fakeClient({ [MANIFEST_FUNCTION]: manifestHandler });
		const outcome = await runCli(["perks", "decde"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr[0]).toContain('Did you mean "decide"?');
		expect(lastStderr(outcome.stderr)).toBe("next: jfloor perks --help");
	});
});

describe("shared lookup and failures", () => {
	it("suggests the close verb for help too, with the same next line", async () => {
		const { client } = fakeClient({ [MANIFEST_FUNCTION]: manifestHandler });
		const outcome = await runCli(["perks", "decde", "--help"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr[0]).toContain('Did you mean "decide"?');
		expect(lastStderr(outcome.stderr)).toBe("next: jfloor perks --help");
	});

	it("says a module with no commands has none, with next: jfloor --help", async () => {
		const { client } = fakeClient({ [MANIFEST_FUNCTION]: manifestHandler });
		const outcome = await runCli(["agreements"], environmentFor(ok(client), freshHome()));
		expect(outcome.stdout.join("\n")).toContain("This module has no commands yet.");
		expect(lastStdout(outcome.stdout)).toBe("next: jfloor --help");
	});

	it("carries the deployment into the sign-in hint when the call named it", async () => {
		const outcome = await runCli(["tasks", "list", "--deployment", "staging"], environmentFor(err(new CliError("no session", 2, { code: "NotAuthenticated" })), freshHome()));
		expect(outcome.exitCode).toBe(2);
		expect(lastStderr(outcome.stderr)).toBe("next: jfloor login --deployment staging");
	});

	it("prints the root help with no session: the command list is public", async () => {
		const { client } = fakeClient({ [MANIFEST_FUNCTION]: manifestHandler });
		const environment = {
			...environmentFor(ok(client), freshHome()),
			connect: () => Promise.resolve(err(new CliError("Not signed in.", 2))),
		};
		const outcome = await runCli([], environment);
		expect(outcome.exitCode).toBe(0);
		expect(outcome.stdout.join("\n")).toContain("Modules:");
	});

	it.each([
		[["--help", "--deployment", "dev"]],
		[["--deployment", "prod"]],
		[["--help", "--all", "--deployment", "dev"]],
	])("routes a known value flag before the module word: %j", async (argv) => {
		const { client } = fakeClient({ [MANIFEST_FUNCTION]: manifestHandler });
		const outcome = await runCli(argv, environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(0);
		expect(outcome.stdout.length).toBeGreaterThan(0);
	});

	it("still refuses an unknown flag before the module word", async () => {
		const { client } = fakeClient({ [MANIFEST_FUNCTION]: manifestHandler });
		const outcome = await runCli(["--bogus", "perks"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(1);
		expect(lastStderr(outcome.stderr)).toBe("next: jfloor --help");
	});

	it("answers --json with no session as a JSON failure with next: jfloor login", async () => {
		const outcome = await runCli(["--json"], environmentFor(err(new CliError("no session", 2, { code: "NotAuthenticated" })), freshHome()));
		expect(outcome.exitCode).toBe(2);
		const document = JSON.parse(lastStdout(outcome.stdout)) as { error: { code: string }; next: string[] };
		expect(document.error.code).toBe("NotAuthenticated");
		expect(document.next).toEqual(["jfloor login"]);
		expect(outcome.stderr).toEqual([]);
	});

	it("echoes the original call in the retry hint for a network failure", async () => {
		const { client } = fakeClient({
			[MANIFEST_FUNCTION]: manifestHandler,
			"perks:listRequests": () => {
				throw new TypeError("fetch failed");
			},
		});
		const outcome = await runCli(["perks", "list", "--limit", "2"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(5);
		expect(lastStderr(outcome.stderr)).toBe("next: jfloor perks list --limit 2");
	});

	it("quotes an echoed argument so the retry stays one call", async () => {
		const { client } = fakeClient({
			[MANIFEST_FUNCTION]: manifestHandler,
			[REQUEST_FUNCTION]: () => {
				throw new TypeError("fetch failed");
			},
		});
		const outcome = await runCli(
			["perks", "decide", "--request", "it's ok", "--approve"],
			environmentFor(ok(client), freshHome())
		);
		expect(lastStderr(outcome.stderr)).toBe(
			"next: jfloor perks decide --request 'it'\\''s ok' --approve"
		);
	});

	it("says the deployment predates the public command list when it refuses a signed-out caller, and names no login", async () => {
		const { client } = fakeClient({
			[MANIFEST_FUNCTION]: () => {
				throw new ConvexError({ code: "NotAuthenticated", message: "x" });
			},
		});
		const outcome = await runCli(["--help"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr[0]).toContain("J-OS on prod refused its command list");
		expect(lastStderr(outcome.stderr)).toBe("next: jfloor --help --deployment dev · jfloor --help --deployment staging");
	});

	it("prints the waiting line through the live writer on a pipe, the way a file reader sees it", async () => {
		const home = freshHome();
		saveRecord(home, "prod", { id: "a1", url: "https://example.com/cli/approve?id=a1", expiresAtMs: Date.now() + 600_000, argv: ["tasks", "remove"], items: [{ command: "tasks.remove", args: { id: PERSON_ID } }] });
		const { client } = fakeClient({
			[MANIFEST_FUNCTION]: manifestHandler,
			"cli/approvals:status": () => ({ state: "denied", items: [] }),
		});
		const live: string[] = [];
		const outcome = await runCli(["approval", "wait", "a1"], { ...environmentFor(ok(client), home), live: (line) => live.push(line) });
		expect(live).toContain("Waiting for a board member to approve in the browser. Ctrl-C stops waiting.");
		expect(outcome.exitCode).toBe(1);
	});

	it("names git pull when the server needs a newer CLI and sends a list this CLI cannot read", async () => {
		const { client } = fakeClient({ [MANIFEST_FUNCTION]: () => ({ nope: true, minCliVersion: "99.0.0" }) });
		const outcome = await runCli(["perks", "list"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(4);
		expect(lastStderr(outcome.stderr)).toBe("next: git pull");
	});

	it("names the deployment and the others, not git pull, when the deployment is older than this CLI", async () => {
		const { client } = fakeClient({ [MANIFEST_FUNCTION]: () => ({ nope: true, minCliVersion: "0.1.0" }) });
		const outcome = await runCli(["perks", "list"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr[0]).toContain("J-OS on prod");
		expect(lastStderr(outcome.stderr)).toBe("next: jfloor --help --deployment dev · jfloor --help --deployment staging");
	});

	it("names jfloor login as next when J-OS does not expose the CLI", async () => {
		const { client } = fakeClient({
			[MANIFEST_FUNCTION]: () => {
				throw new ConvexError({ code: "CliNotExposed", message: "not for you" });
			},
		});
		const outcome = await runCli(["perks", "list"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(1);
		expect(lastStderr(outcome.stderr)).toBe("next: jfloor login");
	});
});

describe("running commands", () => {
	it("calls the function with the typed args and renders the result", async () => {
		const { client, calls } = fakeClient({
			[MANIFEST_FUNCTION]: manifestHandler,
			"perks:listRequests": () => [{ name: "Ada", id: "p1" }],
		});
		const outcome = await runCli(["perks", "list", "--limit", "1"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(0);
		expect(calls.find((call) => call.name === "perks:listRequests")?.args).toEqual({ limit: 1 });
		expect(outcome.stdout.join("\n")).toContain("Ada");
	});

	it("names the missing flag, exit 1, with the command's help as next", async () => {
		const { client } = fakeClient({ [MANIFEST_FUNCTION]: manifestHandler });
		const outcome = await runCli(["perks", "decide"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr[0]).toBe("Missing --request.");
		expect(lastStderr(outcome.stderr)).toBe("next: jfloor perks decide --help");
	});

	it("asks for approval of a held command, shows the block and exits 3 without a TTY", async () => {
		const { client, calls } = fakeClient({
			[MANIFEST_FUNCTION]: manifestHandler,
			[REQUEST_FUNCTION]: () => ({ id: "a1", url: "https://example.com/cli/approve?id=a1", expiresAt: Date.parse("2026-12-12T13:10:00Z"), items: [] }),
		});
		const outcome = await runCli(
			["perks", "decide", "--request", "p1", "--approve"],
			environmentFor(ok(client), freshHome())
		);
		expect(outcome.exitCode).toBe(3);
		expect(outcome.stdout).toContain("◆ Approval needed · nothing ran yet");
		expect(lastStdout(outcome.stdout)).toBe("next: jfloor approval wait a1");
		expect(calls.map((call) => call.name)).not.toContain("perks:decideRequest");
	});

	it("reads the approval id from the real command line for approval show", async () => {
		const { client, calls } = fakeClient({
			[MANIFEST_FUNCTION]: manifestHandler,
			[REQUEST_FUNCTION]: () => ({ id: "a1", url: "https://example.com/cli/approve?id=a1", expiresAt: Date.parse("2026-12-12T13:10:00Z"), items: [] }),
			"cli/approvals:status": () => ({ state: "pending", expiresAt: Date.parse("2026-12-12T13:10:00Z"), items: [] }),
		});
		const home = freshHome();
		await runCli(["perks", "decide", "--request", "p1", "--approve"], environmentFor(ok(client), home));
		const outcome = await runCli(["approval", "show", "a1"], environmentFor(ok(client), home));
		expect(outcome.exitCode).not.toBe(1);
		expect(outcome.stderr.join("\n")).not.toContain("needs the approval id");
		expect(calls.map((call) => call.name)).toContain("cli/approvals:status");
	});

	it("maps a sign-in that ended to exit 2", async () => {
		const { client } = fakeClient({
			[MANIFEST_FUNCTION]: manifestHandler,
			"perks:listRequests": () => {
				throw new ConvexError({ code: "NotAuthenticated", message: "x" });
			},
		});
		const outcome = await runCli(["perks", "list"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(2);
	});

	it("maps a network failure to exit 5, retryable in JSON", async () => {
		const { client } = fakeClient({
			[MANIFEST_FUNCTION]: manifestHandler,
			"perks:listRequests": () => {
				throw new TypeError("fetch failed");
			},
		});
		const outcome = await runCli(["perks", "list", "--json"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(5);
		const document = JSON.parse(lastStdout(outcome.stdout)) as { error: { retryable: boolean } };
		expect(document.error.retryable).toBe(true);
	});

	it("exits 4 with next: git pull when the server needs a newer CLI", async () => {
		const { client } = fakeClient({
			[MANIFEST_FUNCTION]: () => ({ ...cloneFixture(), minCliVersion: "99.0.0" }),
		});
		const outcome = await runCli(["perks"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(4);
		expect(lastStderr(outcome.stderr)).toBe("next: git pull");
	});

	it("names the command's help as next for an approval refusal, exit 3", async () => {
		const { client } = fakeClient({
			[MANIFEST_FUNCTION]: manifestHandler,
			"perks:listRequests": () => {
				throw new ConvexError({ code: "CliApprovalRequired", message: "needs approval" });
			},
		});
		const outcome = await runCli(["perks", "list"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(3);
		expect(lastStderr(outcome.stderr)).toBe("next: jfloor perks list --help");
	});

	it("uses the cached manifest for help when J-OS cannot be reached", async () => {
		const home = freshHome();
		const online = fakeClient({ [MANIFEST_FUNCTION]: manifestHandler });
		await runCli(["perks"], environmentFor(ok(online.client), home));
		const offline = await runCli(["perks"], environmentFor(err(new CliError("no session", 2)), home));
		expect(offline.exitCode).toBe(0);
		expect(offline.stdout.join("\n")).toContain("decide");
	});

	it("prints the TTY marks only in a TTY", async () => {
		const { client } = fakeClient({
			[MANIFEST_FUNCTION]: manifestHandler,
			"perks:listRequests": () => [{ name: "Ada" }],
		});
		const plain = await runCli(["perks", "list"], environmentFor(ok(client), freshHome(), false));
		expect(plain.stdout.join("\n")).not.toContain("\u001b[");
		const tty = await runCli(["perks", "list"], environmentFor(ok(client), freshHome(), true));
		expect(tty.stdout.join("\n")).toContain("✔");
	});
});

const PERSON_ID = "k".repeat(32);
const ONE_MINUTE_MS = 60_000;
const KICK_OUT = {
	command: "people.kick-out",
	entity: "member",
	describe: "Remove a member for cause.",
	whenToUse: "Use when the board removes a member for cause.",
	approval: ["access"],
	module: "people",
	kind: "mutation",
	functionPath: "people:kickOut",
	args: { type: "object", value: { personId: { fieldType: { type: "id", tableName: "people" }, optional: false, resolvable: true } } },
};
const APPROVAL_REQUEST = {
	id: "a1",
	url: "https://example.com/cli/approve?id=a1",
	expiresAt: Date.parse("2026-12-12T13:10:00Z"),
	items: [{ label: "Kick out", effect: "Approving it notifies members.", lines: [{ key: "personId", label: "person", kind: "person", value: "Ada Lovelace", isDefault: false, isLong: false }] }],
};

/** The fixture manifest plus one held command that takes a person's id. */
function manifestWithKickOut(): unknown {
	const manifest = cloneFixture();
	return { ...manifest, commands: [...(manifest.commands as unknown[]), KICK_OUT] };
}

describe("name resolution for held commands", () => {
	it("sends the approval request with the resolved id, not the name", async () => {
		const { client, calls } = fakeClient({
			[MANIFEST_FUNCTION]: manifestWithKickOut,
			"cli/resolve:resolve": () => ({ matches: [{ id: PERSON_ID, label: "Alan Smith", exact: true }] }),
			[REQUEST_FUNCTION]: () => APPROVAL_REQUEST,
		});
		const outcome = await runCli(["people", "kick-out", "--person", "Alan Smith"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(3);
		const request = calls.find((call) => call.name === REQUEST_FUNCTION);
		expect(request?.args).toEqual({ items: [{ command: "people.kick-out", args: { personId: PERSON_ID } }] });
	});

	it("refuses a lone partial name for a held command, and requests nothing", async () => {
		const { client, calls } = fakeClient({
			[MANIFEST_FUNCTION]: manifestWithKickOut,
			"cli/resolve:resolve": () => ({ matches: [{ id: PERSON_ID, label: "Alan Smith", exact: false }] }),
			[REQUEST_FUNCTION]: () => APPROVAL_REQUEST,
		});
		const outcome = await runCli(["people", "kick-out", "--person", "Alan"], environmentFor(ok(client), freshHome()));
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr[0]).toBe("Several people match Alan; pass the id or the full name.");
		expect(calls.map((call) => call.name)).not.toContain(REQUEST_FUNCTION);
	});

	it("names jfloor approval wait <id> as next when a TTY loses the connection past the deadline", async () => {
		const { client } = fakeClient({
			[MANIFEST_FUNCTION]: manifestWithKickOut,
			[REQUEST_FUNCTION]: () => ({ ...APPROVAL_REQUEST, expiresAt: Date.now() - ONE_MINUTE_MS }),
			"cli/approvals:status": () => {
				throw new TypeError("fetch failed");
			},
		});
		const outcome = await runCli(
			["people", "kick-out", "--person", PERSON_ID],
			environmentFor(ok(client), freshHome(), true)
		);
		expect(outcome.exitCode).toBe(5);
		expect(lastStderr(outcome.stderr)).toBe("next: jfloor approval wait a1");
	});

	it("names the held command as next when the approval is lost, so it can be requested again", async () => {
		const { client } = fakeClient({
			[MANIFEST_FUNCTION]: manifestWithKickOut,
			[REQUEST_FUNCTION]: () => APPROVAL_REQUEST,
			"cli/approvals:status": () => null,
		});
		const outcome = await runCli(
			["people", "kick-out", "--person", PERSON_ID],
			environmentFor(ok(client), freshHome(), true)
		);
		expect(outcome.exitCode).toBe(1);
		expect(outcome.stderr).toContain("J-OS does not know this approval for this login.");
		expect(lastStderr(outcome.stderr)).toBe(`next: jfloor people kick-out --person ${PERSON_ID}`);
	});
});

describe("client verb help", () => {
	it("answers approval wait --help without a session, and names the id it needs", async () => {
		const home = freshHome();
		const outcome = await runCli(["approval", "wait", "--help"], environmentFor(err(new CliError("Not signed in.", 2)), home));
		expect(outcome.exitCode).toBe(0);
		expect(outcome.stdout[0]).toBe("jfloor approval wait <id>");
	});

	it("answers approval show --help the same way, and does not treat a missing id as an error", async () => {
		const home = freshHome();
		const outcome = await runCli(["approval", "show", "--help"], environmentFor(err(new CliError("Not signed in.", 2)), home));
		expect(outcome.exitCode).toBe(0);
		expect(outcome.stdout[0]).toBe("jfloor approval show <id>");
	});
});

