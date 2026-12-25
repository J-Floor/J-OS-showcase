import { createSignal, For, type JSX } from "solid-js";

import type { Stage } from "../../engine/look.ts";
import { zurichDay } from "../../engine/zurichDay.ts";
import { anniversaryAge } from "../calendar.ts";

import { Property } from "./Prop.tsx";
import styles from "./scenes.module.scss";

/** Three balloons, rising one after another, in the mockup's colours. */
const BALLOONS = ["#e4574c", "#ffd84a", "#2a6fd6"];
const BALLOON_FIRST = 22;
const BALLOON_SPACING = 25;
const BALLOON_STAGGER = 5;
const BALLOON_START = 2;
const ONE_YEAR = 1;

/** The age the cake shows: "1 year", else "<n> years". */
function ageLabel(day: string): string {
	const age = anniversaryAge(day);
	return age === ONE_YEAR ? "1 year" : `${age} years`;
}

/** A balloon on its string. It rises on its own, by CSS. */
function BalloonArt(props: { colour: string }): JSX.Element {
	return (
		<svg viewBox="0 0 44 90">
			<path d="M22 54q6 14-2 34" fill="none" stroke="#888" />
			<path
				d="M22 2c13 0 19 10 19 21S30 50 22 52C14 50 3 34 3 23S9 2 22 2z"
				fill={props.colour}
			/>
			<path
				d="M12 14q3-6 8-7"
				stroke="#fff"
				stroke-width="3"
				fill="none"
				stroke-linecap="round"
				opacity=".7"
			/>
		</svg>
	);
}

/** The cake with its candles, and the age on it. */
function CakeArt(props: { label: string; out: boolean }): JSX.Element {
	return (
		<svg
			viewBox="0 0 170 150"
			class={styles.cake}
			data-state={props.out ? "out" : "lit"}
		>
			<path d="M80 24h10v34H80z" fill="#fff" />
			<path
				d="M80 32l10-6M80 44l10-6M80 56l10-6"
				stroke="#e4574c"
				stroke-width="3"
			/>
			<path
				class={styles.flame}
				d="M85 2c7 9 8 20 0 21-8-1-7-12 0-21z"
				fill="#ffb020"
			/>
			<path d="M38 58h94v36H38z" fill="#ffe9d6" />
			<path
				d="M38 58h94v12q-8 10-16 0-8 12-16 0-8 10-16 0-8 12-16 0-8 10-16 0-7 8-14 0z"
				fill="#e4574c"
			/>
			<path d="M18 94h134v46H18z" fill="#ffdcc0" />
			<path
				d="M18 94h134v14q-9 11-19 0-9 12-19 0-10 11-19 0-10 12-20 0-9 11-19 0-9 12-19 0-10 9-19 0z"
				fill="#8a1f3d"
			/>
			<path d="M6 140h158v8H6z" fill="#cfd4d8" />
			<text
				x="85"
				y="132"
				text-anchor="middle"
				font-size="17"
				font-weight="700"
				fill="#8a1f3d"
			>
				{props.label}
			</text>
		</svg>
	);
}

/** The anniversary cake. Its candles go out on a press and come back on the next. */
export function Cake(props: { stage: Stage }): JSX.Element {
	const [out, setOut] = createSignal(false);
	function label(): string {
		return ageLabel(zurichDay(props.stage.now()));
	}

	return (
		<>
			<For each={BALLOONS}>
				{(colour, index) => (
					<div
						class={styles.balloon}
						aria-hidden="true"
						data-still={props.stage.isStill() ? "" : undefined}
						style={{
							"--balloon-left": `${BALLOON_FIRST + index() * BALLOON_SPACING}%`,
							"--balloon-delay": `-${index() * BALLOON_STAGGER + BALLOON_START}s`,
						}}
					>
						<BalloonArt colour={colour} />
					</div>
				)}
			</For>
			<Property
				stage={props.stage}
				name="cake"
				onPress={() => setOut((lit) => !lit)}
			>
				<CakeArt label={label()} out={out()} />
			</Property>
		</>
	);
}
