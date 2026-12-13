import { Badge, Status } from "@j-os/design-system";
import { useMutation } from "convex-solidjs";
import type { FunctionReturnType } from "convex/server";
import { ResultAsync } from "neverthrow";
import { createResource, Match, Show, Switch, type JSX } from "solid-js";

import { api } from "../../../convex/_generated/api";
import { CLI_LOGIN_PATHS } from "../../../convex/lib/cliLoginPaths.ts";
import { countryName } from "../../shared/countryName.ts";
import { useQuery } from "../../shared/data/useQuery.ts";
import { InlineError } from "../../shared/InlineError.tsx";
import { LoadingScreen } from "../../shared/LoadingScreen.tsx";

import { LOAD_FAILED } from "./cliCopy.ts";
import styles from "./CliLoginPage.module.scss";
import { CliRoute } from "./CliRoute.tsx";
import { CliScreen } from "./CliScreen.tsx";
import { clockTime, secondsSince, useNow } from "./clock.ts";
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
const CHECKING = "checking…";
const UNKNOWN_COUNTRY = "an unknown country";
const DIFFERENT_COUNTRY = "Different country";
const CAPABILITY_LIMITS =
	"Can: what you can do as board, until it goes 30 days unused or you revoke it. Cannot: door, Wi-Fi. Deletes, member emails and access changes still ask you.";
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

/** The machine card: what the CLI sent, where it came from, and the viewer's
 *  place next to it. `viewer` is undefined until the viewer's country settles. */
function MachineCard(props: {
	page: LivePage;
	now: number;
	viewer: string | null | undefined;
}) {
	function startedAt(): number {
		return props.page.createdAt;
	}
	function place(): string {
		const { country } = props.page;
		return typeof country === "string" ? countryName(country) : "";
	}
	function differs(): boolean {
		const { country } = props.page;
		return (
			typeof country === "string" &&
			typeof props.viewer === "string" &&
			country !== props.viewer
		);
	}
	function viewerText(): string {
		if (props.viewer === undefined) return CHECKING;
		const name =
			props.viewer === null ? UNKNOWN_COUNTRY : countryName(props.viewer);
		return `You are approving from ${name}`;
	}
	return (
		<section class={styles.machine} aria-label={MACHINE_LABEL}>
			<p class={styles.label}>{MACHINE_LABEL}</p>
			<p class={styles.hostname}>{props.page.hostname}</p>
			<Show when={props.page.network}>
				{(network) => (
					<p class={styles.note}>
						<bdi>{network()}</bdi>
					</p>
				)}
			</Show>
			<Show when={place() !== ""}>
				<p class={styles.note}>
					<bdi>{place()}</bdi>
				</p>
			</Show>
			<Show when={props.page.ip}>
				{(ip) => <p class={styles.note}>{ip()}</p>}
			</Show>
			<p class={styles.note}>
				{`Started at ${clockTime(startedAt())} · ${String(secondsSince(startedAt(), props.now))} s ago`}
			</p>
			<Status status={differs() ? "warning" : "neutral"}>
				<p class={styles.viewer}>
					{viewerText()}
					<Show when={differs()}>
						<Badge status="warning">{DIFFERENT_COUNTRY}</Badge>
					</Show>
				</p>
			</Status>
		</section>
	);
}

function Pending(props: {
	page: LivePage;
	now: number;
	viewer: string | null | undefined;
	decision: LoginDecision;
	onPress: (choice: Choice) => void;
}) {
	return (
		<>
			<h1 class={styles.title}>{HEADING}</h1>
			<MachineCard
				page={props.page}
				now={props.now}
				viewer={props.viewer}
			/>
			<p class={styles.note}>
				Approve only if you just ran <code>jfloor login</code> on{" "}
				{props.page.hostname}.
			</p>
			<p class={styles.note}>{CAPABILITY_LIMITS}</p>
			<DecisionActions
				decision={props.decision}
				approveLabel="Approve"
				onPress={props.onPress}
			/>
		</>
	);
}

/** The screen for every state that is not a pending request. */
function Outcome(props: { screen: LoginScreen }) {
	return (
		<Switch fallback={<LoadingScreen />}>
			<Match when={props.screen === "error"}>
				<InlineError message={LOAD_FAILED} />
			</Match>
			<Match when={props.screen === "approved"}>
				<h1 class={styles.title}>
					Signed in. Go back to your terminal.
				</h1>
			</Match>
			<Match when={props.screen === "denied"}>
				<h1 class={styles.title}>Denied. The CLI was not signed in.</h1>
			</Match>
			<Match when={props.screen === "expired"}>
				<h1 class={styles.title}>
					This code expired. Run jfloor login again.
				</h1>
			</Match>
			<Match when={props.screen === "used"}>
				<h1 class={styles.title}>This code was already used.</h1>
			</Match>
			<Match when={props.screen === "notFound"}>
				<h1 class={styles.title}>Page not found.</h1>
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

	function screen(): LoginScreen {
		if (page.error() && decision().kind !== "answered") return "error";
		return loginScreenOf(page.data(), decision(), now());
	}
	return (
		<CliScreen>
			<Show
				when={
					screen() === "pending" ? livePageOf(page.data()) : undefined
				}
				fallback={<Outcome screen={screen()} />}
				keyed
			>
				{(current) => (
					<Pending
						page={current}
						now={now()}
						viewer={viewer()}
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
