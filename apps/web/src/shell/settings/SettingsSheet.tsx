import { Accordion, IconButton, Sheet } from "@j-os/design-system";
import type { JSX } from "solid-js";

import { Can } from "../../lib/ability.tsx";
import { CliSessions } from "../../modules/cli/entity.ts";
import { SheetSection } from "../../shared/entity/SheetSection.tsx";
import { ICONS } from "../../shared/icons.ts";
import { useOpenFromParameter } from "../../shared/routing/useOpenFromParameter.ts";
import type { OpenProps } from "../../shared/types.ts";

import {
	isSettingsOpen,
	openSettings,
	setSettingsOpen,
} from "./settingsState.ts";

const PARAM = "settings";
const SECURITY = "security";
const SECURITY_SECTION = "security";

/** The topbar gear. Board only: the Cli permission gates it. */
export function SettingsButton(): JSX.Element {
	return (
		<Can I="manage" the="Cli">
			<IconButton
				tooltipLabel="Settings"
				onClick={() => {
					openSettings();
				}}
			>
				{ICONS.settings}
			</IconButton>
		</Can>
	);
}

/** The Settings sheet: one section, "Sign-in and security", listing the
 *  caller's CLI sessions. */
function SettingsSheet(props: OpenProps): JSX.Element {
	return (
		<Sheet.Root open={props.open} onOpenChange={props.onOpenChange}>
			<Sheet.Header>
				<Sheet.Title>Settings</Sheet.Title>
				<Sheet.HeaderActions>
					<Sheet.Close />
				</Sheet.HeaderActions>
			</Sheet.Header>
			<Sheet.Body>
				<Accordion.Root multiple defaultValue={[SECURITY_SECTION]}>
					<SheetSection
						value={SECURITY_SECTION}
						title="Sign-in and security"
					>
						<CliSessions open={() => props.open} />
					</SheetSection>
				</Accordion.Root>
			</Sheet.Body>
		</Sheet.Root>
	);
}

/**
 * Mounted once, for board only, so it opens from `?settings=security` (the
 * login emails' link). Non-board users never mount it, so that param stays in
 * their URL; harmless.
 */
export function SettingsHost(): JSX.Element {
	useOpenFromParameter(PARAM, SECURITY, openSettings);
	return (
		<SettingsSheet open={isSettingsOpen()} onOpenChange={setSettingsOpen} />
	);
}
