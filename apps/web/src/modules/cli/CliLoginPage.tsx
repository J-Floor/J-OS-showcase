import { Badge, Icon, Status } from "@j-os/design-system";
import { useMutation } from "convex-solidjs";
import type { FunctionReturnType } from "convex/server";
import { ResultAsync } from "neverthrow";
import {
	createMemo,
	createResource,
	For,
	Match,
	Show,
	Switch,
	untrack,
	type JSX,
} from "solid-js";

import { api } from "../../../convex/_generated/api";
import { CLI_LOGIN_PATHS } from "../../../convex/lib/cliLoginPaths.ts";
import { countryName } from "../../shared/countryName.ts";
import { useQuery } from "../../shared/data/useQuery.ts";
import { LoadingScreen } from "../../shared/LoadingScreen.tsx";

import { celebrateOnApproval } from "./approvalCelebration.ts";
import { LOAD_FAILED_NEXT, LOAD_FAILED_TITLE } from "./cliCopy.ts";
import { CLI_ICONS, CliEndState } from "./CliEndState.tsx";
import styles from "./CliLoginPage.module.scss";
import { CliRoute } from "./CliRoute.tsx";
import { CliScreen } from "./CliScreen.tsx";
import { clockTime, secondsSince, useNow } from "./clock.ts";
import { compareCountries } from "./countryCheck.ts";
import { useDecision, type Choice, type Decision } from "./decision.ts";
import { DecisionActions } from "./DecisionActions.tsx";

type Page = Awaited<FunctionReturnType<typeof api.cli.login.forPage>>;
type LivePage = Extract<NonNullable<Page>, { createdAt: number }>;

/** What a decision can be answered with: the server's state after the call. */
type Answer = Page["state"];
export type LoginDecision = Decision<Answer>;

type LoginScreen =
	| "loading"
	| "error"
	| "pending"
	| "approved"
	| "denied"
	| "expired"
	| "used"
	| "notFound";

/** The screen for each state the page reads. */
const SCREEN_FOR_ANSWER: Record<Answer, LoginScreen> = {
	pending: "pending",
	approved: "approved",
	expired: "expired",
	used: "used",
	denied: "denied",
	unknown: "notFound",
};

/** A page with a request to show: the server sends the times only then. */
function livePageOf(page: Page | undefined): LivePage | undefined {
	return page !== undefined && page.createdAt !== null ? page : undefined;
}

/** The screen to show. A server answer to a decision wins; otherwise the page
 *  decides, and the clock reaches Expired at the expiry without waiting for the
 *  server to notice. */
export function loginScreenOf(
	page: Page | undefined,
	decision: LoginDecision,
	now: number
): LoginScreen {
	if (decision.kind === "answered") {
		return decision.state === null
			? "notFound"
			: SCREEN_FOR_ANSWER[decision.state];
	}
	if (page === undefined) return "loading";
	const screen = SCREEN_FOR_ANSWER[page.state];
	return screen === "pending" &&
		page.expiresAt !== null &&
		now >= page.expiresAt
		? "expired"
		: screen;
}

const MACHINE_LABEL = "Machine asking";
const HEADING = "Sign in a CLI as you?";
const DIFFERENT_COUNTRY = "Different country";
const MACHINE_PLACE_UNKNOWN =
	"We could not tell where this machine is. Approve only if you started it.";
const ALLOWED_ITEMS = [
	"What you can do as board.",
	"Until it goes 30 days unused or you revoke it.",
];
const BLOCKED_ITEMS = ["Use the door.", "Use Wi-Fi."];
const STILL_ASKS = "Still asks you: deletes, member emails and access changes.";
const WHEREAMI_TIMEOUT_MS = 5_000;

/** The country the viewer is in, from the backend's whereami answer; null when
 *  the edge does not know it, the request fails or it takes too long. */
