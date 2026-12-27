import { invariant } from "@j-os/result";
import type { PaginationResult } from "convex/server";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalQuery, type QueryCtx } from "./_generated/server";
import type { ActivityKind } from "./lib/activity/kinds.ts";
import { logActivity } from "./lib/activity/log.ts";
import { searchTextFor } from "./lib/activity/searchText.ts";
import { authUsersPage } from "./lib/authRecords.ts";
import { compliance } from "./lib/derive.ts";
import {
	groupByNormalizedEmail,
	normalizeEmail,
	peopleByEmail,
} from "./lib/emailAddress.ts";
import { internalMutation } from "./lib/functions.ts";
import type { JobName } from "./lib/jobNames.ts";
import { onboardingWithoutStep } from "./lib/lifecycle.ts";
import { type LinkOutcome, linkLogin } from "./lib/linkLogin.ts";
import {
	MIGRATION_PAGE_SIZE,
	PAGED_MIGRATION_ARGS,
} from "./lib/migrationPaging.ts";
import { clearable } from "./lib/validate.ts";

/**
 * One-off data fixes, run via `bunx convex run migrations:<name>` (CLI/dashboard
 * only — these are internal). Safe to re-run: each targets an exact bad value so
 * a second run is a no-op.
 */

// The (now-retired) Notion import stamped a hardcoded constant whose YEAR was
// wrong — 2026-12-31 instead of 2025-12-31 — onto two imported fields:
//   • people.accessFrom      → pushed the access-window START into the future,
//     so accessActive() read it as "not active yet" and locked ~55 people out
//     of the whole app.
//   • signatures.signedAt    → same slip; agreement signature dates landed a
//     year in the future.
// These two constants are the same instant, one year apart.
const WRONG = 1798675200000; // 2026-12-31 00:00:00 UTC (the bug)
const CORRECT = 1767139200000; // 2025-12-31 00:00:00 UTC (intended)

/** Read-only: how many rows still carry the wrong 2026-12-31 constant. */
export const previewYearFix = internalQuery({
	args: {},
	handler: async (context) => {
		const people = await context.db.query("people").collect();
		const signatures = await context.db.query("signatures").collect();
		return {
			peopleAffected: people.filter(
				(person) => person.accessFrom === WRONG
			).length,
			signaturesAffected: signatures.filter(
				(signature) => signature.signedAt === WRONG
			).length,
		};
	},
});

/**
 * Rewrite the wrong 2026-12-31 constant to the intended 2025-12-31 on both
 * fields. Only touches rows whose value is EXACTLY the wrong constant, so
 * legitimate dates are untouched and re-runs are no-ops.
 */
export const fixImportYear = internalMutation({
	args: {},
	handler: async (context) => {
		let peoplePatched = 0;
		// oxlint-disable-next-line no-collect-in-mutation -- completed one-off over a few hundred people; paginate before re-running on a larger table
		const people = await context.db.query("people").collect();
		for (const person of people) {
			if (person.accessFrom === WRONG) {
				await context.db.patch(person._id, { accessFrom: CORRECT });
				peoplePatched++;
			}
		}
		let signaturesPatched = 0;
		// oxlint-disable-next-line no-collect-in-mutation -- completed one-off over a few hundred signatures; paginate before re-running on a larger table
		const signatures = await context.db.query("signatures").collect();
		for (const signature of signatures) {
			if (signature.signedAt === WRONG) {
				await context.db.patch(signature._id, { signedAt: CORRECT });
				signaturesPatched++;
			}
		}
		return { peoplePatched, signaturesPatched };
	},
});

// `people.email` is the person's address, and every `by_email` lookup now
// passes its input through `normalizeEmail`. Rows written before that may still carry
// capitals, and no lookup can find them until they are lowercased. Run once on
// prod right after deploying:
//   bunx convex run migrations:findEmailCollisions --prod   # resolve by hand first
//   bunx convex run migrations:migrateEmailCase --prod
//   bunx convex run migrations:previewEmailCase --prod      # page until empty

