import { readFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { err, ok, Result, ResultAsync } from "neverthrow";

import { CliError, describe } from "./cliError.ts";
import type { Deployment } from "./config.ts";
import { EXIT_FAILED } from "./exitCodes.ts";
import { configDirectory } from "./paths.ts";
import { ensurePrivateDirectory, writePrivateFile } from "./privateFile.ts";

const KEYCHAIN_SERVICE = "jfloor";
const MAX_REASON_LENGTH = 80;

type StoreKind = "keychain" | "file";

export type Keychain = {
	read(account: string): Promise<string | null>;
	write(account: string, secret: string): Promise<void>;
	erase(account: string): Promise<void>;
};

export type TokenStoreDeps = {
	keychain: Keychain;
	configDir: string;
	// Called once the token is safely in the file fallback, with why the keychain was skipped.
	onFallback?: (reason: string, path: string) => void;
};

// The native module loads lazily so a platform without a keychain binary
// rejects inside the ResultAsync calls below and the file fallback still works.
const osKeychain: Keychain = {
	async read(account) {
		const { Entry } = await import("@napi-rs/keyring");
		return new Entry(KEYCHAIN_SERVICE, account).getPassword();
	},
	async write(account, secret) {
		const { Entry } = await import("@napi-rs/keyring");
		new Entry(KEYCHAIN_SERVICE, account).setPassword(secret);
	},
	async erase(account) {
		const { Entry } = await import("@napi-rs/keyring");
		new Entry(KEYCHAIN_SERVICE, account).deletePassword();
	},
};

export function defaultTokenDeps(): TokenStoreDeps {
	return {
		keychain: osKeychain,
		configDir: configDirectory(homedir()),
	};
}

function tokenPath(deps: TokenStoreDeps, target: Deployment): string {
	return join(deps.configDir, `${target}.json`);
}

function tokenFrom(text: string): string | null {
	const parsed: unknown = JSON.parse(text);
	if (typeof parsed !== "object" || parsed === null) return null;
	const { token } = parsed as { token?: unknown };
	return typeof token === "string" ? token : null;
}

function readTokenFile(path: string): string | null {
	const text = Result.fromThrowable(() => readFileSync(path, "utf8"))();
	if (text.isErr()) return null;
	return Result.fromThrowable(() => tokenFrom(text.value))().unwrapOr(null);
}

function removeTokenFile(path: string): void {
	// Nothing to remove, or it cannot be removed; the keychain copy is authoritative.
	Result.fromThrowable(() => {
		rmSync(path, { force: true });
	})().unwrapOr(null);
}

async function eraseKeychain(
	deps: TokenStoreDeps,
	target: Deployment
): Promise<void> {
	// Nothing stored in the keychain to erase.
	await ResultAsync.fromPromise(
		deps.keychain.erase(target),
		() => null
	).unwrapOr(null);
}

function shortReason(cause: unknown): string {
	const line = describe(cause).split("\n")[0] ?? "";
	return line.length > MAX_REASON_LENGTH
		? `${line.slice(0, MAX_REASON_LENGTH - 1)}…`
		: line;
}

export async function load(
	target: Deployment,
	deps: TokenStoreDeps = defaultTokenDeps()
): Promise<string | null> {
	// No usable keychain: the file below is the fallback.
	const secret = await ResultAsync.fromPromise(
		deps.keychain.read(target),
		(cause) => cause
	).unwrapOr(null);
	if (secret !== null) return secret;
	return readTokenFile(tokenPath(deps, target));
}

export async function save(
	target: Deployment,
	token: string,
	deps: TokenStoreDeps = defaultTokenDeps()
): Promise<Result<StoreKind, CliError>> {
	const written = await ResultAsync.fromPromise(
		deps.keychain.write(target, token),
		(cause) => shortReason(cause)
	);
	if (written.isOk()) {
		removeTokenFile(tokenPath(deps, target));
		return ok("keychain");
	}
	const reason = written.error;
	// The keychain refused: drop any keychain copy so load cannot return a stale token.
	await eraseKeychain(deps, target);
	const path = tokenPath(deps, target);
	const stored = ensurePrivateDirectory(deps.configDir).andThen(() =>
		writePrivateFile(path, `${JSON.stringify({ token })}\n`)
	);
	if (stored.isErr()) {
		return err(
			new CliError(
				`Could not save the login token: ${describe(stored.error)}`,
				EXIT_FAILED
			)
		);
	}
	deps.onFallback?.(reason, path);
	return ok("file");
}

export async function clear(
	target: Deployment,
	deps: TokenStoreDeps = defaultTokenDeps()
): Promise<void> {
	await eraseKeychain(deps, target);
	removeTokenFile(tokenPath(deps, target));
}
