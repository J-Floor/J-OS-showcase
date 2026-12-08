import { Query } from "@j-os/design-system";
import { For } from "solid-js";

import type { Project, Task } from "../data/tasksData.tsx";
import { TaskCard } from "../kanban/TaskCard.tsx";

import styles from "./ProjectSheet.module.scss";

/** The tasks of `project` (none in create mode). */
export function tasksOf(
	project: Project | undefined,
	tasks: Task[] | undefined
): Task[] | undefined {
	return project
		? tasks?.filter((task) => task.projectId === project._id)
		: [];
}

/** The project's tasks, as cards that open the task. */
export function ProjectTasksSection(props: {
	tasks: Task[] | undefined;
	projects: Project[];
	onTaskClick: (task: Task) => void;
}) {
	return (
		<section class={styles.tasks}>
			<h4>Tasks</h4>
			<Query.Root data={props.tasks}>
				<Query.Empty>
					<p class={styles.empty}>No tasks yet.</p>
				</Query.Empty>
				<Query.Content of={props.tasks}>
					{(rows) => (
						<ul>
							<For each={rows()}>
								{(task) => (
									<li>
										<TaskCard
											task={task}
											projects={props.projects}
											hideProject
											pointer
											onClick={() => {
												props.onTaskClick(task);
											}}
										/>
									</li>
								)}
							</For>
						</ul>
					)}
				</Query.Content>
			</Query.Root>
		</section>
	);
}
