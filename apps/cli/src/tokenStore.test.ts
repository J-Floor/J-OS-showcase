import {
	chmodSync,
	existsSync,
	lstatSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { beforeEach, describe, expect, it } from "vitest";

import { brokenKeychain, memoryKeychain } from "./testSupport.ts";
import { clear, load, save, type TokenStoreDeps } from "./tokenStore.ts";

let configDirectory: string;

beforeEach(() => {
	configDirectory = mkdtempSync(join(tmpdir(), "jfloor-token-"));
});

function deps(
	keychain: TokenStoreDeps["keychain"],
	extra: Partial<TokenStoreDeps> = {}
): TokenStoreDeps {
	return { keychain, configDir: configDirectory, ...extra };
}

describe("tokenStore", () => {
	it("saves to the keychain under the deployment account and reports keychain", async () => {
		const keychain = memoryKeychain();
		const result = await save("dev", "session-1", deps(keychain));
		expect(result._unsafeUnwrap()).toBe("keychain");
		expect(keychain.values.get("dev")).toBe("session-1");
		expect(await load("dev", deps(keychain))).toBe("session-1");
		expect(existsSync(join(configDirectory, "dev.json"))).toBe(false);
	});

	it("falls back to a 0600 file and reports file when the keychain fails", async () => {
		const result = await save("prod", "session-2", deps(brokenKeychain()));
		expect(result._unsafeUnwrap()).toBe("file");
		const path = join(configDirectory, "prod.json");
		expect(statSync(path).mode & 0o777).toBe(0o600);
		expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
			token: "session-2",
		});
		expect(await load("prod", deps(brokenKeychain()))).toBe("session-2");
	});

	it("reports the short keychain reason and the file path on fallback", async () => {
		const calls: [string, string][] = [];
		await save(
			"prod",
			"session-2",
			deps(brokenKeychain(), {
				onFallback: (reason, path) => calls.push([reason, path]),
			})
		);
		expect(calls).toEqual([
			["no keychain service", join(configDirectory, "prod.json")],
		]);
	});

	it("does not report a fallback when the keychain works", async () => {
		let wasReported = false;
		await save(
			"dev",
			"session-1",
			deps(memoryKeychain(), {
				onFallback: () => {
					wasReported = true;
				},
			})
		);
		expect(wasReported).toBe(false);
	});

	it("leaves no temp file behind after a fallback write", async () => {
		await save("prod", "session-2", deps(brokenKeychain()));
		expect(readdirSync(configDirectory)).toEqual(["prod.json"]);
	});

	it("sets the config dir to 0700 even when it already exists", async () => {
		chmodSync(configDirectory, 0o755);
		await save("dev", "session-4", deps(brokenKeychain()));
		expect(statSync(configDirectory).mode & 0o777).toBe(0o700);
	});

	it("replaces a symlink at the target instead of writing through it", async () => {
		const elsewhere = mkdtempSync(join(tmpdir(), "jfloor-outside-"));
		const victim = join(elsewhere, "victim.txt");
		writeFileSync(victim, "untouched");
		symlinkSync(victim, join(configDirectory, "prod.json"));
		const result = await save("prod", "session-5", deps(brokenKeychain()));
		expect(result._unsafeUnwrap()).toBe("file");
		expect(readFileSync(victim, "utf8")).toBe("untouched");
		expect(lstatSync(join(configDirectory, "prod.json")).isSymbolicLink()).toBe(
			false
		);
		expect(await load("prod", deps(brokenKeychain()))).toBe("session-5");
	});

	it("drops a stale keychain copy when it falls back to the file", async () => {
		const keychain = memoryKeychain();
		keychain.values.set("prod", "old");
		let writes = 0;
		const flaky = {
			...keychain,
			write: () => {
				writes += 1;
				return Promise.reject(new Error("locked"));
			},
		};
		await save("prod", "new", deps(flaky));
		expect(writes).toBe(1);
		expect(keychain.values.has("prod")).toBe(false);
		expect(await load("prod", deps(keychain))).toBe("new");
	});

	it("returns null when nothing is stored", async () => {
		expect(await load("dev", deps(memoryKeychain()))).toBeNull();
	});

	it("clear removes the keychain entry and the file", async () => {
		const keychain = memoryKeychain();
		await save("dev", "session-3", deps(keychain));
		await clear("dev", deps(keychain));
		expect(await load("dev", deps(keychain))).toBeNull();
	});
});