/** One cursor page of `people`; a missing cursor starts at the beginning. */
async function peoplePage(
	context: QueryCtx,
	cursor: string | null | undefined
): Promise<PaginationResult<Doc<"people">>> {
	return await context.db.query("people").paginate({
		cursor: cursor ?? null,
		numItems: MIGRATION_PAGE_SIZE,
	});
}

/**
 * Read-only: the people on this page whose email is not in canonical form.
 * Pass `continueCursor` back as `cursor` until `isDone`.
 */
export const previewEmailCase = internalQuery({
	args: { cursor: clearable(v.string()) },
	handler: async (context, { cursor }) => {
		const page = await peoplePage(context, cursor);
		return {
			nonCanonical: page.page
				.filter(
					(person) => person.email !== normalizeEmail(person.email)
				)
				.map((person) => ({ _id: person._id, email: person.email })),
			isDone: page.isDone,
			continueCursor: page.continueCursor,
		};
	},
});

/**
 * Read-only: groups of people whose emails are equal once normalized. A group
 * here must be resolved by hand (merge or delete) BEFORE `migrateEmailCase`,
 * which skips any row whose canonical email another person already holds.
 * Reads the whole table in one query, like `previewYearFix`: a collision can
 * pair rows from any two pages, `people` is a few hundred rows, and a query
 * carries no write limit.
 */
export const findEmailCollisions = internalQuery({
	args: {},
	handler: async (context) => {
		const groups = groupByNormalizedEmail(
			await context.db.query("people").collect()
		);
		return [...groups].map(([email, people]) => ({
			email,
			people: people.map((person) => ({
				_id: person._id,
				email: person.email,
			})),
		}));
	},
});

/**
 * Lowercase every non-canonical `people.email`, one cursor page per
 * transaction; each page schedules the next, so one CLI call walks the whole
 * table. A row whose canonical email already belongs to another person is
 * left as it is and counted in `collisions`: patching it would put two rows
 * on one `by_email` key and make every `.unique()` lookup on it throw. People
 * are never merged or deleted here. Canonical rows are not touched, so a
 * re-run is a no-op. The counts are per page, so the CLI shows the first
 * page's only; `previewEmailCase` shows what is left.
 */
export const migrateEmailCase = internalMutation({
	args: { cursor: clearable(v.string()) },
	handler: async (context, { cursor }) => {
		const page = await peoplePage(context, cursor);
		let peoplePatched = 0;
		let collisions = 0;
		for (const person of page.page) {
			const email = normalizeEmail(person.email);
			if (email === person.email) continue;
			// `.first()`, not `.unique()`: exact duplicates may already exist,
			// and a throw here would stop the whole scheduled chain.
			const holder = await peopleByEmail(context, email).first();
			if (holder !== null) {
				collisions++;
				continue;
			}
			await context.db.patch(person._id, { email });
			peoplePatched++;
		}
		if (!page.isDone) {
			await context.scheduler.runAfter(
				0,
				internal.migrations.migrateEmailCase,
				{ cursor: page.continueCursor }
			);
		}
		return { peoplePatched, collisions, isDone: page.isDone };
	},
});

/**
 * One-off: an active guest with no guest agreement on file (a member
 * agreement does not count) goes back to onboarding with the document step
 * re-opened, so the wizard asks them to sign. Refuses anyone else. Audited as a REPAIR transition.
 */
