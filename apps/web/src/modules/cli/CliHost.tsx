import { useNavigate, useSearchParams } from "@solidjs/router";
import {
	createComputed,
	createSignal,
	onMount,
	Show,
	type JSX,
} from "solid-js";

import { LoadingScreen } from "../../shared/LoadingScreen.tsx";

import { CliApprovePageRoute } from "./CliApprovePage.tsx";
import { CliLoginPageRoute } from "./CliLoginPage.tsx";
import { CliNoPermission } from "./CliNoPermission.tsx";

/** The query parameters the CLI overlays open from. `cliApprove` carries the
 *  request id, `cliLogin` the sign-in code. */
export const CLI_APPROVE_PARAM = "cliApprove";
export const CLI_LOGIN_PARAM = "cliLogin";

function textOf(raw: unknown): string | undefined {
	return typeof raw === "string" ? raw : undefined;
}

/**
 * The overlay's value, held while its overlay is mounted: the last value
 * while it closes, so the close animates with its content. `release` drops
 * it once the close has played out (the overlay's `onExitComplete`), unless
 * the parameter was set again meanwhile.
 */
function heldParameter(read: () => string | undefined) {
	const [held, setHeld] = createSignal<string | undefined>(undefined);
	createComputed(() => {
		const value = read();
		if (value !== undefined) setHeld(value);
	});
	return {
		value: held,
		release: () => {
			if (read() === undefined) setHeld(undefined);
		},
	};
}

/**
 * Mounted once in the shell. Shows the CLI approval or sign-in over the page on
 * screen, from its query parameter. Closing clears the parameter: the page
 * underneath stays mounted, and the overlay plays its close animation.
 */
export function CliHost(): JSX.Element {
	const [params, setParams] = useSearchParams();
	function clear(parameter: string): void {
		setParams({ [parameter]: undefined }, { replace: true });
	}
	const approve = heldParameter(() => textOf(params[CLI_APPROVE_PARAM]));
	const login = heldParameter(() => textOf(params[CLI_LOGIN_PARAM]));
	return (
		<>
			<Show when={approve.value() !== undefined}>
				<CliApprovePageRoute
					value={approve.value()}
					open={textOf(params[CLI_APPROVE_PARAM]) !== undefined}
					onClose={() => {
						clear(CLI_APPROVE_PARAM);
					}}
					onExited={approve.release}
					noAccess={<CliNoPermission />}
				/>
			</Show>
			<Show when={login.value() !== undefined}>
				<CliLoginPageRoute
					value={login.value()}
					open={textOf(params[CLI_LOGIN_PARAM]) !== undefined}
					onClose={() => {
						clear(CLI_LOGIN_PARAM);
					}}
					onExited={login.release}
					noAccess={<CliNoPermission />}
				/>
			</Show>
		</>
	);
}

/**
 * The old CLI links (`/cli/approve?id=...`, `/cli/login?code=...`) still work:
 * this route replaces itself with the landing page and the overlay's parameter,
 * which the shell then shows over the page.
 */
export function CliLegacyRedirect(props: {
	/** The overlay's parameter the link opens. */
	param: string;
	/** The link's own query parameter, which carries the value. */
	from: string;
}): JSX.Element {
	const [params] = useSearchParams();
	const navigate = useNavigate();
	onMount(() => {
		const query = new URLSearchParams({
			[props.param]: textOf(params[props.from]) ?? "",
		});
		navigate(`/?${query.toString()}`, { replace: true });
	});
	return <LoadingScreen />;
}
