import { TableSkeleton, Tabs } from "@j-os/design-system";
import { useNavigate, useSearchParams } from "@solidjs/router";
import { createEffect, createSignal, For, on, Show } from "solid-js";

import type { Doc, Id } from "../../../convex/_generated/dataModel";
import type { ActivityModule } from "../../../convex/lib/activity/kinds.ts";
import { Can, useCan } from "../../lib/ability.tsx";
import { ActionButton } from "../../shared/actions/ActionButton.tsx";
import { bindKeysOf } from "../../shared/actions/sheetActions.tsx";
import { PAGE_TARGET } from "../../shared/actions/shortcuts.ts";
import { createEntitySelection } from "../../shared/entity/createEntitySelection.ts";
import { viewLogAction } from "../../shared/log/ViewLogAction.ts";
import { isTabKey } from "../../shared/tabKey.ts";
import type { Identified } from "../../shared/types.ts";

import { ExportActions } from "./actions/ExportActions.tsx";
import styles from "./CommunityPage.module.scss";
import {
	COMMUNITY_TAB_KEYS,
	COMMUNITY_TABS,
	type CommunityTabKey,
} from "./communityTabs.ts";
import { useChatSuggestions } from "./data/communityData.tsx";
import { InsightsTab } from "./insights/InsightsTab.tsx";
import { MemberCommunity } from "./MemberCommunity.tsx";
import { MyProfile } from "./MyProfile.tsx";
import { rosterOf, useReadyRosters, useRosters } from "./rosterOf.ts";
import { ApplicationsTab } from "./tabs/ApplicationsTab.tsx";
import { ChatTab, type ChatSelection } from "./tabs/ChatTab.tsx";
import { GuestsTab } from "./tabs/GuestsTab.tsx";
import { MembersTab } from "./tabs/MembersTab.tsx";
import type { PersonSelection } from "./tabs/TabProps.ts";

/**
 * Which tab is on screen and which rows the page-wide selection may name, both
 * derived from the URL and the three roster subscriptions.
 */
function useRosterTabs() {
	const [params, setParams] = useSearchParams();
	// The tabs below read the same three queries, so they share these
	// subscriptions (one per roster, kept by the query keeper's linger).
	const rosters = useRosters();
	const readyRosters = useReadyRosters();

	/**
	 * The tab a person's row actually lives in.
	 *
	 * The link no longer has to know. It used to: global search built
	 * `?tab=members&person=…` by guessing from the roster it found someone in,
	 * which put the answer in the URL — where a tab switch, a stale link, or a
	 * person who has since been upgraded could all make it wrong, and a wrong
	 * tab means a sheet that opens on nobody.
	 */
	function tabOf(id: Id<"people">): CommunityTabKey | undefined {
		return rosterOf(id, rosters());
	}

	/** The tab a `?person=` link resolves to, when the URL names no tab. Each
	 *  roster reader delivers its data a microtask after it mounts, even when
	 *  the subscription is warm; until then {@link awaitingLinkedTab} holds a
	 *  skeleton, so the page mounts the right tab directly. */
	function linkedTab(): CommunityTabKey | undefined {
		const person = params.person;
		return typeof person === "string"
			? tabOf(person as Id<"people">)
			: undefined;
	}

	/** A `?person=` link with no tab whose rosters have not answered yet:
	 *  mounting any panel now would guess, so hold a skeleton instead. */
	function awaitingLinkedTab(): boolean {
		return (
			typeof params.person === "string" &&
			!isTabKey(COMMUNITY_TAB_KEYS, params.tab) &&
			readyRosters() === undefined
		);
	}

	/**
	 * The tab actually on screen — which is not the same as `params.tab`.
	 * `Tabs.Root` falls back to `applications` for a value it does not
	 * recognise WITHOUT rewriting the URL, so `?tab=bogus` shows Applications
	 * while the param still says `bogus`.
	 */
	function activeTab(): CommunityTabKey {
		const value = params.tab;
		return isTabKey(COMMUNITY_TAB_KEYS, value)
			? value
			: (linkedTab() ?? "applications");
	}

	/** Everyone on the three rosters, once ALL of them have answered. A partial
	 *  union would make the selection treat a person whose roster is still
	 *  loading as a dead link and drop `?person=`. */
	function people(): Identified<"people">[] | undefined {
		const ready = readyRosters();
		return (
			ready && [...ready.applications, ...ready.members, ...ready.guests]
		);
	}

	return {
		params,
		setParams,
		activeTab,
		awaitingLinkedTab,
		linkedTab,
		people,
	};
}

