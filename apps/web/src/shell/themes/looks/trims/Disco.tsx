import styles from "./Disco.module.scss";

/** A mirror ball on a wire, with two coloured flecks that twinkle. */
export function Disco(props: { tone: string }) {
	return (
		<>
			<path d="M0 0v4" stroke="#777" />
			<circle cx={0} cy={12} r={8.5} fill={props.tone} />
			<path
				d="M-8 9h16M-8 15h16M-3 4q-3 8 0 16M3 4q3 8 0 16"
				stroke="#7d8aa0"
				stroke-width={0.8}
				fill="none"
			/>
			<path class={styles.fleck} d="M-5 6h4v3h-4z" fill="#ff4fc3" />
			<path
				class={`${styles.fleck} ${styles.fleckLate}`}
				d="M2 12h4v3h-4z"
				fill="#3df0ff"
			/>
		</>
	);
}
