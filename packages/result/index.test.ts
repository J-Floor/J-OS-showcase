import { describe, expect, it } from "bun:test";

import { err, ok } from "neverthrow";

import {
	guarded,
	ignore,
	invariant,
	normalizeText,
	parseJson,
	requiredText,
	toError,
} from "./index.ts";

describe("invariant", () => {
	it("throws a plain Error with the message when the condition is falsy", () => {
		expect(() => {
			invariant(null, "Person not found");
		}).toThrow(new Error("Person not found"));
	});

	it("passes when the condition is truthy", () => {
		expect(() => {
			invariant({}, "unused");
		}).not.toThrow();
	});
});

function caught(cause: unknown): string {
	return `caught ${(cause as Error).message}`;
}

describe("guarded", () => {
	it("passes an Ok and an Err through", async () => {
		expect(await guarded(() => Promise.resolve(ok(1)), String)).toEqual(
			ok(1)
		);
		expect(await guarded(() => Promise.resolve(err("no")), String)).toEqual(
			err("no")
		);
	});

	it("maps a rejection and a synchronous throw to toError", async () => {
		expect(
			await guarded(() => Promise.reject(new Error("a")), caught)
		).toEqual(err("caught a"));
		expect(
			await guarded(() => {
				throw new Error("b");
			}, caught)
		).toEqual(err("caught b"));
	});
});

describe("toError", () => {
	it("keeps an Error and wraps anything else", () => {
		const error = new Error("boom");
		expect(toError(error)).toBe(error);
		expect(toError("plain")).toEqual(new Error("plain"));
	});
});

describe("parseJson", () => {
	it("parses JSON and refuses anything else", () => {
		expect(parseJson('{"a":1}')).toEqual(ok({ a: 1 }));
		expect(parseJson("{")).toEqual(err("InvalidJson"));
	});
});

describe("ignore", () => {
	it("drops an Ok and an Err without throwing", () => {
		expect(() => {
			ignore(ok(1));
			ignore(err("no"));
		}).not.toThrow();
	});
});

describe("normalizeText", () => {
	it("trims, clears a blank or null, and leaves undefined", () => {
		expect(normalizeText("  a ")).toBe("a");
		expect(normalizeText("   ")).toBeNull();
		expect(normalizeText(null)).toBeNull();
		expect(normalizeText(undefined)).toBeUndefined();
	});
});

describe("requiredText", () => {
	it("trims a filled text and refuses a blank one", () => {
		expect(requiredText(" a ", "E")._unsafeUnwrap()).toBe("a");
		expect(requiredText("  ", "E")._unsafeUnwrapErr()).toBe("E");
	});
});
