import { Dialog } from "@j-os/design-system";
import { Show, type JSX } from "solid-js";

import { Can } from "../../lib/ability.tsx";

import { CliDialog } from "./CliDialog.tsx";
import { CLI_ICONS, CliEndState } from "./CliEndState.tsx";
import { CliOverlayContext } from "./cliOverlay.ts";

/** A CLI screen in the CLI overlay, over the page on screen. A board member with
 *  the Cli permission gets `children` for `value`; anyone else gets `noAccess`
 *  (a dialog too). A missing value shows Page not found in the same dialog. The
 *  overlay is `open` while the host has its query parameter; `onClose` clears it,
 *  and `onExited` runs once the close has played out. */
export function CliRoute(props: {
	value: string | undefined;
	open: boolean;
	onClose: () => void;
	onExited: () => void;
	noAccess: JSX.Element;
	children: (value: string) => JSX.Element;
}) {
	return (
		<CliOverlayContext.Provider
			value={{
				open: () => props.open,
				close: () => {
					props.onClose();
				},
				exited: () => {
					props.onExited();
				},
			}}
		>
			<Can I="manage" the="Cli" fallback={props.noAccess}>
				<Show
					when={props.value}
					fallback={
						<CliDialog label="Page not found">
							<Dialog.Body>
								<CliEndState
									status="neutral"
									icon={CLI_ICONS.notFound}
									title="Page not found."
									next="Check the link your CLI printed."
								/>
							</Dialog.Body>
						</CliDialog>
					}
					keyed
				>
					{(current) => props.children(current)}
				</Show>
			</Can>
		</CliOverlayContext.Provider>
	);
}
