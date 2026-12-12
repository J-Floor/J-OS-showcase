import { expect } from "vitest";

import type { ConvexErrorData } from "../convex/lib/result.ts";

type Code = ConvexErrorData["code"];

declare module "vitest" {
	// Parameters must match vitest's own `Matchers` declaration exactly, or tsc reports TS2428.
	// oxlint-disable-next-line typescript/consistent-type-definitions -- an interface is the only form that merges into vitest's Matchers
	interface Matchers<
		/* oxlint-disable eslint/id-length -- vitest's Matchers names its parameters R and T, and a merging declaration must match */
		R extends void | Promise<void> = void | Promise<void>,
		T = unknown,
		/* oxlint-enable eslint/id-length */
	> {
		/** The promise rejects with a refusal (`refuse(...)`) of this code. */
		toBeRefusedAs(code: Code): Promise<void>;
	}
}

function refusalCodeOf(error: unknown): string | undefined {
	if (typeof error !== "object" || error === null || !("data" in error))
		return undefined;
	const { data } = error;
	if (typeof data !== "object" || data === null || !("code" in data))
		return undefined;
	return typeof data.code === "string" ? data.code : undefined;
}

expect.extend({
	async toBeRefusedAs(received: Promise<unknown>, code: Code) {
		try {
			await received;
		} catch (error) {
			const actual = refusalCodeOf(error);
			return {
				pass: actual === code,
				message: () =>
					actual === undefined
						? `expected it to be refused as ${code}, but it threw ${String(error)}`
						: `expected it to be refused as ${code}, but it was refused as ${actual}`,
			};
		}
		return {
			pass: false,
			message: () =>
				`expected it to be refused as ${code}, but it resolved`,
		};
	},
});
