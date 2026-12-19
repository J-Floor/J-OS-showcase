/** One arrow of a state diagram. */
export type Edge = { from: string; to: string; event: string };

/** A Mermaid id: state names may contain dots. */
function nodeId(state: string): string {
	return state.replaceAll(".", "_");
}

/** A Mermaid state diagram of `edges`, with every state in `states` shown. */
export function toMermaid(
	states: readonly string[],
	edges: readonly Edge[]
): string {
	return [
		"stateDiagram-v2",
		...states.map((state) => `    state "${state}" as ${nodeId(state)}`),
		...edges.map(
			({ from, to, event }) =>
				`    ${nodeId(from)} --> ${nodeId(to)}: ${event}`
		),
	].join("\n");
}
