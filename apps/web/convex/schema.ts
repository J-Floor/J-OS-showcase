/* oxlint-disable eslint/max-lines -- cohesive module kept whole: splitting it would only move code, not clarify it */
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

import {
	activityKind,
	activityModule,
	activityPage,
} from "./lib/activity/kinds.ts";
import { roleCountsValidator, viewSummaryValidator } from "./lib/appViews.ts";
import {
	chatStatus,
	citedMessage,
	storedPayload,
	suggestionKind,
	suggestionStatus,
} from "./lib/chat/suggestion.ts";
import { PERK_CATEGORIES, PERK_REQUEST_STATUSES } from "./lib/perks.ts";
import { ACCESS_TIERS } from "./lib/roles.ts";
import { scheduleDayValidator } from "./lib/tv/schedule.ts";
import { weatherLookValidator } from "./lib/weather/look.ts";
import {
	webAnalyticsFailureValidator,
	webAnalyticsRangeValidator,
	webAnalyticsSummaryValidator,
} from "./lib/webAnalytics.ts";
import { notificationPrefsValidator } from "./notify/categories.ts";

export const taskStatus = v.union(
	v.literal("backlog"),
	v.literal("in_progress"),
	v.literal("done")
);

// Venture stage is split into two ORTHOGONAL single-select axes so an applicant
// never has to choose between overlapping concepts (e.g. "MVP" vs "raised
// angel" — a company can be both). `productStage` = commercial maturity;
// `fundingStage` = how they're funded. Each axis is mutually exclusive.
export const productStage = v.union(
	v.literal("building"), // building tech, not commercial yet
	v.literal("prototype"),
	v.literal("mvp"),
	v.literal("traction"), // live, with customers/traction
	v.literal("other")
);

export const fundingStage = v.union(
	v.literal("bootstrapped"), // not raised
	v.literal("angel"),
	v.literal("pre_seed"),
	v.literal("seed"),
	v.literal("series_a"), // Series A or later
	v.literal("other")
);

// Industry/domain taxonomy. `vertical` is an array (a venture can span several,
// e.g. an AI tutor is [ai, edtech]); values are kept non-redundant — each names
// a distinct domain, not a business model. Drawn distinctions: ai (ML/agents
// core) vs data (analytics/BI) vs infra (compute/cloud/networking); healthtech
// (clinical care delivery) vs biotech (bio/pharma/lab) vs wellness (consumer
// health/fitness); climate (carbon/sustainability) vs energy (power/grid);
// logistics (supply chain) vs mobility (transport); ecommerce (commerce) vs
// martech (sales/gtm); creative (art/media/design) vs gaming (games/interactive);
// aerospace (air/space tech) vs defense (gov/defence buyers); manufacturing
// (process/industrial) vs materials (chemicals/advanced materials); proptech
// (real-estate transactions/management) vs construction (built environment).
// `productivity` is the one horizontal: work/ops software not tied to a function
// (ERP, collaboration, no-code) — a function-specific tool takes that function
// (CRM → martech, HR → hrtech) rather than this.
export const vertical = v.union(
	v.literal("ai"),
	v.literal("fintech"),
	v.literal("insurtech"),
	v.literal("healthtech"),
	v.literal("biotech"),
	v.literal("climate"),
	v.literal("energy"),
	v.literal("aerospace"),
	v.literal("robotics"),
	v.literal("hardware"),
	v.literal("semiconductors"),
	v.literal("devtools"),
	v.literal("infra"),
	v.literal("security"),
	v.literal("data"),
	v.literal("edtech"),
	v.literal("foodtech"),
	v.literal("agtech"),
	v.literal("proptech"),
	v.literal("legaltech"),
	v.literal("hrtech"),
	v.literal("logistics"),
	v.literal("mobility"),
	v.literal("traveltech"),
	v.literal("martech"),
	v.literal("ecommerce"),
	v.literal("consumer"),
	v.literal("creative"),
	v.literal("web3"),
	v.literal("manufacturing"),
	v.literal("defense"),
	v.literal("materials"),
	v.literal("construction"),
	v.literal("wellness"),
	v.literal("gaming"),
	v.literal("productivity"),
	v.literal("other")
);

export const tier = v.union(
	v.literal("prospect"),
	v.literal("guest"),
	v.literal("member"),
	v.literal("core"),
	v.literal("board"),
	v.literal("admin"),
	v.literal("staff"),
	v.literal("former"),
	v.literal("visitor")
);

export const stage = v.union(
	v.literal("unverified"),
	v.literal("verified"),
	v.literal("queued"),
	v.literal("denied"),
	v.literal("onboarding"),
	v.literal("active"),
	v.literal("expired")
);

export const doorOverride = v.union(
	v.literal("none"),
	v.literal("force_on"),
	v.literal("force_off")
);

/** Which physical smart lock a door action targets. Shared by the
 *  `unlockDoor`, `lockDoor` and `doorActionContext` args so they all accept
 *  exactly the same two values — see `lib/doorLocks#LockSlot`. */
export const lockSlot = v.union(v.literal("downstairs"), v.literal("upstairs"));

/** Where a lock's bolt is — mirrors `lib/doorProvider#DoorPosition`. */
export const doorPosition = v.union(
	v.literal("locked"),
	v.literal("unlocked"),
	v.literal("unlocking"),
	v.literal("locking"),
	v.literal("offline"),
	v.literal("unknown")
);

/** What an app door action does — mirrors `lib/doorProvider#DoorAction`, and
 *  is also the `doorLog.operation` its rows are written with. */
export const doorAction = v.union(v.literal("unlock"), v.literal("lock"));

/** How far an app unlock/lock the provider accepted got at the door — see
 *  `lib/doorActuation.ts`. `accepted`: still waiting for the door to react;
 *  `actuated`: it did; `unconfirmed`: it never did within the window. */
export const doorActuation = v.union(
	v.literal("accepted"),
	v.literal("actuated"),
	v.literal("unconfirmed")
);

/** A lock's battery: mirrors `lib/doorProvider#LockBattery`. */
export const lockBattery = v.object({
	low: v.boolean(),
	percent: v.optional(v.number()),
});

/** How a lock is doing, for the Doors card. */
export const lockCondition = v.union(
	v.literal("online"),
	v.literal("offline"),
	v.literal("unresponsive")
);

/** What is wrong with a lock. The rules are in `lib/lockFault.ts`.
 *  `normalSince`: when the battery started reading normal again. */
