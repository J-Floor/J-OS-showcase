import type { CommandPaletteItem } from "@j-os/design-system";
import { Show, createEffect, type JSX } from "solid-js";

import { useAbility } from "../../lib/ability.tsx";
import {
	canView,
	slugOf,
	type EntityDescriptor,
} from "../../shared/entity/entityDescriptor.ts";
import { warmPeek } from "../../shared/entity/lazyPeek.tsx";
import { useOpenEntity } from "../../shared/entity/openEntity.ts";
import { peekValue } from "../../shared/entity/peekParam.ts";
import { useRowPrefetch } from "../../shared/entity/useRowPrefetch.ts";
import type { EntityRow } from "../../shared/types.ts";
import { descriptorModule, prefetchModule } from "../prefetchModule.ts";

/** Hands over a source's items, `undefined` while its rows load. */
export type Emit = (items: CommandPaletteItem[] | undefined) => void;

/**
 * Emits the descriptor's live rows as palette items. Split out from
 * `EntitySource` so `useRows()` (and whatever query it wraps) is only ever
 * constructed by `<Show>` once the ability check has already passed — a
 * conditional `if` inside `EntitySource` itself would still call `useRows()`
 * during that one component-body pass, since Solid components run their body
 * once and never re-invoke it when a signal it plainly read changes.
 */
function EntitySourceRows<Row extends EntityRow>(props: {
	descriptor: EntityDescriptor<Row>;
	emit: Emit;
}): JSX.Element {
	// One-time setup, not a reactive prop read: `descriptor` is fixed for this
	// component instance (a different descriptor mounts a different `<Show>`
	// child), and `useRows()` is a hook factory that must be called exactly
	// once during setup, like `useQuery` itself.
	const openEntity = useOpenEntity();
	// tsgolint-disable-next-line solid-reactivity -- one-time hook-factory call, not a reactive prop read
	const rows = props.descriptor.useRows();
	// tsgolint-disable-next-line solid-reactivity -- the descriptor is fixed for this instance
	const prefetchRow = useRowPrefetch(props.descriptor);

	createEffect(() => {
		const desc = props.descriptor;
		props.emit(
			rows()?.map((row) => ({
				value: peekValue(desc, slugOf(desc, row)),
				label: desc.label(row),
				group: desc.group,
				icon: desc.icon,
				keywords: desc.keywords?.(row),
				detail: desc.detail?.(row),
				searchOnly: desc.searchOnly ?? true,
				onSelect: () => {
					openEntity(desc, slugOf(desc, row));
				},
				onHighlight: () => {
					const module = descriptorModule(desc);
					if (module) prefetchModule(module);
					warmPeek(desc);
					prefetchRow(row);
				},
			}))
		);
	});
	return null;
}

/**
 * Generic command-palette source for one entity descriptor — replaces the
 * per-module `PeopleSource`/`WorkSource`/`EventsSource`. Gated on the
 * descriptor's own ability, exactly like those did: a role that cannot
 * `desc.ability.action` `desc.ability.subject` never mounts `useRows()`, so
 * its query is never subscribed and it never emits.
 */
export function EntitySource<Row extends EntityRow>(props: {
	descriptor: EntityDescriptor<Row>;
	emit: Emit;
}): JSX.Element {
	const ability = useAbility();
	return (
		<Show when={canView(ability(), props.descriptor)}>
			<EntitySourceRows descriptor={props.descriptor} emit={props.emit} />
		</Show>
	);
}
