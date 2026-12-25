/** An Easter egg on a short wire, with a white zigzag band. */
export function Egg(props: { tone: string }) {
	return (
		<>
			<path d="M0 0v3" stroke="#4a4a42" />
			<path
				d="M0 3c5 0 7 7 7 10a7 7 0 0 1-14 0c0-3 2-10 7-10z"
				fill={props.tone}
			/>
			<path
				d="M-6 12l3-2 3 2 3-2 3 2"
				fill="none"
				stroke="#fff"
				stroke-width={1.6}
			/>
		</>
	);
}
