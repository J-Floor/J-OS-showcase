/**
 * The value of a `ctx.db.patch` on a document type. Convex removes a field
 * that is set to `undefined`, so an explicit `undefined` on an optional field
 * is a deliberate clear. Under `exactOptionalPropertyTypes` a plain
 * `Partial<Doc>` rejects it. This is Convex's own patch shape (its `PatchValue`,
 * which is not exported), so it accepts the same values `ctx.db.patch` does.
 */
export type DocPatch<Doc> = {
	[Field in keyof Doc]?: undefined extends Doc[Field]
		? Doc[Field] | undefined
		: Doc[Field];
};

/** `Fields` without its `undefined`-valued fields, typed for exact-optional targets. */
type DefinedFields<Fields> = {
	[Field in keyof Fields]?: Exclude<Fields[Field], undefined>;
};

function isDefined<Value>(value: Value): value is Exclude<Value, undefined> {
	return value !== undefined;
}

/** A copy of `fields` without the keys whose value is `undefined`. */
export function definedFields<Fields extends object>(
	fields: Fields
): DefinedFields<Fields> {
	const defined: DefinedFields<Fields> = {};
	for (const key in fields) {
		const value = fields[key];
		if (isDefined(value)) defined[key] = value;
	}
	return defined;
}

/** `Fields` without its `undefined` and `null` fields, typed for exact-optional targets. */
type PresentFields<Fields> = {
	[Field in keyof Fields]?: Exclude<Fields[Field], null | undefined>;
};

function isPresent<Value>(
	value: Value
): value is Exclude<Value, null | undefined> {
	return value !== undefined && value !== null;
}

/** A copy of `fields` without the keys whose value is `undefined` or `null`:
 *  for a document insert, where a null optional field is left unset. */
export function presentFields<Fields extends object>(
	fields: Fields
): PresentFields<Fields> {
	const present: PresentFields<Fields> = {};
	for (const key in fields) {
		const value = fields[key];
		if (isPresent(value)) present[key] = value;
	}
	return present;
}
