import { useSearchParams } from "@solidjs/router";
import { Show, type JSX } from "solid-js";

import { Can } from "../../lib/ability.tsx";

import styles from "./CliScreen.module.scss";
import { CliScreen } from "./CliScreen.tsx";

/** A CLI decision page. A board member with the Cli permission gets `children`
 *  for the value of the `param` query string; anyone else gets `noAccess`, and
 *  a missing value shows Page not found. */
export function CliRoute(props: {
	param: string;
	noAccess: JSX.Element;
	children: (value: string) => JSX.Element;
}) {
	const [params] = useSearchParams();
	function value(): string | undefined {
		const raw = params[props.param];
		return typeof raw === "string" && raw !== "" ? raw : undefined;
	}
	return (
		<Can I="manage" the="Cli" fallback={props.noAccess}>
			<Show
				when={value()}
				fallback={
					<CliScreen>
						<h1 class={styles.title}>Page not found.</h1>
					</CliScreen>
				}
				keyed
			>
				{(current) => props.children(current)}
			</Show>
		</Can>
	);
}