export const repairGuestWithoutAgreement = internalMutation({
	args: { personId: v.id("people") },
	handler: async (context, { personId }) => {
		const person = await context.db.get(personId);
		invariant(
			person?.tier === "guest" && person.stage === "active",
			"Not an active guest."
		);
		// oxlint-disable-next-line no-collect-in-mutation -- one person's signatures: a handful of rows
		const sigs = await context.db
			.query("signatures")
			.withIndex("by_person", (range) => range.eq("personId", personId))
			.collect();
		invariant(
			compliance(
				person,
				sigs.map((signature) => signature.variant)
			) !== "met",
			"This guest has a guest agreement."
		);
		const now = Date.now();
		// Written outside applyEvent on purpose: the machine has no active-to-onboarding edge.
		// The document step re-opens too, or a guest who ticked it signing
		// another agreement would have nothing left to sign.
		await context.db.patch(personId, {
			stage: "onboarding",
			stageSince: now,
			onboarding: onboardingWithoutStep(person.onboarding, "document"),
		});
		await logActivity(context, {
			at: now,
			kind: "person.transition",
			personId,
			system: true,
			details: {
				type: "transition",
				event: "REPAIR",
				from: "guest.active",
				to: "guest.onboarding",
			},
		});
		return null;
	},
});

/** The kinds whose history row links to a perk (`?perk=`) or to one of its
 *  requests (`?request=`). */
const PERK_KINDS = new Set([
	"perkAdded",
	"perkExpiringSoon",
	"perkRequestOutcome",
	"perkRequested",
]);

/** Whether a perk-kind history row links to a perk or request that is gone.
 *  A row with neither parameter links to no perk, so it is kept. */
async function isOrphanPerkRow(
	context: QueryCtx,
	row: Doc<"notifications">
): Promise<boolean> {
	if (!PERK_KINDS.has(row.kind)) return false;
	const params = new URLSearchParams(row.url.split("?")[1] ?? "");
	const perk = params.get("perk");
	if (perk !== null) {
		const id = context.db.normalizeId("perks", perk);
		return id === null || (await context.db.get(id)) === null;
	}
	const request = params.get("request");
	if (request !== null) {
		const id = context.db.normalizeId("perkRequests", request);
		return id === null || (await context.db.get(id)) === null;
	}
	return false;
}

/**
 * One-off: delete the notification-history rows of perks deleted before
 * `deletePerk` purged them (`perks.purgePerkNotifications`): rows linking to
 * a perk or perk request that no longer exists. Re-running finds nothing.
 * Paged and dry-run as `PAGED_MIGRATION_ARGS` describes:
 *
 *   bunx convex run migrations:removeOrphanPerkNotifications '{"dryRun":true}' --prod
 *   bunx convex run migrations:removeOrphanPerkNotifications '{"dryRun":true,"cursor":"<continueCursor>"}' --prod  # until isDone
 *   bunx convex run migrations:removeOrphanPerkNotifications --prod
 *   bunx convex run migrations:removeOrphanPerkNotifications '{"dryRun":true}' --prod  # 0 orphans, every page
 */
export const removeOrphanPerkNotifications = internalMutation({
	args: PAGED_MIGRATION_ARGS,
	handler: async (context, { cursor, dryRun }) => {
		const page = await context.db.query("notifications").paginate({
			cursor: cursor ?? null,
			numItems: MIGRATION_PAGE_SIZE,
		});
		let orphans = 0;
		for (const row of page.page) {
			if (!(await isOrphanPerkRow(context, row))) continue;
			orphans++;
			if (dryRun !== true) await context.db.delete(row._id);
		}
		if (dryRun !== true && !page.isDone) {
			await context.scheduler.runAfter(
				0,
				internal.migrations.removeOrphanPerkNotifications,
				{ cursor: page.continueCursor }
			);
		}
		return {
			orphans,
			isDone: page.isDone,
			continueCursor: page.continueCursor,
			dryRun: dryRun === true,
		};
	},
});

/**
 * One-off: link every existing login to the person holding its email
 * (`linkLogin`, as a sign-in does). Re-running links nothing new.
 * Paged and dry-run as `PAGED_MIGRATION_ARGS` describes:
 *
 *   bunx convex run migrations:linkAuthUsers '{"dryRun":true}' --prod
 *   bunx convex run migrations:linkAuthUsers '{"dryRun":true,"cursor":"<continueCursor>"}' --prod  # until isDone
 *   bunx convex run migrations:linkAuthUsers --prod
 *   bunx convex run migrations:linkAuthUsers '{"dryRun":true}' --prod  # linked 0, every page
 */
