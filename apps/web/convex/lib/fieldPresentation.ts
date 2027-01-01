// How a value reads, declared once per field name. The CLI manifest carries this map, and the
// CLI formats every value through it (apps/cli/src/output.ts), so the CLI keeps no field-name
// rules of its own. A field the map does not name prints as the server sent it.
//
// Field names are unique enough across the schema that one name has one kind. A name with two
// meanings is a schema bug to report, not a reason to split the map per command. The test in
// `fieldPresentation.test.ts` checks every definition of each name, and lists each known collision
// that is allowed with its reason.
//
// The CLI's manifest reader (`isFieldMap` in apps/cli/src/manifest.ts) refuses the whole manifest
// on a kind it does not know. Adding a kind needs `MIN_CLI_VERSION` (apps/web/convex/cli/manifestBuild.ts)
// bumped with it.

/** How a value reads:
 *  - `time`: epoch milliseconds, an instant. Shown in the site's zone, with the date and time.
 *  - `date`: epoch milliseconds at UTC midnight. Shown as a date only.
 *  - `zoned`: an IXDTF string (`…[Europe/Zurich]`). Shown as the date and time it names.
 *  - `enum`: one of a fixed set of values. Shown with its label, not the raw value.
 *  - `person`: the id of a board member or guest. Never printed bare; the server sends the name beside it.
 *  - `id`: the id of another record. Never printed bare; shown only in `--full`.
 *  - `hidden`: internal (job ids, cursors, auth and session ids, secrets, raw objects). Only in `--full`. */
export type FieldKind =
	| "time"
	| "date"
	| "zoned"
	| "enum"
	| "person"
	| "id"
	| "hidden";

const TIME_FIELDS = [
	"_creationTime",
	"accessFrom",
	"accessUntil",
	"actuatedAt",
	"activatedAt",
	"at",
	"attemptedAt",
	"attemptsSince",
	"before",
	"builtAt",
	"checkedAt",
	"completedAt",
	"confirmedAt",
	"consumedAt",
	"createdAt",
	"decidedAt",
	"deniedAt",
	"doorsIntroSeenAt",
	"endsAt",
	"expiresAt",
	"failedAt",
	"fetchedAt",
	"firstSeenAt",
	"guestExpiryRemindedFor",
	"lastMessageAt",
	"lastRunAt",
	"lastSeenAt",
	"lastSentAt",
	"normalSince",
	"peakAt",
	"readAt",
	"receivedAt",
	"reclassifiedAt",
	"recordedAt",
	"requestedAt",
	"reportedAt",
	"revokedAt",
	"sentAt",
	"signedAt",
	"since",
	"stageSince",
	"startsAt",
	"statusAt",
	"submittedAt",
	"tvUntil",
	"until",
	"updatedAt",
	"verifiedAt",
];

const DATE_FIELDS = ["dueDate", "endDate", "startDate", "validUntil"];

/** `tvUntilLocal` is a manifest argument (events.update), not a schema field. */
const ZONED_FIELDS = [
	"accessUntilLocal",
	"endsAtLocal",
	"startsAtLocal",
	"tvUntilLocal",
];

const ENUM_FIELDS = [
	"actor",
	"actuation",
	"category",
	"day",
	"days",
	"eventKind",
	"formerOf",
	"formerReason",
	"fundingStage",
	"kind",
	"module",
	"operation",
	"outcome",
	"override",
	"position",
	"productStage",
	"provenance",
	"purpose",
	"signedVariants",
	"slot",
	"stage",
	"state",
	"status",
	"suggestionKind",
	"tier",
	"transition",
	"trigger",
	"tvStatus",
	"variant",
	"vertical",
	"via",
];

const PERSON_FIELDS = [
	"actorId",
	"approvedBy",
	"assigneeIds",
	"authorId",
	"byId",
	"contactId",
	"createdBy",
	"decidedBy",
	"deniedBy",
	"hostedById",
	"founderId",
	"leaderId",
	"personId",
	"reclassifiedBy",
	"senderId",
	"requesterPersonId",
	"statusById",
];

const ID_FIELDS = [
	"categoryId",
	"deviceId",
	"eventId",
	"matchedEventId",
	"perkId",
	"perkRequestId",
	"projectId",
	"sourceEventId",
	"sourceSuggestionId",
	"typeId",
];

// `cutoff`, `ends`, `endingSoon`, `starts` and `startingSoon` are not top-level fields: they are the
// keys of the id records `tvTransitionJobIds` and `reminderJobIds`, and the id test needs every
// id-typed name mapped. They stay here for that reason.
const HIDDEN_FIELDS = [
	"agreementHash",
	"argsJson",
	"auth",
	"authUserId",
	"certFingerprint",
	"codeHash",
	"cutoff",
	"digestCursor",
	"door",
	"doorUserId",
	"endpoint",
	"ends",
	"endingSoon",
	"eventRetryJobId",
	"fileId",
	"fingerprint",
	"packFileId",
	"p256dh",
	"password",
	"pictureId",
	"pollSecretHash",
	"reminderJobIds",
	"salt",
	"sessionId",
	"signedPdfHash",
	"sourceKey",
	"starts",
	"startingSoon",
	"tokenHash",
	"tvSyncJobId",
	"tvTransitionJobIds",
	"userAgent",
	"viewerHash",
];

/** The field names of each kind. A name sits under one kind only. */
export const FIELD_GROUPS: Readonly<Record<FieldKind, readonly string[]>> = {
	time: TIME_FIELDS,
	date: DATE_FIELDS,
	zoned: ZONED_FIELDS,
	enum: ENUM_FIELDS,
	person: PERSON_FIELDS,
	id: ID_FIELDS,
	hidden: HIDDEN_FIELDS,
};

/** Every named field and its kind. Keep in step with the schema: the test in
 *  `fieldPresentation.test.ts` fails when a schema field is missing or a name has no field. */
export const FIELD_PRESENTATION: Readonly<Record<string, FieldKind>> =
	Object.fromEntries(
		(Object.keys(FIELD_GROUPS) as FieldKind[]).flatMap((kind) =>
			FIELD_GROUPS[kind].map((name): [string, FieldKind] => [name, kind])
		)
	);
