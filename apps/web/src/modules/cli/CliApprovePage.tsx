import { Icon, Sheet, Status, useStatusIcon } from "@j-os/design-system";
import { useMutation } from "convex-solidjs";
import type { FunctionReturnType } from "convex/server";
import {
	createMemo,
	createResource,
	For,
	Match,
	Show,
	Switch,
	type JSX,
} from "solid-js";

import { api } from "../../../convex/_generated/api";
import { useQuery } from "../../shared/data/useQuery.ts";
import type { CliCards } from "../../shared/entity/cardEntry.ts";
import { LoadingScreen } from "../../shared/LoadingScreen.tsx";
import { MS_PER_SECOND } from "../../shared/time.ts";

import { celebrateOnApproval } from "./approvalCelebration.ts";
import { loadCliCards } from "./cards/index.ts";
import styles from "./CliApprovePage.module.scss";
import {
	CliBatchSection,
	HeldRecords,
	type HeldSection,
} from "./CliBatchSection.tsx";
import { LOAD_FAILED_NEXT, LOAD_FAILED_TITLE } from "./cliCopy.ts";
import { Capitalised } from "./CliDialog.tsx";
import { CLI_ICONS, CliEndState } from "./CliEndState.tsx";
import { useCliOverlay } from "./cliOverlay.ts";
import { CliRoute } from "./CliRoute.tsx";
import { clockTime, useNow } from "./clock.ts";
import { useDecision, type Choice, type Decision } from "./decision.ts";
import { DecisionActions } from "./DecisionActions.tsx";

const DENY_ALL = "Deny all";
/** The title of a request with no record to name: an end state shows it. */
const APPROVE_HEADING = "Approve CLI request";

type Page = Awaited<FunctionReturnType<typeof api.cli.approvals.forPage>>;

type ServerState = NonNullable<Page>["state"];

type PageScreen =
	| "loading"
	| "error"
	| "notFound"
	| "pending"
	| "approved"
	| "denied"
	| "expired";

/** Which screen each server state shows. `done` means the CLI already ran
 *  the approved calls, so it reads as approved. */
const SCREEN_FOR_STATE: Record<ServerState, PageScreen> = {
	pending: "pending",
	approved: "approved",
	done: "approved",
	denied: "denied",
	expired: "expired",
};

/** A pending page reads Expired once the clock reaches its expiry, without
 *  waiting for the server to notice. */
function servedScreenOf(page: NonNullable<Page>, now: number): PageScreen {
	const screen = SCREEN_FOR_STATE[page.state];
	return screen === "pending" && now >= page.expiresAt ? "expired" : screen;
}

/** The screen to show. A settled server state wins; then a server answer to
 *  this press; otherwise the pending page, or loading or not found. */
export function screenOf(
	page: Page | null | undefined,
	decision: Decision<ServerState>,
	now: number
): PageScreen {
	if (page) {
		const served = servedScreenOf(page, now);
		if (served !== "pending") return served;
	}
	if (decision.kind === "answered")
		return decision.state === null
			? "notFound"
			: SCREEN_FOR_STATE[decision.state];
	if (page === undefined) return "loading";
	if (page === null) return "notFound";
	return servedScreenOf(page, now);
}

const SECONDS_PER_MINUTE = 60;

/** Time left as M:SS, never negative. */
export function countdown(remainingMs: number): string {
	const seconds = Math.max(0, Math.floor(remainingMs / MS_PER_SECOND));
	const minutes = Math.floor(seconds / SECONDS_PER_MINUTE);
	return `${String(minutes)}:${String(seconds % SECONDS_PER_MINUTE).padStart(2, "0")}`;
}

/** The held commands as sections, flattened: one per command, whatever group
 *  the server put it in. */
function sectionsOf(page: NonNullable<Page>): HeldSection[] {
	return page.groups.flatMap((group) =>
		group.items.map((item) => ({ group, item }))
	);
}

/** The approval's title: the one record's label (the banner names the action), or the count for a batch. */
function titleOf(sections: HeldSection[]): JSX.Element | undefined {
	if (sections.length === 0) return undefined;
	const [only] = sections;
	return sections.length === 1
		? only.item.label
		: `Approve ${String(sections.length)} changes`;
}

