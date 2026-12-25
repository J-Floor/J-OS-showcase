/** A pennant of bunting: a flag hung from its top edge, pointing down. Its
 *  edge can be stroked in another colour. */
export function Flag(props: { tone: string; edge?: string }) {
	return <path d="M-9 -1h18l-9 17z" fill={props.tone} stroke={props.edge} />;
}
