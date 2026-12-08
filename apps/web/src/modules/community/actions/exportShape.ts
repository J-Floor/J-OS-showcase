import type { PersonRow } from "../../../../convex/people.ts";

type Rosters = {
	applications: readonly PersonRow[];
	members: readonly PersonRow[];
	guests: readonly PersonRow[];
};

/** The person's own fields, as stored. */
type ExportedPersonFields = Pick<
	PersonRow,
	| "firstName"
	| "lastName"
	| "email"
	| "phone"
	| "tier"
	| "stage"
	| "formerReason"
	| "vertical"
	| "venture"
	| "hostedBy"
>;

type ExportRow = ExportedPersonFields & {
	/** The access window and submission time, as ISO strings. */
	accessFrom?: string;
	accessUntil?: string;
	submittedAt?: string;
	score?: number;
	notes?: { author?: string; at: string; text: string }[];
};

/** Bucket rows into `{ groupKey: rows[] }`. */
function groupBy<Value>(
	rows: readonly Value[],
	keyFunction: (row: Value) => string
): Record<string, Value[]> {
	const out: Record<string, Value[]> = {};
	for (const row of rows) {
		const key = keyFunction(row);
		out[key] ??= [];
		out[key].push(row);
	}
	return out;
}

function iso(ms: number | undefined): string | undefined {
	return ms === undefined ? undefined : new Date(ms).toISOString();
}

/** The row's fields before empty ones are dropped: each is its final type or
 *  absent, so a field that drifts from {@link ExportRow} stops compiling. */
type ExportDraft = { [Key in keyof ExportRow]: ExportRow[Key] | undefined };

/** Drop undefined and empty-string values, keeping key order. */
function compact(out: ExportDraft): ExportRow {
	const kept = Object.entries(out).filter(
		([, value]) => value !== undefined && value !== ""
	);
	return Object.fromEntries(kept) as ExportRow;
}

/** Lightweight row: only what a reader needs, undefined/empty fields omitted. */
export function toExportRow(row: PersonRow): ExportRow {
	const notes = (row.board?.noteLog ?? []).map((note) => {
		const author =
			note.authorId === undefined
				? undefined
				: row.noteAuthorNames[note.authorId];
		return {
			...(author === undefined ? {} : { author }),
			at: new Date(note.at).toISOString(),
			text: note.text,
		};
	});
	const out: ExportDraft = {
		firstName: row.firstName,
		lastName: row.lastName,
		email: row.email,
		phone: row.phone,
		tier: row.tier,
		stage: row.stage,
		// Stale after re-admission (see derive.ts); only meaningful on formers.
		// tsgolint-disable-next-line no-domain-decisions -- exports formerReason only on former rows, where derive.ts says it means something
		formerReason: row.tier === "former" ? row.formerReason : undefined,
		accessFrom: iso(row.accessFrom),
		accessUntil: iso(row.accessUntil),
		submittedAt: iso(row.submittedAt),
		vertical: row.vertical?.length ? row.vertical : undefined,
		venture: row.venture,
		hostedBy: row.hostName,
		score: row.board?.score,
		notes: notes.length ? notes : undefined,
	};
	return compact(out);
}

function mapGroups<Value, Mapped>(
	rows: readonly Value[],
	keyFunction: (row: Value) => string,
	mapRow: (row: Value) => Mapped
): Record<string, Mapped[]> {
	return Object.fromEntries(
		Object.entries(groupBy(rows, keyFunction)).map(([key, value]) => [
			key,
			value.map((row) => mapRow(row)),
		])
	);
}

function buildDoc(
	rosters: Rosters,
	mapRow: (row: PersonRow) => unknown
): string {
	const doc = {
		applications: mapGroups(
			rosters.applications,
			(row) => `${row.tier}.${row.stage}`,
			mapRow
		),
		members: mapGroups(rosters.members, (row) => row.group, mapRow),
		guests: mapGroups(rosters.guests, (row) => row.group, mapRow),
	};
	return JSON.stringify(doc, null, 2);
}

/** Lightweight grouped export of all three rosters. */
export function buildLightExport(rosters: Rosters): string {
	return buildDoc(rosters, (row) => toExportRow(row));
}

/** Raw rows as queried. */
export function buildFullExport(rosters: Rosters): string {
	return buildDoc(rosters, (row) => row);
}
