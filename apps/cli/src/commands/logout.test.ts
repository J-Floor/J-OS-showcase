import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { ConvexHttpClient } from "convex/browser";
import { getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";
import { err, ok, type Result } from "neverthrow";
import { beforeEach, describe, expect, it } from "vitest";

import { CliError } from "../cliError.ts";
import { EXIT_NOT_SIGNED_IN } from "../exitCodes.ts";
import { approvalsDirectory, approvalsRootDirectory } from "../paths.ts";
import { memoryKeychain } from "../testSupport.ts";
import type { Deployment } from "../config.ts";
import type { TokenStoreDeps } from "../tokenStore.ts";

import { runLogout } from "./logout.ts";

type FakeCall = { name: string };

let home: string;
let configDirectory: string;

beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), "jfloor-logout-home-"));
	configDirectory = mkdtempSync(join(tmpdir(), "jfloor-logout-config-"));
});

/** A stored approval folder for a deployment, with one record in it. */
function storeApproval(target: Deployment): string {
	const folder = approvalsDirectory(home, target);
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, "a1.json"), "{}");
	return join(folder, "a1.json");
}

/**
 * A fake connection. `mutation` answers as the server would: it records the function it was asked to
 * run, and throws when `failure` is set.
 */
function fakeConnection(options: { failure?: Error } = {}) {
	const calls: FakeCall[] = [];
	const client = {
		mutation: (reference: unknown) => {
			calls.push({ name: getFunctionName(reference as never) });
			if (options.failure !== undefined) return Promise.reject(options.failure);
			return Promise.resolve(null);
		},
	} as unknown as ConvexHttpClient;
	return { calls, connect: (): Promise<Result<ConvexHttpClient, CliError>> => Promise.resolve(ok(client)) };
}

function harness(
	options: {
		token?: string | null;
		connect?: () => Promise<Result<ConvexHttpClient, CliError>>;
	} = {}
) {
	const keychain = memoryKeychain();
	if (options.token) keychain.values.set("prod", options.token);
	const store: TokenStoreDeps = { keychain, configDir: configDirectory };
	const printed: string[] = [];
	const errors: string[] = [];
	const connected = options.connect ?? fakeConnection().connect;
	return {
		keychain,
		printed,
		errors,
		input: {
			target: "prod" as const,
		carried: { deployment: "prod" as const, bare: "prod" as const },
			home,
			hostname: "stanlrt-prod",
			store,
			connect: () => connected(),
			print: (line: string) => printed.push(line),
			printError: (line: string) => errors.push(line),
		},
	};
}

describe("runLogout", () => {
	it("ends the server session, then clears the stored login and this deployment's approvals only", async () => {
		const connection = fakeConnection();
		const { keychain, printed, errors, input } = harness({ token: "stored-token", connect: connection.connect });
		const productionApproval = storeApproval("prod");
		const stagingApproval = storeApproval("staging");

		const exit = await runLogout(input);

		expect(exit).toBe(0);
		expect(connection.calls).toEqual([{ name: "cli/sessions:logout" }]);
		expect(keychain.values.has("prod")).toBe(false);
		expect(existsSync(productionApproval)).toBe(false);
		expect(existsSync(stagingApproval)).toBe(true);
		expect(errors).toEqual([]);
		expect(printed[0]).toBe("Signed out of prod. This machine stanlrt-prod: the session ended on J-OS and the stored login is gone.");
	});

	it("says nothing was signed in, and still clears the approvals, when no login is stored", async () => {
		const connection = fakeConnection();
		const { printed, input } = harness({ token: null, connect: connection.connect });
		const productionApproval = storeApproval("prod");

		const exit = await runLogout(input);

		expect(exit).toBe(0);
		expect(connection.calls).toEqual([]);
		expect(printed[0]).toBe("Not signed in to prod on this machine.");
		expect(existsSync(productionApproval)).toBe(false);
	});

	it("removes the old flat approval files, and says how many", async () => {
		const connection = fakeConnection();
		const { printed, input } = harness({ token: null, connect: connection.connect });
		mkdirSync(approvalsRootDirectory(home), { recursive: true });
		const flat = join(approvalsRootDirectory(home), "a1.json");
		writeFileSync(flat, "{}");

		const exit = await runLogout(input);

		expect(exit).toBe(0);
		expect(existsSync(flat)).toBe(false);
		expect(printed).toContain("Removed 1 old approval file from the flat folder ~/.cache/jfloor/approvals/.");
	});

	it("clears the stored login when the server no longer accepts the token, since no session is left", async () => {
		const { keychain, input } = harness({
			token: "stale-token",
			connect: () => Promise.resolve(err(new CliError("Your sign-in has ended.", EXIT_NOT_SIGNED_IN))),
		});

		const exit = await runLogout(input);

		expect(exit).toBe(0);
		expect(keychain.values.has("prod")).toBe(false);
	});

	it("keeps the stored login when the server call fails, so the sign-in is not lost while still live", async () => {
		const connection = fakeConnection({ failure: new Error("boom") });
		const { keychain, errors, input } = harness({ token: "stored-token", connect: connection.connect });

		const exit = await runLogout(input);

		expect(exit).not.toBe(0);
		expect(keychain.values.get("prod")).toBe("stored-token");
		expect(errors).toContain("This machine is still signed in.");
	});

	it("keeps the stored login when J-OS cannot be reached", async () => {
		const { keychain, errors, input } = harness({
			token: "stored-token",
			connect: () => Promise.resolve(err(new CliError("Could not reach J-OS.", 5))),
		});

		const exit = await runLogout(input);

		expect(exit).toBe(5);
		expect(keychain.values.get("prod")).toBe("stored-token");
		expect(errors[0]).toBe("Could not reach J-OS.");
	});
	it.each([
		["the session is already gone", "CliSessionNotFound"],
		["the sign-in has ended", "NotAuthenticated"],
	])("clears the stored login and approvals, and says the session had already ended, when %s", async (_, code) => {
		const connection = fakeConnection({ failure: new ConvexError({ code, message: "refused" }) });
		const { keychain, printed, errors, input } = harness({ token: "stored-token", connect: connection.connect });
		const productionApproval = storeApproval("prod");

		const exit = await runLogout(input);

		expect(exit).toBe(0);
		expect(keychain.values.has("prod")).toBe(false);
		expect(existsSync(productionApproval)).toBe(false);
		expect(printed[0]).toBe("Signed out of prod. This machine stanlrt-prod: J-OS had already ended this session, and the stored login is gone.");
		expect(errors).toEqual([]);
	});

	it("keeps the stored login when the server refuses for another reason", async () => {
		const connection = fakeConnection({ failure: new ConvexError({ code: "TierRefused", message: "no" }) });
		const { keychain, errors, input } = harness({ token: "stored-token", connect: connection.connect });

		const exit = await runLogout(input);

		expect(exit).not.toBe(0);
		expect(keychain.values.get("prod")).toBe("stored-token");
		expect(errors).toContain("This machine is still signed in.");
	});

	it("names the deployment in its next line when it is not the default", async () => {
		const connection = fakeConnection();
		const { printed, input } = harness({ token: "stored-token", connect: connection.connect });

		await runLogout({ ...input, target: "staging", carried: { deployment: "staging" as const, bare: "prod" as const } });

		expect(printed).toContain("next: jfloor login --deployment staging");
	});
});
