import { Dialog } from "@j-os/design-system";

import { CliDialog } from "./CliDialog.tsx";
import { CLI_ICONS, CliEndState } from "./CliEndState.tsx";

/** A member who opens a CLI link: the dialog says only board members and
 *  admins decide CLI requests. Someone with no J floor record never reaches
 *  this; the shell shows the full-page no-access screen for them. */
export function CliNoPermission() {
	return (
		<CliDialog label="No permission">
			<Dialog.Body>
				<CliEndState
					status="neutral"
					icon={CLI_ICONS.locked}
					title="Only board members and admins can approve CLI requests"
					next="Ask a board member if this needs doing."
				/>
			</Dialog.Body>
			<Dialog.Footer>
				<Dialog.Cancel>Close</Dialog.Cancel>
			</Dialog.Footer>
		</CliDialog>
	);
}
