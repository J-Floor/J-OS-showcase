/* oxlint-disable eslint/max-lines -- cohesive module kept whole: splitting it would only move code, not clarify it */
import { invariant } from "@j-os/result";
import { asyncMap } from "convex-helpers";
import { getManyFrom } from "convex-helpers/server/relationships";
import type { WithoutSystemFields } from "convex/server";
import { v } from "convex/values";
import { err, ok, type Result } from "neverthrow";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalQuery } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { emailChanged } from "./emails/generated/emailChanged.ts";
import { emailUrls } from "./emails/urls.ts";
import { logActivity } from "./lib/activity/log.ts";
import {
	authRecordsFor,
	renameLogin,
	signOutEverywhere,
} from "./lib/authRecords.ts";
import { checkBoardEvent, checkHostTarget } from "./lib/boardEvents.ts";
import { personForCurrentUser } from "./lib/currentPerson.ts";
import {
	canHost,
	entitled,
	isActiveBoardLevel,
	personStatus,
	type PersonStatus,
} from "./lib/derive.ts";
import type { DocPatch } from "./lib/docPatch.ts";
import { sendEmail } from "./lib/email.ts";
import {
	normalizeEmail,
	peopleByEmail,
	personByEmail,
	validEmail,
} from "./lib/emailAddress.ts";
import {
	addressesHeldBy,
	addressesOf,
	legacyAddressRows,
	ownedBy,
} from "./lib/erasure.ts";
import type { InputError } from "./lib/errors/input.ts";
import type { PeopleError } from "./lib/errors/people.ts";
import { can, gatedInHandler, internalMutation } from "./lib/functions.ts";
import { displayName, nameOf } from "./lib/names.ts";
import { BOARD_STEPS } from "./lib/onboardingSteps.ts";
import {
	checkPersonReference,
	documentsNaming,
	type Naming,
	pathsNaming,
	readBudget,
	takeCharged,
} from "./lib/peopleRefs.ts";
import { personStateOf, setPersonLastPath } from "./lib/personState.ts";
import { boardLevelView, selfView } from "./lib/personViews.ts";
import { readOnce, type Readers } from "./lib/readOnce.ts";
import { refuse, unwrap, unwrapLogged } from "./lib/result.ts";
import { BOARD_LEVEL, isAccessTier, ROLE_TIERS } from "./lib/roles.ts";
import { type RowDecisions, rowDecisions } from "./lib/rosterDecisions.ts";
import { isModulePath } from "./lib/routes.ts";
import { parseSafeLinks } from "./lib/safeUrl.ts";
import { headline } from "./lib/statusLabel.ts";
import {
	PHONE_MAX,
	REFERRAL_MAX,
	TEXT_MAX,
	VENTURE_NAME_MAX,
	checkLength,
	clearable,
	normalizeText,
	requiredText,
} from "./lib/validate.ts";
import {
	applyEvent,
	currentActorId,
	logFieldEdit,
	roleTier,
} from "./lifecycle.ts";
import { fundingStage, productStage, vertical } from "./schema.ts";

/** The document's own fields, without Convex's `_id` and `_creationTime`. */
export function withoutSystemFields(
	doc: Doc<"people">
): WithoutSystemFields<Doc<"people">> {
	return Object.fromEntries(
		Object.entries(doc).filter(
			([key]) => key !== "_id" && key !== "_creationTime"
		)
	) as WithoutSystemFields<Doc<"people">>;
}

// Internal: lets a scheduled approval action read the committed person row to
// choose the member/guest email variant (and the guest window).
export const getPersonByEmail = internalQuery({
	args: { email: v.string() },
	handler: async (context, { email }) => personByEmail(context, email),
});

/** One person's own records in full, where else they are named, and a
 *  download URL for each signed agreement PDF. */
async function exportDocuments(
	context: QueryCtx,
	person: Doc<"people">,
	documents: Naming[]
) {
	const records: Record<string, unknown[]> = {};
	const references: { table: string; id: string; field: string }[] = [];
	const agreementPdfs: { signatureId: string; url: string | null }[] = [];
	for (const { table, doc } of documents) {
		if (doc._id === person._id) continue;
		if (!ownedBy(table, doc, person._id)) {
			for (const field of pathsNaming(doc, person._id))
				references.push({ table, id: doc._id, field });
			continue;
		}
		const tableRecords = records[table] ?? [];
		tableRecords.push(doc);
		records[table] = tableRecords;
		const { fileId } = doc as unknown as Partial<Doc<"signatures">>;
		if (table === "signatures" && fileId)
			agreementPdfs.push({
				signatureId: doc._id,
				url: await context.storage.getUrl(fileId),
			});
	}
	return { person, records, references, agreementPdfs };
}

/**
 * Everything held about one person, for an access request (nDSG art. 25).
 * For each person row on the address: the row, their own records in full
 * (`personId` is theirs), a download URL for each signed agreement PDF, and
 * for every other document that names them (found from the schema,
 * `lib/peopleRefs#documentsNaming`) only where it does — `{ table, id,
 * field }` — never that document, which is someone else's data. Then every
 * address they have used that no one else holds now, the door-log rows
 * stored under those addresses before `personId` was, and the sign-in records
 * under each, session and account secrets left out. Internal, so only an
 * operator holding the deploy key can run it.
 * Run: bunx convex run people:exportPerson '{"email":"x@example.org"}' --prod
 */
