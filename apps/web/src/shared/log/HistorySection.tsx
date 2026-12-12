import { Accordion, Button } from "@j-os/design-system";
import { Show, type JSX } from "solid-js";

import type { EntityTable } from "../../../convex/lib/activity/entry.ts";
import { Can } from "../../lib/ability.tsx";
import { SheetSection } from "../entity/SheetSection.tsx";

import { logUrl } from "./logLinks.ts";
import { LogView } from "./LogView.tsx";

const HISTORY = "history";

/** The tables a sheet's History can read: each sheet's own record. Type-only,
 *  so this file pulls in no runtime code from the backend. */
type HistoryTable = Extract<
	EntityTable,
	| "items"
	| "itemTypes"
	| "itemCategories"
	| "perks"
	| "perkRequests"
	| "events"
	| "tasks"
	| "projects"
	| "tvSlides"
>;

/** A record's history in the activity log, as a closed accordion section with
 *  "Open in log" beside it. `id` is the record's id, undefined while there is
 *  no record yet, and then nothing renders. Board only. The accordion is
 *  `lazyMount`, so the log mounts (and subscribes) on the first open, not
 *  while the section is closed; the collapse keeps its animation. */
export function HistorySection(props: {
	table: HistoryTable;
	id: string | undefined;
}): JSX.Element {
	function entity(): string | undefined {
		return props.id === undefined
			? undefined
			: `${props.table}:${props.id}`;
	}
	return (
		<Show when={entity()}>
			{(key) => (
				<Can I="view" the="Log">
					<Accordion.Root multiple lazyMount>
						<SheetSection value={HISTORY} title="History">
							<LogView source={{ subject: { entity: key() } }} />
							<div>
								<Button
									as="a"
									href={logUrl({ entity: key() })}
									variant="tertiary"
								>
									Open in log
								</Button>
							</div>
						</SheetSection>
					</Accordion.Root>
				</Can>
			)}
		</Show>
	);
}
