import type { JSX } from "solid-js";

import type { Doc } from "../../../../convex/_generated/dataModel";
import type { PageCardRecord } from "../../../../convex/cli/heldCard.ts";
import {
	type CliCards,
	cliModeOf,
	valuesOf,
} from "../../../shared/entity/cardEntry.ts";
import { fixedField } from "../../../shared/entity/cardMode.tsx";
import { ProjectRows, type ProjectField } from "../sheets/ProjectFieldRows.tsx";

/** A held project call's card: the fields the call names, as text, with old → new where it changed one. */
function ProjectCliCard(props: { record: PageCardRecord }): JSX.Element {
	function values(): Partial<Doc<"projects">> {
		return valuesOf<Doc<"projects">>(props.record);
	}
	return (
		<ProjectRows
			fields={{
				name: fixedField(values().name ?? ""),
				leaderId: fixedField(values().leaderId ?? null),
				startDate: fixedField(values().startDate ?? null),
				endDate: fixedField(values().endDate ?? null),
				description: fixedField(values().description ?? null),
			}}
			resetKey={undefined}
			people={[]}
			mode={cliModeOf<ProjectField>(props.record)}
			names={props.record.names}
		/>
	);
}

export const PROJECT_CLI_CARDS: CliCards = {
	"projects.create": ProjectCliCard,
	"projects.update": ProjectCliCard,
	"projects.remove": ProjectCliCard,
};