export const exportPerson = internalQuery({
	args: { email: v.string() },
	handler: async (context, { email }) => {
		const budget = readBudget();
		const rows = unwrapLogged(
			await takeCharged(peopleByEmail(context, email), budget, "people"),
			"Export"
		);
		const used = new Set<string>();
		const people = [];
		for (const person of rows) {
			const namings = unwrapLogged(
				await documentsNaming(context, person._id, budget),
				"Export"
			);
			for (const address of addressesOf(person, namings))
				used.add(address);
			people.push(await exportDocuments(context, person, namings));
		}
		const addresses = unwrapLogged(
			await addressesHeldBy(
				context,
				[...used],
				new Set(rows.map((row) => row._id)),
				budget
			),
			"Export"
		);
		const legacyDoorLog = unwrapLogged(
			await legacyAddressRows(context, addresses, budget),
			"Export"
		);
		const auth = [];
		for (const address of addresses)
			auth.push({ address, ...(await authRecordsFor(context, address)) });
		return {
			people,
			addresses,
			legacyDoorLog,
			auth,
		};
	},
});

export const getCurrentRole = gatedInHandler
	.viaCli({
		command: "people.current-role",
		entity: "person",
		done: "shown",
		action: "show",
		target: "none",
		describe: "Return the caller's current role (tier) in J floor.",
		whenToUse:
			"Use before a command when the caller needs to know their own role (tier) in J floor and what it lets them do. It reports only the caller; for another person's tier, use people list-members.",
	})
	.asQuery({
		args: {},
		handler: async (context) => {
			const person = await personForCurrentUser(context);
			// Prospects, former people and visitors are not access tiers, and an
			// expired or not-yet-started window reads as no access — matching
			// requireCaller(...).toBeAmong. (Visitors are registration-only: no sign-in, no web app.)
			return person &&
				isAccessTier(person.tier) &&
				entitled(person, Date.now())
				? person.tier
				: "none";
		},
	});

export const getCurrentPerson = can("view")
	.the("App")
	.viaCli({
		command: "people.me",
		entity: "person",
		done: "shown",
		action: "show",
		target: "none",
		describe: "Return the signed-in caller's own person record.",
		whenToUse:
			"Use when the caller asks who they are in J floor, or needs their own id, tier or stage before running another command.",
	})
	.asQuery({
		args: {},
		handler: (context) => selfView(context.viewer),
	});

/**
 * Add someone straight into a role from the CLI, for people who skip the
 * application: staff, a new board member, a member the board already knows.
 *
 *   bunx convex run people:addDirect '{"email":"…","firstName":"…","lastName":"…","tier":"staff"}'
 *
 * Always one machine move, so the add is audited and lands in a legal state:
 * staff, board and admin go to `.active`; member and core go to `.onboarding`
 * until they sign. An existing email is moved, not duplicated, and its names
 * are kept: `firstName` and `lastName` are ignored for an existing person. A
 * visitor has no role move, so adding one is refused. No `guest`: a guest needs
 * a window and a host, which is the console's `APPROVE_GUEST`.
 */
export const addDirect = internalMutation({
	args: {
		email: v.string(),
		firstName: v.string(),
		lastName: v.string(),
		tier: roleTier,
	},
	handler: async (
		context,
		{ email, firstName: rawFirst, lastName: rawLast, tier }
	) => {
		const firstName = unwrap(
			requiredText<InputError>(rawFirst, { type: "FirstNameRequired" })
		);
		const lastName = unwrap(
			requiredText<InputError>(rawLast, { type: "LastNameRequired" })
		);
		const normalized = normalizeEmail(email);
		if (!validEmail(normalized)) refuse({ type: "InvalidEmail" });
		const existing = await personByEmail(context, normalized);
		const personId =
			existing?._id ??
			(await context.db.insert("people", {
				email: normalized,
				firstName,
				lastName,
				tier: "prospect",
				stage: "unverified",
				stageSince: Date.now(),
				provenance: "manual",
				door: { override: "none" },
			}));
		unwrapLogged(
			await applyEvent(context, personId, { type: "SET_ROLE", tier }),
			"Add person"
		);
		return personId;
	},
});

// Remember the last route the current user viewed, so `/` can redirect back to
// it across devices. Needs an entitled access-tier person, and ignores
// anything that isn't a real module path so only a navigable route is stored.
// Written to `personState`, never `people`: a `people` write re-runs every
// roster subscription.
export const setLastPath = can("view")
	.the("App")
	.asMutation({
		args: { path: v.string() },
		handler: async (context, { path }) => {
			if (!isModulePath(path)) return;
			const person = context.viewer;
			await setPersonLastPath(context, person._id, path);
		},
	});

/** The caller's last-viewed module route, or null. Read by `/` only. */
export const getLastPath = gatedInHandler.asQuery({
	args: {},
	handler: async (context) => {
		const person = await personForCurrentUser(context);
		if (!person) return null;
		const state = await personStateOf(context, person._id);
		return state?.lastPath ?? null;
	},
});

/** Free text as stored: trimmed, blank clears (null), and refused past its
 *  cap. Not given stays undefined. */
function storedText(
	raw: string | null | undefined,
	max: number
): string | null | undefined {
	const text = normalizeText(raw);
	unwrap(checkLength(text ?? undefined, max));
	return text;
}

/** A required name as stored: trimmed, and refused when blank. Not given
 *  stays undefined. */
function storedName(
	raw: string | undefined,
	refusal: InputError
): string | undefined {
	return raw === undefined ? undefined : unwrap(requiredText(raw, refusal));
}

/** The top-level fields a profile edit writes, as stored. A blank phone is
 *  undefined, which removes it; a key not given stays out. */
function topFieldEdits(fields: {
	firstName?: string | undefined;
	lastName?: string | undefined;
	phone?: string | null | undefined;
	vertical?: Doc<"people">["vertical"];
}): DocPatch<Doc<"people">> {
	const firstName = storedName(fields.firstName, {
		type: "FirstNameRequired",
	});
	const lastName = storedName(fields.lastName, {
		type: "LastNameRequired",
	});
	return {
		...(firstName !== undefined && { firstName }),
		...(lastName !== undefined && { lastName }),
		...(fields.phone !== undefined && {
			phone: fields.phone ?? undefined,
		}),
		...(fields.vertical !== undefined && { vertical: fields.vertical }),
	};
}

