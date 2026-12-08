import { ConvexError } from "convex/values";
import type { Result } from "neverthrow";

import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { DatabaseReader } from "../_generated/server";

import { type AppError, messageFor } from "./errors/index.ts";

// The handler edge: the one place a Result turns into a throw, because only a
// throw rolls a Convex mutation back. Lint bans throw everywhere else, so the
// throws below carry an inline disable with their reason.

/** What a refusal carries to the client, as `ConvexError.data`. */
export type ConvexErrorData = { code: AppError["type"]; message: string };

/** Handler edge: the value of an Ok, or a ConvexError the client can show. */
export function unwrap<Value>(result: Result<Value, AppError>): Value {
	if (result.isErr()) refuse(result.error);
	return result.value;
}

/** Handler edge, for a refusal decided on the spot: a ConvexError carrying
 *  the error's code and its mapped message. */
export function refuse(error: AppError): never {
	// tsgolint-disable-next-line no-throw -- a thrown ConvexError is the only way a Convex mutation rolls back
	throw new ConvexError<ConvexErrorData>({
		code: error.type,
		message: messageFor(error),
	});
}

/** Handler edge only, for a failure that must reach the caller as it is: a
 *  ConvexError a mutation raised, or a failed run with its cause attached.
 *  Inside a handler, return `err(...)` instead. */
export function rethrow(cause: unknown): never {
	// tsgolint-disable-next-line no-throw -- the Convex handler edge: only a throw fails the function or keeps a ConvexError's code
	throw cause;
}

/** Handler edge: the document `id` names, or a refusal with `notFound`
 *  when it is gone. */
export async function getOrRefuse<Table extends TableNames>(
	database: DatabaseReader,
	id: Id<Table>,
	notFound: AppError
): Promise<Doc<Table>> {
	const document = await database.get(id);
	if (document === null) refuse(notFound);
	return document;
}

/** {@link refuse} for a refusal whose fields (the table that ran over
 *  budget, the violated rules, the refused transition) are for the operator,
 *  not the client: they go to the Convex logs under `label`, the client gets
 *  the area's generic message. */
export function refuseLogged(error: AppError, label: string): never {
	const { type, ...detail } = error;
	if (Object.keys(detail).length > 0)
		// oxlint-disable-next-line eslint/no-console -- the operator reads a refusal's detail in the Convex logs
		console.warn(`${label} refused (${type}): ${JSON.stringify(detail)}`);
	return refuse(error);
}

/** {@link unwrap}, logging the refusal's fields as {@link refuseLogged} does. */
export function unwrapLogged<Value>(
	result: Result<Value, AppError>,
	label: string
): Value {
	if (result.isErr()) refuseLogged(result.error, label);
	return result.value;
}
