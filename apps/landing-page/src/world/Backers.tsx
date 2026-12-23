import { For, onCleanup, onMount, Show } from "solid-js";

import { partners, type Partner } from "../partners.ts";

import styles from "./Backers.module.scss";
import { slowOnHover } from "./slowOnHover.ts";

function Logo(props: { partner: Partner; isCopy?: boolean }) {
	return (
		<li
			class={styles.item}
			data-tier={props.partner.group}
			style={{
				"--logo-width": props.partner.opticalWidth,
				"--logo-height": props.partner.opticalHeight,
			}}
		>
			<a
				href={props.partner.url}
				aria-label={props.isCopy ? undefined : props.partner.name}
				title={props.partner.name}
				tabIndex={props.isCopy ? -1 : undefined}
			>
				<img
					src={`/assets/partners/${props.partner.file}`}
					alt={props.isCopy ? "" : props.partner.name}
					width="180"
					height="72"
					loading="lazy"
				/>
				<Show when={props.partner.name === "Claude Builder Club"}>
					<span class={styles.caption}>{props.partner.name}</span>
				</Show>
			</a>
		</li>
	);
}

/** One drifting band: the logos once, and once more so it loops without a gap. */
function Band(props: { items: Partner[]; direction: "left" | "right" }) {
	return (
		<div class={styles.marquee} data-direction={props.direction}>
			<ul class={styles.list}>
				<For each={props.items}>
					{(partner) => <Logo partner={partner} />}
				</For>
			</ul>
			<ul class={`${styles.list} ${styles.copy}`} aria-hidden="true">
				<For each={props.items}>
					{(partner) => <Logo partner={partner} isCopy />}
				</For>
			</ul>
		</div>
	);
}

function Tier(props: {
	id: string;
	label: string;
	items: Partner[];
	isMoving?: boolean;
}) {
	let group!: HTMLElement;
	onMount(() => {
		if (props.isMoving) onCleanup(slowOnHover(group));
	});
	return (
		<section
			ref={group}
			class={styles.group}
			data-moving={props.isMoving === true}
			aria-labelledby={`backers-${props.id}`}
		>
			<h3 id={`backers-${props.id}`} class={styles.groupTitle}>
				{props.label}
			</h3>
			<div class={styles.track}>
				<Show
					when={props.isMoving}
					fallback={
						<div class={styles.marquee}>
							<ul class={styles.list}>
								<For each={props.items}>
									{(partner) => <Logo partner={partner} />}
								</For>
							</ul>
							<ul
								class={`${styles.list} ${styles.copy}`}
								aria-hidden="true"
							>
								<For each={props.items}>
									{(partner) => (
										<Logo partner={partner} isCopy />
									)}
								</For>
							</ul>
						</div>
					}
				>
					<Band items={firstHalf(props.items)} direction="left" />
					<Band items={secondHalf(props.items)} direction="right" />
				</Show>
			</div>
		</section>
	);
}

function firstHalf(items: Partner[]) {
	return items.slice(0, Math.ceil(items.length / 2));
}

function secondHalf(items: Partner[]) {
	return items.slice(Math.ceil(items.length / 2));
}

const sponsors = partners.filter(
	(partner) =>
		partner.group === "sponsors" || partner.group === "contributors"
);
const eventPartners = partners.filter((partner) => partner.group === "events");

/**
 * Who stands behind the community: sponsors, then event partners. Over the pinned stage the
 * title sits at the top, the tiers at the bottom and the world map is fitted into the space
 * between them (`data-map-slot`); without scroll motion it is a plain list of every partner.
 */
export function Backers() {
	return (
		<section class={styles.backers} aria-labelledby="backers-title">
			<div class={styles.heading}>
				<h2 id="backers-title" class={styles.title}>
					World-class ambition. Global reach.
				</h2>
				<div class={styles.lead}>
					We partner with amazing people from all around the globe.
				</div>
			</div>
			<div class={styles.mapSlot} data-map-slot aria-hidden="true" />
			<div class={styles.groups}>
				<Tier id="sponsors" label="Sponsors" items={sponsors} />
				<Tier
					id="event-partners"
					label="Event partners"
					items={eventPartners}
					isMoving
				/>
			</div>
		</section>
	);
}
