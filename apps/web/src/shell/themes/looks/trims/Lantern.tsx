/** A paper lantern on a short wire, with a white cross and red bands. */
export function Lantern(props: { tone: string }) {
	return (
		<>
			<path d="M0 0v3" stroke="#4a4a42" />
			<ellipse cx={0} cy={12} rx={9.5} ry={9} fill={props.tone} />
			<path
				d="M-1.6 7h3.2v3.4h3.4v3.2h-3.4v3.4h-3.2v-3.4h-3.4v-3.2h3.4z"
				fill="#fff"
			/>
			<path d="M-4 3h8M-4 21h8" stroke="#7d1216" stroke-width={2} />
		</>
	);
}