/** Log every changed top-level field to the timeline, then write them. */
async function applyFieldEdits(
	context: MutationCtx,
	person: Doc<"people">,
	edits: DocPatch<Doc<"people">>,
	actorId: Id<"people"> | undefined
): Promise<void> {
	for (const [field, after] of Object.entries(edits)) {
		const before = (person as Record<string, unknown>)[field];
		await logFieldEdit(context, {
			personId: person._id,
			field,
			before,
			after,
			actorId,
		});
	}
	if (Object.keys(edits).length > 0)
		await context.db.patch(person._id, edits);
}

/** Log every venture field that was passed, and return what to merge into the
 *  person's venture. */
async function logVentureEdits(
	context: MutationCtx,
	person: Doc<"people">,
	edits: Record<string, unknown>,
	actorId: Id<"people"> | undefined
): Promise<Record<string, unknown>> {
	// A plain, explicitly-typed copy of the "before" values: indexing THIS
	// with a computed key needs no assertion under either tsconfig, unlike
	// indexing `person.venture` directly (its schema-derived object type has
	// no index signature).
	const ventureBefore: Record<string, unknown> = {
		...(person.venture ?? {}),
	};
	const venturePatch: Record<string, unknown> = {};
	for (const [key, after] of Object.entries(edits)) {
		// undefined: not given, leave it. null: clear it.
		if (after === undefined) continue;
		const before = ventureBefore[key];
		// Clearing a field that was never set changes nothing: no log, no write.
		if (after === null && before === undefined) continue;
		await logFieldEdit(context, {
			personId: person._id,
			field: `venture.${key}`,
			before,
			after,
			actorId,
		});
		venturePatch[key] = after;
	}
	return venturePatch;
}

/** Merge a venture patch into the person's venture, when there is one. A null
 *  value deletes its key, so the stored venture has no null fields. */
async function patchVenture(
	context: MutationCtx,
	person: Doc<"people">,
	venturePatch: Record<string, unknown>
): Promise<void> {
	if (Object.keys(venturePatch).length === 0) return;
	const merged: Record<string, unknown> = {
		...(person.venture ?? {}),
		...venturePatch,
	};
	const kept = Object.entries(merged).filter(([, value]) => value !== null);
	await context.db.patch(person._id, { venture: Object.fromEntries(kept) });
}

/**
 * Resolve a requested email change: return the new address to apply, or
 * undefined when there is nothing to change.
 *
 * Email is unique among people because sign-in mails a link to it. A
 * duplicate would send two people's links to one inbox, and a typo locks the
 * person out: their next sign-in goes nowhere. An email that only differs
 * from the stored one by case or spacing is unchanged and left alone, so a
 * legacy malformed one still saves and a case-only duplicate is left for
 * `migrateEmailCase` to report.
 */
async function resolveEmailChange(
	context: MutationCtx,
	person: Doc<"people">,
	requested: string | undefined
): Promise<Result<string | undefined, PeopleError>> {
	if (requested === undefined) return ok(undefined);
	const newEmail = normalizeEmail(requested);
	if (newEmail === normalizeEmail(person.email)) return ok(undefined);
	if (!validEmail(newEmail)) return err({ type: "InvalidEmail" });
	const clash = await personByEmail(context, newEmail);
	return clash ? err({ type: "EmailInUse" }) : ok(newEmail);
}

/**
 * The board's single field editor for a person, covering both the profile
 * fields and the venture/notes fields that used to live on `applications`.
 * Only the keys passed are written, and every one of them is logged to the
 * timeline with its before and after values.
 *
 * Workflow (tier, stage, access window, door) is NOT here: those are machine
 * events and their own mutations.
 *
 * `email` IS here, but guarded: it must be well formed and no other person may
 * hold it. An email edit applies at once and moves the person's login with it,
 * so they sign in with the new address from then on. It also signs them out on
 * every device. The old address is told.
 */
export const update = can("manage")
	.the("Members")
	.viaCli({
		command: "people.update",
		entity: "person",
		done: "updated",
		action: "update",
		target: "id",
		describe:
			"Edit a person's profile, venture and notes fields, logging each change; an email change also moves their sign-in.",
		whenToUse:
			"Use when a person's details change, by email, a form or a call: name, phone, venture or email address. An email change moves their sign-in and signs them out, so it needs board approval; other edits do not. Stage and access changes use people transition.",
		approval: ["access", "notify"],
		notified: "the person's old address",
		approvalWhenArgs: ["email"],
	})
	.asMutation({
		args: {
			id: v.id("people"),
			firstName: v.optional(v.string()),
			lastName: v.optional(v.string()),
			email: v.optional(v.string()),
			phone: clearable(v.string()),
			vertical: v.optional(v.array(vertical)),
			// venture.*
			ventureName: clearable(v.string()),
			description: clearable(v.string()),
			whyJoin: clearable(v.string()),
			pastBuilt: clearable(v.string()),
			referral: clearable(v.string()),
			teamSize: clearable(v.number()),
			productStage: clearable(productStage),
			fundingStage: clearable(fundingStage),
		},
		handler: async (context, args): Promise<void> => {
			const phone = storedText(args.phone, PHONE_MAX);
			const ventureName = storedText(args.ventureName, VENTURE_NAME_MAX);
			const description = storedText(args.description, TEXT_MAX);
			const whyJoin = storedText(args.whyJoin, TEXT_MAX);
			const pastBuilt = storedText(args.pastBuilt, TEXT_MAX);
			const referral = storedText(args.referral, REFERRAL_MAX);
			const {
				id,
				email,
				teamSize,
				productStage: nextProductStage,
				fundingStage: nextFundingStage,
			} = args;
			const top = topFieldEdits({
				firstName: args.firstName,
				lastName: args.lastName,
				phone,
				vertical: args.vertical,
			});
			const person = await context.db.get(id);
			invariant(person, "Person not found");
			const actorId = await currentActorId(context);
			const newEmail = unwrap(
				await resolveEmailChange(context, person, email)
			);

			await applyFieldEdits(context, person, top, actorId);
			const venturePatch = await logVentureEdits(
				context,
				person,
				{
					name: ventureName,
					description,
					whyJoin,
					pastBuilt,
					referral,
					teamSize,
					productStage: nextProductStage,
					fundingStage: nextFundingStage,
				},
				actorId
			);
			await patchVenture(context, person, venturePatch);

			if (newEmail === undefined) return;
			await logFieldEdit(context, {
				personId: person._id,
				field: "email",
				before: person.email,
				after: newEmail,
				actorId,
			});
			await context.db.patch(person._id, { email: newEmail });
			if (person.authUserId !== undefined) {
				await renameLogin(context, person.authUserId, newEmail);
				await signOutEverywhere(context, person.authUserId);
			}
			await context.scheduler.runAfter(
				0,
				internal.people.sendEmailChangedNotice,
				{ oldEmail: person.email, newEmail }
			);
		},
	});