/** The banner's icon: the status's own icon, read from the Status it sits in. */
function BannerIcon() {
	const icon = useStatusIcon();
	return <Icon class={styles.bannerIcon}>{icon()}</Icon>;
}

/** The approval's banner, flush with the dialog's top edge: the request's
 *  lead, asked-by line, one effect for a single command, and its expiry. */
function ApprovalBanner(props: { page: NonNullable<Page>; now: number }) {
	function sections(): HeldSection[] {
		return sectionsOf(props.page);
	}
	function batch(): boolean {
		return sections().length > 1;
	}
	function lead(): string {
		const only = sections().at(0);
		return only !== undefined && !batch()
			? `Your CLI wants to ${only.group.action} this ${only.group.entity}`
			: `Your CLI wants to make ${String(sections().length)} changes`;
	}
	function effect(): string {
		return sections().at(0)?.item.effect ?? "";
	}
	function requested(): string {
		const at = clockTime(props.page.createdAt);
		return props.page.hostname === null
			? `Asked by your CLI at ${at}.`
			: `Asked by your CLI on ${props.page.hostname} at ${at}.`;
	}
	function expiry(): string {
		const left = countdown(props.page.expiresAt - props.now);
		return `Expires in ${left} (${clockTime(props.page.expiresAt)}).`;
	}
	return (
		<Status status="info">
			<div class={styles.banner}>
				<BannerIcon />
				<div class={styles.bannerText}>
					<p class={styles.bannerLead}>
						<Capitalised>{lead()}</Capitalised>
					</p>
					<p>{requested()}</p>
					<Show when={!batch() && effect() !== ""}>
						<p>{effect()}</p>
					</Show>
					<p>{expiry()}</p>
				</div>
			</div>
		</Status>
	);
}

/** A pending request's page, with the cards that show its records. */
type PendingView = { page: NonNullable<Page>; cards: CliCards };

/** The records of a pending request, as the sheet's body: one card per record
 *  for a single command, a section per command for a batch. */
function PendingRecords(props: { page: NonNullable<Page>; cards: CliCards }) {
	// Memoised per page: a clock tick must not rebuild the sections, or each card remounts.
	const sections = createMemo(() => sectionsOf(props.page));
	function batch(): boolean {
		return sections().length > 1;
	}
	return (
		<Show
			when={batch()}
			fallback={
				<For each={sections()}>
					{(section) => (
						<HeldRecords
							command={section.group.command}
							records={section.item.records}
							cards={props.cards}
						/>
					)}
				</For>
			}
		>
			<For each={sections()}>
				{(section) => (
					<CliBatchSection section={section} cards={props.cards} />
				)}
			</For>
		</Show>
	);
}

/** The Deny and Approve buttons of a pending request, in the sheet's footer. */
function PendingFooter(props: {
	page: NonNullable<Page>;
	decision: Decision<ServerState>;
	onPress: (choice: Choice) => void;
}) {
	function count(): number {
		return sectionsOf(props.page).length;
	}
	return (
		<div class={styles.footerStack}>
			<DecisionActions
				decision={props.decision}
				denyLabel={count() > 1 ? DENY_ALL : undefined}
				approveLabel={
					count() > 1 ? `Approve ${String(count())}` : "Approve"
				}
				onPress={props.onPress}
			/>
		</div>
	);
}

/** The screen for every outcome that is not a pending request: an end state in
 *  the sheet's body. */
function Outcome(props: { screen: PageScreen }) {
	return (
		<Switch>
			<Match when={props.screen === "error"}>
				<CliEndState
					status="error"
					icon={CLI_ICONS.loadFailed}
					title={LOAD_FAILED_TITLE}
					next={LOAD_FAILED_NEXT}
				/>
			</Match>
			<Match when={props.screen === "approved"}>
				<CliEndState
					status="success"
					icon={CLI_ICONS.signedIn}
					title="Approved. Your CLI is running it."
					next="Go back to your terminal."
				/>
			</Match>
			<Match when={props.screen === "denied"}>
				<CliEndState
					status="neutral"
					icon={CLI_ICONS.denied}
					title="Denied. Nothing changed."
					next="Tell your agent what to do instead, or run the command again for a new link."
				/>
			</Match>
			<Match when={props.screen === "expired"}>
				<CliEndState
					status="warning"
					icon={CLI_ICONS.expired}
					title="This request expired."
					next="Nothing changed. Ask your agent to run the command again for a new link."
				/>
			</Match>
			<Match when={props.screen === "notFound"}>
				<CliEndState
					status="neutral"
					icon={CLI_ICONS.notFound}
					title="Page not found."
					next="Check the link your CLI printed."
				/>
			</Match>
		</Switch>
	);
}

