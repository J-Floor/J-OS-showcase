import { type FieldDefinition, TextArea, morphPart } from "@j-os/design-system";
import {
	For,
	Show,
	createEffect,
	createMemo,
	createSignal,
	createUniqueId,
	on,
	untrack,
	onCleanup,
	type JSX,
} from "solid-js";

import {
	distinctUrls,
	linkSegments,
	urlSegments,
	type UrlSegment,
} from "../../../convex/lib/safeUrl.ts";
import type { SyncedField } from "../createSyncedField.ts";
import { LinkifiedText } from "../links/LinkifiedText.tsx";
import { SafeLinkView } from "../links/SafeLink.tsx";
import { useFlaggedLinks } from "../links/useFlaggedLinks.ts";

import styles from "./DescriptionField.module.scss";

/** The links typed in a description, clickable under the text area (one
 *  Safe Browsing lookup for all of them). Mounted only when there are links. */
function DescriptionLinks(props: { links: UrlSegment[] }) {
	const flagged = useFlaggedLinks(() => distinctUrls(props.links));
	return (
		<ul class={styles.links} aria-label="Links in description">
			<For each={props.links}>
				{(link) => (
					<li>
						<SafeLinkView
							url={link.url}
							label={link.text}
							threat={flagged()[link.url]}
						/>
					</li>
				)}
			</For>
		</ul>
	);
}

const LINKS_DEBOUNCE_MS = 400;

function sameLinks(left: UrlSegment[], right: UrlSegment[]): boolean {
	return (
		left.length === right.length &&
		left.every((link, index) => {
			return (
				link.url === right[index].url && link.text === right[index].text
			);
		})
	);
}

/** An entity's description, saved as it is typed; read-only (links
 *  clickable) while the sheet's edit toggle is off. */
export function DescriptionField(props: {
	description: SyncedField<string>;
	maxLength?: number;
	/** Shown but not editable, until the sheet's edit toggle is on. */
	readOnly?: boolean;
	/** The entity's description field, when a table column shows it too:
	 *  the text flies between them. */
	field?: FieldDefinition;
}): JSX.Element {
	const labelId = createUniqueId();
	// The links row follows typing a moment after it stops, so a half-typed
	// URL is never looked up. A change not typed here (another entity, a
	// server update) shows at once.
	let typed: string | undefined;
	const [settled, setSettled] = createSignal(
		untrack(() => props.description.value())
	);
	createEffect(
		on(
			() => props.description.value(),
			(value) => {
				if (value !== typed) {
					setSettled(value);
					return;
				}
				const timer = setTimeout(() => {
					setSettled(value);
				}, LINKS_DEBOUNCE_MS);
				onCleanup(() => {
					clearTimeout(timer);
				});
			},
			{ defer: true }
		)
	);
	const links = createMemo(() => urlSegments(linkSegments(settled())), [], {
		equals: sameLinks,
	});
	return (
		<div class={styles.description} {...morphPart(props.field)}>
			<Show
				when={props.readOnly}
				fallback={
					<>
						<TextArea
							label="Description"
							maxLength={props.maxLength}
							autoresize
							value={props.description.value()}
							onInput={(value) => {
								typed = value;
								props.description.set(value);
							}}
							onBlur={props.description.flush}
						/>
						<Show when={links().length > 0}>
							<DescriptionLinks links={links()} />
						</Show>
					</>
				}
			>
				<span id={labelId} class={styles.label}>
					Description
				</span>
				<div
					role="group"
					aria-labelledby={labelId}
					class={styles.readOnly}
				>
					<LinkifiedText text={props.description.value()} />
				</div>
			</Show>
		</div>
	);
}
