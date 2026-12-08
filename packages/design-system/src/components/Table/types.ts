import type {
	AccessorColumnDef,
	DisplayColumnDef,
} from "@tanstack/solid-table";

import type { DistributiveOmit } from "../../utils/types.ts";

/**
 * How wide a column is.
 *
 * A bare number is a pixel width. `"content"` is exactly as wide as the
 * column's widest cell, header included. The object form combines a floor, a
 * ceiling and a share of the leftover width: `{ min: 200 }` never drops below
 * 200px and takes an equal share of what is left; `{ min: "content" }` never
 * drops below its widest cell. `weight` defaults to 1.
 *
 * Omitted, a column is `{ min: "content" }`. A bare `{ weight }` compiles to
 * `minmax(0, Nfr)` and may shrink below its content.
 *
 * `max` requires `min`: a capped track compiles to `minmax(min, max)`, which
 * has no `fr` component, so a `weight` beside a `max` is ignored. Requiring
 * the floor keeps it written down instead of an unstated 0.
 *
 * Ported from EmboUI's `columnTracks.ts` (#414), plus the `"content"` floor.
 */
export type ColumnSize =
	| number
	| "content"
	| { min: number | "content"; max?: number; weight?: number }
	| { min?: undefined; max?: undefined; weight: number };

/** The primitive values an enum filter can compare. */
export type EnumValue = string | number | boolean;

/**
 * One entry in a column's `enumOptions`: a label and the stored value(s) it
 * stands for. `value` takes an array when several raw values render as the
 * same label and should therefore be one filter entry.
 */
export type EnumOption<Value = string> = {
	readonly label: string;
	readonly value: Value | readonly Value[];
};

/**
 * The values a filter can actually compare. Anything else (an object field,
 * or a row type too loose to resolve) falls back to `string`.
 */
type EnumValueFor<Value> = [Extract<NonNullable<Value>, EnumValue>] extends [
	never,
]
	? string
	: Extract<NonNullable<Value>, EnumValue>;

/**
 * The enum arm for an `accessorKey` column, distributed over the row's keys,
 * so an option's `value` is bound to the field the column reads.
 *
 * Shallow keys (`keyof Data`), not EmboUI's `DeepKeys`: `DeepKeys` over a
 * wide document type is a union TypeScript refuses to represent
 * (TS2590), and no column here reads a dotted path.
 */
type EnumByAccessorKey<Data> = {
	[Key in keyof Data & string]: {
		readonly dataType: "enum";
		readonly accessorKey: Key;
		readonly enumOptions: readonly EnumOption<EnumValueFor<Data[Key]>>[];
	};
}[keyof Data & string];

/** The enum arm for an `accessorFn` column: nothing to bind the options to. */
type EnumByAccessorFunction = {
	readonly dataType: "enum";
	readonly accessorKey?: never;
	readonly enumOptions: readonly EnumOption<EnumValue>[];
};

type NonEnumDataType = {
	readonly dataType: "string" | "number" | "boolean" | "date" | "time";
	readonly enumOptions?: never;
};

type DataTypeFor<Data> =
	| NonEnumDataType
	| EnumByAccessorKey<Data>
	| EnumByAccessorFunction;

/**
 * The row-agnostic `dataType` surface: what a processed column carries in its
 * `meta` at runtime. Drives the filter predicate and the filter popover body.
 */
export type DataType =
	| NonEnumDataType
	| {
			readonly dataType: "enum";
			readonly enumOptions: readonly EnumOption<EnumValue>[];
	  };

/** TanStack's numeric sizing. `size` is replaced by {@link ColumnSize}; a
 *  bound is part of the size (`{ min: 250 }`), so `minSize`/`maxSize` go. */
type TanStackSizingKeys = "size" | "minSize" | "maxSize";

