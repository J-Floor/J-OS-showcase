import type { Accessor } from "solid-js";

import { createEntityPatch } from "./createEntityPatch.ts";

/** The saved fields of one existing row: each change is written at once, to
 *  the row `id` names when the change was made. Mount it only where a row
 *  exists, so `id` is never undefined. */
export function createSavedPatch<
	RowId extends string,
	Patch extends object,
>(options: {
	id: Accessor<RowId>;
	update: (args: { id: RowId } & Patch) => Promise<unknown>;
	isOpen: Accessor<boolean>;
}) {
	return createEntityPatch<Patch, RowId>({
		key: options.id,
		write: (rowId, change) => options.update({ id: rowId, ...change }),
		isOpen: options.isOpen,
	});
}
