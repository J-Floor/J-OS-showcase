// Linted with the shared config by mustUseResult.test.js: each try and throw
// is reported.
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
