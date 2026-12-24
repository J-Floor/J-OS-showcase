import { useAction } from "convex-solidjs";
import { Match, Switch, type JSX } from "solid-js";

import { api } from "../../../convex/_generated/api";
import { HomeLink, PaperPage } from "../../shared/paper/PaperPage.tsx";
import { createLinkConfirmation } from "../../shared/publicForm/linkConfirmation.ts";

import styles from "./ConfirmApplication.module.scss";
import { Envelope } from "./letter/Envelope.tsx";

/** The email link's page: the same envelope as the letter, postmarked once
 *  the application is confirmed. The copy for each state is in one live
 *  region, so a screen reader hears the answer when it arrives. */
export function ConfirmApplication(): JSX.Element {
	const confirm = useAction(api.applications.confirmApplication);
	const { status } = createLinkConfirmation((args) =>
		confirm.mutateAsync(args)
	);
	function isConfirmed() {
		return status() === "verified" || status() === "already";
	}
	/** Dated only when it was confirmed just now: a reopened link gets an
	 *  undated postmark, and a link that confirmed nothing none. */
	function postmark(): "none" | "undated" | "dated" {
		if (status() === "verified") return "dated";
		return status() === "already" ? "undated" : "none";
	}

	return (
		<PaperPage photo="people">
			<HomeLink />
			<Envelope postmark={postmark()} />
			<div class={styles.after} role="status" aria-live="polite">
				<Switch>
					<Match when={status() === "loading"}>
						<p class={styles.lead}>Confirming your application…</p>
					</Match>
					<Match when={isConfirmed()}>
						<h1>Application confirmed</h1>
						<p class={styles.lead}>Thanks for applying.</p>
					</Match>
					<Match when={status() === "expired"}>
						<h1>This link has expired</h1>
						<p class={styles.lead}>
							Re-submit the form to get a fresh confirmation link.
						</p>
					</Match>
					<Match when={status() === "invalid"}>
						<h1>This link isn't valid</h1>
						<p class={styles.lead}>
							Re-submit the form to get a new confirmation link.
						</p>
					</Match>
				</Switch>
			</div>
		</PaperPage>
	);
}