export const lockFaultState = v.union(
	v.object({ phase: v.literal("healthy") }),
	v.object({
		phase: v.literal("batteryLow"),
		normalSince: v.optional(v.number()),
	}),
	v.object({
		phase: v.literal("batteryDead"),
		normalSince: v.optional(v.number()),
	}),
	v.object({ phase: v.literal("offline") }),
	v.object({ phase: v.literal("unresponsive") })
);

export const personEventKind = v.union(
	v.literal("transition"),
	v.literal("field_edit"),
	v.literal("board_task"),
	// A self-serve onboarding step the person completed themselves. Distinct
	// from `field_edit` so the timeline does not collapse it out of sight.
	v.literal("step"),
	v.literal("door"),
	v.literal("email"),
	// The first time a person opened the Wi-Fi dialog. Recorded once, ever.
	v.literal("wifi"),
	// Another person row was folded into this one (`merge.ts`).
	v.literal("merge"),
	// A perk request was made or moved to a new status. `event` is the new
	// status, `perkRequestId` the request, `meta.perkId` its perk.
	v.literal("perk")
);

export const doorLogOperation = v.union(
	// RETIRED: nobody is granted a personal door key any more (the app opens the
	// doors). Kept only because existing rows carry it, like `doorLogTrigger`
	// and `doorLogOutcome`'s own retired values below.
	v.literal("grant"),
	v.literal("revoke"),
	// A door opened from the app (`doorActions.unlockDoor`), not a key change.
	v.literal("unlock"),
	// A door locked from the app (`doorActions.lockDoor`), not a key change.
	v.literal("lock")
);

// `cron`, `onboarding`, `resend` and `gc` are no longer written (the nightly
// sweep, the onboarding invite, the resend card and the GC pass are gone), but
// existing prod log rows carry them — Convex rejects a deploy whose schema no
// longer validates existing rows, so they stay.
export const doorLogTrigger = v.union(
	v.literal("cron"),
	v.literal("lifecycle"),
	v.literal("override"),
	v.literal("onboarding"),
	v.literal("resend"),
	v.literal("gc"),
	// The Space-page unlock button.
	v.literal("app"),
	// Rows from the one-time switchover run on 2026-10-05.
	v.literal("switchover")
);

export const doorLogOutcome = v.union(
	v.literal("ok"),
	v.literal("partial"),
	v.literal("failed"),
	// Logged but deliberately NOT performed: a GC revoke while GC deletes were
	// not armed. No longer written (the GC pass is gone); kept because existing
	// rows carry it. Never `ok`, which reads as done.
	v.literal("dry-run"),
	// An app unlock/lock the lock refused because it was still carrying out
	// the previous command (the lock's 'still busy' refusal). Nothing new was actuated.
	v.literal("busy")
);

export const doorLogRow = v.object({
	operation: doorLogOperation,
	trigger: doorLogTrigger,
	detail: v.optional(v.string()),
	personId: v.optional(v.id("people")),
	email: v.string(),
	name: v.string(),
	lockNames: v.array(v.string()),
	outcome: doorLogOutcome,
	actorId: v.optional(v.id("people")),
	// Which door this row is for — set ONLY on `operation: "unlock" | "lock"`
	// rows (`doorActions.unlockDoor` / `doorActions.lockDoor`). Optional so existing rows (and
	// every grant/revoke row, which has no single door) stay valid.
	// `doorInternal.doorActionContext`'s per-door debounce indexes on this field via
	// `by_personId_and_slot_and_outcome_and_at` and matches it exactly — never
	// set `slot` on a grant/revoke row, or it would start counting toward that
	// door's debounce.
	slot: v.optional(lockSlot),
	// Set only on ok unlock/lock rows: how long the action's effect lasts at the
	// door. The debounce reads it.
	durationMs: v.optional(v.number()),
	// Set only on ok app unlock/lock rows written by `doorLog.recordAttempt`:
	// how far the attempt got at the door, when it was requested (just before
	// the provider was called; `at` is stamped later, by the insert) and when
	// the door was first seen to react. Older rows lack all three.
	actuation: v.optional(doorActuation),
	requestedAt: v.optional(v.number()),
	actuatedAt: v.optional(v.number()),
});

export const ventureValidator = v.object({
	name: v.optional(v.string()),
	productStage: v.optional(productStage),
	fundingStage: v.optional(fundingStage),
	teamSize: v.optional(v.number()),
	description: v.optional(v.string()),
	whyJoin: v.optional(v.string()),
	pastBuilt: v.optional(v.string()),
	links: v.optional(
		v.array(
			v.object({
				label: v.string(),
				url: v.string(),
				threat: v.optional(v.string()),
				checkedAt: v.optional(v.number()),
			})
		)
	),
	referral: v.optional(v.string()),
});

/** The answers a re-applicant submitted, held until they confirm the email. */
export const reapplyPayload = v.object({
	firstName: v.string(),
	lastName: v.string(),
	// null: the re-applicant left the phone blank, which clears it on confirm.
	phone: v.optional(v.union(v.string(), v.null())),
	vertical: v.array(vertical),
	venture: ventureValidator,
	submittedAt: v.number(),
});

export const confirmPurpose = v.union(
	v.literal("application"),
	v.literal("visitor"),
	v.literal("eventInvite")
);

/** Which agreement a signature is for. */
export const signatureVariant = v.union(
	v.literal("member"),
	v.literal("guest")
);

/** A project's editable fields: what `projects.create` takes and the table holds. */
export const projectFields = {
	name: v.string(),
	description: v.optional(v.string()),
	leaderId: v.optional(v.id("people")),
	startDate: v.optional(v.number()),
	endDate: v.optional(v.number()),
};

/** A perk's category, built from `lib/perks#PERK_CATEGORIES`, which the app's
 *  labels follow too. */
export const perkCategory = v.union(
	...PERK_CATEGORIES.map((category) => v.literal(category))
);

/** Where a perk request stands (`lib/perks#PERK_REQUEST_STATUSES`). */
export const perkRequestStatus = v.union(
	...PERK_REQUEST_STATUSES.map((status) => v.literal(status))
);

/** A scalar a field edit may keep (allow-listed fields only). */
export const editValue = v.union(v.string(), v.number(), v.boolean(), v.null());

/** Why a job's run failed. Its words are JOB_REASON_LABEL. */
export const jobReason = v.union(
	v.literal("error"),
	v.literal("unreachable"),
	v.literal("incomplete")
);

/** One details shape per activity-log kind family. Defined here, not in
 *  `lib/activity/details.ts`, because it reads the door validators above and
 *  `details.ts` importing this file would be a cycle. `details.ts` re-exports it. */
