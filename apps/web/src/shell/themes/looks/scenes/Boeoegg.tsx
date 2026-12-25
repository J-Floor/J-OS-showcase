import { createSignal, onCleanup, onMount, type JSX } from "solid-js";

import { randomBetween } from "../../../../lib/randomBetween.ts";
import type { Spark, Stage } from "../../engine/look.ts";

import {
	BOOGG_SECONDS,
	booggMachine,
	type BooggEvent,
	type BooggState,
} from "./boogg.ts";
import { Property } from "./Prop.tsx";
import styles from "./scenes.module.scss";

const EMBER_RATE = 14;
const EMBER_SPREAD = 14;
const EMBER_RISE_MIN = -90;
const EMBER_RISE_MAX = -40;
const EMBER_RADIUS_MIN = 1;
const EMBER_RADIUS_MAX = 2.2;
const EMBER_GRAVITY = -30;
const EMBER_FADE = 0.55;
const EMBER_COLOUR = { dark: "#ff8a2a", light: "#d94f00" } as const;
const HEAD_HEIGHT_SHARE = 0.27;
const BURST_FLYING = 40;
const BURST_SPEED = 170;
const BURST_LIFT = 230;
const BURST_DROP = 40;
const BURST_SPARK_MIN = 1.5;
const BURST_SPARK_MAX = 4;
const BURST_GRAVITY = 300;
const BURST_FADE = 0.7;
const ASH_COUNT = 14;
const ASH_SPREAD = 60;
const ASH_LIFT_MIN = 60;
const ASH_LIFT_MAX = 160;
const ASH_RADIUS_MIN = 2;
const ASH_RADIUS_MAX = 3;
const FLAME_COLOUR = "#ffb020";
const HEAD_COLOUR = "#fbfbf7";
const ASH_COLOUR = "#2a2a2e";
const SPARK_EVERY = 3;
const QUARTER = 4;
const HALF = 0.5;

function delay(): number {
	return randomBetween(BOOGG_SECONDS.min, BOOGG_SECONDS.max);
}

function embers(stage: Stage, property: HTMLDivElement, seconds: number): void {
	if (Math.random() >= seconds * EMBER_RATE) return;
	const box = property.getBoundingClientRect();
	const isLight = stage.theme() === "light";
	stage.throwSparks([
		{
			x:
				box.left +
				box.width / 2 +
				randomBetween(-box.width / QUARTER, box.width / QUARTER),
			y: box.top + box.height * HALF,
			velocityX: randomBetween(-EMBER_SPREAD, EMBER_SPREAD),
			velocityY: randomBetween(EMBER_RISE_MIN, EMBER_RISE_MAX),
			radius: randomBetween(EMBER_RADIUS_MIN, EMBER_RADIUS_MAX),
			colour: isLight ? EMBER_COLOUR.light : EMBER_COLOUR.dark,
			gravity: EMBER_GRAVITY,
			fade: EMBER_FADE,
		},
	]);
}

function collapse(stage: Stage, property: HTMLDivElement): void {
	const box = property.getBoundingClientRect();
	const x = box.left + box.width / 2;
	const y = box.top + box.height * HEAD_HEIGHT_SHARE;
	const sparks: Spark[] = [];
	for (let index = 0; index < BURST_FLYING; index += 1) {
		sparks.push({
			x,
			y,
			velocityX: randomBetween(-BURST_SPEED, BURST_SPEED),
			velocityY: randomBetween(-BURST_LIFT, BURST_DROP),
			radius: randomBetween(BURST_SPARK_MIN, BURST_SPARK_MAX),
			colour: index % SPARK_EVERY ? HEAD_COLOUR : FLAME_COLOUR,
			gravity: BURST_GRAVITY,
			fade: BURST_FADE,
		});
	}
	for (let index = 0; index < ASH_COUNT; index += 1) {
		sparks.push({
			x,
			y,
			velocityX: randomBetween(-ASH_SPREAD, ASH_SPREAD),
			velocityY: randomBetween(-ASH_LIFT_MAX, -ASH_LIFT_MIN),
			radius: randomBetween(ASH_RADIUS_MIN, ASH_RADIUS_MAX),
			colour: ASH_COLOUR,
			gravity: BURST_GRAVITY,
			fade: BURST_FADE,
		});
	}
	stage.throwSparks(sparks);
}