/** Tells the old address that the sign-in address moved. */
export const sendEmailChangedNotice = internalAction({
	args: { oldEmail: v.string(), newEmail: v.string() },
	handler: async (context, { oldEmail, newEmail }) => {
		const { html, text } = emailChanged({
			newEmail,
			logoUrl: emailUrls().logoUrl,
		});
		await sendEmail(context, {
			to: oldEmail,
			subject: "Your J floor sign-in address was changed",
			html,
			text,
			priority: "critical",
			devLog: `[email-changed] ${oldEmail} -> ${newEmail}`,
		});
	},
});

/**
 * Self-serve profile edit for a signed-in non-board person. Unlike `update`
 * (board-only, takes an `id`), this resolves the caller's OWN row via
 * `personForCurrentUser` — there is NO `id` argument, so a member can only ever
 * edit themselves. Only the whitelisted fields below are writable; identity
 * (email/name), role/lifecycle (tier/stage) and the application answers
 * (whyJoin/pastBuilt/referral) are structurally absent from the args and are
 * carried through the venture merge untouched.
 *
 * `venture.links` is an array of objects; `logFieldEdit` is scalars-only, so it
 * is patched without a per-field audit row.
 *
 * The gate is `can("view").the("App")`, same as `getCurrentPerson`: only a
 * real, entitled access-tier person - NOT a prospect or former member, whom
 * `entitled` alone does not exclude (see getCurrentRole).
 */
export const updateOwnProfile = can("view")
	.the("App")
	.viaCli({
		command: "people.update-own-profile",
		entity: "person",
		done: "updated",
		action: "update",
		target: "none",
		describe:
			"Edit the caller's own profile fields; identity, tier and stage are not editable here.",
		whenToUse:
			"Use when the signed-in person asks to change their own profile, such as their phone, bio or links, by message or on a call. It edits only the caller's own row; to change someone else, use people update.",
		approval: [],
	})
	.asMutation({
		args: {
			phone: clearable(v.string()),
			vertical: v.optional(v.array(vertical)),
			// venture.*
			ventureName: clearable(v.string()),
			description: clearable(v.string()),
			teamSize: clearable(v.number()),
			productStage: clearable(productStage),
			fundingStage: clearable(fundingStage),
			links: v.optional(
				v.array(v.object({ label: v.string(), url: v.string() }))
			),
		},
		handler: async (context, args) => {
			const phone = storedText(args.phone, PHONE_MAX);
			const ventureName = storedText(args.ventureName, VENTURE_NAME_MAX);
			const description = storedText(args.description, TEXT_MAX);

			const {
				teamSize,
				productStage: nextProductStage,
				fundingStage: nextFundingStage,
				links,
			} = args;
			const top = topFieldEdits({ phone, vertical: args.vertical });
			const actorId = await currentActorId(context);

			await applyFieldEdits(context, context.viewer, top, actorId);

			const venturePatch = await logVentureEdits(
				context,
				context.viewer,
				{
					name: ventureName,
					description,
					teamSize,
					productStage: nextProductStage,
					fundingStage: nextFundingStage,
				},
				actorId
			);
			if (links !== undefined) {
				venturePatch.links = unwrap(parseSafeLinks(links));
			}

			await patchVenture(context, context.viewer, venturePatch);
			return null;
		},
	});

/**
 * Append an attributed board note. Notes are a thread now — one entry per remark,
 * each carrying who wrote it (the acting board member) and when — so this pushes
 * rather than overwrites, and there is no single string to clobber. Board-gated;
 * a blank note is dropped rather than stored.
 */
export const addNote = can("manage")
	.the("Members")
	.viaCli({
		command: "people.add-note",
		entity: "note",
		done: "added",
		action: "add note",
		target: "id",
		describe: "Append an attributed board note to a person's notes thread.",
		whenToUse:
			"Use when a board member has something to record about a person from a call, a meeting or a message, so it stays in their notes with who wrote it and when.",
		approval: [],
	})
	.asMutation({
		args: { id: v.id("people"), text: v.string() },
		handler: async (context, { id, text }) => {
			unwrap(checkLength(text, TEXT_MAX));
			const trimmed = text.trim();
			if (trimmed !== "") {
				const person = await context.db.get(id);
				invariant(person, "Person not found");
				const actorId = await currentActorId(context);
				const board = person.board ?? {};
				await context.db.patch(id, {
					board: {
						...board,
						noteLog: [
							...(board.noteLog ?? []),
							{
								...(actorId !== undefined && {
									authorId: actorId,
								}),
								text: trimmed,
								at: Date.now(),
							},
						],
					},
				});
				// The note text never goes in the log: only that one was added.
				await logActivity(context, {
					kind: "person.note_added",
					personId: id,
					actorId: context.viewer._id,
					details: { type: "none" },
				});
			}
			return null;
		},
	});

/**
 * Extend (or open) a guest's access window. Always dated: the machine's
 * EXTEND_WINDOW carries an instant, and an open-ended guest window is what made
 * "expired" unrepresentable in the first place.
 */