export const activityDetails = v.union(
	v.object({ type: v.literal("none") }),
	v.object({
		type: v.literal("fieldEdit"),
		field: v.string(),
		before: v.optional(editValue),
		after: v.optional(editValue),
	}),
	v.object({
		type: v.literal("fields"),
		// Names only: which fields changed, no values.
		fields: v.array(v.string()),
	}),
	v.object({
		type: v.literal("transition"),
		event: v.string(),
		from: v.optional(v.string()),
		to: v.optional(v.string()),
	}),
	v.object({ type: v.literal("step"), stepId: v.string() }),
	v.object({ type: v.literal("email"), template: v.string() }),
	v.object({
		type: v.literal("merge"),
		droppedEmail: v.optional(v.string()),
	}),
	v.object({
		type: v.literal("door"),
		trigger: doorLogTrigger,
		lockNames: v.array(v.string()),
		detail: v.optional(v.string()),
		durationMs: v.optional(v.number()),
		actuation: v.optional(doorActuation),
		requestedAt: v.optional(v.number()),
		actuatedAt: v.optional(v.number()),
	}),
	v.object({
		type: v.literal("doorOverride"),
		// What `door.ts` stores today in `after`. No `reason`: `setOverride`
		// takes it as free text from the client.
		state: doorOverride,
	}),
	v.object({ type: v.literal("perkRequest"), status: perkRequestStatus }),
	v.object({
		type: v.literal("chat"),
		suggestionKind,
		previousKind: v.optional(suggestionKind),
	}),
	v.object({
		type: v.literal("job"),
		// A key of JOB_LABEL. A plain string, so a retired job's rows stay valid.
		job: v.string(),
		outcome: v.union(
			v.literal("done"),
			v.literal("failed"),
			v.literal("recovered")
		),
		count: v.optional(v.number()),
		reason: v.optional(jobReason),
	}),
	v.object({ type: v.literal("move"), from: v.number(), to: v.number() })
);

