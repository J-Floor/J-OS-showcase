// Linted with the shared config by mustUseResult.test.js: a test file may
// try, throw, reject and unsafely unwrap.
import { ok, type Result } from "neverthrow";

export function parse(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		throw new Error("Not JSON");
	}
}

export function unsafe(result: Result<number, string>): number {
	return result._unsafeUnwrap() + ok(1)._unsafeUnwrapErr();
}

export function reject(): Promise<never> {
	return Promise.reject(new Error("Not JSON"));
}
