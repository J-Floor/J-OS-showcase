import { Letterhead } from "@j-os/design-system";
import { Show, type JSX } from "solid-js";

import styles from "./Badge.module.scss";

type BadgeFaceProps = {
	event: string;
	/** The event's name is the page's heading, on a side without its own. */
	isEventHeading?: boolean;
	children: JSX.Element;
	band?: JSX.Element;
};

/** The slot, the framed logo with the event's name, the content, and an
 *  optional band at the foot. */
function FaceParts(props: BadgeFaceProps): JSX.Element {
	return (
		<>
			<span class={styles.slot} aria-hidden="true" />
			<div class={styles.in}>
				<Letterhead.Root class={styles.top}>
					<Letterhead.Title
						class={styles.event}
						asChild={(title) => (
							<Show
								when={props.isEventHeading}
								fallback={<p {...title()}>{props.event}</p>}
							>
								<h1 {...title()}>{props.event}</h1>
							</Show>
						)}
					/>
				</Letterhead.Root>
				<div class={styles.content}>{props.children}</div>
			</div>
			{props.band}
		</>
	);
}

/** One side of the badge: light paper, whatever the app theme. With `onSubmit` it is a form named `label`, which
 *  the band submits. */
export function BadgeFace(
	props: BadgeFaceProps & {
		onSubmit?: (
			event: SubmitEvent & { currentTarget: HTMLFormElement }
		) => void;
		onFocusIn?: () => void;
		label?: string;
	}
): JSX.Element {
	return (
		<Show
			when={props.onSubmit}
			fallback={
				<div class={styles.badge} data-theme="light">
					<FaceParts
						event={props.event}
						isEventHeading={props.isEventHeading === true}
						band={props.band}
					>
						{props.children}
					</FaceParts>
				</div>
			}
		>
			<form
				class={styles.badge}
				data-theme="light"
				onSubmit={(event) => {
					event.preventDefault();
					props.onSubmit?.(event);
				}}
				onFocusIn={() => props.onFocusIn?.()}
				noValidate
				aria-label={props.label}
			>
				<FaceParts
					event={props.event}
					isEventHeading={props.isEventHeading === true}
					band={props.band}
				>
					{props.children}
				</FaceParts>
			</form>
		</Show>
	);
}
