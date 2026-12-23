import { internalQuery } from "./_generated/server";
import type { NamedPerson } from "./lib/privateNames.ts";

/** The name and email of everyone the app knows, applicants and former
 *  members too, for `GET /mirror/names` to hash. */
export const everyone = internalQuery({
	args: {},
	handler: async (context): Promise<NamedPerson[]> => {
		const people = await context.db.query("people").collect();
		return people.map(({ email, firstName, lastName }) => ({
			email,
			firstName,
			lastName,
		}));
	},
});
