import { Avatar, Morph, morphOpener, morphTitle } from "@j-os/design-system";
import { Show, children, type JSX } from "solid-js";

import { useRecordOpener } from "../entity/RecordLink.tsx";

import styles from "./PersonListItem.module.scss";

type PersonListItemProps = {
	name: string;
	detail?: string | undefined;
	/** The link of the record the row shows (the person, their request). The
	 *  avatar and name become a button that opens it over the page; the
	 *  trailing slot stays outside it. */
	href?: string | undefined;
	/** The id of the record at `href`: the row morphs into its sheet and
	 *  the sheet back into the row. */
	morphOf?: string | undefined;
	children?: JSX.Element;
};

/** The avatar and the name column. */
function Who(
	props: Pick<PersonListItemProps, "name" | "detail" | "morphOf">
): JSX.Element {
	return (
		<>
			<Avatar name={props.name} />
			<span class={styles.who}>
				<span
					class={styles.name}
					{...(props.morphOf === undefined ? {} : morphTitle)}
				>
					{props.name}
				</span>
				<Show when={props.detail}>
					<span class={styles.detail}>{props.detail}</span>
				</Show>
			</span>
		</>
	);
}

/** The person as a button. With `morphOf` the button is the row's opener: what
 *  it opens grows out of the whole row, not out of the button. */
function OpeningWho(
	props: Pick<PersonListItemProps, "name" | "detail" | "morphOf"> & {
		href: string;
	}
): JSX.Element {
	const opener = useRecordOpener(() => props.href);
	return (
		// oxlint-disable-next-line react/forbid-elements -- a whole-row button that is also the morph opener and hover-intent target; Button's styles would fight the row
		<button
			type="button"
			class={styles.open}
			{...(props.morphOf === undefined ? {} : morphOpener)}
			onPointerEnter={opener.onPointerEnter}
			onPointerLeave={opener.onPointerLeave}
			onPointerDown={opener.onPointerDown}
			onClick={opener.open}
		>
			<Who
				name={props.name}
				detail={props.detail}
				morphOf={props.morphOf}
			/>
		</button>
	);
}

/**
 * One person in a sheet list: avatar, name, an optional muted detail line
 * (an email) and a trailing slot for what belongs to that row (a status
 * picker, a date). The trailing slot drops under the name on a narrow sheet.
 * With `href`, the person is a button (Enter and Space come with it) that
 * opens what the row shows, and with `morphOf` the row morphs into it.
 */
export function PersonListItem(props: PersonListItemProps): JSX.Element {
	// Resolved once: reading `props.children` twice would build the trailing
	// content (a stateful status picker) twice per row.
	const trailing = children(() => props.children);
	function row(attributes: JSX.HTMLAttributes<HTMLDivElement>): JSX.Element {
		return (
			// oxlint-disable-next-line jos/no-hidden-role -- the attributes are Morph's asChild bag, which the row must pass on as it is; the rule cannot see into it
			<div {...attributes} class={styles.row}>
				<Show
					when={props.href}
					fallback={
						<Who
							name={props.name}
							detail={props.detail}
							morphOf={props.morphOf}
						/>
					}
				>
					{(href) => (
						<OpeningWho
							href={href()}
							name={props.name}
							detail={props.detail}
							morphOf={props.morphOf}
						/>
					)}
				</Show>
				<Show when={trailing()}>
					<div class={styles.trailing}>{trailing()}</div>
				</Show>
			</div>
		);
	}
	return (
		<Show when={props.morphOf} keyed fallback={row({})}>
			{(morphId) => (
				<Morph morphId={morphId} asChild={(morph) => row(morph())} />
			)}
		</Show>
	);
}