export const linkAuthUsers = internalMutation({
	args: PAGED_MIGRATION_ARGS,
	handler: async (context, { cursor, dryRun }) => {
		const page = await authUsersPage(
			context,
			cursor ?? null,
			MIGRATION_PAGE_SIZE
		);
		const counts: Record<LinkOutcome, number> = {
			linked: 0,
			unchanged: 0,
			noPerson: 0,
			ambiguous: 0,
		};
		for (const user of page.page)
			counts[
				await linkLogin(context, user, { dryRun: dryRun === true })
			]++;
		if (dryRun !== true && !page.isDone) {
			await context.scheduler.runAfter(
				0,
				internal.migrations.linkAuthUsers,
				{
					cursor: page.continueCursor,
				}
			);
		}
		return {
			...counts,
			isDone: page.isDone,
			continueCursor: page.continueCursor,
			dryRun: dryRun === true,
		};
	},
});

/** The job each old count row belongs to; `system.retention` tells its job by
 *  its label. */
const JOB_BY_OLD_KIND: Partial<Record<ActivityKind, JobName>> = {
	"system.suggestions_received": "chatBot",
	"system.suggestions_purged": "chatSuggestions",
	"system.prospects_purged": "applicants",
};
const JOB_BY_RETENTION_LABEL: Record<string, JobName> = {
	"Door log": "doorLog",
	"Wi-Fi opens": "wifiOpens",
	"System log": "systemLog",
};

function jobOfOldRow(row: Doc<"activityLog">): JobName | undefined {
	return row.kind === "system.retention"
		? JOB_BY_RETENTION_LABEL[row.label ?? ""]
		: JOB_BY_OLD_KIND[row.kind];
}

/**
 * One-off: rewrite the count rows of the four old system kinds to
 * `system.job_run`, so the old kinds can go. A row whose job is not known is
 * left and counted in `unknown`. Re-running finds nothing. Paged and dry-run
 * as `PAGED_MIGRATION_ARGS` describes:
 *
 *   bunx convex run migrations:rewriteOldJobRows '{"dryRun":true}' --prod
 *   bunx convex run migrations:rewriteOldJobRows --prod
 *   bunx convex run migrations:rewriteOldJobRows '{"dryRun":true}' --prod  # 0 rewritten and 0 unknown, every page
 */
export const rewriteOldJobRows = internalMutation({
	args: PAGED_MIGRATION_ARGS,
	handler: async (context, { cursor, dryRun }) => {
		const page = await context.db
			.query("activityLog")
			.withIndex("by_module_and_at", (range) =>
				range.eq("module", "system")
			)
			.paginate({
				cursor: cursor ?? null,
				numItems: MIGRATION_PAGE_SIZE,
			});
		let rewritten = 0;
		let unknown = 0;
		for (const row of page.page) {
			if (row.details.type !== "count") continue;
			const job = jobOfOldRow(row);
			if (job === undefined) {
				unknown++;
				continue;
			}
			rewritten++;
			if (dryRun === true) continue;
			const next = {
				kind: "system.job_run" as const,
				label: undefined,
				details: {
					type: "job" as const,
					job,
					outcome: "done" as const,
					count: row.details.count,
				},
			};
			await context.db.patch(row._id, {
				...next,
				searchText: await searchTextFor(context, next),
			});
		}
		if (dryRun !== true && !page.isDone) {
			await context.scheduler.runAfter(
				0,
				internal.migrations.rewriteOldJobRows,
				{ cursor: page.continueCursor }
			);
		}
		return {
			rewritten,
			unknown,
			isDone: page.isDone,
			continueCursor: page.continueCursor,
		};
	},
});
