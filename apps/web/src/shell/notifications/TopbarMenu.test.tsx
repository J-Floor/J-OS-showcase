// @vitest-environment happy-dom
import { JFloorProvider, useTheme } from "@j-os/design-system";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@solidjs/testing-library";
import { ok } from "neverthrow";
import { createSignal, onCleanup } from "solid-js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const { unread, disablePush, signOut, navigate } = vi.hoisted(() => ({
	unread: { value: 0 },
	disablePush: vi.fn(() => Promise.resolve(ok())),
	signOut: vi.fn(() => Promise.resolve()),
	navigate: vi.fn(),
}));

vi.mock("convex-solidjs", () => ({
	useQuery: (
		_query: unknown,
		_args: unknown,
		options?: () => { enabled?: boolean }
	) => ({
		data: () => (options?.().enabled === false ? undefined : unread.value),
	}),
}));
vi.mock("../../../convex/_generated/api", () => ({
	api: { notify: { inbox: { unreadCount: "unreadCount" } } },
}));
vi.mock("../../shared/push.ts", () => ({ disablePush }));
function noSession() {
	return { data: null };
}
vi.mock("../../lib/auth.ts", () => ({
	authClient: { signOut, useSession: () => noSession },
}));
vi.mock("@solidjs/router", () => ({ useNavigate: () => navigate }));
// The seasonal theme's own item, which only shows while its theme is worn.
vi.mock("../themes/index.ts", async () => {
	const { Menu } = await import("@j-os/design-system");
	return {
		MusicMenuItem: () => <Menu.Item value="music">Music item</Menu.Item>,
	};
});

import { AbilityProvider } from "../../lib/ability.tsx";
import { ConfirmProvider } from "../../shared/confirm.tsx";
import { isSettingsOpen, setSettingsOpen } from "../settings/settingsState.ts";
import type { TopbarActionId } from "../topbarFold.ts";

import {
	isNotificationsOpen,
	setNotificationsOpen,
} from "./notificationsState.ts";
import {
	NotificationsBell,
	runTopbarAction,
	TopbarMenu,
} from "./TopbarMenu.tsx";

const ALL_FOLDED: ReadonlySet<TopbarActionId> = new Set<TopbarActionId>([
	"notifications",
	"music",
	"theme",
	"settings",
	"signout",
	"shortcuts",
]);

afterEach(() => {
	cleanup();
	setNotificationsOpen(false);
	setSettingsOpen(false);
	unread.value = 0;
	vi.clearAllMocks();
});

function actions() {
	return {
		openNotifications: vi.fn(),
		openSettings: vi.fn(),
		cycleTheme: vi.fn(),
		signOut: vi.fn(() => Promise.resolve()),
	};
}

beforeEach(() => {
	localStorage.clear();
});

test("each menu item runs its own action", () => {
	const mockActions = actions();
	runTopbarAction("notifications", mockActions);
	expect(mockActions.openNotifications).toHaveBeenCalledOnce();
	runTopbarAction("settings", mockActions);
	expect(mockActions.openSettings).toHaveBeenCalledOnce();
	runTopbarAction("theme", mockActions);
	expect(mockActions.cycleTheme).toHaveBeenCalledOnce();
	runTopbarAction("signout", mockActions);
	expect(mockActions.signOut).toHaveBeenCalledOnce();
});

test("an unknown value does nothing", () => {
	const mockActions = actions();
	runTopbarAction("nope", mockActions);
	expect(mockActions.openNotifications).not.toHaveBeenCalled();
	expect(mockActions.cycleTheme).not.toHaveBeenCalled();
	expect(mockActions.signOut).not.toHaveBeenCalled();
});

test("the bell opens the notifications sheet", () => {
	render(() => (
		<JFloorProvider>
			<NotificationsBell />
		</JFloorProvider>
	));
	fireEvent.click(screen.getByRole("button", { name: "Notifications" }));
	expect(isNotificationsOpen()).toBe(true);
});

test("opening the menu lists its items, and Notifications opens the sheet", async () => {
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="member">
				<TopbarMenu folded={ALL_FOLDED} />
			</AbilityProvider>
		</JFloorProvider>
	));
	const trigger = screen.getByRole("button", { name: "More" });
	fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
	fireEvent.click(trigger);
	const item = await screen.findByRole("menuitem", { name: /Notifications/ });
	expect(
		screen.getByRole("menuitem", { name: /theme/i })
	).toBeInTheDocument();
	expect(
		screen.getByRole("menuitem", { name: /Sign out/ })
	).toBeInTheDocument();
	fireEvent.pointerMove(item);
	fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" });
	fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" });
	fireEvent.click(item);
	await waitFor(() => {
		expect(isNotificationsOpen()).toBe(true);
	});
});

