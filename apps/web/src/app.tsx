import {
	BRAND_SCREEN,
	FloatingStack,
	FloatingStackProvider,
	ShortcutPeekProvider,
	ThemeSwitch,
} from "@j-os/design-system";
import { useLocation } from "@solidjs/router";
import { HotkeysProvider } from "@tanstack/solid-hotkeys";
import type { ParentProps } from "solid-js";

import styles from "./app.module.scss";
import { Can } from "./lib/ability.tsx";
import { SignOutButton } from "./modules/auth/SignOutButton.tsx";
import { CliHost } from "./modules/cli/entity.ts";
import { DoorsIntro } from "./modules/onboarding/DoorsIntro.tsx";
import { WhatsNew } from "./modules/onboarding/WhatsNew.tsx";
import {
	LastPathTracker,
	ModuleRoutes,
	RoleGate,
	ViewTracker,
} from "./routing/index.tsx";
import { usePageTransitions } from "./routing/usePageTransitions.ts";
import { AppErrorBoundary } from "./shared/AppErrorBoundary.tsx";
import { ConfirmProvider } from "./shared/confirm.tsx";
import { BoardLevelProvider } from "./shared/data/boardLevel.tsx";
import { LeaveGuards, createLeaveGuards } from "./shared/leaveGuards.ts";
import { ShortcutPeekButton } from "./shared/ShortcutPeekButton.tsx";
import { Breadcrumbs } from "./shell/Breadcrumbs/Breadcrumbs.tsx";
import { OpenLinkProvider } from "./shell/entity/OpenLinkProvider.tsx";
import { PeekHost } from "./shell/entity/PeekHost.tsx";
import { InstallPwaPrompt } from "./shell/InstallPwaPrompt.tsx";
import { NotificationsHost } from "./shell/notifications/NotificationsHost.tsx";
import { NotificationsPrompt } from "./shell/notifications/NotificationsPrompt.tsx";
import {
	NotificationsBell,
	TopbarMenu,
} from "./shell/notifications/TopbarMenu.tsx";
import { GlobalSearch } from "./shell/search/GlobalSearch.tsx";
import {
	SettingsButton,
	SettingsHost,
} from "./shell/settings/SettingsSheet.tsx";
import { ShellWarmup } from "./shell/ShellWarmup.tsx";
import { Sidebar } from "./shell/Sidebar/Sidebar.tsx";
import { useTopbarFold } from "./shell/useTopbarFold.ts";

/** The app's top bar. Its action icons fold into the ⋯ menu when they do not
 *  fit beside the heading and the search; the fold is measured (useTopbarFold). */
function Topbar() {
	let topbar: HTMLElement | undefined;
	let desktopActions: HTMLDivElement | undefined;
	const isTopbarFolded = useTopbarFold({
		bar: () => topbar,
		actions: () => desktopActions,
	});
	const location = useLocation();
	return (
		<header
			class={styles.topbar}
			data-folded={isTopbarFolded() ? "" : undefined}
			ref={(element) => {
				topbar = element;
			}}
		>
			{/* The bar outlives navigation (its breadcrumbs follow the
			    route), so a new path clears a caught error. */}
			<AppErrorBoundary resetKey={location.pathname}>
				<Breadcrumbs />
				<GlobalSearch />
				<div class={styles.topbarActions}>
					{/* Each action its own control while the bar has room; one kebab
					    menu (TopbarMenu) once it does not. See app.module.scss.
					    Adding a topbar control changes the topbar-search-collapsed
					    threshold in breakpoints.scss. */}
					<div
						class={styles.desktopActions}
						inert={isTopbarFolded() ? true : undefined}
						ref={(element) => {
							desktopActions = element;
						}}
					>
						<ShortcutPeekButton />
						<Can I="view" the="Notifications">
							<NotificationsBell />
						</Can>
						<ThemeSwitch />
						<SettingsButton />
						<SignOutButton />
					</div>
					<div class={styles.foldedMenu}>
						<TopbarMenu />
					</div>
				</div>
			</AppErrorBoundary>
		</header>
	);
}

/** What opens over the page on screen: an entity picked from search or a
 *  notification (a peek), and a CLI link's approval or sign-in. Each has its
 *  own boundary. */
function PageOverlays() {
	return (
		<>
			<AppErrorBoundary>
				<PeekHost />
			</AppErrorBoundary>
			<AppErrorBoundary>
				<CliHost />
			</AppErrorBoundary>
		</>
	);
}

