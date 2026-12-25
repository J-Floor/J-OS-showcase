/** A carved pumpkin on a stalk. */
export function Pumpkin(props: { tone: string }) {
	return (
		<>
			<path d="M0 0v5" stroke="#3b5a2a" stroke-width={2} />
			<ellipse cx={0} cy={12} rx={10} ry={8} fill={props.tone} />
			<path
				d="M-6 11l2.5-3.5 2.5 3.5zM1 11l2.5-3.5 2.5 3.5zM-6 14q6 5 12 0l-2 .6-2-.8-2 .9-2-.9-2 .8z"
				fill="#2a1503"
			/>
		</>
	);
}