export default defineSchema({
	people: defineTable({
		// email is unique: sign-in mails a link to it. The name pair is display-only.
		email: v.string(),
		// The Better Auth user this person signs in as. Set when they sign in
		// (`lib/linkLogin`); absent until their first sign-in.
		authUserId: v.optional(v.string()),
		firstName: v.string(),
		lastName: v.string(),
		// Contact number. Shown to members in the board contacts directory and
		// used to surface a guest's host phone on the last onboarding step.
		phone: v.optional(v.string()),
		accessFrom: v.optional(v.number()),
		accessUntil: v.optional(v.number()),
		// The `accessUntil` the "expiring soon" reminder already went out for.
		guestExpiryRemindedFor: v.optional(v.number()),
		// Zoned source-of-truth for accessUntil (IXDTF string via
		// lib/time#composeExpiry). Optional: deploy 1 accepts existing rows
		// without it; a later task backfills and consumes this field.
		accessUntilLocal: v.optional(v.string()),
		vertical: v.optional(v.array(vertical)),
		// Guests are vouched for by a board member or admin ("hosted by").
		// `hostedById` references that host (rename-safe, unambiguous). `hostedBy`
		// is a legacy display-name fallback, kept only for imported rows whose host
		// couldn't be resolved to a board member or admin. Prefer `hostedById`; both
		// are editable by any board member. (The old free-text `hostNote` was folded
		// into `board.noteLog` and dropped in a past migration — see git history.)
		hostedById: v.optional(v.id("people")),
		hostedBy: v.optional(v.string()),
		// Onboarding progress (members/guests between approval and confirmation).
		// `steps` maps a step id to its completion record; step-specific payload
		// is added by each step's own spec later.
		onboarding: v.optional(
			v.object({
				steps: v.record(
					v.string(),
					v.object({ completedAt: v.number() })
				),
				// Onboarding work only a board member can do (the WhatsApp group
				// add). Records WHO did it — the person to ask when the invite
				// never arrives. Board tasks never gate activation.
				boardSteps: v.optional(
					v.record(
						v.string(),
						v.object({
							completedAt: v.number(),
							byId: v.optional(v.id("people")),
						})
					)
				),
			})
		),
		// When this person dismissed the one-time "Getting in" intro (how the
		// doors open now, plus the Wi-Fi). Absent until then; while absent it is
		// shown to anyone whose door access is granted. Per person, so it
		// follows them across devices.
		doorsIntroSeenAt: v.optional(v.number()),
		// Per-category push/email switches from the Notifications sheet. A
		// missing category (or a missing object) means the default: both on.
		notificationPrefs: v.optional(notificationPrefsValidator),
		/** Newest notification-history `createdAt` the daily digest has
		 *  handled. Missing = start from 24h before the run. */
		digestCursor: v.optional(v.number()),
		// --- lifecycle machine state (see docs/lifecycle.md) ---
		tier: tier,
		stage: stage,
		formerOf: v.optional(
			v.union(...ACCESS_TIERS.map((tier) => v.literal(tier)))
		),
		formerReason: v.optional(
			v.union(v.literal("kicked"), v.literal("left"))
		),
		stageSince: v.number(),
		// First time this person entered an active stage of a membership tier. Stamped by
		// `applyEvent`; never cleared. Makes a past activation a fact guards can read.
		activatedAt: v.optional(v.number()),
		// The agreement variants this person has signed, each once. Kept in
		// step with `signatures` by `lib/signatures`, so the roster
		// queries derive status without a signatures read per row.
		signedVariants: v.optional(v.array(signatureVariant)),
		door: v.optional(
			v.object({
				override: doorOverride,
				reason: v.optional(v.string()),
				byId: v.optional(v.id("people")),
				at: v.optional(v.number()),
				// Provider account-user id this person mapped to, once resolved —
				// what the per-person revoke matches by, besides the exact email.
				// Nothing resolves new ids any more: existing values are only carried
				// forward (a door override keeps them).
				doorUserId: v.optional(v.string()),
			})
		),
		provenance: v.optional(
			v.union(
				v.literal("signup"),
				v.literal("notion"),
				v.literal("seed"),
				v.literal("manual")
			)
		),
		// --- merged from `applications` ---
		venture: v.optional(ventureValidator),
		board: v.optional(
			v.object({
				score: v.optional(v.number()),
				// Legacy single shared string, already folded into `noteLog`.
				// Nothing writes or reads it any more; drop the field once no
				// deployment still holds it.
				notes: v.optional(v.string()),
				// Attributed board notes, oldest first. Each entry records who
				// wrote it (`authorId`, absent only on the one migrated legacy
				// entry) and when — replacing the manual "[name]:" convention the
				// single string forced.
				noteLog: v.optional(
					v.array(
						v.object({
							authorId: v.optional(v.id("people")),
							text: v.string(),
							at: v.number(),
						})
					)
				),
			})
		),
		submittedAt: v.optional(v.number()),
		verifiedAt: v.optional(v.number()),
		deniedAt: v.optional(v.number()),
	})
		.index("by_email", ["email"])
		.index("by_authUserId", ["authUserId"])
		// `tier` alone is the prefix. The second field lets the rosters read
		// only their own former people and only verified prospects, so a write
		// to any other row does not re-run them.
		.index("by_tier_and_formerOf", ["tier", "formerOf"])
		.index("by_tier_and_verifiedAt", ["tier", "verifiedAt"]),
	personEvents: defineTable({
		personId: v.id("people"),
		at: v.number(),
		actorId: v.optional(v.id("people")),
		kind: personEventKind,
		event: v.optional(v.string()),
		from: v.optional(v.string()),
		to: v.optional(v.string()),
		field: v.optional(v.string()),
		before: v.optional(v.any()),
		after: v.optional(v.any()),
		meta: v.optional(v.any()),
		// Set only on `perk` rows: the request sheet reads one request's
		// history through it.
		perkRequestId: v.optional(v.id("perkRequests")),
	})
		// A person's rows, oldest first; the history reads them newest first,
		// bounded.
		.index("by_personId_and_at", ["personId", "at"])
		.index("by_person_and_kind", ["personId", "kind"])
		.index("by_kind_and_at", ["kind", "at"])
		.index("by_perkRequestId_and_at", ["perkRequestId", "at"]),
	/**
	 * The activity log: everything people and the system did
	 * (`lib/activity/log.ts`). One row per action. `personId` is the person
	 * the row is about; `entity` and `related` name other subjects as
	 * "<table>:<id>" and never a person. `slot` and `outcome` are set only on
	 * door rows, for the unlock debounce.
	 */
	activityLog: defineTable({
		at: v.number(),
		kind: activityKind,
		module: activityModule,
		// Written by `logActivity` from PAGE_OF.
		page: activityPage,
		actor: v.union(
			v.literal("person"),
			v.literal("system"),
			v.literal("unknown")
		),
		actorId: v.optional(v.id("people")),
		personId: v.optional(v.id("people")),
		entity: v.optional(v.string()),
		related: v.optional(v.string()),
		label: v.optional(v.string()),
		email: v.optional(v.string()),
		slot: v.optional(lockSlot),
		outcome: v.optional(doorLogOutcome),
		// Set only when the write ran under a CLI identity: the CLI session's id
		// (not its token) and the hostname the session was minted for, read at
		// write time because the session row is deleted when the session ends.
		via: v.optional(v.literal("cli")),
		sessionId: v.optional(v.string()),
		cliHostname: v.optional(v.string()),
		details: activityDetails,
		// Written by `logActivity` (`lib/activity/searchText.ts`); never read
		// by a client. Optional until `backfillSearchText` has run on every row.
		searchText: v.optional(v.string()),
	})
		.index("by_at", ["at"])
		.index("by_module_and_at", ["module", "at"])
		.index("by_kind_and_at", ["kind", "at"])
		.index("by_actorId_and_at", ["actorId", "at"])
		.index("by_actorId_and_personId_and_at", ["actorId", "personId", "at"])
		.index("by_personId_and_at", ["personId", "at"])
		.index("by_entity_and_at", ["entity", "at"])
		.index("by_related_and_at", ["related", "at"])
		.index("by_email", ["email"])
		.index("by_personId_and_slot_and_outcome_and_at", [
			"personId",
			"slot",
			"outcome",
			"at",
		])
		.index("by_personId_and_kind_and_at", ["personId", "kind", "at"])
		.index("by_module_and_actorId_and_at", ["module", "actorId", "at"])
		.index("by_module_and_personId_and_at", ["module", "personId", "at"])
		.index("by_page_and_at", ["page", "at"])
		.index("by_page_and_actorId_and_at", ["page", "actorId", "at"])
		.index("by_page_and_personId_and_at", ["page", "personId", "at"])
		.searchIndex("search_text", {
			searchField: "searchText",
			filterFields: ["module", "page", "actorId", "personId"],
		}),
	/**
	 * Per-person UI state that changes often (the last module route viewed).
	 * Kept off `people` on purpose: the roster queries are live subscriptions
	 * over `people`, and every write there re-runs them for every open board
	 * session.
	 */
	personState: defineTable({
		personId: v.id("people"),
		lastPath: v.string(),
	}).index("by_person", ["personId"]),
	purgeLog: defineTable({ at: v.number(), count: v.number() }),
	// The current anonymous headcount. One row; absent until the first update.
	// `updatedAt`: where accrual last stopped (the reset included).
	// `reportedAt`: the counter's last report, read by offline detection.
	// `offline`: set by the poll while the counter is silent past its limit;
	// any report clears it.
	occupancy: defineTable({
		count: v.number(),
		updatedAt: v.number(),
		reportedAt: v.number(),
		offline: v.optional(v.boolean()),
	}),
	// Delta event ids already applied, so a retried webhook counts once.
	// Kept for a day, then deleted by the hourly reset job.
	occupancyEvents: defineTable({ eventId: v.string() }).index("by_eventId", [
		"eventId",
	]),
	// One anonymous row per site day (04:00 → 04:00 Zurich), kept for trends.
	occupancyDays: defineTable({
		day: v.string(),
		peak: v.number(),
		peakAt: v.number(),
		personMinutes: v.number(),
		entries: v.optional(v.number()),
	}).index("by_day", ["day"]),
	// The Zurich weather: the look the theme wears (absent when none), its
	// intensity, and the wind in km/h rounded to 10. Written only on change.
	weather: defineTable({
		look: v.optional(weatherLookValidator),
		intensity: v.number(),
		wind: v.number(),
	}),
	// When the last good reading was taken. Apart from `weather`, so the
	// 15-minute check does not re-run `current`.
	weatherChecks: defineTable({ readAt: v.number() }),
	signatures: defineTable({
		personId: v.id("people"),
		email: v.string(),
		variant: signatureVariant,
		signedName: v.string(),
		company: v.optional(v.string()),
		agreementVersion: v.string(),
		agreementHash: v.string(),
		signedAt: v.number(),
		// Crypto-seal audit anchor (in-app signatures only): sha256 of the FINAL
		// sealed PDF bytes, plus the fingerprint of the self-signed cert that
		// sealed it. Optional so legacy/imported rows (sourceUrl) stay valid.
		signedPdfHash: v.optional(v.string()),
		certFingerprint: v.optional(v.string()),
		// In-app signatures store the rendered PDF in _storage (`fileId`).
		// Agreements imported from the legacy Notion DB instead carry only an
		// external link to the original document (`sourceUrl`) — the PDF lives in
		// a Google Drive we don't control, so exactly one of these is set.
		fileId: v.optional(v.id("_storage")),
		sourceUrl: v.optional(v.string()),
	})
		.index("by_person", ["personId"])
		.index("by_fileId", ["fileId"]),
	projects: defineTable({
		...projectFields,
		// Optional so erasing the creator (`purge.purgeEmail`) keeps the row.
		createdBy: v.optional(v.id("people")),
	}),
	tasks: defineTable({
		title: v.string(),
		description: v.optional(v.string()),
		status: taskStatus,
		assigneeIds: v.array(v.id("people")),
		projectId: v.optional(v.id("projects")),
		dueDate: v.optional(v.number()),
		// Optional so erasing the creator (`purge.purgeEmail`) keeps the row.
		createdBy: v.optional(v.id("people")),
	})
		.index("by_status", ["status"])
		.index("by_project", ["projectId"]),
	/**
	 * What the system has already told the board about, so a fault that lasts a
	 * week does not send seven identical emails.
	 *
	 * One row per alert `key` (an alert kind, or one lock), not per
	 * occurrence. `fingerprint` is a canonical description of the current
	 * fault — for a lock, what the board has to do about it — so a CHANGE in
	 * what is wrong re-alerts
	 * immediately while the same fault staying wrong only re-alerts on the
	 * re-nag interval. An empty fingerprint means "nothing is wrong", which is
	 * how the all-clear is detected and how the next outage gets a fresh alert
	 * rather than being suppressed as a repeat.
	 *
	 * A `job:<name>` row is the same state for the log: whether a frequent job's
	 * last entry said it failed (`lib/jobRun.ts`). It sends nobody a message.
	 */
	opsAlerts: defineTable({
		key: v.string(),
		fingerprint: v.string(),
		lastSentAt: v.number(),
	}).index("by_key", ["key"]),

	/**
	 * What is wrong with each configured lock, one row per lock, advanced by
	 * the 10-minute door poll (`lockFaults.advance`). What the board was told
	 * about it is in `opsAlerts`.
	 */
	lockFaults: defineTable({
		lockId: v.string(),
		name: v.string(),
		slot: v.optional(lockSlot),
		fault: lockFaultState,
		/** Whether the door still moves for the app's commands. */
		responding: v.boolean(),
		/** Attempts before this moment were made on a battery that has since
		 *  been changed, so they say nothing about the lock now. */
		attemptsSince: v.optional(v.number()),
		/** What the provider said at the last poll that read the lock: whether
		 *  it was online. Kept through a failed read. Absent on rows written
		 *  before this was stored, which are not known to be offline. */
		online: v.optional(v.boolean()),
		/** When `online` was read. Absent with `online`. */
		readAt: v.optional(v.number()),
	}),

	/**
	 * A cached door-health reading, so the Diagnostics card's poll does not fan
	 * a live provider round-trip out per viewer per minute. A single keyed row
	 * (`key: "doors"`); `doorHealth` serves it while `checkedAt` is within the
	 * TTL and refreshes it otherwise. The provider 429s under a burst, so bounding
	 * reads to ~one per TTL window is what keeps the poll safe.
	 */
	doorHealthCache: defineTable({
		key: v.string(),
		configured: v.number(),
		unavailable: v.array(
			v.object({
				lockId: v.string(),
				name: v.string(),
				serverState: v.number(),
			})
		),
		// A missing `locks` array is treated as a cache miss and refetched.
		locks: v.optional(
			v.array(
				v.object({
					lockId: v.string(),
					name: v.string(),
					online: v.boolean(),
					serverState: v.number(),
					// A lock without a condition was cached by an older
					// deploy: the row is treated as a cache miss.
					condition: v.optional(lockCondition),
					battery: v.optional(lockBattery),
				})
			)
		),
		checkedAt: v.number(),
	}).index("by_key", ["key"]),

	/**
	 * One cached web-analytics summary per range, shared by every board
	 * member. `summary` and `fetchedAt` are absent only while the first fetch
	 * for that range is in flight or every fetch for it has failed; `lastError`
	 * is cleared by the next success. `attemptedAt` is when a refresh last
	 * claimed the range, the clock of `REFRESH_GUARD_MS`.
	 */
	websiteAnalyticsSnapshots: defineTable({
		days: webAnalyticsRangeValidator,
		fetchedAt: v.optional(v.number()),
		summary: v.optional(webAnalyticsSummaryValidator),
		lastError: v.optional(webAnalyticsFailureValidator),
		attemptedAt: v.optional(v.number()),
	}).index("by_days", ["days"]),

	// Anonymous view counts (convex/appViews.ts). A day's salt and hits are
	// deleted by the nightly job; only per-day counts per key remain.
	viewSalts: defineTable({ day: v.string(), salt: v.string() }).index(
		"by_day",
		["day"]
	),
	viewHits: defineTable({
		day: v.string(),
		viewerHash: v.string(),
		key: v.string(),
	}).index("by_day_viewer_key", ["day", "viewerHash", "key"]),
	viewDaily: defineTable({
		day: v.string(),
		key: v.string(),
		...roleCountsValidator.fields,
	}).index("by_day_key", ["day", "key"]),
	// Distinct viewers per app build per day (convex/appViews.ts), kept 90 days.
	buildDaily: defineTable({
		day: v.string(),
		build: v.string(),
		viewers: v.number(),
	}).index("by_day_build", ["day", "build"]),
	viewSnapshots: defineTable({
		days: webAnalyticsRangeValidator,
		builtAt: v.number(),
		summary: viewSummaryValidator,
	}).index("by_days", ["days"]),

	/**
	 * Append-only log of what the app actually did on the lock account: key grants and
	 * revokes, and doors opened or locked from the app (`operation: "unlock"`
	 * / `"lock"`). Not
	 * personEvents: that table records the lifecycle/override that *scheduled*
	 * a reconcile, this one records what the provider was actually asked to do.
	 * No-ops (never had keys) are not written. Old rows may carry outcome
	 * `dry-run` (a GC revoke logged but not performed, from the retired GC
	 * pass). For unlocks this is the only per-person record: the provider's own log
	 * shows every app unlock under the one team-credential identity.
	 */
	doorLog: defineTable({
		at: v.number(),
		...doorLogRow.fields,
	})
		.index("by_at", ["at"])
		.index("by_personId_and_at", ["personId", "at"])
		.index("by_actor", ["actorId"])
		// Erasure finds rows written before `personId` was stored by address.
		.index("by_email", ["email"])
		// Exact lookup for the per-door app-action debounce: personId + slot +
		// outcome "ok", newest first. Replaces a 20-row recency scan matched on
		// free-text `detail` — see `doorInternal.doorActionContext`.
		.index("by_personId_and_slot_and_outcome_and_at", [
			"personId",
			"slot",
			"outcome",
			"at",
		]),

	// Last bolt position read per lockable door, shared by every viewer of the
	// Doors card so polling stays off the provider. See `doorActions.doorPosition`.
	doorPositionCache: defineTable({
		slot: lockSlot,
		position: doorPosition,
		checkedAt: v.number(),
		/** An accepted action cleared the row: `checkedAt` still says when, but
		 *  `position` is not a reading and is never served. */
		cleared: v.optional(v.boolean()),
	}).index("by_slot", ["slot"]),

	// When the provider last failed to read a lockable door's bolt, one row per
	// slot. The reads of the next `FRESH_MIN_AGE_MS` share that failure instead
	// of asking again; a successful read deletes it. Its own table, not a field
	// of `doorPositionCache`, because a failure can come with no cached position.
	doorReadFailures: defineTable({
		slot: lockSlot,
		failedAt: v.number(),
	}).index("by_slot", ["slot"]),

	chatSuggestions: defineTable({
		sourceKey: v.string(),
		kind: suggestionKind,
		status: suggestionStatus,
		payload: storedPayload,
		citedMessages: v.array(citedMessage),
		confidence: v.number(),
		firstSeenAt: v.number(),
		decidedAt: v.optional(v.number()),
		// Optional so erasing the decider keeps the row, as on events.
		decidedBy: v.optional(v.id("people")),
		eventId: v.optional(v.id("events")),
		/** Set when the board approves an opinion's slide: it leaves the TV then. */
		tvUntil: v.optional(v.number()),
		/** The bot's picture for a pending event, or the board's for an approved congrats. Deleted with the row, or when the row lets it go. */
		pictureId: v.optional(v.id("_storage")),
		/** Set once on the first board reclassification so undo and feedback know the bot's original kind. */
		originalKind: v.optional(suggestionKind),
		reclassifiedAt: v.optional(v.number()),
		reclassifiedBy: v.optional(v.id("people")),
	})
		.index("by_sourceKey", ["sourceKey"])
		.index("by_picture", ["pictureId"])
		.index("by_status_kind", ["status", "kind"])
		.index("by_status_firstSeenAt", ["status", "firstSeenAt"])
		.index("by_status_decidedAt", ["status", "decidedAt"])
		// Merge and erasure look up the rows a person decided.
		.index("by_decidedBy", ["decidedBy"]),
	/** One row: the chat bot's last heartbeat. */
	chatIngestStatus: defineTable({
		...chatStatus.fields,
		receivedAt: v.number(),
	}),
	/** Board corrections to chat extraction, kept 90 days and pulled nightly by chat-ingest. */
	chatFeedback: defineTable({
		sourceKey: v.string(),
		messageIds: v.array(v.string()),
		signal: v.union(
			v.literal("reclassified"),
			v.literal("locationEdited"),
			v.literal("rejected")
		),
		originalKind: suggestionKind,
		correctedKind: v.union(suggestionKind, v.literal("none")),
		originalPlace: v.optional(v.string()),
		correctedLocation: v.optional(v.string()),
		excerpt: v.string(),
		recordedAt: v.number(),
	})
		.index("by_recordedAt", ["recordedAt"])
		.index("by_signal_recordedAt", ["signal", "recordedAt"]),

	events: defineTable({
		name: v.string(),
		startsAt: v.number(),
		endsAt: v.number(),
		// Zoned source-of-truth (IXDTF strings via lib/time). Required as of the
		// deploy-2 flip: the prod backfill populated every existing row, and
		// `createEvent` always writes both, so no event lacks them.
		startsAtLocal: v.string(),
		endsAtLocal: v.string(),
		// Optional so erasing the creator (`purge.purgeEmail`) keeps the row.
		createdBy: v.optional(v.id("people")),
		createdAt: v.number(),
		// The two reminder jobs `notify/eventReminders` scheduled for this
		// event, so a later edit or delete can cancel them. Absent when the
		// reminder time had already passed.
		reminderJobIds: v.optional(
			v.object({
				startingSoon: v.optional(v.id("_scheduled_functions")),
				endingSoon: v.optional(v.id("_scheduled_functions")),
			})
		),
		description: v.optional(v.string()),
		// Off-site/partner venue; absent means J floor (the space).
		location: v.optional(v.string()),
		pictureId: v.optional(v.id("_storage")),
		// Where people sign up (a registration page); the TV slide's QR encodes it. Board only.
		link: v.optional(v.string()),
		showOnTv: v.optional(v.boolean()),
		/** Whether the board published the event on the public website. */
		showOnWebsite: v.optional(v.boolean()),
		/** Epoch cutoff for the TV; absent means `lib/tv/eventCutoff.tvCutoff`'s default. */
		tvUntil: v.optional(v.number()),
		/** The syncs `lib/tv/eventTransitions` scheduled at the event's start, end and TV cutoff, so the next sync or a delete can replace them. */
		tvTransitionJobIds: v.optional(
			v.object({
				starts: v.optional(v.id("_scheduled_functions")),
				ends: v.optional(v.id("_scheduled_functions")),
				cutoff: v.optional(v.id("_scheduled_functions")),
			})
		),
		/** The pending `tvEvents.syncEventSlide` job, so the next edit replaces it (`lib/tv/eventSync`). */
		tvSyncJobId: v.optional(v.id("_scheduled_functions")),
		/** Where the event's TV slide stands after the last sync (`lib/tv/eventTvStatus`); absent when the event is off the TV. */
		tvStatus: v.optional(
			v.union(v.literal("shown"), v.literal("full"), v.literal("waiting"))
		),
		/** Short plain reason for `tvStatus`: why a full event is left off, or "noPicture" for a shown one whose picture did not fit. */
		tvStatusDetail: v.optional(v.string()),
	})
		.index("by_picture", ["pictureId"])
		.index("by_showOnTv", ["showOnTv", "startsAt"])
		.index("by_showOnWebsite", ["showOnWebsite", "startsAt"])
		.index("by_tvStatus", ["tvStatus"]),
	eventAttendance: defineTable({
		personId: v.id("people"),
		eventId: v.id("events"),
		confirmedAt: v.number(),
	})
		.index("by_event", ["eventId"])
		.index("by_person", ["personId"])
		.index("by_person_event", ["personId", "eventId"]),
	/**
	 * One row per outstanding confirm link (application verify, visitor
	 * verify, event invite). A consumed row is kept until `expiresAt` so a
	 * repeat click can be told "already"; `purgeConfirmTokens` sweeps.
	 */
	confirmTokens: defineTable({
		/** SHA-256 hex of the raw token; the raw token lives only in the emailed link. */
		tokenHash: v.string(),
		purpose: confirmPurpose,
		personId: v.id("people"),
		eventId: v.optional(v.id("events")),
		expiresAt: v.number(),
		consumedAt: v.optional(v.number()),
		payload: v.optional(reapplyPayload),
	})
		.index("by_tokenHash", ["tokenHash"])
		.index("by_person_purpose", ["personId", "purpose"])
		.index("by_expiresAt", ["expiresAt"]),

	/**
	 * Google Safe Browsing's answer for one URL someone typed into the app.
	 * `checkedAt` absent: not checked yet. A row lives while some document
	 * still holds the URL (`linkRefs`); `lib/linkTriggers` deletes it with
	 * its last ref.
	 */
	linkVerdicts: defineTable({
		url: v.string(),
		threat: v.optional(v.string()),
		checkedAt: v.optional(v.number()),
	})
		.index("by_url", ["url"])
		.index("by_checkedAt", ["checkedAt"]),
	/** One document (`sourceId`, any table) holding one URL. */
	linkRefs: defineTable({ url: v.string(), sourceId: v.string() })
		.index("by_source", ["sourceId", "url"])
		.index("by_url", ["url"]),

	itemCategories: defineTable({
		name: v.string(),
		description: v.optional(v.string()),
	}).index("by_name", ["name"]),
	itemTypes: defineTable({
		name: v.string(),
		description: v.optional(v.string()),
		categoryId: v.id("itemCategories"),
	})
		.index("by_category", ["categoryId"])
		.index("by_category_and_name", ["categoryId", "name"]),
	items: defineTable({
		typeId: v.id("itemTypes"),
		assetTag: v.string(),
		description: v.optional(v.string()),
	})
		.index("by_assetTag", ["assetTag"])
		.index("by_type", ["typeId"]),

	/**
	 * One row per browser/device that enabled push. `endpoint` is unique per
	 * device; subscribing again from a shared device re-assigns the row to the
	 * signed-in person. Rows the push service reports gone (404/410) are deleted
	 * by `notify/channels/push`.
	 */
	pushSubscriptions: defineTable({
		personId: v.id("people"),
		endpoint: v.string(),
		p256dh: v.string(),
		auth: v.string(),
		userAgent: v.string(),
		createdAt: v.number(),
	})
		.index("by_person", ["personId"])
		.index("by_endpoint", ["endpoint"]),

	/**
	 * Every notification a person was sent, kept 90 days whatever their push
	 * and email switches say (`notify/inbox.ts`). `kind` is a plain string, not
	 * the kind union: removing a kind must not fail validation on rows that
	 * still carry it. `url` is an in-app path, so rows outlive a SITE_URL
	 * change. It is also the row's only link to what it is about, so deleting
	 * that thing finds its rows `by_url` (`perks.purgePerkNotifications`).
	 */
	notifications: defineTable({
		personId: v.id("people"),
		kind: v.string(),
		title: v.string(),
		body: v.string(),
		url: v.string(),
		createdAt: v.number(),
		readAt: v.optional(v.number()),
	})
		.index("by_personId_and_createdAt", ["personId", "createdAt"])
		.index("by_personId_and_readAt", ["personId", "readAt"])
		.index("by_createdAt", ["createdAt"])
		.index("by_url", ["url"]),

	/** Board members' handwriting PNGs for countersigning, uploaded by an operator. */
	boardSignatures: defineTable({
		slug: v.string(),
		fileId: v.id("_storage"),
	})
		.index("by_slug", ["slug"])
		.index("by_fileId", ["fileId"]),

	/**
	 * Board-editable space Wi-Fi credentials. A singleton: at most one row,
	 * read via `.first()` (no index needed). `lib/wifi.ts#readWifi` returns
	 * Err(WifiNotConfigured) when it is absent.
	 */
	wifiConfig: defineTable({
		ssid: v.string(),
		password: v.string(),
	}),

	/** Space TV slideshow: one row per slide, shown in `position` order. */
	tvSlides: defineTable({
		title: v.string(),
		kind: v.union(v.literal("image"), v.literal("html")),
		htmlText: v.optional(v.string()),
		fileId: v.optional(v.id("_storage")),
		durationSec: v.number(),
		position: v.number(),
		enabled: v.boolean(),
		updatedAt: v.number(),
	})
		.index("by_position", ["position"])
		.index("by_fileId", ["fileId"]),

	/** Slideshow settings. A singleton: at most one row, read via `.first()`. */
	tvConfig: defineTable({
		transition: v.union(
			v.literal("fade"),
			v.literal("slide"),
			v.literal("none")
		),
		/** Bumped on every slide/config change; the TV polls it. */
		version: v.number(),
		/** The show as canonical config.xml (`lib/tv/configXml.ts`). Absent until the first save or `migrateTvSlidesToConfig`. */
		xml: v.optional(v.string()),
		/** The zip of `xml` plus every `tvAssets` file, built by `tvPack.buildPack` for `packVersion`. */
		packFileId: v.optional(v.id("_storage")),
		packVersion: v.optional(v.number()),
		/** The pending `tvEvents.retryFullEvents` job a manual write scheduled, so a burst of writes schedules one (`lib/tv/eventRetry`). */
		eventRetryJobId: v.optional(v.id("_scheduled_functions")),
	}),

	/** The files of the TV pack (`slides/...`, `assets/...`), one blob each. */
	tvAssets: defineTable({
		path: v.string(),
		fileId: v.id("_storage"),
		size: v.number(),
		contentType: v.string(),
		/** Set on files an event slide owns. Manual edits and pack imports leave these rows alone. */
		sourceEventId: v.optional(v.id("events")),
		/** Set on files a chat suggestion's slide owns. Manual edits and pack imports leave these rows alone. */
		sourceSuggestionId: v.optional(v.id("chatSuggestions")),
	})
		.index("by_path", ["path"])
		.index("by_fileId", ["fileId"])
		.index("by_sourceEvent", ["sourceEventId"])
		.index("by_sourceSuggestion", ["sourceSuggestionId"]),

	/** Paired TVs. Auth is a bearer token; only its hash is stored. */
	tvDevices: defineTable({
		/** SHA-256 hex of the device token. The raw token exists only on the TV. */
		tokenHash: v.string(),
		label: v.string(),
		createdAt: v.number(),
		revokedAt: v.optional(v.number()),
		lastSeenAt: v.optional(v.number()),
		/** The weekly power schedule; absent means always on. */
		schedule: v.optional(v.array(scheduleDayValidator)),
		/** Bumped on every schedule save, so a TV refetches only on change. */
		scheduleVersion: v.optional(v.number()),
	}).index("by_tokenHash", ["tokenHash"]),

	/** Short-lived pairing attempts started by a TV and approved by a member. */
	tvPairings: defineTable({
		/** SHA-256 hex of the code in the QR link. */
		codeHash: v.string(),
		/** SHA-256 hex of the secret only the TV holds. */
		pollSecretHash: v.string(),
		expiresAt: v.number(),
		label: v.optional(v.string()),
		/** A board member approved it. */
		approved: v.optional(v.boolean()),
		/** The board member who approved it; the claim logs the device under them. Erasure strips it; a pairing names its approver until the sweep deletes it. */
		approvedBy: v.optional(v.id("people")),
		/** Set when the device token was handed to the TV; the row is then spent. */
		deviceId: v.optional(v.id("tvDevices")),
	})
		.index("by_approvedBy", ["approvedBy"])
		.index("by_codeHash", ["codeHash"])
		.index("by_pollSecretHash", ["pollSecretHash"])
		.index("by_expiresAt", ["expiresAt"]),

	/** CLI sign-in requests: the CLI asks, a signed-in board member approves on the web, and the approved poll mints the session. */
	cliLogins: defineTable({
		/** SHA-256 hex of the code in the login link. */
		codeHash: v.string(),
		/** SHA-256 hex of the secret only the CLI holds. */
		pollSecretHash: v.string(),
		/** The machine's name, `[A-Za-z0-9._-]`, at most 64 characters. */
		hostname: v.string(),
		/** The caller's IP, from `cf-connecting-ip`. Cleared when the poll spends the row. */
		ip: v.optional(v.string()),
		/** ISO country code: from Cloudflare's `cf-ipcountry` when the edge sent one, else from RDAP for the IP. Absent when neither knows it. */
		country: v.optional(v.string()),
		/** The RDAP network name, filled by a scheduled action; absent when the lookup failed. */
		network: v.optional(v.string()),
		createdAt: v.number(),
		expiresAt: v.number(),
		/** The board member who approved it. */
		approvedBy: v.optional(v.id("people")),
		denied: v.optional(v.boolean()),
		/** The board member who denied it. */
		deniedBy: v.optional(v.id("people")),
		/** Set when the poll mints the session; the row is then spent. */
		sessionId: v.optional(v.string()),
	})
		.index("by_codeHash", ["codeHash"])
		.index("by_pollSecretHash", ["pollSecretHash"])
		.index("by_expiresAt", ["expiresAt"])
		.index("by_sessionId", ["sessionId"]),

	/**
	 * Deals J floor negotiated with partners. `validUntil` is an inclusive
	 * Zurich date (`lib/perks#isPerkExpired`); absent, the perk never expires.
	 * `link` is stored as `normalizeHttpUrl` returns it. `createPerk` requires
	 * `contactId`, but it is optional here so that erasing the contact strips
	 * it and keeps the perk.
	 */
	perks: defineTable({
		partner: v.string(),
		title: v.string(),
		terms: v.string(),
		category: perkCategory,
		link: v.optional(v.string()),
		validUntil: v.optional(v.string()),
		contactId: v.optional(v.id("people")),
		// Optional so erasing the creator (`purge.purgeEmail`) keeps the row.
		createdBy: v.optional(v.id("people")),
		createdAt: v.number(),
	})
		// Each person id leads an index, so merge and erasure look rows up
		// instead of scanning the table (`lib/peopleRefs`).
		.index("by_contactId", ["contactId"])
		.index("by_createdBy", ["createdBy"])
		// The daily expiry reminder reads one end date (`notify/perkReminders`).
		.index("by_validUntil", ["validUntil"]),

	/**
	 * A person asking for a perk. `personId` is the requester, so erasing
	 * them deletes the row. `note` is their optional message, trimmed and
	 * never edited after sending. Only the board sees `status`.
	 */
	perkRequests: defineTable({
		perkId: v.id("perks"),
		personId: v.id("people"),
		requestedAt: v.number(),
		note: v.optional(v.string()),
		status: perkRequestStatus,
		statusAt: v.number(),
		statusById: v.optional(v.id("people")),
	})
		.index("by_personId_and_perkId", ["personId", "perkId"])
		.index("by_perkId_and_requestedAt", ["perkId", "requestedAt"])
		.index("by_requestedAt", ["requestedAt"])
		.index("by_status", ["status", "requestedAt"])
		.index("by_statusById", ["statusById"]),

	/** Emails sent per provider quota window (`day:YYYY-MM-DD`,
	 *  `month:YYYY-MM`, UTC). Written only by `emailQuota.ts`. */
	emailQuota: defineTable({
		window: v.string(),
		startsAt: v.number(),
		used: v.number(),
	})
		.index("by_window", ["window"])
		.index("by_startsAt", ["startsAt"]),

	/**
	 * A CLI command waiting for a board member's approval (`cli/approvals.ts`).
	 * `items` are the calls the approval covers, each with its canonical args
	 * JSON, so a call matches only the exact args that were approved. Rows
	 * expire 10 minutes after the request; a daily job deletes them a week on.
	 */
	cliApprovals: defineTable({
		requesterPersonId: v.id("people"),
		sessionId: v.string(),
		items: v.array(
			v.object({
				command: v.string(),
				argsJson: v.string(),
				label: v.string(),
				status: v.union(v.literal("open"), v.literal("used")),
				// The card a held call shows (`cli/heldCard.ts`), as JSON. Optional: a
				// decided or expired approval keeps no record data (`withoutCard`).
				cardJson: v.optional(v.string()),
			})
		),
		state: v.union(
			v.literal("pending"),
			v.literal("approved"),
			v.literal("denied"),
			v.literal("expired"),
			v.literal("done")
		),
		createdAt: v.number(),
		expiresAt: v.number(),
	})
		.index("by_requester", ["requesterPersonId", "createdAt"])
		.index("by_sessionId", ["sessionId"])
		.index("by_expiresAt", ["expiresAt"]),
});
