import {
	type CommitResult,
	type FieldDefinition,
	TextArea,
	morphPart,
} from "@j-os/design-system";
import { For, Show, createMemo, createUniqueId, type JSX } from "solid-js";

import {
	distinctUrls,
	linkSegments,
	urlSegments,
	type UrlSegment,
} from "../../../convex/lib/safeUrl.ts";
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

/** An entity's description, saved when an edit is done (blur); read-only
 *  (links clickable) while the sheet's edit toggle is off. The links row
 *  follows the saved text, so it never looks up a half-typed URL. */
export function DescriptionField<Key = unknown>(props: {
	/** The description as the server has it. */
	value: string | null | undefined;
	/** Saves a committed edit to the record `key` names (the record the edit
	 *  began on), and returns the save's Result. */
	onCommit: (value: string | null, key: Key | undefined) => CommitResult;
	maxLength?: number;
	/** Shown but not editable, until the sheet's edit toggle is on. */
	readOnly?: boolean;
	/** Keeps the "Description" label as the accessible name but hides it visually, as a DS field does. */
	labelHidden?: boolean | undefined;
	/** The entity's description field, when a table column shows it too:
	 *  the text flies between them. */
	field?: FieldDefinition;
	/** The record the field shows, for a field reused across rows; see
	 *  `TextArea`'s `resetKey`. A dirty draft is saved to the row it began on. */
	resetKey?: Key | undefined;
	/** Each keystroke's text, for a create form that holds its own text (the
	 *  field saves nothing until blur). */
	onInput?: ((text: string) => void) | undefined;
}): JSX.Element {
	const labelId = createUniqueId();
	const links = createMemo(
		() => urlSegments(linkSegments(props.value ?? "")),
		[],
		{ equals: sameLinks }
	);
	return (
		<div class={styles.description} {...morphPart(props.field)}>
			<Show
				when={props.readOnly}
				fallback={
					<>
						<TextArea<Key>
							label="Description"
							labelHidden={props.labelHidden}
							maxLength={props.maxLength}
							autoresize
							value={props.value}
							resetKey={props.resetKey}
							onCommit={props.onCommit}
							onInput={props.onInput}
						/>
						<Show when={links().length > 0}>
							<DescriptionLinks links={links()} />
						</Show>
					</>
				}
			>
				<span
					id={labelId}
					class={styles.label}
					data-hidden={props.labelHidden ? "" : undefined}
				>
					Description
				</span>
				<div
					role="group"
					aria-labelledby={labelId}
					class={styles.readOnly}
				>
					<Show
						when={props.value}
						fallback={
							<span class={styles.empty} data-empty="">
								—
							</span>
						}
					>
						{(text) => <LinkifiedText text={text()} />}
					</Show>
				</div>
			</Show>
		</div>
	);
}