async function fetchViewerCountry(): Promise<string | null> {
	const base = import.meta.env.VITE_CONVEX_SITE_URL as string;
	const response = await ResultAsync.fromPromise(
		fetch(`${base}${CLI_LOGIN_PATHS.whereami}`, {
			cache: "no-store",
			signal: AbortSignal.timeout(WHEREAMI_TIMEOUT_MS),
		}),
		() => null
	);
	if (response.isErr() || !response.value.ok) return null;
	const body = await ResultAsync.fromPromise<unknown, null>(
		response.value.json(),
		() => null
	);
	if (body.isErr()) return null;
	const { country } = body.value as { country?: unknown };
	return typeof country === "string" ? country : null;
}

/** The two countries the comparison line reads: the machine's, and the viewer's
 *  (undefined while the viewer's is still loading). */
type Countries = { machine: string | null; viewer: string | null | undefined };

/** One labelled row of the machine card. */
function Row(props: { label: string; children: JSX.Element }) {
	return (
		<div class={styles.row}>
			<dt class={styles.label}>{props.label}</dt>
			<dd class={styles.value}>{props.children}</dd>
		</div>
	);
}

/** The machine card: what the CLI sent and where it came from, as labelled
 *  rows. A line about the viewer shows only when both countries are known and
 *  differ. `countries` is read through an accessor, so the page can freeze it. */
function MachineCard(props: {
	page: LivePage;
	now: number;
	countries: () => Countries;
}) {
	function startedAt(): number {
		return props.page.createdAt;
	}
	function place(): string {
		const { country } = props.page;
		return typeof country === "string" ? countryName(country) : "";
	}
	function viewerPlace(): string {
		const { viewer } = props.countries();
		return typeof viewer === "string" ? countryName(viewer) : "";
	}
	function comparison() {
		const { machine, viewer } = props.countries();
		return compareCountries(
			machine,
			viewer,
			(props.page.network ?? "") !== ""
		);
	}
	return (
		<section class={styles.machine} aria-label={MACHINE_LABEL}>
			<dl class={styles.rows}>
				<Row label="Machine">
					<bdi>{props.page.hostname}</bdi>
				</Row>
				<Show
					when={(props.page.network ?? "") !== "" || place() !== ""}
				>
					<Row label="Network">
						<bdi>{props.page.network ?? ""}</bdi>
						<bdi>{place()}</bdi>
					</Row>
				</Show>
				<Show when={props.page.ip}>
					{(ip) => (
						<Row label="Address">
							<bdi>{ip()}</bdi>
						</Row>
					)}
				</Show>
				<Row label="Started">
					{`${clockTime(startedAt())} · ${String(secondsSince(startedAt(), props.now))} s ago`}
				</Row>
			</dl>
			<Show when={comparison() === "machineUnknown"}>
				<Status status="warning">
					<p class={styles.viewer}>{MACHINE_PLACE_UNKNOWN}</p>
				</Status>
			</Show>
			<Show when={comparison() === "different"}>
				<Status status="warning">
					<p class={styles.viewer}>
						{`You are approving from ${viewerPlace()}`}
						<Badge status="warning">{DIFFERENT_COUNTRY}</Badge>
					</p>
				</Status>
			</Show>
		</section>
	);
}

/** The capabilities as two labelled lists, each item with its icon. */
function Limits() {
	return (
		<section class={styles.limits} aria-label="What this allows">
			<div>
				<h2 class={styles.limitsTitle}>Can</h2>
				<ul class={styles.list}>
					<For each={ALLOWED_ITEMS}>
						{(item) => (
							<li class={styles.listItem}>
								<Icon class={styles.icon}>{CLI_ICONS.can}</Icon>
								{item}
							</li>
						)}
					</For>
				</ul>
			</div>
			<div>
				<h2 class={styles.limitsTitle}>Cannot</h2>
				<ul class={styles.list}>
					<For each={BLOCKED_ITEMS}>
						{(item) => (
							<li class={styles.listItem}>
								<Icon class={styles.icon}>
									{CLI_ICONS.cannot}
								</Icon>
								{item}
							</li>
						)}
					</For>
				</ul>
			</div>
			<p class={styles.note}>{STILL_ASKS}</p>
		</section>
	);
}