/** Header + scroll region. Split out so the board-level provider can wrap
 *  the whole thing without duplicating this markup in both branches.
 *
 *  The app's one ConfirmProvider lives here, around the topbar AND the routed
 *  page, so sign-out in the header and every page's destructive actions share
 *  a single dialog. Pages do not mount their own: a provider scoped to a page
 *  left the header outside it, where `useConfirm` silently auto-confirms. The
 *  dialog portals to <body>, so wrapping `<main>` changes no layout. */
function ShellBody(props: ParentProps) {
	let page: HTMLDivElement | undefined;
	// First, so a held leave never starts a page transition.
	const leaveGuards = createLeaveGuards();
	usePageTransitions(() => page);
	return (
		<LeaveGuards.Provider value={leaveGuards}>
			<OpenLinkProvider>
				<ConfirmProvider>
					{/* The page's toolbar joins the floating stack on a phone. */}
					<FloatingStackProvider>
						<main class={styles.main}>
							<Topbar />
							{/* The single scroll region: the shell, sidebar and header stay
				    fixed; only this scrolls. */}
							<div
								class={styles.content}
								ref={(element) => {
									page = element;
								}}
							>
								{props.children}
							</div>
							{/* Floated at this column's foot (above the phone bottom bar),
				    stacked top to bottom; on a phone a page's toolbar joins
				    under them. */}
							<FloatingStack>
								<Can I="view" the="Notifications">
									<NotificationsPrompt />
								</Can>
								<InstallPwaPrompt />
							</FloatingStack>
							<PageOverlays />
							{/* Staff get no notifications: no sheet, and no push re-sync. */}
							<Can I="view" the="Notifications">
								<AppErrorBoundary>
									<NotificationsHost />
								</AppErrorBoundary>
							</Can>
							{/* Board only: the sheet lists the CLI sessions, which need the Cli permission. */}
							<Can I="manage" the="Cli">
								<AppErrorBoundary>
									<SettingsHost />
								</AppErrorBoundary>
							</Can>
						</main>
					</FloatingStackProvider>
				</ConfirmProvider>
			</OpenLinkProvider>
		</LeaveGuards.Provider>
	);
}

function AdminShell(props: ParentProps) {
	return (
		<div class={styles.shell} {...{ [BRAND_SCREEN]: "" }}>
			<AppErrorBoundary>
				<ShellWarmup />
			</AppErrorBoundary>
			{/* First thing a person sees; What's New waits for it. */}
			<AppErrorBoundary>
				<DoorsIntro />
			</AppErrorBoundary>
			<AppErrorBoundary>
				<WhatsNew />
			</AppErrorBoundary>
			<AppErrorBoundary>
				<Sidebar />
			</AppErrorBoundary>
			{/* Board: keep the board-level list subscribed at the (persistent)
			    shell level so navigating away and back doesn't re-suspend the
			    pages that read it. The rosters are not held here: each reader
			    (the community page, global search, the person peek) subscribes
			    on demand and they share one subscription per roster. Non-board
			    sees the same layout without the board-level list. */}
			<Can
				I="view"
				the="Applications"
				fallback={<ShellBody>{props.children}</ShellBody>}
			>
				<BoardLevelProvider>
					<ShellBody>{props.children}</ShellBody>
				</BoardLevelProvider>
			</Can>
		</div>
	);
}

export function App(props: ParentProps) {
	return (
		<RoleGate>
			<LastPathTracker />
			<ViewTracker />
			{/* `ignoreInputs` set once, here, rather than repeated on every
			    bare-letter `createHotkey`/`createHotkeys` call across the app.
			    It must be off: the library's own typing guard blocks every
			    `<input>` including checkboxes, and a focused row checkbox is
			    exactly where someone presses a decision key — `isTypingTarget`
			    is the single gate meant to decide that, and it deliberately
			    carves checkboxes back out. */}
			<HotkeysProvider
				defaultOptions={{ hotkey: { ignoreInputs: false } }}
			>
				{/* Wraps the whole shell, not just the topbar: the peek state has
				    to reach the shortcut chips wherever in the app they render,
				    not only the button that latches it. */}
				<ShortcutPeekProvider>
					<AdminShell>{props.children}</AdminShell>
				</ShortcutPeekProvider>
			</HotkeysProvider>
		</RoleGate>
	);
}

export { ModuleRoutes };
