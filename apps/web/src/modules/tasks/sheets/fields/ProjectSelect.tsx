import {
	type CommitResult,
	type SelectRootProps,
	SingleSelect,
	Select,
} from "@j-os/design-system";
import { For, type JSX } from "solid-js";

import type { Id } from "../../../../../convex/_generated/dataModel";
import type { Project } from "../../data/tasksData.tsx";

/** The task's project, or none. A pick or a clear commits at once. */
export function ProjectSelect<Key = unknown>(
	props: Pick<SelectRootProps, "label"> & {
		projects: Project[];
		value?: Id<"projects"> | null | undefined;
		resetKey?: Key | undefined;
		onCommit: (
			id: Id<"projects"> | null,
			key: Key | undefined
		) => CommitResult;
	}
): JSX.Element {
	return (
		<SingleSelect
			label={props.label}
			value={props.value}
			values={props.projects.map((project) => project._id)}
			resetKey={props.resetKey}
			onCommit={props.onCommit}
			placeholder="No project"
			allowClearing
		>
			<For each={props.projects}>
				{(project) => (
					<Select.Option value={project._id}>
						{project.name}
					</Select.Option>
				)}
			</For>
		</SingleSelect>
	);
}
