import { SearchInput, Tabs } from "@j-os/design-system";
import { useNavigate, useSearchParams } from "@solidjs/router";
import { createSignal, For, Match, Show, Switch, type JSX } from "solid-js";

import type { ActivityModule } from "../../../convex/lib/activity/kinds.ts";
import { Can, useCan } from "../../lib/ability.tsx";
import { ActionButton } from "../../shared/actions/ActionButton.tsx";
import { bindKeysOf } from "../../shared/actions/sheetActions.tsx";
import { PAGE_TARGET } from "../../shared/actions/shortcuts.ts";
import { viewLogAction } from "../../shared/log/ViewLogAction.ts";
import { HouseRules } from "../../shared/rules/HouseRules.tsx";
import { RULES_SEARCH_LABEL } from "../../shared/rules/rulesContent.ts";
import { tabKeyOf } from "../../shared/tabKey.ts";

import { CountdownCard } from "./CountdownCard.tsx";
import { DiagnosticsTab } from "./DiagnosticsTab.tsx";
import { OccupancyCard } from "./OccupancyCard.tsx";
import styles from "./SpacePage.module.scss";
import { TvTab } from "./tv/TvTab.tsx";
import { TV_TAB } from "./tv/tvTabs.ts";
import { UnlockCard } from "./UnlockCard.tsx";
import { WeatherCredit } from "./WeatherCredit.tsx";
import { WifiCard } from "./WifiCard.tsx";

const INFO_TABS = [{ value: "rules", label: "Rules" }] as const;
const BOARD_ONLY_TABS = [
	{ value: "diagnostics", label: "Diagnostics" },
	TV_TAB,
] as const;

type TabEntry = (typeof INFO_TABS | typeof BOARD_ONLY_TABS)[number];

/** Every tab key the page can show: Access, then the tabs the viewer has. */
type SpaceTab = "access" | TabEntry["value"];

/** The log module a tab opens, where a tab maps to one. Access and Rules have
 *  none, so their "View log" opens the space page's log as a whole. */
const SPACE_LOG_MODULE: Partial<Record<SpaceTab, ActivityModule>> = {
	diagnostics: "door",
	tv: "tv",
};

/** Which tabs this person sees: Access always, Rules for anyone who can view
 *  the space info, Diagnostics for the board. */
function createSpaceTabs() {
	const [params, setParams] = useSearchParams();
	const can = useCan();
	function showsInfo(): boolean {
		return can.I("view").the("SpaceInfo");
	}
	function infoTabs(): readonly TabEntry[] {
		return showsInfo() ? INFO_TABS : [];
	}
	function boardOnlyTabs(): readonly TabEntry[] {
		return can.I("manage").the("Space") ? BOARD_ONLY_TABS : [];
	}
	function tabKeys(): readonly SpaceTab[] {
		return [
			"access",
			...infoTabs().map((tab) => tab.value),
			...boardOnlyTabs().map((tab) => tab.value),
		];
	}
	function urlParameter() {
		return {
			get: () => params.tab,
			set: (value: string) => {
				setParams({ tab: value });
			},
			fallback: "access",
			keys: tabKeys(),
		};
	}
	/** Whether the Access tab is the one showing: its cards' keys follow it
	 *  (Ark keeps hidden panels mounted). An unknown tab falls back to it. */
	function isAccessTab(): boolean {
		return activeTab() === "access";
	}
	/** The tab on screen: `Tabs.Root` falls back to Access for a tab this
	 *  viewer does not have, without rewriting the URL. */
	function activeTab(): SpaceTab {
		return tabKeyOf(tabKeys(), params.tab, "access");
	}
	return {
		params,
		showsInfo,
		infoTabs,
		boardOnlyTabs,
		urlParameter,
		isAccessTab,
		activeTab,
	};
}

/** What a board-only tab shows. */
function BoardTabContent(props: { value: string }) {
	return (
		<Switch>
			<Match when={props.value === "diagnostics"}>
				<DiagnosticsTab />
			</Match>
			<Match when={props.value === TV_TAB.value}>
				<TvTab />
			</Match>
		</Switch>
	);
}

/** The tab bar's actions: the house-rules search on the info tabs, and the
 *  board's "View log" (`L`). The log follows the tab on screen: the space
 *  page's log, or the door's or TV's module where the tab maps to one. */