/** The Böögg's drawing: its pyre, its body, its head and its fire. */
function BooggArt(props: {
	setFigure: (element: SVGSVGElement) => void;
	state: BooggState["kind"];
}): JSX.Element {
	return (
		<svg
			ref={props.setFigure}
			class={styles.boogg}
			viewBox="0 0 170 230"
			data-state={props.state}
		>
			<g stroke="#4a2f18" stroke-width="1.5">
				<path
					d="M20 226L78 128l14 6-52 94zM150 226L92 128l-14 6 52 94z"
					fill="#8a5a30"
				/>
				<path d="M52 228l24-96h18l24 96z" fill="#a87041" />
				<path d="M34 200h102v10H34zM48 172h74v9H48z" fill="#75491f" />
			</g>
			<ellipse cx="85" cy="112" rx="33" ry="30" fill="#f7f7f2" />
			<path d="M85 82a33 30 0 0 1 0 60c14-8 18-46 0-60z" fill="#d5dbe0" />
			<path
				d="M54 104L26 84M116 104l28-16"
				stroke="#5d3c1f"
				stroke-width="5"
				stroke-linecap="round"
			/>
			<path d="M146 122L142 62" stroke="#8a5a30" stroke-width="4" />
			<path d="M134 62h16l3-20h-22z" fill="#c99b4a" />
			<g class={styles.head}>
				<circle cx="85" cy="62" r="23" fill="#fbfbf7" />
				<path
					d="M85 39a23 23 0 0 1 0 46c10-8 12-36 0-46z"
					fill="#dde2e6"
				/>
				<path d="M58 44h54v5H58zM68 44V18h34v26z" fill="#2a2a2e" />
				<path d="M68 36h34v7H68z" fill="#1f62b5" />
				<circle cx="77" cy="59" r="3" fill="#222" />
				<circle cx="93" cy="59" r="3" fill="#222" />
				<path d="M85 63l15 5-15 3z" fill="#e8751a" />
				<path
					d="M75 74q10 6 18 1"
					fill="none"
					stroke="#222"
					stroke-width="2.5"
				/>
			</g>
			<circle cx="85" cy="102" r="3" fill="#222" />
			<circle cx="85" cy="116" r="3" fill="#222" />
			<g class={styles.fire}>
				<path
					d="M18 228c-8-40 14-56 16-92 18 24 28 56 20 92z"
					fill="#e8481a"
				/>
				<path
					d="M116 228c-6-36 14-60 24-86 14 30 20 58 12 86z"
					fill="#e8481a"
				/>
				<path
					d="M42 228c-10-54 20-70 24-116 26 36 34 78 22 116z"
					fill="#f5821f"
				/>
				<path
					d="M78 228c-8-46 18-66 24-104 22 36 28 72 18 104z"
					fill="#f5821f"
				/>
				<path
					d="M60 228c-6-34 16-48 24-76 18 28 24 50 16 76z"
					fill="#ffd23f"
				/>
			</g>
		</svg>
	);
}

/** The Böögg on its pyre. Its fire always burns; its head comes off after 9 to
 *  14 seconds, and the press of a visitor lights it again. Still, it stands
 *  lit with its head on. */
export function Boeoegg(props: { stage: Stage }): JSX.Element {
	const [state, setState] = createSignal<BooggState>({
		kind: "burning",
		dueIn: delay(),
	});
	let figure: SVGSVGElement | undefined;
	let property: HTMLDivElement | undefined;

	function send(event: BooggEvent): BooggState {
		const next = booggMachine.transition(state(), event);
		setState(next);
		return next;
	}

	onMount(() => {
		if (props.stage.isStill()) return;
		// oxlint-disable-next-line solid-reactivity -- the ember loop lives as long as this mount, on the stage it was given
		const stop = props.stage.onFrame((seconds) => {
			if (property) embers(props.stage, property, seconds);
			const before = state().kind;
			const next = send({ type: "tick", seconds });
			if (property && before !== "headless" && next.kind === "headless") {
				collapse(props.stage, property);
			}
		});
		onCleanup(stop);
	});

	function press(): void {
		send({ type: "press", dueIn: delay() });
		// Read the box so the browser applies the relit fire before it grows.
		void figure?.getBoundingClientRect();
	}

	return (
		<Property
			stage={props.stage}
			name="boogg"
			onPress={press}
			ref={(element) => {
				property = element;
			}}
		>
			<BooggArt
				setFigure={(element) => {
					figure = element;
				}}
				state={state().kind}
			/>
		</Property>
	);
}