export const setGuestAccess = can("manage")
	.the("Guests")
	.viaCli({
		command: "guests.set-access",
		entity: "guest",
		done: "set",
		action: "change access",
		target: "id",
		describe:
			"Set the end date of a guest's access window, later or earlier.",
		whenToUse:
			"Use when the board gives a guest access until a date, decided in an email, a form or a call. The guest is told of the new window. To make a guest a member, use guests upgrade-to-member.",
		approval: ["access", "notify"],
		notified: "the guest and the board",
	})
	.asMutation({
		args: { id: v.id("people"), expiresAt: v.number() },
		handler: async (context, { id, expiresAt }) => {
			const event = { type: "EXTEND_WINDOW", until: expiresAt } as const;
			unwrap(await checkBoardEvent(context, event, Date.now()));
			unwrap(
				await applyEvent(
					context,
					id,
					event,
					await currentActorId(context)
				)
			);
			return null;
		},
	});

// Board-gated edit of a guest's "hosted by" reference: the board member or
// admin who vouches for the guest (`hostedById`), one `canHost` accepts.
// `hostedById: null` clears the value so a cell can be blanked in-table.
// Setting a host id also clears any legacy `hostedBy` name — the id is
// canonical.
export const setHost = can("manage")
	.the("Guests")
	.viaCli({
		command: "guests.set-host",
		entity: "guest",
		done: "set",
		action: "set host",
		target: "id",
		describe: "Set or clear the board member or admin who hosts a guest.",
		whenToUse:
			"Use when a board member or admin vouches for a guest, in a call, an email or a form, so the host is recorded on the guest. Clear the host to remove it.",
		approval: ["access"],
	})
	.asMutation({
		args: {
			id: v.id("people"),
			hostedById: clearable(v.id("people")),
		},
		handler: async (context, { id, hostedById }) => {
			const now = Date.now();
			const person = await context.db.get(id);
			invariant(person, "Person not found");
			if (hostedById !== undefined && hostedById !== null) {
				unwrap(checkHostTarget(person));
				unwrap(
					await checkPersonReference<PeopleError>(
						context,
						hostedById,
						{ now, isEligible: canHost },
						{
							type: "HostNotEligible",
						}
					)
				);
			}

			const patch: DocPatch<Doc<"people">> = {};
			if (hostedById !== undefined) {
				patch.hostedById = hostedById ?? undefined;
				// Setting a host id clears the legacy display-name fallback: the id
				// is canonical.
				patch.hostedBy = undefined;
				// One row per change, with no host id: the log never says who hosts.
				if (
					person.hostedById !== patch.hostedById ||
					person.hostedBy !== undefined
				)
					await logActivity(context, {
						kind: "person.host_set",
						personId: id,
						actorId: context.viewer._id,
						details: { type: "none" },
					});
			}
			await context.db.patch(id, patch);
			return null;
		},
	});

/**
 * The signature `getAgreementUrl` would serve for this person: the most recent
 * one. The roster no longer reads signatures (it uses `signedVariants`), so
 * "the button is enabled" and "the click resolves to a document" agree because
 * `insertSignature` rejects rows with neither a `fileId` nor a `sourceUrl`, and
 * this picks the latest signature.
 */
function latestSignature<
	Signature extends {
		signedAt: number;
		fileId?: unknown;
		sourceUrl?: string;
	},
>(signatures: Signature[]): Signature | undefined {
	const latest = signatures.reduce<Signature | undefined>(
		(accumulator, signature) =>
			accumulator === undefined ||
			signature.signedAt > accumulator.signedAt
				? signature
				: accumulator,
		undefined
	);
	if (latest === undefined) return undefined;
	return latest.fileId === undefined && latest.sourceUrl === undefined
		? undefined
		: latest;
}

/** A roster row: the person, their status readout, whether the "view
 *  agreement" button should be live, and what the backend decided for the
 *  row: the actions open to the board (with reasons), the status group, and
 *  the names behind the ids it holds. */
export type PersonRow = Doc<"people"> &
	RowDecisions & {
		status: PersonStatus;
		/** The headline of `status`, as the board reads it: "Member · Active". */
		statusLabel: string;
		/** The person's display name: the name pair, one string. */
		name: string;
		hasAgreement: boolean;
		/** The host's display name: the name behind `hostedById`, else the legacy
		 *  `hostedBy` text an imported guest may still carry. Absent when neither. */
		hostName?: string;
		/** Board-note author display names, by author id. */
		noteAuthorNames: Record<string, string>;
	};

/**
 * Attach the single status readout to every row, so the table, the sheet and
 * the row grouping cannot tell three different stories. Resolves `door.byId` to
 * a name where there is one — only rows with an override pay for that read.
 *
 * `hasAgreement` rides along because it comes from `signedVariants` on the
 * person, so there is no per-row signature read. The alternative — every row
 * mounting its own `getAgreementUrl` subscription to decide whether to grey
 * out one button — cost one live query and one signed-URL round trip PER ROW,
 * several hundred of them on first paint. The URL itself is still fetched on
 * click, by the one row the board actually asked about.
 */
/**
 * Read only the people in the given tiers, via the `by_tier_and_formerOf`
 * index, instead of `collect()`-ing the entire table and filtering in memory.
 *
 * The roster lists below are LIVE subscriptions (held while a board page or
 * search reads them, and for a while after), so they re-run when a row they
 * read changes. Rosters read by tier, former people by `formerOf`, and never
 * touch rows outside their tab, so a write to another tab's row does not re-run
 * them.
 */
export async function peopleByTiers(
	context: QueryCtx,
	tiers: readonly Doc<"people">["tier"][]
): Promise<Doc<"people">[]> {
	const groups = await asyncMap(tiers, (tier) =>
		getManyFrom(context.db, "people", "by_tier_and_formerOf", tier, "tier")
	);
	return groups.flat();
}