/** The log each tab opens. Insights has none, so it opens the community log
 *  as a whole. */
const COMMUNITY_LOG_MODULE: Partial<Record<CommunityTabKey, ActivityModule>> = {
	applications: "people",
	members: "people",
	guests: "people",
	chat: "chat",
	profile: "people",
};

function CommunityTabBar(props: { activeTab: () => CommunityTabKey }) {
	const viewLog = viewLogAction(
		"community",
		{ can: useCan(), navigate: useNavigate() },
		// tsgolint-disable-next-line solid-reactivity -- read when the action runs (a click or a shortcut), so the tab on screen then names the log
		() => COMMUNITY_LOG_MODULE[props.activeTab()]
	);
	bindKeysOf([viewLog]).toPage("community-view-log");
	return (
		<Tabs.Bar>
			<Tabs.List>
				<For each={COMMUNITY_TABS}>
					{(entry) => (
						<Tabs.Trigger value={entry.tab}>
							{entry.label}
						</Tabs.Trigger>
					)}
				</For>
			</Tabs.List>
			{/* Spans all three rosters, so it belongs to no one tab. */}
			<Tabs.Actions>
				<ExportActions />
				<Can I="view" the="Log">
					<ActionButton
						action={viewLog}
						target={PAGE_TARGET}
						variant="tertiary"
						iconOnPhone
					/>
				</Can>
			</Tabs.Actions>
		</Tabs.Bar>
	);
}

function CommunityPanels(props: {
	selection: PersonSelection;
	chatSelection: ChatSelection;
	suggestions: () => Doc<"chatSuggestions">[] | undefined;
	activeTab: () => CommunityTabKey;
	isAwaitingLinkedTab: () => boolean;
}) {
	return (
		<Show when={!props.isAwaitingLinkedTab()} fallback={<TableSkeleton />}>
			<Tabs.Content value="applications" class={styles.panel}>
				<ApplicationsTab
					selection={props.selection}
					active={props.activeTab() === "applications"}
				/>
			</Tabs.Content>
			<Tabs.Content value="members" class={styles.panel}>
				<MembersTab
					selection={props.selection}
					active={props.activeTab() === "members"}
				/>
			</Tabs.Content>
			<Tabs.Content value="guests" class={styles.panel}>
				<GuestsTab
					selection={props.selection}
					active={props.activeTab() === "guests"}
				/>
			</Tabs.Content>
			<Tabs.Content value="chat" class={styles.panel}>
				<ChatTab
					suggestions={props.suggestions}
					selection={props.chatSelection}
				/>
			</Tabs.Content>
			<Tabs.Content value="insights" class={styles.panel}>
				<InsightsTab />
			</Tabs.Content>
			{/* Not a bounded panel: the form grows and the page scrolls, so the
			    panel's own end room clears the floating toolbar. */}
			<Tabs.Content value="profile">
				<MyProfile />
			</Tabs.Content>
		</Show>
	);
}

/**
 * The board triage console: Applications / Members / Guests / From the chat,
 * and the sheet, plus the board member's own My profile tab.
 *
 * Split out from {@link CommunityPage} so the roster subscriptions below are
 * only ever read by someone allowed to have them — this component is the `Can`
 * block's child, so a plain member never runs its body.
 */
