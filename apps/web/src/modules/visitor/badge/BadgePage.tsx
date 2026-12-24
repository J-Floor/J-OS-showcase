import {
	createEffect,
	createSignal,
	createUniqueId,
	type JSX,
	onCleanup,
	on,
	onMount,
	Show,
} from "solid-js";

import { PaperPage } from "../../../shared/paper/PaperPage.tsx";

import { type ArrivalParts, runArrival } from "./arrival.ts";
import styles from "./BadgePage.module.scss";
import { BadgeStrap, type StrapParts } from "./BadgeStrap.tsx";

/** The badge on its strap, on the paper page. `front` shows first; `back`
 *  turns in when `isTurned`. The side that does not show is inert. After a
 *  turn, focus moves to the element marked `data-badge-focus` on the side
 *  that shows. `isOff` greys the badge; `under` sits below it. */
export function BadgePage(props: {
	front: JSX.Element;
	back?: JSX.Element;
	isTurned?: boolean;
	isOff?: boolean;
	under?: JSX.Element;
}): JSX.Element {
	const id = createUniqueId();
	const strap: StrapParts = {};
	const parts: Partial<ArrivalParts> & { strap: StrapParts } = { strap };
	const [frontSide, setFrontSide] = createSignal<HTMLElement>();
	const [backSide, setBackSide] = createSignal<HTMLElement>();

	onMount(() => {
		onCleanup(runArrival(parts));
	});

	// Focus follows the turn, but not on the first render (`defer`).
	createEffect(
		on(
			() => props.isTurned === true,
			(turned) => {
				(turned ? backSide() : frontSide())
					?.querySelector<HTMLElement>("[data-badge-focus]")
					?.focus({ preventScroll: true });
			},
			{ defer: true }
		)
	);

	return (
		<PaperPage photo="people">
			<div
				class={styles.stage}
				classList={{ [styles.off]: props.isOff === true }}
			>
				<div
					class={styles.swing}
					ref={(element) => {
						parts.swing = element;
					}}
				>
					<BadgeStrap id={id} parts={strap} />
					<div
						class={styles.hold}
						ref={(element) => {
							parts.hold = element;
						}}
					>
						<div
							class={styles.flip}
							classList={{
								[styles.turned]: props.isTurned === true,
							}}
						>
							<div
								class={styles.side}
								ref={setFrontSide}
								inert={props.isTurned === true}
							>
								{props.front}
							</div>
							<Show when={props.back}>
								<div
									class={`${styles.side} ${styles.rear}`}
									ref={setBackSide}
									inert={props.isTurned !== true}
								>
									{props.back}
								</div>
							</Show>
						</div>
					</div>
				</div>
				{props.under}
			</div>
		</PaperPage>
	);
}
