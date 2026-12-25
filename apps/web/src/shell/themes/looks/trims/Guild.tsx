/** A guild's pennant: a shield-shaped flag with a blue edge. */
export function Guild(props: { tone: string }) {
	return (
		<path d="M-9 -1h18v12l-9 7-9-7z" fill={props.tone} stroke="#1f62b5" />
	);
}