function SpaceTabActions(props: {
	infoTabs: ReturnType<typeof createSpaceTabs>["infoTabs"];
	activeTab: () => SpaceTab;
	rulesQuery: string;
	onRulesQueryChange: (query: string) => void;
}): JSX.Element {
	const viewLog = viewLogAction(
		"space",
		{ can: useCan(), navigate: useNavigate() },
		// oxlint-disable-next-line solid-reactivity -- read when the action runs (a click or a shortcut), so the tab on screen then names the log
		() => SPACE_LOG_MODULE[props.activeTab()]
	);
	bindKeysOf([viewLog]).toPage("space-view-log");
	return (
		<>
			<For each={props.infoTabs()}>
				{(tab) => (
					<Tabs.Actions value={tab.value}>
						<SearchInput
							label={RULES_SEARCH_LABEL}
							labelHidden
							placeholder={RULES_SEARCH_LABEL}
							class={styles.search}
							value={props.rulesQuery}
							onValueChange={props.onRulesQueryChange}
						/>
					</Tabs.Actions>
				)}
			</For>
			<Can I="view" the="Log">
				<Tabs.Actions>
					<ActionButton
						action={viewLog}
						target={PAGE_TARGET}
						variant="tertiary"
						iconOnPhone
					/>
				</Tabs.Actions>
			</Can>
		</>
	);
}

/**
 * The Space page: a tabbed dashboard. Access = door/WiFi utilities plus (for
 * guests) the access countdown; Rules = the house rules as searchable cards;
 * Diagnostics (board only) = lock status and the door log; TV (board
 * only) = the lobby TV's slides and connected screens. Staff see
 * the door only: no Rules tab, no WiFi, occupancy or countdown.
 *
 * Board-only triggers are rendered with `<For>` over a 0/1 list, not `<Show>`
 * / `<Can>` wrapping a `Tabs.Trigger` — that wrapper breaks Ark's sliding
 * indicator (see MemberCommunity).
 */
export function SpacePage() {
	const [rulesQuery, setRulesQuery] = createSignal("");
	const {
		params,
		showsInfo,
		infoTabs,
		boardOnlyTabs,
		urlParameter,
		isAccessTab,
		activeTab,
	} = createSpaceTabs();

	return (
		<Tabs.Root class={styles.console} urlParam={urlParameter()}>
			<Tabs.Bar class={styles.tabBar}>
				<Tabs.List>
					<Tabs.Trigger value="access">Access</Tabs.Trigger>
					<For each={infoTabs()}>
						{(tab) => (
							<Tabs.Trigger value={tab.value}>
								{tab.label}
							</Tabs.Trigger>
						)}
					</For>
					<For each={boardOnlyTabs()}>
						{(tab) => (
							<Tabs.Trigger value={tab.value}>
								{tab.label}
							</Tabs.Trigger>
						)}
					</For>
				</Tabs.List>
				<SpaceTabActions
					infoTabs={infoTabs}
					activeTab={activeTab}
					rulesQuery={rulesQuery()}
					onRulesQueryChange={setRulesQuery}
				/>
			</Tabs.Bar>
			<Tabs.Content value="access">
				<div class={styles.grid}>
					<UnlockCard active={isAccessTab()} wifiCard={showsInfo()} />
					<Show when={showsInfo()}>
						{/* Renders nothing for non-guests (no access window). */}
						<CountdownCard />
						<WifiCard active={isAccessTab()} />
						{/* Renders nothing while occupancy is disabled. */}
						<OccupancyCard />
					</Show>
				</div>
				<WeatherCredit />
			</Tabs.Content>
			<For each={infoTabs()}>
				{(tab) => (
					<Tabs.Content value={tab.value}>
						<HouseRules query={rulesQuery()} />
					</Tabs.Content>
				)}
			</For>
			<For each={boardOnlyTabs()}>
				{(tab) => (
					<Tabs.Content value={tab.value} class={styles.panel}>
						{/* Mounted only while open: Ark keeps hidden panels
						    mounted, which left the door-health card showing
						    its page-load reading. */}
						<Show when={params.tab === tab.value}>
							<BoardTabContent value={tab.value} />
						</Show>
					</Tabs.Content>
				)}
			</For>
		</Tabs.Root>
	);
}