/** The sheet's header: the approval's title, or its heading while it loads. */
function ApprovalHeader(props: {
	view: PendingView | undefined;
	loading: boolean;
}) {
	return (
		<Sheet.Header>
			<Sheet.Title loading={props.loading}>
				{(props.view
					? titleOf(sectionsOf(props.view.page))
					: undefined) ?? APPROVE_HEADING}
			</Sheet.Title>
			<Sheet.HeaderActions>
				<Sheet.Close />
			</Sheet.HeaderActions>
		</Sheet.Header>
	);
}

/** The title shimmers while the page or its cards load. An end state has no
 *  record to wait for, so it never shimmers. */
function titleLoads(screen: PageScreen, hasView: boolean): boolean {
	return screen === "loading" || (screen === "pending" && !hasView);
}

function Approval(props: { id: string }) {
	const page = useQuery(api.cli.approvals.forPage, () => ({ id: props.id }));
	const [cards] = createResource(loadCliCards);
	const decide = useMutation(api.cli.approvals.decide);
	const now = useNow();
	const { decision, press } = useDecision<ServerState>(async (choice) => {
		const outcome = await decide.mutateAsync({
			id: props.id,
			decision: choice,
		});
		return outcome?.state ?? null;
	});
	celebrateOnApproval(decision);

	function screenNow(): PageScreen {
		if ((page.error() || cards.error) && decision().kind !== "answered")
			return "error";
		return screenOf(page.data(), decision(), now());
	}
	// A string memo: the clock ticks re-read the screen, but only a change of screen reaches the view.
	const screen = createMemo(screenNow);
	// Stable while the page and the cards are unchanged, so a clock tick does not remount the cards.
	const pendingView = createMemo<PendingView | undefined>(() => {
		// A failed load reads as an error: a resource accessor throws on error, so check it first.
		if (screen() !== "pending" || cards.error) return;
		const data = page.data();
		const registry = cards();
		if (!data || !registry) return;
		return { page: data, cards: registry };
	});
	function bannerFor(): JSX.Element | undefined {
		const current = pendingView();
		return current === undefined ? undefined : (
			<ApprovalBanner page={current.page} now={now()} />
		);
	}
	const overlay = useCliOverlay();
	return (
		<Sheet.Root
			open={overlay.open()}
			morphId={false}
			hugsContent
			onOpenChange={(isOpen) => {
				if (!isOpen) overlay.close();
			}}
			onExitComplete={overlay.exited}
			banner={bannerFor()}
		>
			<ApprovalHeader
				view={pendingView()}
				loading={titleLoads(screen(), pendingView() !== undefined)}
			/>
			<Sheet.Body>
				<Switch fallback={<LoadingScreen />}>
					<Match when={pendingView()}>
						{(view) => (
							<PendingRecords
								page={view().page}
								cards={view().cards}
							/>
						)}
					</Match>
					<Match when={screen() !== "pending"}>
						<Outcome screen={screen()} />
					</Match>
				</Switch>
			</Sheet.Body>
			<Show when={pendingView()}>
				{(view) => (
					<Sheet.Footer>
						<PendingFooter
							page={view().page}
							decision={decision()}
							onPress={(choice) => void press(choice)}
						/>
					</Sheet.Footer>
				)}
			</Show>
		</Sheet.Root>
	);
}

/** `/cli/approve?id=...` (the link the CLI prints) opens the approval over the
 *  page on screen. `value` is the request id; the host owns `open` and `onClose`. */
export function CliApprovePageRoute(props: {
	value: string | undefined;
	open: boolean;
	onClose: () => void;
	onExited: () => void;
	noAccess: JSX.Element;
}) {
	return (
		<CliRoute
			value={props.value}
			open={props.open}
			onClose={props.onClose}
			onExited={props.onExited}
			noAccess={props.noAccess}
		>
			{(id) => <Approval id={id} />}
		</CliRoute>
	);
}
