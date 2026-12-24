import {
	Badge,
	Icon,
	IconButton,
	type IconButtonProps,
	Menu,
	themePreferenceIcon,
	themeSwitchLabel,
	useTheme,
} from "@j-os/design-system";
import { type JSX, Show } from "solid-js";

import { Can, useCan } from "../../lib/ability.tsx";
import { useConfirmedSignOut } from "../../modules/auth/SignOutButton.tsx";
import { ICONS } from "../../shared/icons.ts";
import { openSettings } from "../settings/settingsState.ts";
import { CarolMenuItem } from "../themes/index.ts";
import { type TopbarActionId, needsMenu } from "../topbarFold.ts";

import { openNotifications } from "./notificationsState.ts";
import { useUnreadBadge } from "./unread.ts";

type TopbarActions = {
	openNotifications: () => void;
	openSettings: () => void;
	cycleTheme: () => void;
	signOut: () => Promise<void>;
};

export function runTopbarAction(value: string, actions: TopbarActions): void {
	if (value === "notifications") actions.openNotifications();
	else if (value === "settings") actions.openSettings();
	else if (value === "theme") actions.cycleTheme();
	else if (value === "signout") void actions.signOut();
}

/** The desktop topbar's bell, with the unread count in its corner. */
export function NotificationsBell(): JSX.Element {
	const unread = useUnreadBadge();
	return (
		<IconButton
			tooltipLabel="Notifications"
			badge={unread.badge()}
			badgeLabel={unread.label()}
			onClick={() => {
				openNotifications();
			}}
		>
			{ICONS.notifications}
		</IconButton>
	);
}

/**
 * The folded topbar's one menu. It lists only the actions the bar folded:
 * Notifications (not for staff), the seasonal theme's music control (which
 * acts on its own press, and shows only while the theme is worn), Settings
 * (board only), Theme, and Sign out (which asks first, like the icon). With
 * none of these folded there is no menu, so an open one closes. The trigger
 * and the Notifications item carry the unread count, and only while
 * Notifications is folded: the bell shows it otherwise.
 *
 * The trigger hands its props to IconButton through `triggerProps`: the
 * `<button>` becomes the menu's trigger and IconButton anchors its tooltip to
 * a wrapper, so each machine finds its own trigger by id (see the
 * ark-solid-composition skill). Spreading them instead lets the tooltip's id
 * win and anchors the menu to the page corner.
 */
export function TopbarMenu(props: {
	folded: ReadonlySet<TopbarActionId>;
}): JSX.Element {
	const { cycle } = useTheme();
	const signOut = useConfirmedSignOut();
	const can = useCan();
	const unread = useUnreadBadge(
		() =>
			can.I("view").the("Notifications") &&
			props.folded.has("notifications")
	);
	return (
		<Show when={needsMenu(props.folded)}>
			<Menu.Root
				onSelect={(details) => {
					runTopbarAction(details.value, {
						openNotifications,
						openSettings,
						cycleTheme: cycle,
						signOut,
					});
				}}
			>
				<Menu.Trigger
					asChild={(triggerProps) => (
						<IconButton
							tooltipLabel="More"
							badge={unread.badge()}
							badgeLabel={unread.label()}
							triggerProps={
								triggerProps() as IconButtonProps["triggerProps"]
							}
						>
							{ICONS.more}
						</IconButton>
					)}
				/>
				<Menu.Content>
					<FoldedMenuItems
						folded={props.folded}
						unreadBadge={unread.badge}
					/>
				</Menu.Content>
			</Menu.Root>
		</Show>
	);
}

/** The items of the folded actions, in the bar's order. Each one shows only
 *  while its action is folded, and only where the viewer may use it. */
function FoldedMenuItems(props: {
	folded: ReadonlySet<TopbarActionId>;
	unreadBadge: () => string | undefined;
}): JSX.Element {
	const { preference, seasonal, afterSeasonal } = useTheme();
	const can = useCan();
	// A separator belongs between two items. Folded actions run from the end
	// of the keep order, so a folded theme or music also folds sign out. Music
	// is folded only while its control renders, since an action of no width is
	// never folded. So an item sits above sign out when theme or music is
	// folded, or when settings is folded and the viewer may manage the CLI.
	function hasItemAboveSignOut(): boolean {
		return (
			props.folded.has("theme") ||
			props.folded.has("music") ||
			(props.folded.has("settings") && can.I("manage").the("Cli"))
		);
	}
	return (
		<>
			<Can I="view" the="Notifications">
				<Show when={props.folded.has("notifications")}>
					<Menu.Item value="notifications">
						<Icon>{ICONS.notifications}</Icon>Notifications
						<Show when={props.unreadBadge()}>
							{(text) => <Badge status="info">{text()}</Badge>}
						</Show>
					</Menu.Item>
				</Show>
			</Can>
			<Show when={props.folded.has("music")}>
				<CarolMenuItem />
			</Show>
			<Can I="manage" the="Cli">
				<Show when={props.folded.has("settings")}>
					<Menu.Item value="settings">
						<Icon>{ICONS.settings}</Icon>Settings
					</Menu.Item>
				</Show>
			</Can>
			<Show when={props.folded.has("theme")}>
				<Menu.Item value="theme">
					<Icon>{themePreferenceIcon(preference(), seasonal())}</Icon>
					{themeSwitchLabel(
						preference(),
						seasonal(),
						afterSeasonal()
					)}
				</Menu.Item>
			</Show>
			<Show when={props.folded.has("signout") && hasItemAboveSignOut()}>
				<Menu.Separator />
			</Show>
			<Show when={props.folded.has("signout")}>
				<Menu.Item value="signout">
					<Icon>{ICONS.signOut}</Icon>Sign out
				</Menu.Item>
			</Show>
		</>
	);
}