/** Former people who held one of the given tiers. `undefined` reads former
 *  rows with no `formerOf`. */
export async function formerPeople(
	context: QueryCtx,
	formerOf: readonly Doc<"people">["formerOf"][]
): Promise<Doc<"people">[]> {
	const groups = await asyncMap(formerOf, (of) =>
		context.db
			.query("people")
			.withIndex("by_tier_and_formerOf", (range) =>
				range.eq("tier", "former").eq("formerOf", of)
			)
			.collect()
	);
	return groups.flat();
}

/** The display name of each board-note author, by id. Authors are named even
 *  after they leave the board; an erased author has no entry. */
async function noteAuthorNames(
	readers: Readers,
	person: Doc<"people">
): Promise<Record<string, string>> {
	const ids = [
		...new Set(
			(person.board?.noteLog ?? []).flatMap((note) =>
				note.authorId === undefined ? [] : [note.authorId]
			)
		),
	];
	const named = await asyncMap(ids, async (id) => ({
		id,
		name: await nameOf(readers, id),
	}));
	return Object.fromEntries(
		named.flatMap(({ id, name }) =>
			name === undefined ? [] : [[id, name]]
		)
	);
}

export async function withStatus(
	context: QueryCtx,
	rows: Doc<"people">[]
): Promise<PersonRow[]> {
	const now = Date.now();
	const readers = readOnce(context);
	return asyncMap(rows, async (person) => {
		const signedVariants = person.signedVariants ?? [];
		const hostName =
			(await nameOf(readers, person.hostedById)) ?? person.hostedBy;
		const status = personStatus(
			person,
			signedVariants,
			now,
			await nameOf(readers, person.door?.byId)
		);
		return {
			...person,
			name: displayName(person),
			status,
			statusLabel: headline(status),
			hasAgreement: signedVariants.length > 0,
			...rowDecisions(person),
			...(hostName !== undefined && { hostName }),
			noteAuthorNames: await noteAuthorNames(readers, person),
		};
	});
}

/**
 * The Members tab: every access tier above guest, plus the people who left or
 * were kicked out of one. Placement follows the LAST tier — a former member
 * stays here rather than moving tab when their status changes.
 */
export const listMembers = can("view")
	.the("Members")
	.viaCli({
		command: "people.list-members",
		entity: "member",
		done: "listed",
		action: "list",
		target: "none",
		row: { label: "name", facts: ["tier"] },
		describe:
			"List members at each access tier, plus former members and people removed from access.",
		whenToUse:
			"Use when the board asks who is a member, who has left, or who was removed, for example after a question by email or on a call. For guests, use guests list.",
		next: ["log.history"],
	})
	.asQuery({
		args: {},
		handler: async (context) => {
			const rows = [
				...(await peopleByTiers(context, ROLE_TIERS)),
				...(await formerPeople(context, [...ROLE_TIERS, undefined])),
			];
			return withStatus(context, rows);
		},
	});

// Member-facing board contact directory: active *board* members with their
// names + phone. Admins share board-level permissions but are not on the board,
// so they are intentionally excluded here (filter on `tier === "board"`, NOT
// isBoardLevel). Any signed-in person, staff included, may read it.
export const listBoardContacts = can("view")
	.the("Community")
	.viaCli({
		command: "people.list-board-contacts",
		entity: "board member",
		done: "listed",
		action: "list",
		target: "none",
		row: { label: "name", facts: ["phone"] },
		describe:
			"List active board members with their names and phone numbers.",
		whenToUse:
			"Use when a member asks who to contact on the board, by email, a message or a call. Lists board members only; admins are not included.",
	})
	.asQuery({
		args: {},
		handler: async (context) => {
			const now = Date.now();
			// `tier === "board"`, NOT isBoardLevel: admins share board-level
			// permissions but are not on the board, and this is the member-facing
			// board directory.
			const people = await peopleByTiers(context, ["board"]);
			return people
				.filter(
					(person) => person.tier === "board" && entitled(person, now)
				)
				.map((person) => ({
					name: displayName(person),
					// legacy:start board-contacts-name-pair
					firstName: person.firstName,
					lastName: person.lastName,
					// legacy:end board-contacts-name-pair
					phone: person.phone,
				}));
		},
	});

/** The Guests tab: guests at any stage, plus former guests. */
export const listGuests = can("view")
	.the("Guests")
	.viaCli({
		command: "guests.list",
		entity: "guest",
		done: "listed",
		action: "list",
		target: "none",
		row: { label: "name", facts: ["tier"] },
		describe: "List guests at any stage, including former guests.",
		whenToUse:
			"Use when the board asks who the current or past guests are, or before setting a guest's access or host. For members, use people list-members.",
	})
	.asQuery({
		args: {},
		handler: async (context) => {
			const rows = [
				...(await peopleByTiers(context, ["guest"])),
				...(await formerPeople(context, ["guest"])),
			];
			return withStatus(context, rows);
		},
	});

/** Board members and admins with access now: the population the host picker
 *  and the board-level pickers both read. */
async function activeBoardLevel(context: QueryCtx): Promise<Doc<"people">[]> {
	const now = Date.now();
	const people = await peopleByTiers(context, BOARD_LEVEL);
	return people.filter((person) => isActiveBoardLevel(person, now));
}

/** Who may host a guest: board members and admins with access now
 *  (`canHost`). The guest host picker and the Hosted-by filter list exactly
 *  these, unfiltered. */
export const listHosts = can("view")
	.the("Guests")
	.viaCli({
		command: "guests.list-hosts",
		entity: "host",
		done: "listed",
		action: "list",
		target: "none",
		row: { label: "name", facts: ["tier"] },
		describe:
			"List the people who may host a guest: board members and admins with access now.",
		whenToUse:
			"Use when a guest needs a host assigned, or the board asks who can vouch for a guest. Returns the same list as the host picker in J floor.",
	})
	.asQuery({
		args: {},
		handler: async (context) => {
			const people = await activeBoardLevel(context);
			return people.map((person) => boardLevelView(person));
		},
	});

