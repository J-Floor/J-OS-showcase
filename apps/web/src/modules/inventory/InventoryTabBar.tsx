import { Tabs } from "@j-os/design-system";
import { useNavigate } from "@solidjs/router";
import { For } from "solid-js";

import { Can, useCan } from "../../lib/ability.tsx";
import { ActionButton } from "../../shared/actions/ActionButton.tsx";
import { RowActionButton } from "../../shared/actions/RowActions.tsx";
import { bindKeysOf } from "../../shared/actions/sheetActions.tsx";
import { PAGE_TARGET } from "../../shared/actions/shortcuts.ts";
import { viewLogAction } from "../../shared/log/ViewLogAction.ts";

import type { createInventoryPageActions } from "./inventoryActions.ts";
import { INVENTORY_TABS } from "./inventoryTabs.ts";

/** The tab triggers, and each tab's header actions: print and scan and new
 *  item on Items, a "new" button on the other two. Every button is fed by the
 *  page's action descriptors, the same ones its keys run. */
export function InventoryTabBar(props: {
	actions: ReturnType<typeof createInventoryPageActions>;
}) {
	const viewLog = viewLogAction("inventory", {
		can: useCan(),
		navigate: useNavigate(),
	});
	bindKeysOf([viewLog]).toPage("inventory-view-log");
	return (
		<Tabs.Bar>
			<Tabs.List>
				<For each={INVENTORY_TABS}>
					{(entry) => (
						<Tabs.Trigger value={entry.tab}>
							{entry.label}
						</Tabs.Trigger>
					)}
				</For>
			</Tabs.List>
			<Tabs.Actions value="items">
				<RowActionButton
					action={props.actions.printList}
					row={PAGE_TARGET}
				/>
				<ActionButton
					action={props.actions.scan}
					target={PAGE_TARGET}
					variant="secondary"
					iconOnPhone
				/>
				<ActionButton
					action={props.actions.newItem}
					target={PAGE_TARGET}
				/>
			</Tabs.Actions>
			<Tabs.Actions value="types">
				<ActionButton
					action={props.actions.newType}
					target={PAGE_TARGET}
				/>
			</Tabs.Actions>
			<Tabs.Actions value="categories">
				<ActionButton
					action={props.actions.newCategory}
					target={PAGE_TARGET}
				/>
			</Tabs.Actions>
			<Can I="view" the="Log">
				<Tabs.Actions>
					<ActionButton
						action={viewLog}
						target={PAGE_TARGET}
						variant="tertiary"
						iconOnPhone
					/>
				</Tabs.Actions>
			</Can>
		</Tabs.Bar>
	);
}