function Pending(props: {
	page: LivePage;
	now: number;
	countries: () => Countries;
	decision: LoginDecision;
	onPress: (choice: Choice) => void;
}) {
	return (
		<>
			<h1 class={styles.title}>{HEADING}</h1>
			<MachineCard
				page={props.page}
				now={props.now}
				countries={props.countries}
			/>
			<p class={styles.note}>
				Approve only if you just ran <code>jfloor login</code> on{" "}
				{props.page.hostname}.
			</p>
			<Limits />
			<DecisionActions
				decision={props.decision}
				approveLabel="Approve"
				onPress={props.onPress}
			/>
		</>
	);
}

/** The screen for every state that is not a pending request. Each end state
 *  is an EmptyState: an icon, a title and the next step. */
function Outcome(props: { screen: LoginScreen }) {
	return (
		<Switch fallback={<LoadingScreen />}>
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
					icon={CLI_ICONS.approved}
					title="Signed in. Go back to your terminal."
					next="Your CLI is signed in. You can close this page."
				/>
			</Match>
			<Match when={props.screen === "denied"}>
				<CliEndState
					status="error"
					icon={CLI_ICONS.denied}
					title="Denied. The CLI was not signed in."
					next="Nothing changed. Run jfloor login again in your terminal to retry."
				/>
			</Match>
			<Match when={props.screen === "expired"}>
				<CliEndState
					status="warning"
					icon={CLI_ICONS.expired}
					title="This code expired. Run jfloor login again."
					next="Run jfloor login again in your terminal for a new link."
				/>
			</Match>
			<Match when={props.screen === "used"}>
				<CliEndState
					status="neutral"
					icon={CLI_ICONS.used}
					title="This code was already used."
					next="Run jfloor login again in your terminal for a new link."
				/>
			</Match>
			<Match when={props.screen === "notFound"}>
				<CliEndState
					status="neutral"
					icon={CLI_ICONS.notFound}
					title="Page not found."
					next="Check the link your CLI printed, or run jfloor login again in your terminal."
				/>
			</Match>
		</Switch>
	);
}

function Login(props: { code: string }) {
	const page = useQuery(api.cli.login.forPage, () => ({ code: props.code }));
	const decide = useMutation(api.cli.login.decide);
	const now = useNow();
	const [viewer] = createResource(fetchViewerCountry);
	const { decision, press } = useDecision<Answer>(async (choice) => {
		const outcome = await decide.mutateAsync({
			code: props.code,
			decision: choice,
		});
		return outcome.state;
	});
	celebrateOnApproval(decision);

	function countriesNow(): Countries {
		return {
			machine: livePageOf(page.data())?.country ?? null,
			viewer: viewer(),
		};
	}
	// Frozen at the first press: the comparison line never appears or changes
	// under Approve or Deny, even when RDAP or the whereami answer arrives late.
	const frozenCountries = createMemo<Countries | undefined>((frozen) => {
		if (frozen !== undefined || decision().kind === "open") return frozen;
		return untrack(countriesNow);
	});
	function countries(): Countries {
		return frozenCountries() ?? countriesNow();
	}

	function screen(): LoginScreen {
		if (page.error() && decision().kind !== "answered") return "error";
		return loginScreenOf(page.data(), decision(), now());
	}
	function pendingPage(): LivePage | undefined {
		return screen() === "pending" ? livePageOf(page.data()) : undefined;
	}
	return (
		<CliScreen>
			<Show
				when={pendingPage()}
				fallback={<Outcome screen={screen()} />}
				keyed
			>
				{(current) => (
					<Pending
						page={current}
						now={now()}
						countries={countries}
						decision={decision()}
						onPress={(choice) => void press(choice)}
					/>
				)}
			</Show>
		</CliScreen>
	);
}

/** `/cli/login?code=...`: where a board member approves or denies a CLI's sign-in.
 *  Everyone else gets `noAccess`; the app layer passes it in because a module
 *  may not import the shell. */
export function CliLoginPageRoute(props: { noAccess: JSX.Element }) {
	return (
		<CliRoute param="code" noAccess={props.noAccess}>
			{(code) => <Login code={code} />}
		</CliRoute>
	);
}