// Board + admin with active access. Source for task-assignee and
// project-leader pickers in the Tasks module. Core members may read it (they
// see the Tasks board) but the list itself stays board-level only.
export const listBoardLevel = can("view")
	.the("Tasks")
	.viaCli({
		command: "people.list-board-level",
		entity: "board member",
		done: "listed",
		action: "list",
		target: "none",
		row: { label: "name", facts: ["tier"] },
		describe:
			"List active board and admin members who can be given a task or lead a project.",
		whenToUse:
			"Use when a task or project needs an owner or leader chosen from people with board-level access. Lists board and admin members only, not core members or guests.",
	})
	.asQuery({
		args: {},
		handler: async (context) => {
			const people = await activeBoardLevel(context);
			return people.map((person) => boardLevelView(person));
		},
	});

/**
 * Revoke access and keep the row. The machine records the tier they held, so
 * re-admitting a kicked core member returns them to core rather than to a
 * generic member, and the reconciler drops their lock authorizations.
 */
export const kickOut = can("manage")
	.the("Members")
	.viaCli({
		command: "people.kick-out",
		entity: "member",
		done: "removed",
		action: "remove",
		target: "id",
		describe: "Revoke a person's access and keep their record.",
		whenToUse:
			"Use when the board removes a member for cause after a decision made in an email, a call or a meeting. Their record stays, marked as kicked. For a member who leaves of their own accord, use people transition with MARK_LEFT; to re-admit someone, use people transition with RE_ADMIT. Never use people update to remove access.",
		approval: ["access"],
	})
	.asMutation({
		args: { id: v.id("people") },
		handler: async (context, { id }) => {
			unwrap(
				await applyEvent(
					context,
					id,
					{ type: "KICK_OUT" },
					context.viewer._id
				)
			);
			return null;
		},
	});

/**
 * Guest → member. One event, four consequences declared by the reducer: the
 * document step re-opens, the memberUpgrade email goes out (not the fresh
 * approval one), the guest window clears, and the door does not blink.
 */
export const upgradeGuestToMember = can("manage")
	.the("Guests")
	.viaCli({
		command: "guests.upgrade-to-member",
		entity: "guest",
		done: "upgraded",
		action: "upgrade",
		target: "id",
		describe: "Promote a guest to a member.",
		whenToUse:
			"Use when the board approves a guest as a member, by email, a call or a board decision. The member is sent the member-upgrade email and the guest access window is cleared. For a member's stage changes, use people transition.",
		approval: ["access", "notify"],
		notified: "the guest and the board",
	})
	.asMutation({
		args: { id: v.id("people") },
		handler: async (context, { id }) => {
			unwrap(
				await applyEvent(
					context,
					id,
					{ type: "PROMOTE_TO_MEMBER" },
					context.viewer._id
				)
			);
			return null;
		},
	});

/**
 * Tick an onboarding task only a board member can do (the WhatsApp group add).
 * No tier or stage changes, so this is not a machine event — but it is audited,
 * and it records WHO did it: the person to ask when the invite never arrives.
 */
export const completeBoardStep = can("manage")
	.the("Members")
	.viaCli({
		command: "people.complete-board-step",
		entity: "person",
		done: "completed",
		action: "complete",
		target: "personId",
		describe:
			"Tick an onboarding step only a board member can do, recording who did it.",
		whenToUse:
			"Use when a board member confirms a board-only onboarding task is done, reported in a message or on a call. Today the only board step is `whatsapp`: the new member was added to the community WhatsApp group. The step is ticked and records who ticked it.",
		approval: ["access"],
	})
	.asMutation({
		args: { personId: v.id("people"), stepId: v.string() },
		handler: async (context, { personId, stepId }) => {
			invariant(
				BOARD_STEPS.some((step) => step.id === stepId),
				`Unknown board step: ${stepId}`
			);
			const person = await context.db.get(personId);
			invariant(person, "Person not found");
			const actorId = await currentActorId(context);
			const boardSteps = {
				...(person.onboarding?.boardSteps ?? {}),
				[stepId]: {
					completedAt: Date.now(),
					...(actorId !== undefined && { byId: actorId }),
				},
			};
			await context.db.patch(personId, {
				onboarding: {
					...(person.onboarding ?? { steps: {} }),
					boardSteps,
				},
			});
			await logActivity(context, {
				kind: "person.board_task",
				personId,
				actorId: context.viewer._id,
				details: { type: "step", stepId },
			});
			return null;
		},
	});

/**
 * Tick a board step for many people at once, by email — for the board's own
 * records, run from the CLI (`bunx convex run people:markBoardStepDone`), e.g.
 * after checking who is actually in the WhatsApp group. Audited like
 * `completeBoardStep`, but with no actor: nobody is signed in. People already
 * ticked are left alone, so the first `completedAt` survives.
 */
export const markBoardStepDone = internalMutation({
	args: { stepId: v.string(), emails: v.array(v.string()) },
	handler: async (
		context,
		{ stepId, emails }
	): Promise<{
		marked: string[];
		alreadyDone: string[];
		unknown: string[];
	}> => {
		invariant(
			BOARD_STEPS.some((step) => step.id === stepId),
			`Unknown board step: ${stepId}`
		);
		const result = {
			marked: [] as string[],
			alreadyDone: [] as string[],
			unknown: [] as string[],
		};
		const now = Date.now();
		for (const email of emails) {
			const person = await personByEmail(context, email);
			if (!person) {
				result.unknown.push(email);
				continue;
			}
			const done = person.onboarding?.boardSteps ?? {};
			if (stepId in done) {
				result.alreadyDone.push(email);
				continue;
			}
			await context.db.patch(person._id, {
				onboarding: {
					...(person.onboarding ?? { steps: {} }),
					boardSteps: { ...done, [stepId]: { completedAt: now } },
				},
			});
			// No one is signed in here: the CLI ticked it, so it has no actor.
			await logActivity(context, {
				kind: "person.board_task",
				personId: person._id,
				system: true,
				details: { type: "step", stepId },
			});
			result.marked.push(email);
		}
		return result;
	},
});

