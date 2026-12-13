import { useMutation } from "convex-solidjs";
import type { FunctionReturnType } from "convex/server";
import {
	createSignal,
	createUniqueId,
	For,
	Match,
	Show,
	Switch,
	type JSX,
} from "solid-js";

import { api } from "../../../convex/_generated/api";
import { useQuery } from "../../shared/data/useQuery.ts";
import { LoadingScreen } from "../../shared/LoadingScreen.tsx";
import { MS_PER_SECOND } from "../../shared/time.ts";

import { celebrateOnApproval } from "./approvalCelebration.ts";
import styles from "./CliApprovePage.module.scss";
import { LOAD_FAILED_NEXT, LOAD_FAILED_TITLE } from "./cliCopy.ts";
import { CLI_ICONS, CliEndState } from "./CliEndState.tsx";
import { CliRoute } from "./CliRoute.tsx";
import { CliScreen } from "./CliScreen.tsx";
import { clockTime, useNow } from "./clock.ts";
import { useDecision, type Choice, type Decision } from "./decision.ts";
import { DecisionActions } from "./DecisionActions.tsx";

const EMPTY_VALUE = "(empty)";
const FOOTNOTE =
	"All or nothing. Did your agent not mean this? Deny, then check what it read.";

type Page = Awaited<FunctionReturnType<typeof api.cli.approvals.forPage>>;
type ServerState = NonNullable<Page>["state"];
type Group = NonNullable<Page>["groups"][number];
type ArgumentLine = Group["items"][number]["args"][number];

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

/** An argument's text, isolated so bidi control characters in a value cannot
 *  reorder the text around it. An empty value reads as a muted placeholder. */
function ArgumentText(props: { text: string }) {
	return (
		<Show
			when={props.text !== ""}
			fallback={<span class={styles.empty}>{EMPTY_VALUE}</span>}
		>
			<bdi>{props.text}</bdi>
		</Show>
	);
}

function ArgumentValue(props: { arg: ArgumentLine }) {
	const [open, setOpen] = createSignal(false);
	const valueId = createUniqueId();
	return (
		<Show
			when={props.arg.isLong}
			fallback={
				<dd class={styles.value}>
					<ArgumentText text={props.arg.value} />
				</dd>
			}
		>
			<dd class={styles.longRow}>
				<span
					id={valueId}
					class={styles.value}
					classList={{ [styles.clipped]: !open() }}
				>
					<ArgumentText text={props.arg.value} />
				</span>
				<button
					type="button"
					class={styles.toggle}
					aria-expanded={open()}
					aria-controls={valueId}
					onClick={() => setOpen(!open())}
				>
					{open() ? "Less" : "More"}
					<span class={styles.srOnly}>{` of ${props.arg.key}`}</span>
				</button>
			</dd>
		</Show>
	);
}

function GroupView(props: { group: Group }) {
	return (
		<section class={styles.group}>
			<header class={styles.groupHead}>
				<h2 class={styles.groupTitle}>{props.group.describe}</h2>
				<span class={styles.command}>{props.group.command}</span>
			</header>
			<ul class={styles.items}>
				<For each={props.group.items}>
					{(item) => (
						<li class={styles.item}>
							<p class={styles.label}>{item.label}</p>
							<dl class={styles.args}>
								<For each={item.args}>
									{(argument) => (
										<div class={styles.arg}>
											<dt class={styles.key}>
												{argument.key}
											</dt>
											<ArgumentValue arg={argument} />
										</div>
									)}
								</For>
							</dl>
						</li>
					)}
				</For>
			</ul>
			<p class={styles.effect}>{props.group.effect}</p>
		</section>
	);
}

function Pending(props: {
	page: NonNullable<Page>;
	now: number;
	decision: Decision<ServerState>;
	onPress: (choice: Choice) => void;
}) {
	function count(): number {
		return props.page.groups.reduce(
			(total, group) => total + group.items.length,
			0
		);
	}
	function requested(): string {
		const at = clockTime(props.page.createdAt);
		return props.page.hostname === null
			? `Asked by your CLI at ${at}`
			: `Asked by your CLI on ${props.page.hostname} at ${at}`;
	}
	function expiry(): string {
		const left = countdown(props.page.expiresAt - props.now);
		return `expires in ${left} (${clockTime(props.page.expiresAt)})`;
	}
	return (
		<>
			<h1 class={styles.title}>{props.page.title}</h1>
			<p class={styles.meta}>{`${requested()} · ${expiry()}`}</p>
			<div class={styles.groups}>
				<For each={props.page.groups}>
					{(group) => <GroupView group={group} />}
				</For>
			</div>
			<DecisionActions
				decision={props.decision}
				approveLabel={`Approve all ${String(count())}`}
				onPress={props.onPress}
			/>
			<p class={styles.footnote}>{FOOTNOTE}</p>
		</>
	);
}

function Approval(props: { id: string }) {
	const page = useQuery(api.cli.approvals.forPage, () => ({ id: props.id }));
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

	function screen(): PageScreen {
		if (page.error() && decision().kind !== "answered") return "error";
		return screenOf(page.data(), decision(), now());
	}
	function pendingPage(): Page | undefined {
		return screen() === "pending" ? page.data() : undefined;
	}
	return (
		<CliScreen>
			<Switch fallback={<LoadingScreen />}>
				<Match when={pendingPage()}>
					{(current) => (
						<Pending
							page={current()}
							now={now()}
							decision={decision()}
							onPress={(choice) => void press(choice)}
						/>
					)}
				</Match>
				<Match when={screen() === "error"}>
					<CliEndState
						status="error"
						icon={CLI_ICONS.loadFailed}
						title={LOAD_FAILED_TITLE}
						next={LOAD_FAILED_NEXT}
					/>
				</Match>
				<Match when={screen() === "approved"}>
					<CliEndState
						status="success"
						icon={CLI_ICONS.approved}
						title="Approved. Your CLI is running it."
						next="Go back to your terminal."
					/>
				</Match>
				<Match when={screen() === "denied"}>
					<CliEndState
						status="error"
						icon={CLI_ICONS.denied}
						title="Denied. Nothing changed."
						next="Tell your agent what to do instead, or run the command again for a new link."
					/>
				</Match>
				<Match when={screen() === "expired"}>
					<CliEndState
						status="warning"
						icon={CLI_ICONS.expired}
						title="This request expired."
						next="Nothing changed. Ask your agent to run the command again for a new link."
					/>
				</Match>
				<Match when={screen() === "notFound"}>
					<CliEndState
						status="neutral"
						icon={CLI_ICONS.notFound}
						title="Page not found."
						next="Check the link your CLI printed."
					/>
				</Match>
			</Switch>
		</CliScreen>
	);
}

/** `/cli/approve?id=...`: where a board member approves or denies the commands
 *  a CLI is holding. Everyone else gets `noAccess`; the app layer passes it in
 *  because a module may not import the shell. */
export function CliApprovePageRoute(props: { noAccess: JSX.Element }) {
	return (
		<CliRoute param="id" noAccess={props.noAccess}>
			{(id) => <Approval id={id} />}
		</CliRoute>
	);
}
