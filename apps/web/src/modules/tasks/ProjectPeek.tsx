import type { JSX } from "solid-js";

import {
	entityPathOf,
	slugOf,
	type PeekProps,
} from "../../shared/entity/entityDescriptor.ts";
import { useOpenLink } from "../../shared/entity/openLink.tsx";

import type { Project } from "./data/tasksData.tsx";
import { taskEntity } from "./entity.ts";
import { ProjectSheet } from "./sheets/ProjectSheet.tsx";

/** The project sheet over any page; a task clicked in it opens as a peek. */
export function ProjectPeek(props: PeekProps<Project>): JSX.Element {
	const links = useOpenLink();
	return (
		<ProjectSheet
			open={props.open}
			prebuild={props.prebuild}
			onOpenChange={props.onOpenChange}
			project={props.row}
			loading={props.loading}
			onTaskClick={(task) => {
				links.open(entityPathOf(taskEntity, slugOf(taskEntity, task)));
			}}
		/>
	);
}
