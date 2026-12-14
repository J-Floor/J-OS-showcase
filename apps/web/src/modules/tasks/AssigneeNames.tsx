import { For, Show, type JSX } from "solid-js";

/** The names of a task's assignees, comma-separated: the list and the card show them the same way. */
export function AssigneeNames(props: { names: string[] }): JSX.Element {
	return (
		<span>
			<For each={props.names}>
				{(name, index) => (
					<>
						<span>{name}</span>
						<Show when={index() !== props.names.length - 1}>
							,{" "}
						</Show>
					</>
				)}
			</For>
		</span>
	);
}