test("the menu opens and its trigger keeps the menu's id", async () => {
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="member">
				<TopbarMenu folded={ALL_FOLDED} />
			</AbilityProvider>
		</JFloorProvider>
	));
	const trigger = screen.getByRole("button", { name: "More" });
	expect(trigger.id).toMatch(/^menu:/);
	fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
	fireEvent.click(trigger);
	expect(await screen.findByRole("menu")).toBeInTheDocument();
});

test("staff get no Notifications item in the menu", async () => {
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="staff">
				<TopbarMenu folded={ALL_FOLDED} />
			</AbilityProvider>
		</JFloorProvider>
	));
	const trigger = screen.getByRole("button", { name: "More" });
	fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
	fireEvent.click(trigger);
	expect(
		await screen.findByRole("menuitem", { name: /Sign out/ })
	).toBeInTheDocument();
	expect(
		screen.queryByRole("menuitem", { name: /Notifications/ })
	).not.toBeInTheDocument();
});

test("the bell shows the unread count and says it in its name", () => {
	unread.value = 3;
	const { container } = render(() => (
		<JFloorProvider>
			<NotificationsBell />
		</JFloorProvider>
	));
	expect(
		screen.getByRole("button", { name: "Notifications, 3 unread" })
	).toBeInTheDocument();
	expect(container.querySelector("[data-badge]")).toHaveTextContent("3");
});

test("past the cap the bell reads 99+", () => {
	unread.value = 100;
	const { container } = render(() => (
		<JFloorProvider>
			<NotificationsBell />
		</JFloorProvider>
	));
	expect(
		screen.getByRole("button", { name: "Notifications, 99+ unread" })
	).toBeInTheDocument();
	expect(container.querySelector("[data-badge]")).toHaveTextContent("99+");
});

test("with nothing unread the bell has no badge", () => {
	unread.value = 0;
	const { container } = render(() => (
		<JFloorProvider>
			<NotificationsBell />
		</JFloorProvider>
	));
	expect(
		screen.getByRole("button", { name: "Notifications" })
	).toBeInTheDocument();
	expect(container.querySelector("[data-badge]")).toBeNull();
});

test("the kebab and its Notifications item carry the count for a member", async () => {
	unread.value = 3;
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="member">
				<TopbarMenu folded={ALL_FOLDED} />
			</AbilityProvider>
		</JFloorProvider>
	));
	const trigger = screen.getByRole("button", { name: "More, 3 unread" });
	fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
	fireEvent.click(trigger);
	const item = await screen.findByRole("menuitem", { name: /Notifications/ });
	expect(within(item).getByText("3")).toBeInTheDocument();
});

test("staff get no count on the kebab", () => {
	unread.value = 3;
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="staff">
				<TopbarMenu folded={ALL_FOLDED} />
			</AbilityProvider>
		</JFloorProvider>
	));
	expect(screen.getByRole("button", { name: "More" })).toBeInTheDocument();
});

function renderMenuWithConfirm(): void {
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="member">
				<ConfirmProvider>
					<TopbarMenu folded={ALL_FOLDED} />
				</ConfirmProvider>
			</AbilityProvider>
		</JFloorProvider>
	));
}

async function chooseSignOutFromMenu(): Promise<void> {
	const trigger = screen.getByRole("button", { name: "More" });
	fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
	fireEvent.click(trigger);
	const item = await screen.findByRole("menuitem", { name: /Sign out/ });
	fireEvent.pointerMove(item);
	fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" });
	fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" });
	fireEvent.click(item);
}

test("Sign out in the menu asks first, and Cancel signs nothing out", async () => {
	renderMenuWithConfirm();
	await chooseSignOutFromMenu();
	const dialog = await screen.findByRole("dialog");
	expect(within(dialog).getByText("Sign out?")).toBeInTheDocument();
	fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
	await waitFor(() => {
		expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
	});
	expect(disablePush).not.toHaveBeenCalled();
	expect(signOut).not.toHaveBeenCalled();
});

test("confirming Sign out from the menu signs out", async () => {
	renderMenuWithConfirm();
	await chooseSignOutFromMenu();
	const dialog = await screen.findByRole("dialog");
	fireEvent.click(within(dialog).getByRole("button", { name: "Sign out" }));
	await waitFor(() => {
		expect(signOut).toHaveBeenCalledOnce();
	});
	expect(navigate).toHaveBeenCalledWith("/signin", { replace: true });
});

async function openMenu(): Promise<void> {
	const trigger = screen.getByRole("button", { name: "More" });
	fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
	fireEvent.click(trigger);
	await screen.findByRole("menu");
}

async function themeItem(name: string): Promise<HTMLElement> {
	await openMenu();
	return screen.findByRole("menuitem", { name });
}

function choose(item: HTMLElement): void {
	fireEvent.pointerMove(item);
	fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" });
	fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" });
	fireEvent.click(item);
}