function CommunityConsole() {
	const {
		params,
		setParams,
		activeTab,
		awaitingLinkedTab,
		linkedTab,
		people,
	} = useRosterTabs();

	// Follow the person to the tab that holds them. Written straight to the URL
	// with `replace`, not through the tabs' own setter — that setter means "the
	// user picked a tab" and closes the sheet. Compared against the URL, not
	// `activeTab()`: `activeTab()` already resolves to the person's tab via
	// `linkedTab()` once the rosters answer, and skipping the write would leave
	// `?tab=` unset, so closing the sheet would fall back to Applications. Driven
	// by the URL's `?person=`, not by `selection.requestedId()`: the selection's local id lands
	// before the router commits `?person=`, and a tab write merged against that
	// stale URL drops the person, leaving the sheet open with nothing to close.
	//
	// Created BEFORE the selection, so it runs first, and the selection is not
	// active until the rosters say which tab that is. On a palette jump the page
	// mounts (it is code-split) after the router has settled, and an active
	// selection puts a paramless list entry behind the sheet straight away.
	// Writing `?tab=` first starts a navigation, the selection waits for it to
	// settle, and that entry keeps the person's tab: Back closes the sheet onto
	// their roster, not onto Applications.
	createEffect(() => {
		const home = linkedTab();
		if (home !== undefined && params.tab !== home)
			setParams({ tab: home }, { replace: true });
	});

	// One selection for all three rosters: `?person=` is page-wide, and a single
	// owner is what lets Back close the sheet (it owns the history entry the
	// open pushed) instead of leaving the page.
	const selection = createEntitySelection<Identified<"people">>({
		rows: people,
		param: "person",
		// No panel, so no sheet, is mounted while this is false.
		active: () => !awaitingLinkedTab(),
	});

	// On demand, like the rosters (a plain visit to Members never pays for the
	// chat rows). The latch only turns on: ChatTab stays mounted once opened,
	// and a deep link to a suggestion needs the rows before the tab is active.
	const [isChatWanted, setChatWanted] = createSignal(false);
	createEffect(() => {
		if (activeTab() === "chat" || typeof params.suggestion === "string")
			setChatWanted(true);
	});
	const suggestions = useChatSuggestions(isChatWanted);
	// The chat tab's own selection: `?suggestion=` is its URL, and the tab
	// switch below closes it with the person's.
	const chatSelection = createEntitySelection<Doc<"chatSuggestions">>({
		rows: suggestions.data,
		param: "suggestion",
		active: () => activeTab() === "chat",
		onNeedTab: () => {
			setParams({ tab: "chat", person: undefined }, { replace: true });
		},
	});
	// A palette jump changes `?tab=` without going through `urlParam.set`,
	// so the sheet would otherwise float over the tab that took its place.
	createEffect(
		on(
			() => activeTab() === "chat",
			(isChat) => {
				if (!isChat) chatSelection.close(false);
			},
			{ defer: true }
		)
	);

	return (
		<Tabs.Root
			class={styles.console}
			// Ark mounts every tab panel up front unless told otherwise, so
			// opening this page used to build the Applications, Members AND
			// Guests tables — several hundred rows of Ark widgets — before
			// showing anything. Panels now mount on first visit and stay
			// mounted (no `unmountOnExit`), so switching back is still instant.
			lazyMount
			urlParam={{
				get: () => activeTab(),
				set: (value) => {
					// Only ever called for a tab the USER picked (zag emits
					// `onValueChange` from its own events, never from a
					// controlled value change). A new tab is a new subject:
					// close whoever was open rather than hand a member's id to
					// the Guests table. Not popped: the tab write below is the
					// navigation, and a `navigate(-1)` would race it.
					selection.close(false);
					chatSelection.close(false);
					setParams({
						tab: value,
						person: undefined,
						suggestion: undefined,
					});
				},
				fallback: "applications",
				keys: COMMUNITY_TAB_KEYS,
			}}
		>
			<CommunityTabBar activeTab={activeTab} />
			<CommunityPanels
				selection={selection}
				chatSelection={chatSelection}
				suggestions={suggestions.data}
				activeTab={activeTab}
				isAwaitingLinkedTab={awaitingLinkedTab}
			/>
		</Tabs.Root>
	);
}

/**
 * Community module page. Board sees the full triage console (Applications /
 * Members / Guests / Insights tabs, plus their own My profile); a plain member/guest sees only a read-only member
 * directory with no tab chrome. Driven by the CASL ability so the same layout
 * is reused, just with parts gated. Access itself is enforced upstream
 * (`AuthedGate`) and on the server (`requireCaller(...).toBeAmong`).
 */
export function CommunityPage() {
	return (
		<Can I="view" the="Applications" fallback={<MemberCommunity />}>
			<CommunityConsole />
		</Can>
	);
}
