import { Input, PropertyRow, Query, SkeletonList } from "@j-os/design-system";
import { useMutation } from "convex-solidjs";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { Result } from "neverthrow";
import {
	type Accessor,
	createEffect,
	createSignal,
	For,
	on,
	Show,
} from "solid-js";

import { api } from "../../../convex/_generated/api";
import { displayName } from "../../../convex/lib/names.ts";
import { MAX_LINKS } from "../../../convex/lib/safeUrl.ts";
import { type ClientError, call } from "../../lib/call.ts";
import { createActionError } from "../../shared/createActionError.ts";
import { useQuery } from "../../shared/data/useQuery.ts";
import { ICONS } from "../../shared/icons.ts";
import { InlineError } from "../../shared/InlineError.tsx";
import { buildLinks } from "../../shared/venture/links.ts";

import styles from "./MyProfile.module.scss";
import {
	CompanyField,
	DescriptionRow,
	FundingStageField,
	PhoneField,
	ProductStageField,
	TeamSizeField,
	VerticalField,
} from "./ProfileFields.tsx";
import type { VentureLinkValue } from "./VentureLink.tsx";

const LINK_SLOTS = [...Array.from({ length: MAX_LINKS }).keys()];
const OPTIONAL_LINK_SLOTS = LINK_SLOTS.slice(1);
const PROFILE_SKELETON_ROWS = 6;

type OwnPerson = NonNullable<
	FunctionReturnType<typeof api.people.getCurrentPerson>
>;

/** The fields one save changes: `updateOwnProfile`'s arguments. */
export type ProfilePatch = FunctionArgs<typeof api.people.updateOwnProfile>;

// A `type="tel"`/text input isn't sanitised by the browser (tel only hints
// the mobile keypad), so drop anything that isn't a phone character before
// saving — `+`, digits, spaces, hyphens, parens, matching the lenient
// `isValidPhone` rule the sign-up form validates against.
function sanitizePhone(value: string): string {
	return value.replaceAll(/[^\d+()\s-]/g, "");
}

/** A cleared phone, or one with nothing phone-like left, is `null`, never "". */
function phoneOrNull(value: string | null): string | null {
	if (value === null) return null;
	const cleaned = sanitizePhone(value).trim();
	return cleaned === "" ? null : cleaned;
}

/**
 * A non-board member's own editable profile. Reads the caller's live row from
 * `getCurrentPerson` each render (never a snapshot — apps/web/AGENTS.md's
 * sheet-snapshot rule) and saves each field via the self-scoped
 * `updateOwnProfile`. Name/email are read-only; the application answers
 * (whyJoin/pastBuilt) are not rendered. Field editors are the SAME shared
 * components the board sheet uses, so the two never drift.
 */
export function MyProfile() {
	const me = useQuery(api.people.getCurrentPerson, {});
	const update = useMutation(api.people.updateOwnProfile);
	const { error, trackResult } = createActionError();
	/** Resolves with the save's Result, so the field reverts on a refusal. */
	function patch(
		fields: ProfilePatch
	): Promise<Result<unknown, ClientError>> {
		return trackResult(
			call(update.mutateAsync(fields), "Could not save your profile.")
		);
	}
	return (
		<Query.Root data={me.data()}>
			<Query.Skeleton>
				<SkeletonList rows={PROFILE_SKELETON_ROWS} />
			</Query.Skeleton>
			<Query.Empty>
				<p>No profile found.</p>
			</Query.Empty>
			<Query.Content of={me.data()}>
				{(person) => (
					<>
						<ProfileForm person={person} onPatch={patch} />
						<InlineError message={error()} />
					</>
				)}
			</Query.Content>
		</Query.Root>
	);
}

/** The member's profile fields, each saved on commit through `onPatch`. Takes
 *  the person as an accessor so a query push updates the fields in place. */
