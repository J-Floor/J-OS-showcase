import { Flag } from "./Flag.tsx";

/** A green pennant: a flag with a green edge. */
export function Green(props: { tone: string }) {
	return <Flag tone={props.tone} edge="#1f7a45" />;
}