const BOARD_STEP_LOOKUP_LIMIT = 100;

/** A board-task row for `stepId` with no actor: a tick made from the CLI. */
function isUnattributedTick(row: Doc<"activityLog">, stepId: string): boolean {
	return (
		row.details.type === "step" &&
		row.details.stepId === stepId &&
		row.actorId === undefined
	);
}

/** Clear one person's board step and the timeline row it wrote, unless a board
 *  member ticked it themselves. */
async function unmarkBoardStep(
	context: MutationCtx,
	person: Doc<"people">,
	stepId: string
): Promise<"unmarked" | "notDone" | "keptByBoard"> {
	const done = person.onboarding?.boardSteps ?? {};
	if (!(stepId in done)) return "notDone";
	if (done[stepId].byId) return "keptByBoard";
	await context.db.patch(person._id, {
		onboarding: {
			...(person.onboarding ?? { steps: {} }),
			boardSteps: Object.fromEntries(
				Object.entries(done).filter(([id]) => id !== stepId)
			),
		},
	});
	const ticks = await context.db
		.query("activityLog")
		.withIndex("by_personId_and_kind_and_at", (range) =>
			range.eq("personId", person._id).eq("kind", "person.board_task")
		)
		.take(BOARD_STEP_LOOKUP_LIMIT);
	for (const row of ticks)
		if (isUnattributedTick(row, stepId)) await context.db.delete(row._id);
	return "unmarked";
}

/**
 * Undo {@link markBoardStepDone} for these people: clear the step and the
 * timeline row it wrote, so the board task is open again. Only a tick with no
 * actor — one made from the CLI — is cleared; a board member's own tick from
 * the sheet is left alone and reported as `keptByBoard`.
 */
export const unmarkBoardStepDone = internalMutation({
	args: { stepId: v.string(), emails: v.array(v.string()) },
	handler: async (
		context,
		{ stepId, emails }
	): Promise<{
		unmarked: string[];
		notDone: string[];
		keptByBoard: string[];
		unknown: string[];
	}> => {
		invariant(
			BOARD_STEPS.some((step) => step.id === stepId),
			`Unknown board step: ${stepId}`
		);
		const result = {
			unmarked: [] as string[],
			notDone: [] as string[],
			keptByBoard: [] as string[],
			unknown: [] as string[],
		};
		for (const email of emails) {
			const person = await personByEmail(context, email);
			if (!person) {
				result.unknown.push(email);
				continue;
			}
			const outcome = await unmarkBoardStep(context, person, stepId);
			result[outcome].push(email);
		}
		return result;
	},
});

/**
 * Record the first time the current person opened the Wi-Fi dialog. Idempotent:
 * a person who has already opened it once writes no further rows. Board-only
 * audit (the activity log is never shown to the person).
 */
export const logWifiOpen = can("view")
	.the("Space")
	.asMutation({
		args: {},
		handler: async (context) => {
			const opened = await context.db
				.query("activityLog")
				.withIndex("by_personId_and_kind_and_at", (range) =>
					range
						.eq("personId", context.viewer._id)
						.eq("kind", "person.wifi_open")
				)
				.first();
			if (opened !== null) return;
			await logActivity(context, {
				kind: "person.wifi_open",
				personId: context.viewer._id,
				actorId: context.viewer._id,
				details: { type: "none" },
			});
		},
	});

// Board-gated: latest signed-agreement URL for a person. In-app signatures
// store a PDF in _storage (`fileId`); legacy Notion imports carry only a
// `sourceUrl`. Returns null when the person has no signature on file.
export const getAgreementUrl = can("view")
	.the("Members")
	.viaCli({
		command: "people.agreement-url",
		entity: "agreement",
		done: "shown",
		action: "show",
		target: "none",
		describe:
			"Return the URL of a person's latest signed agreement, or null if none is on file.",
		whenToUse:
			"Use when the board needs a copy of a member's signed agreement, for example after a question by email or on a call. To check the stored copy against its recorded hash, use agreements verify.",
	})
	.asQuery({
		args: { personId: v.id("people") },
		handler: async (context, { personId }) => {
			const sigs = await getManyFrom(
				context.db,
				"signatures",
				"by_person",
				personId,
				"personId"
			);
			const latest = latestSignature(sigs);
			if (!latest) return null;
			return latest.fileId
				? await context.storage.getUrl(latest.fileId)
				: (latest.sourceUrl ?? null);
		},
	});

// Board-gated: the events a person attended, for the "Came from" line in the
// sheet. Joins `eventAttendance` (`by_person`) to `events`; an attendance row
// whose event was since deleted is skipped rather than surfaced as a broken
// reference.
export const attendedEvents = can("view")
	.the("Members")
	.viaCli({
		command: "people.attended-events",
		entity: "event",
		done: "listed",
		action: "list",
		target: "none",
		row: { label: "name", facts: ["confirmedAt"] },
		describe: "List the events a person attended.",
		whenToUse:
			"Use when the board asks which events a person has come to, by email, on a call or in a meeting. For what else happened to them, use log history.",
	})
	.asQuery({
		args: { personId: v.id("people") },
		handler: async (context, { personId }) => {
			const rows = await getManyFrom(
				context.db,
				"eventAttendance",
				"by_person",
				personId,
				"personId"
			);
			const out: {
				eventId: Id<"events">;
				name: string;
				confirmedAt: number;
			}[] = [];
			for (const row of rows) {
				const event = await context.db.get(row.eventId);
				if (event !== null)
					out.push({
						eventId: row.eventId,
						name: event.name,
						confirmedAt: row.confirmedAt,
					});
			}
			return out;
		},
	});