function ProfileForm(props: {
	person: Accessor<OwnPerson>;
	onPatch: (fields: ProfilePatch) => Promise<Result<unknown, ClientError>>;
}) {
	function person() {
		return props.person();
	}
	return (
		<div class={styles.form}>
			<PropertyRow icon={ICONS.email} label="Email">
				<span>{person().email}</span>
			</PropertyRow>
			<PropertyRow icon={ICONS.name} label="Name">
				<span>{displayName(person())}</span>
			</PropertyRow>
			<PhoneField
				value={person().phone}
				onCommit={(value) =>
					props.onPatch({ phone: phoneOrNull(value) })
				}
			/>
			<CompanyField
				label="Company"
				value={person().venture?.name}
				onCommit={(value) => props.onPatch({ ventureName: value })}
			/>
			<DescriptionRow
				value={person().venture?.description}
				onCommit={(value) => props.onPatch({ description: value })}
			/>
			<VerticalField
				value={person().vertical}
				onCommit={(value) => props.onPatch({ vertical: value })}
			/>
			<ProductStageField
				value={person().venture?.productStage}
				onCommit={(value) => props.onPatch({ productStage: value })}
			/>
			<FundingStageField
				value={person().venture?.fundingStage}
				onCommit={(value) => props.onPatch({ fundingStage: value })}
			/>
			<TeamSizeField
				value={person().venture?.teamSize}
				onCommit={(value) => props.onPatch({ teamSize: value })}
			/>
			<PropertyRow icon={ICONS.link} label="Links">
				<LinksEditor
					initial={person().venture?.links ?? []}
					onSave={(links) => props.onPatch({ links })}
				/>
			</PropertyRow>
		</div>
	);
}

/**
 * Up to 4 URL slots with the sign-up form's progressive reveal
 * (`SignUp.tsx:551-586`): each optional slot appears once the previous has a
 * value, and only the contiguous filled prefix is saved (via the shared
 * `buildLinks`). Seeded from the member's links at mount, and re-seeded when a
 * query push changes them. A push is held back only while the member has typed
 * into a slot and not yet left it, so it never replaces that typing. On blur it
 * saves the typed links, and only when the URL list differs from the saved one.
 * A refused save leaves the refused URLs in the slots, with the error shown
 * beside them: the editor does not revert them. The parent `Query.Content` is
 * non-keyed (see `MyProfile`), so this editor mounts once and keeps its place
 * across saves.
 */
function LinksEditor(props: {
	initial: VentureLinkValue[];
	onSave: (links: NonNullable<ProfilePatch["links"]>) => unknown;
}) {
	const [slots, setSlots] = createSignal<string[]>(seedSlots(props.initial));
	const [typed, setTyped] = createSignal(false);
	createEffect(
		on(
			() => props.initial,
			(links) => {
				if (!typed()) setSlots(seedSlots(links));
			},
			{ defer: true }
		)
	);
	function setSlot(index: number, value: string): void {
		setTyped(true);
		setSlots((prev) => {
			const next = [...prev];
			next[index] = value;
			return next;
		});
	}
	function blur(): void {
		// Nothing typed: the slots show the saved links, so there is nothing to
		// send, and a push that arrived meanwhile has already been applied.
		if (typed()) {
			const links = buildLinks(slots(), props.initial);
			const before = props.initial.map((link) => link.url);
			// Compare the URLs: a changed label alone is not something a slot edits.
			if (!sameUrls(links, before)) void props.onSave(links);
		}
		setTyped(false);
	}
	return (
		<div class={styles.links}>
			<Input
				label="Link 1"
				labelHidden
				type="url"
				placeholder="https://…"
				leadingIconName={ICONS.link}
				value={slots()[0]}
				onValueChange={(event) => {
					setSlot(0, event.currentTarget.value);
				}}
				onBlur={blur}
			/>
			<For each={OPTIONAL_LINK_SLOTS}>
				{(index) => (
					<Show when={slots()[index - 1].trim() !== ""}>
						<Input
							label={`Link ${index + 1}`}
							labelHidden
							type="url"
							placeholder="https://… (optional)"
							leadingIconName={ICONS.link}
							value={slots()[index]}
							onValueChange={(event) => {
								setSlot(index, event.currentTarget.value);
							}}
							onBlur={blur}
						/>
					</Show>
				)}
			</For>
		</div>
	);
}

function seedSlots(links: VentureLinkValue[]): string[] {
	return LINK_SLOTS.map((index) => links[index]?.url ?? "");
}

function sameUrls(
	links: readonly { url: string }[],
	urls: readonly string[]
): boolean {
	return (
		links.length === urls.length &&
		links.every((link, index) => link.url === urls[index])
	);
}