/** Fields this table adds to every column kind. */
type ColumnExtras<Data> = {
	/**
	 * When true, clicking cells in this column will not trigger onRowClick.
	 * Useful for columns with interactive elements (buttons, inputs, etc.).
	 */
	disableRowClick?: boolean | undefined;
	/** How wide the column is. Omitted means `{ min: "content" }`. */
	size?: ColumnSize | undefined;
	/**
	 * The text the cell shows for a row, for sizing a content column. `false`
	 * measures the header only: for free text that wraps or a widget.
	 * Omitted, an enum column measures its option labels and any other column
	 * its value when that is a string or a number.
	 *
	 * Must be a pure function of the row: a row is measured again only when
	 * its data changes, so text that also depends on the clock (a relative
	 * "in 3 days") goes stale. Set `measureVolatile` for that.
	 */
	measureText?: (((row: Data) => string) | false) | undefined;
	/**
	 * The column's text depends on more than the row (the current time), so
	 * every row is measured again on every measuring pass, that is on every
	 * data push, not on a timer. Widths still only grow.
	 */
	measureVolatile?: true | undefined;
	/**
	 * The text that heads a group when the table groups by this column. Read
	 * from the group's first row. Omitted, an enum column shows its option
	 * label and any other column its raw value. Lets a column group on an id
	 * while naming the group, so two rows that share a name stay two groups.
	 */
	groupLabel?: ((row: Data) => string) | undefined;
	/** Nested header columns are not supported. */
	columns?: never;
};

/** A display column may omit `dataType`. */
export type NoDataType = {
	readonly dataType?: undefined;
	readonly enumOptions?: never;
};

/** Keeps accessor columns strict: one that forgot its `dataType` cannot fall
 *  through to the display arm. */
type NoAccessor = {
	accessorKey?: never;
	accessorFn?: never;
};

/**
 * A TanStack column definition with this table's additions.
 *
 * - Accessor columns (`accessorKey`/`accessorFn`) require `dataType`, and an
 *   `enum` additionally requires `enumOptions` bound to the accessed field.
 * - Display columns (`{ id, header, cell }`) may omit `dataType`.
 *
 * Ported from EmboUI's `CustomColumnDef` (`@tanstack/react-table` →
 * `@tanstack/solid-table`), without group columns.
 */
export type JfColumnDefinition<
	Data extends Record<string, unknown>,
	Value = unknown,
> = JfColumnDefinitionWithout<Data, never, Value>;

/** The display arm of a column definition: `dataType` is optional there. */
type DisplayColumnArm<
	Data extends Record<string, unknown>,
	Value = unknown,
	Keys extends PropertyKey = never,
> = DistributiveOmit<DisplayColumnDef<Data, Value>, TanStackSizingKeys | Keys> &
	(DataType | NoDataType) &
	NoAccessor &
	ColumnExtras<Data>;

/**
 * A {@link JfColumnDefinition} without the TanStack keys `Keys`.
 *
 * The keys come off TanStack's definition before the row-bound `dataType`
 * arms join it. An `Omit` over the joined type cannot resolve its properties
 * while the row type is generic, so the result would no longer spread back
 * into a {@link JfColumnDefinition}.
 */
export type JfColumnDefinitionWithout<
	Data extends Record<string, unknown>,
	Keys extends PropertyKey,
	Value = unknown,
> =
	| (DistributiveOmit<
			AccessorColumnDef<Data, Value>,
			TanStackSizingKeys | Keys
	  > &
			DataTypeFor<Data> &
			ColumnExtras<Data>)
	| DisplayColumnArm<Data, Value, Keys>;

/**
 * A {@link JfColumnDefinition} with the row-agnostic {@link DataType} in
 * place of the enum arm bound to the accessed field. Every column definition
 * is one. The table reads columns through it: its properties resolve while
 * the row type is generic, so a column spreads into a TanStack definition.
 */
export type RowAgnosticColumnDefinition<Data extends Record<string, unknown>> =
	| (DistributiveOmit<AccessorColumnDef<Data>, TanStackSizingKeys> &
			DataType &
			ColumnExtras<Data>)
	| DisplayColumnArm<Data>;