test("the theme item shows the current preference's icon and names the next one, and cycles", async () => {
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="member">
				<TopbarMenu folded={ALL_FOLDED} />
			</AbilityProvider>
		</JFloorProvider>
	));
	const steps = [
		["Switch to light theme", "brightness_auto"],
		["Switch to dark theme", "light_mode"],
		["Switch to system theme", "dark_mode"],
		["Switch to light theme", "brightness_auto"],
	] as const;
	for (const [name, icon] of steps) {
		const item = await themeItem(name);
		expect(item.querySelector("[data-icon]")).toHaveTextContent(icon);
		choose(item);
		await waitFor(() => {
			expect(screen.queryByRole("menu")).toBeNull();
		});
	}
});

test("board sees Settings in the menu, and choosing it opens the sheet", async () => {
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="board">
				<TopbarMenu folded={ALL_FOLDED} />
			</AbilityProvider>
		</JFloorProvider>
	));
	const trigger = screen.getByRole("button", { name: "More" });
	fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
	fireEvent.click(trigger);
	const item = await screen.findByRole("menuitem", { name: /Settings/ });
	fireEvent.pointerMove(item);
	fireEvent.pointerDown(item, { button: 0, pointerType: "mouse" });
	fireEvent.pointerUp(item, { button: 0, pointerType: "mouse" });
	fireEvent.click(item);
	await waitFor(() => {
		expect(isSettingsOpen()).toBe(true);
	});
});

test("a member sees no Settings item in the menu", async () => {
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="member">
				<TopbarMenu folded={ALL_FOLDED} />
			</AbilityProvider>
		</JFloorProvider>
	));
	const trigger = screen.getByRole("button", { name: "More" });
	fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
	fireEvent.click(trigger);
	await screen.findByRole("menuitem", { name: /Sign out/ });
	expect(
		screen.queryByRole("menuitem", { name: /Settings/ })
	).not.toBeInTheDocument();
});

test("the menu lists only the folded actions", async () => {
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="member">
				<TopbarMenu folded={new Set<TopbarActionId>(["signout"])} />
			</AbilityProvider>
		</JFloorProvider>
	));
	await openMenu();
	expect(
		await screen.findByRole("menuitem", { name: /Sign out/ })
	).toBeInTheDocument();
	expect(screen.getAllByRole("menuitem")).toHaveLength(1);
	expect(screen.queryByRole("separator")).toBeNull();
});

test("the menu gives a separator only above sign out when an item sits above it", async () => {
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="member">
				<TopbarMenu
					folded={
						new Set<TopbarActionId>([
							"theme",
							"settings",
							"signout",
						])
					}
				/>
			</AbilityProvider>
		</JFloorProvider>
	));
	await openMenu();
	await screen.findByRole("menuitem", { name: /Sign out/ });
	expect(screen.getByRole("separator")).toBeInTheDocument();
	expect(screen.getAllByRole("menuitem")).toHaveLength(2);
});

test("the menu shows the unread count only while Notifications is folded", () => {
	unread.value = 3;
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="member">
				<TopbarMenu
					folded={new Set<TopbarActionId>(["theme", "signout"])}
				/>
			</AbilityProvider>
		</JFloorProvider>
	));
	expect(screen.getByRole("button", { name: "More" })).toBeInTheDocument();
	expect(screen.queryByText("3")).toBeNull();
});

test("a folded music action lists the theme's item, apart from Sign out", async () => {
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="member">
				<TopbarMenu
					folded={
						new Set<TopbarActionId>([
							"music",
							"settings",
							"signout",
						])
					}
				/>
			</AbilityProvider>
		</JFloorProvider>
	));
	await openMenu();
	expect(
		await screen.findByRole("menuitem", { name: "Music item" })
	).toBeInTheDocument();
	expect(screen.getByRole("separator")).toBeInTheDocument();
});

test.each([
	["nothing is", []],
	["only shortcuts is", ["shortcuts"]],
] as const)("an open menu goes once %s folded", async (_name, left) => {
	const [folded, setFolded] = createSignal(ALL_FOLDED);
	render(() => (
		<JFloorProvider>
			<AbilityProvider role="member">
				<TopbarMenu folded={folded()} />
			</AbilityProvider>
		</JFloorProvider>
	));
	await openMenu();
	setFolded(new Set<TopbarActionId>(left));
	await waitFor(() => {
		expect(screen.queryByRole("menu")).toBeNull();
	});
	expect(screen.queryByRole("button", { name: "More" })).toBeNull();
});

function Wearer() {
	onCleanup(useTheme().wearSeasonal());
	return null;
}

test("the theme item names the stored Dark as the way out of the seasonal theme", async () => {
	localStorage.setItem("jf-theme-preference", "dark");
	render(() => (
		<JFloorProvider
			seasonal={{
				name: "harvest",
				label: "Harvest",
				icon: "star",
				edition: "harvest-2030",
			}}
		>
			<Wearer />
			<AbilityProvider role="member">
				<TopbarMenu folded={ALL_FOLDED} />
			</AbilityProvider>
		</JFloorProvider>
	));
	expect(await themeItem("Switch to dark theme")).toBeInTheDocument();
});
