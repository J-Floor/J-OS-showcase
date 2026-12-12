import type { convexTest } from "convex-test";

import type { Doc, Id } from "../convex/_generated/dataModel";
import { normalizeEmail } from "../convex/lib/emailAddress.ts";
import type { Tier } from "../convex/lib/lifecycleTypes.ts";

type Backend = ReturnType<typeof convexTest>;
type Fields = Partial<Omit<Doc<"people">, "_id" | "_creationTime" | "tier">>;

let seeded = 0;

/** Someone in a tier, as a signed-in caller:
 *  `const board = await someoneIn("board").signsInTo(backend)`, then
 *  `board.mutation(...)` and `board.id`. */
export function someoneIn(tier: Tier, fields: Fields = {}) {
	return {
		async signsInTo(backend: Backend) {
			seeded += 1;
			const email = normalizeEmail(
				fields.email ?? `${tier}-${seeded}@example.com`
			);
			const id: Id<"people"> = await backend.run((context) =>
				context.db.insert("people", {
					firstName: "Test",
					lastName: "Person",
					stage: "active",
					stageSince: Date.now(),
					...fields,
					email,
					tier,
				})
			);
			return { ...backend.withIdentity({ email }), id };
		},
	};
}

/** The accessor `signsInTo` resolves to: a signed-in caller plus the person's id. */
export type SignedIn = Awaited<
	ReturnType<ReturnType<typeof someoneIn>["signsInTo"]>
>;
