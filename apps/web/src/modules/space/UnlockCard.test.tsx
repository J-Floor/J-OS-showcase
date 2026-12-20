// @vitest-environment happy-dom
import {
	ShortcutPeekProvider,
	setDeferredImmediate,
} from "@j-os/design-system";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { ConvexError } from "convex/values";
import { err, ok } from "neverthrow";
import { ErrorBoundary, createSignal } from "solid-js";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

// `mutateAsync` is the unlock action, `lockAsync` the lock action,
// `positionAsync` the door-position read: the mock routes each
// `useAction(ref)` by the ref's function name.
const {
	mutateAsync,
	lockAsync,
	positionAsync,
	fetchPresenceToken,
	currentPerson,
	doorContacts,
	attemptRows,
	liveAttemptQueries,
	notRespondingDoors,
	notRespondingError,
	contactsError,
} = vi.hoisted(() => {
	/** What `people.getCurrentPerson` returns; `undefined` = still loading.
	 *  An explicit annotation (rather than a cast on the initial value) keeps
	 *  TS from inferring `value`'s type from just the first literal — later
	 *  tests assign shapes (a `door` field, `undefined`) the first literal
	 *  does not have. */
	const currentPerson: {
		value: Record<string, unknown> | null | undefined;
	} = {
		value: { tier: "member", stage: "active" },
	};
	/** What `door.doorContacts` returns; `null` = not configured. */
	const doorContacts: { value: string | null | undefined } = {
		value: null,
	};
	/** What `log.attempt` returns per attempt id; a missing id is still
	 *  loading. `read` is pointed at a signal below, so the card re-renders
	 *  when a test changes a row. */
	const attemptRows: { read: (id: string) => unknown } = {
		read: () => {},
	};
	/** How many `log.attempt` subscriptions are open: each `useQuery`
	 *  opens one, its owner's cleanup closes it. */
	const liveAttemptQueries = { count: 0 };
	/** What `door.notRespondingDoors` returns; a list of slots. `read` is
	 *  pointed at a signal below, so the card re-renders when it changes. */
	const notRespondingDoors: { read: () => string[] | undefined } = {
		read: () => [],
	};
	/** The failure `door.notRespondingDoors` answers with, if any: `get` and
	 *  `set` are pointed at a signal below, so a failure can start after the
	 *  card is up, as it does in the app. */
	const notRespondingError: {
		get: () => Error | null;
		set: (error: Error | null) => void;
	} = { get: () => null, set() {} };
	/** The failure `door.doorContacts` answers with, if any (as above). */
	const contactsError: {
		get: () => Error | null;
		set: (error: Error | null) => void;
	} = { get: () => null, set() {} };
	return {
		mutateAsync: vi.fn(),
		lockAsync: vi.fn(),
		positionAsync: vi.fn(),
		fetchPresenceToken: vi.fn(),
		currentPerson,
		doorContacts,
		attemptRows,
		liveAttemptQueries,
		notRespondingDoors,
		notRespondingError,
		contactsError,
	};
});

vi.mock("convex-solidjs", async () => {
	const { getFunctionName } = await import("convex/server");
	const { createMemo, onCleanup } = await import("solid-js");
	/** Shaped as convex-solidjs answers: `error` and `data` are both memos,
	 *  and `data` throws while the query has failed. That throw runs in the
	 *  owner of the query, so an unguarded reader lets it reach the boundary. */
	function libraryQuery<Value>(
		read: () => Value,
		failure: () => Error | null
	) {
		// convex-solidjs answers `undefined` for no error; the tests keep `null`.
		const error = createMemo(() => failure() ?? undefined);
		const data = createMemo(() => {
			const failed = failure();
			if (failed) throw failed;
			return read();
		});
		return {
			data,
			error,
			isLoading: () => false,
			isStale: () => false,
			refetch: () => {},
		};
	}
	function openAttemptQuery() {
		liveAttemptQueries.count += 1;
		onCleanup(() => {
			liveAttemptQueries.count -= 1;
		});
	}
	return {
		useAction: (reference: Parameters<typeof getFunctionName>[0]) => ({
			mutate: vi.fn(),
			mutateAsync:
				{
					"doorActions:lockDoor": lockAsync,
					"doorActions:doorPosition": positionAsync,
				}[getFunctionName(reference)] ?? mutateAsync,
			isLoading: () => false,
			data: () => {},
			error: () => {},
		}),
		useQuery: (
			reference: Parameters<typeof getFunctionName>[0],
			args: unknown
		) => {
			const name = getFunctionName(reference);
			if (name === "log:attempt") openAttemptQuery();
			if (name === "door:doorContacts")
				return libraryQuery(
					() => doorContacts.value,
					contactsError.get
				);
			if (name === "door:notRespondingDoors")
				return libraryQuery(
					() => notRespondingDoors.read(),
					notRespondingError.get
				);
			return name === "log:attempt"
				? {
						data: () =>
							attemptRows.read((args as { id: string }).id),
						isLoading: () => false,
						error: () => {},
					}
				: {
						data: () => currentPerson.value,
						isLoading: () => false,
						error: () => {},
					};
		},
	};
});

vi.mock("./presence.ts", () => ({ fetchPresenceToken }));

import { FRESH_MIN_AGE_MS } from "../../../convex/lib/doorLocks.ts";
import { type DoorPosition } from "../../../convex/lib/doorProvider.ts";
import { ShortcutPeekButton } from "../../shared/ShortcutPeekButton.tsx";

import { NOT_CONFIGURED_TEXT } from "./doorCopy.ts";
import { UnlockCard } from "./UnlockCard.tsx";
import { WIFI_CARD_ID } from "./WifiCard.tsx";

type AttemptRow = {
	actuation: "accepted" | "actuated" | "unconfirmed";
	durationMs: number;
	requestedAt: number;
	actuatedAt?: number;
} | null;

const NOW = Date.UTC(2026, 9, 8, 12, 0);
const UNLOCK_ATTEMPT = "attempt-unlock";
const LOCK_ATTEMPT = "attempt-lock";

const [attemptRowsById, setAttemptRows] = createSignal<
	Record<string, AttemptRow>
>({});
// oxlint-disable-next-line solid-reactivity -- called from the card's tracked scope, which re-runs on a row change
attemptRows.read = (id) => attemptRowsById()[id];
const [notRespondingList, setNotRespondingList] = createSignal<string[]>([]);
// oxlint-disable-next-line solid-reactivity -- called from the card's tracked scope, which re-runs on a list change
notRespondingDoors.read = () => notRespondingList();
const [notRespondingFailure, setNotRespondingFailure] =
	createSignal<Error | null>(null);
notRespondingError.get = notRespondingFailure;
notRespondingError.set = setNotRespondingFailure;
const [contactsFailure, setContactsFailure] = createSignal<Error | null>(null);
contactsError.get = contactsFailure;
contactsError.set = setContactsFailure;

function attemptRow(
	actuation: "accepted" | "actuated" | "unconfirmed",
	durationMs = 5000
): AttemptRow {
	return {
		actuation,
		durationMs,
		requestedAt: NOW,
		...(actuation === "actuated" ? { actuatedAt: NOW } : {}),
	};
}

function setAttempt(id: string, row: AttemptRow) {
	setAttemptRows((rows) => ({ ...rows, [id]: row }));
}

afterEach(() => {
	cleanup();
	setDeferredImmediate(false);
});
beforeEach(() => {
	setDeferredImmediate(true);
	mutateAsync.mockReset();
	lockAsync.mockReset();
	positionAsync.mockReset();
	fetchPresenceToken.mockReset();
	doorContacts.value = null;
	setNotRespondingList([]);
	notRespondingError.set(null);
	contactsError.set(null);
	currentPerson.value = { tier: "member", stage: "active" };
	fetchPresenceToken.mockResolvedValue(ok("tok"));
	setAttemptRows({
		[UNLOCK_ATTEMPT]: attemptRow("actuated"),
		[LOCK_ATTEMPT]: attemptRow("actuated"),
	});
	mutateAsync.mockResolvedValue({ status: "ok", attemptId: UNLOCK_ATTEMPT });
	lockAsync.mockResolvedValue({ status: "ok", attemptId: LOCK_ATTEMPT });
	positionAsync.mockResolvedValue("locked");
});

function renderCard(options: { wifiCard?: boolean } = {}) {
	return render(() => <UnlockCard wifiCard={options.wifiCard === true} />);
}

/** The card under the page's error boundary: a throw that reaches it shows
 *  the fallback text, and the buttons are gone. */
function renderCardInBoundary() {
	return render(() => (
		<ErrorBoundary fallback={<p>the page crashed</p>}>
			<UnlockCard />
		</ErrorBoundary>
	));
}

test("is shown to a member — app unlock is for everyone the door is open for", () => {
	renderCard();
	expect(screen.getByText("Doors")).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: "Unlock Downstairs" })
	).toBeInTheDocument();
});

test("is shown to a guest", () => {
	currentPerson.value = { tier: "guest", stage: "active" };
	renderCard();
	expect(screen.getByText("Doors")).toBeInTheDocument();
});

test("is hidden from someone the board has shut out (force_off)", () => {
	currentPerson.value = {
		tier: "member",
		stage: "active",
		door: { override: "force_off" },
	};
	renderCard();
	expect(screen.queryByText("Doors")).not.toBeInTheDocument();
	expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

test("shows a loading card, not the doors, while the person is still loading", () => {
	currentPerson.value = undefined;
	renderCard();
	expect(screen.getByText("Doors")).toBeInTheDocument();
	expect(screen.getByRole("status")).toBeInTheDocument();
	expect(screen.queryByRole("button")).not.toBeInTheDocument();
	expect(positionAsync).not.toHaveBeenCalled();
});

test("is shown to a guest inside their access window", () => {
	currentPerson.value = {
		tier: "guest",
		stage: "active",
		accessFrom: Date.now() - 86_400_000,
		accessUntil: Date.now() + 86_400_000,
	};
	renderCard();
	expect(screen.getByText("Doors")).toBeInTheDocument();
});

test("is hidden from a guest whose access has expired", () => {
	currentPerson.value = {
		tier: "guest",
		stage: "active",
		accessUntil: Date.now() - 1000,
	};
	renderCard();
	expect(screen.queryByText("Doors")).not.toBeInTheDocument();
	expect(screen.queryByRole("button")).not.toBeInTheDocument();
});

test("is hidden from a guest whose window has not opened yet", () => {
	currentPerson.value = {
		tier: "guest",
		stage: "active",
		accessFrom: Date.now() + 86_400_000,
	};
	renderCard();
	expect(screen.queryByText("Doors")).not.toBeInTheDocument();
});

test("is hidden when there is no person row (null)", () => {
	currentPerson.value = null;
	renderCard();
	expect(screen.queryByText("Doors")).not.toBeInTheDocument();
});

test("opens the chosen door with a fresh presence token", async () => {
	renderCard();
	fireEvent.click(
		await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		})
	);
	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledWith({
			lock: "upstairs",
			presence: "tok",
		});
	});
	expect(await screen.findByText("Door is unlocking")).toBeInTheDocument();
});

test("off the building network it asks to join the Wi-Fi and never calls unlock", async () => {
	fetchPresenceToken.mockResolvedValue(ok(null));
	renderCard();
	fireEvent.click(screen.getByRole("button", { name: "Unlock Downstairs" }));
	expect(
		await screen.findByText(/Join the J floor Wi-Fi to unlock/)
	).toBeInTheDocument();
	expect(mutateAsync).not.toHaveBeenCalled();
});

test("says so when the lock is offline", async () => {
	mutateAsync.mockResolvedValue({ status: "offline" });
	renderCard();
	fireEvent.click(
		await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		})
	);
	expect(
		await screen.findByText(/Upstairs lock is disconnected/)
	).toBeInTheDocument();
});

test("a debounced repeat tap reads as already opening", async () => {
	mutateAsync.mockResolvedValue({ status: "debounced" });
	renderCard();
	fireEvent.click(screen.getByRole("button", { name: "Unlock Downstairs" }));
	expect(
		await screen.findByText("Downstairs door is already opening.")
	).toBeInTheDocument();
});

test("shows the server's error message", async () => {
	mutateAsync.mockRejectedValue(
		new ConvexError({
			code: "DoorNotConfigured",
			message: "Door control is not configured.",
		})
	);
	renderCard();
	fireEvent.click(
		await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		})
	);
	expect(
		await screen.findByText("Door control is not configured.")
	).toBeInTheDocument();
});

test("a failed presence check reads as the action's own failure", async () => {
	fetchPresenceToken.mockResolvedValue(
		err({ code: "PresenceCheckFailed", message: "Couldn't open the door." })
	);
	renderCard();
	fireEvent.click(
		await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		})
	);
	expect(
		await screen.findByText("Couldn't open the door.")
	).toBeInTheDocument();
	expect(mutateAsync).not.toHaveBeenCalled();
});

test("shows a generic message for a non-ConvexError, never the raw error text", async () => {
	mutateAsync.mockRejectedValue(new Error("boom"));
	renderCard();
	fireEvent.click(
		await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		})
	);
	expect(
		await screen.findByText("Couldn't open the door.")
	).toBeInTheDocument();
	expect(screen.queryByText("boom")).not.toBeInTheDocument();
});

test("is titled Doors, with the internet notice and no help icon", () => {
	renderCard();
	expect(screen.getByText("Doors")).toBeInTheDocument();
	expect(
		screen.getByText("An internet connection is required.")
	).toBeInTheDocument();
	expect(screen.queryByText("help")).not.toBeInTheDocument();
});

test("a debounced repeat lock reads as already locking", async () => {
	lockAsync.mockResolvedValue({ status: "debounced" });
	positionAsync.mockResolvedValue("unlocked");
	renderCard();
	fireEvent.click(
		await screen.findByRole("button", {
			name: "Lock Upstairs (4th floor)",
		})
	);
	expect(
		await screen.findByText("Upstairs door is already locking.")
	).toBeInTheDocument();
});

test("an offline lock says so", async () => {
	lockAsync.mockResolvedValue({ status: "offline" });
	positionAsync.mockResolvedValue("unlocked");
	renderCard();
	fireEvent.click(
		await screen.findByRole("button", {
			name: "Lock Upstairs (4th floor)",
		})
	);
	expect(
		await screen.findByText(
			"Upstairs lock is disconnected — contact the board for the key box code."
		)
	).toBeInTheDocument();
});

test("off the building network Lock never calls lockDoor", async () => {
	fetchPresenceToken.mockResolvedValue(ok(null));
	positionAsync.mockResolvedValue("unlocked");
	renderCard();
	fireEvent.click(
		await screen.findByRole("button", {
			name: "Lock Upstairs (4th floor)",
		})
	);
	// Action-aware: Lock asks to join the Wi-Fi to LOCK, not to unlock.
	expect(
		await screen.findByText("Join the J floor Wi-Fi to lock.")
	).toBeInTheDocument();
	expect(lockAsync).not.toHaveBeenCalled();
});

test("a downstairs unlock counts down 'Open — pull now' only once the door reacts, then the button returns", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		setAttempt(UNLOCK_ATTEMPT, attemptRow("accepted", 3000));
		renderCard();
		fireEvent.click(
			screen.getByRole("button", { name: "Unlock Downstairs" })
		);
		expect(await screen.findByText("Waking the door…")).toBeInTheDocument();
		await vi.advanceTimersByTimeAsync(10_000);
		expect(screen.getByText("Waking the door…")).toBeInTheDocument();
		expect(screen.queryByText(/Open — pull now/)).not.toBeInTheDocument();
		setAttempt(UNLOCK_ATTEMPT, attemptRow("actuated", 3000));
		expect(
			await screen.findByText("Open — pull now (3s)")
		).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "Unlock Downstairs" })
		).not.toBeInTheDocument();
		vi.advanceTimersByTime(1000);
		expect(
			await screen.findByText("Open — pull now (2s)")
		).toBeInTheDocument();
		vi.advanceTimersByTime(2000);
		await waitFor(() => {
			expect(
				screen.getByRole("button", { name: "Unlock Downstairs" })
			).toBeInTheDocument();
		});
		expect(screen.queryByText(/Open — pull now/)).not.toBeInTheDocument();
	} finally {
		vi.useRealTimers();
	}
});

test("keyboard focus returns to the door button when it comes back", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		renderCard();
		const before = await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		});
		before.focus();
		fireEvent.click(before);
		// jsdom does not drop focus from an inert button; a browser does.
		before.blur();
		await vi.advanceTimersByTimeAsync(0);
		expect(before).toHaveAttribute("inert");
		expect(document.activeElement).toBe(document.body);
		vi.advanceTimersByTime(5000);
		await waitFor(() => {
			expect(
				screen.getByRole("button", {
					name: "Unlock Upstairs (4th floor)",
				})
			).toBe(document.activeElement);
		});
	} finally {
		vi.useRealTimers();
	}
});

test("an upstairs unlock reads 'Door is unlocking' and the button returns after durationMs", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		renderCard();
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Unlock Upstairs (4th floor)",
			})
		);
		await vi.advanceTimersByTimeAsync(0);
		expect(screen.getByText("Door is unlocking")).toBeInTheDocument();
		expect(mutateAsync).toHaveBeenCalled();
		vi.advanceTimersByTime(4000);
		expect(screen.getByText("Door is unlocking")).toBeInTheDocument();
		vi.advanceTimersByTime(1000);
		await waitFor(() => {
			expect(
				screen.getByRole("button", {
					name: "Unlock Upstairs (4th floor)",
				})
			).toBeInTheDocument();
		});
		expect(screen.queryByText("Door is unlocking")).not.toBeInTheDocument();
	} finally {
		vi.useRealTimers();
	}
});

test("an upstairs lock reads 'Door is locking' and the button returns after durationMs", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		setAttempt(LOCK_ATTEMPT, attemptRow("actuated", 4000));
		positionAsync.mockResolvedValue("unlocked");
		renderCard();
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Lock Upstairs (4th floor)",
			})
		);
		await vi.advanceTimersByTimeAsync(0);
		expect(screen.getByText("Door is locking")).toBeInTheDocument();
		expect(lockAsync).toHaveBeenCalled();
		vi.advanceTimersByTime(3000);
		expect(screen.getByText("Door is locking")).toBeInTheDocument();
		vi.advanceTimersByTime(1000);
		await waitFor(() => {
			expect(
				screen.getByRole("button", {
					name: "Lock Upstairs (4th floor)",
				})
			).toBeInTheDocument();
		});
		expect(screen.queryByText("Door is locking")).not.toBeInTheDocument();
	} finally {
		vi.useRealTimers();
	}
});

test("a rejected action shows the error in the door's slot, and the button returns after 5s", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		mutateAsync.mockRejectedValue(new Error("boom"));
		renderCard();
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Unlock Upstairs (4th floor)",
			})
		);
		const text = await screen.findByText("Couldn't open the door.");
		expect(text.closest("[role='alert']")).not.toBeNull();
		expect(text.closest("[data-tone]")).toHaveAttribute(
			"data-tone",
			"error"
		);
		expect(text.closest("div[class*='slot']")).not.toBeNull();
		vi.advanceTimersByTime(5000);
		await waitFor(() => {
			expect(
				screen.getByRole("button", {
					name: "Unlock Upstairs (4th floor)",
				})
			).toBeInTheDocument();
		});
	} finally {
		vi.useRealTimers();
	}
});

test("an offline result shows its copy in the slot, and the button returns after 5s", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		mutateAsync.mockResolvedValue({ status: "offline" });
		renderCard();
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Unlock Upstairs (4th floor)",
			})
		);
		const text = await screen.findByText(/Upstairs lock is disconnected/);
		expect(text.closest("[data-tone]")).toHaveAttribute(
			"data-tone",
			"warning"
		);
		vi.advanceTimersByTime(5000);
		await waitFor(() => {
			expect(
				screen.getByRole("button", {
					name: "Unlock Upstairs (4th floor)",
				})
			).toBeInTheDocument();
		});
	} finally {
		vi.useRealTimers();
	}
});

function spokenStatuses() {
	return screen
		.queryAllByRole("status")
		.filter((element) => element.textContent);
}

/** Every door's alert region is mounted, empty or not: only a spoken one counts. */
function spokenAlerts() {
	return screen
		.queryAllByRole("alert")
		.filter((element) => element.textContent);
}

const REFRESH = "Check again";

test("no status renders at the card bottom: the only status element stands in the door's slot", async () => {
	mutateAsync.mockResolvedValue({ status: "busy" });
	renderCard();
	await screen.findByRole("button", { name: "Unlock Upstairs (4th floor)" });
	expect(spokenStatuses()).toEqual([]);
	expect(spokenAlerts()).toEqual([]);
	fireEvent.click(screen.getByRole("button", { name: "Unlock Downstairs" }));
	const text = await screen.findByText(/Downstairs door is still opening/);
	expect(spokenStatuses().map((element) => element.textContent)).toEqual([
		text.textContent,
	]);
	expect(text.closest("div[class*='slot']")).not.toBeNull();
	expect(
		screen.getByRole("button", { name: "Unlock Upstairs (4th floor)" })
	).toBeInTheDocument();
});

test("a debounced result shows its copy in the slot, and the button returns after 5s", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		mutateAsync.mockResolvedValue({ status: "debounced" });
		renderCard();
		fireEvent.click(
			screen.getByRole("button", { name: "Unlock Downstairs" })
		);
		const text = await screen.findByText(
			"Downstairs door is already opening."
		);
		expect(text.closest("[data-tone]")).toHaveAttribute(
			"data-tone",
			"neutral"
		);
		vi.advanceTimersByTime(5000);
		await waitFor(() => {
			expect(
				screen.getByRole("button", { name: "Unlock Downstairs" })
			).toBeInTheDocument();
		});
	} finally {
		vi.useRealTimers();
	}
});

test("the countdown never renders 0s, and the button is absent until durationMs and present after", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		setAttempt(UNLOCK_ATTEMPT, attemptRow("actuated", 3000));
		renderCard();
		fireEvent.click(
			screen.getByRole("button", { name: "Unlock Downstairs" })
		);
		await vi.advanceTimersByTimeAsync(0);
		const seen: string[] = [];
		const observer = new MutationObserver(() => {
			seen.push(document.body.textContent);
		});
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			characterData: true,
		});
		vi.advanceTimersByTime(2500);
		expect(
			screen.queryByRole("button", { name: "Unlock Downstairs" })
		).not.toBeInTheDocument();
		vi.advanceTimersByTime(1000);
		await waitFor(() => {
			expect(
				screen.getByRole("button", { name: "Unlock Downstairs" })
			).toBeInTheDocument();
		});
		await Promise.resolve();
		observer.disconnect();
		expect(seen.some((text) => text.includes("(0s)"))).toBe(false);
		expect(screen.queryByText(/0s/)).not.toBeInTheDocument();
	} finally {
		vi.useRealTimers();
	}
});

const POSITION_POLL_MS = 30_000;
const EARLY_MARGIN_MS = 500;

async function settle() {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

function pendingPosition() {
	const pending: {
		resolve: (position: DoorPosition) => void;
	} = { resolve() {} };
	positionAsync.mockReturnValueOnce(
		new Promise((resolve) => {
			pending.resolve = resolve;
		})
	);
	return pending;
}

/** Lets the mount's fresh read age past `FRESH_MIN_AGE_MS`, so a refresh
 *  goes out at once. Needs fake timers. */
async function pastFirstFresh() {
	await vi.advanceTimersByTimeAsync(FRESH_MIN_AGE_MS + 1);
}

/** A checking refresh button is busy (a loading button takes no clicks), but
 *  not disabled for a door hold: it carries no hold reason. */
function expectBusyNotHeld(button: HTMLElement): void {
	expect(button).toHaveAttribute("aria-busy", "true");
	expect(button.closest("[data-disabled]")).toBeNull();
}

test("the refresh button re-checks fresh, shows loading, and the Unlock button returns when it reads locked", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		positionAsync.mockResolvedValue("unlocked");
		renderCard();
		await screen.findByRole("button", {
			name: "Lock Upstairs (4th floor)",
		});
		await pastFirstFresh();
		const pending = pendingPosition();
		fireEvent.click(screen.getByRole("button", { name: REFRESH }));
		expect(positionAsync).toHaveBeenLastCalledWith({
			lock: "upstairs",
			fresh: true,
		});
		await waitFor(() => {
			expect(screen.getByRole("button", { name: REFRESH })).toHaveClass(
				/loading/
			);
		});
		expectBusyNotHeld(screen.getByRole("button", { name: REFRESH }));
		pending.resolve("locked");
		expect(
			await screen.findByRole("button", {
				name: "Unlock Upstairs (4th floor)",
			})
		).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "Lock Upstairs (4th floor)" })
		).not.toBeInTheDocument();
		expect(screen.getByRole("button", { name: REFRESH })).not.toHaveClass(
			/loading/
		);
	} finally {
		vi.useRealTimers();
	}
});

test("a refresh that still reads unlocked keeps the Lock button", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		positionAsync.mockResolvedValue("unlocked");
		renderCard();
		await screen.findByRole("button", {
			name: "Lock Upstairs (4th floor)",
		});
		await pastFirstFresh();
		fireEvent.click(screen.getByRole("button", { name: REFRESH }));
		await vi.advanceTimersByTimeAsync(0);
		expect(
			screen.getByRole("button", { name: "Lock Upstairs (4th floor)" })
		).toBeInTheDocument();
		expect(screen.getByRole("button", { name: REFRESH })).not.toHaveClass(
			/loading/
		);
	} finally {
		vi.useRealTimers();
	}
});

test("two refresh clicks while the first is in flight send one request", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		renderCard();
		await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		});
		await pastFirstFresh();
		const refresh = screen.getByRole("button", { name: REFRESH });
		positionAsync.mockClear();
		pendingPosition();
		fireEvent.click(refresh);
		fireEvent.click(refresh);
		await vi.advanceTimersByTimeAsync(0);
		expect(positionAsync).toHaveBeenCalledTimes(1);
	} finally {
		vi.useRealTimers();
	}
});

function freshCalls() {
	return positionAsync.mock.calls.filter(
		(call: unknown[]) => (call[0] as { fresh?: boolean }).fresh === true
	);
}

test("a refresh within 5s of the last fresh request waits out the 5s, once, with loading and never held disabled", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		renderCard();
		await vi.advanceTimersByTimeAsync(0);
		const refresh = screen.getByRole("button", { name: REFRESH });
		fireEvent.click(refresh);
		await vi.advanceTimersByTimeAsync(0);
		expect(freshCalls()).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1000);
		fireEvent.click(screen.getByRole("button", { name: REFRESH }));
		fireEvent.click(screen.getByRole("button", { name: REFRESH }));
		await vi.advanceTimersByTimeAsync(0);
		expect(freshCalls()).toHaveLength(1);
		const waiting = screen.getByRole("button", { name: REFRESH });
		expect(waiting).toHaveClass(/loading/);
		expectBusyNotHeld(waiting);
		await vi.advanceTimersByTimeAsync(3000);
		expect(freshCalls()).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1000);
		expect(freshCalls()).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(0);
		expect(screen.getByRole("button", { name: REFRESH })).not.toHaveClass(
			/loading/
		);
	} finally {
		vi.useRealTimers();
	}
});

test("a routine read in flight when refresh is clicked is discarded: the wait stays, a second click is a no-op, one fresh read fires", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		renderCard();
		await vi.advanceTimersByTimeAsync(0);
		fireEvent.click(screen.getByRole("button", { name: REFRESH }));
		await vi.advanceTimersByTimeAsync(1000);
		expect(freshCalls()).toHaveLength(1);
		const routine = pendingPosition();
		document.dispatchEvent(new Event("visibilitychange"));
		await vi.advanceTimersByTimeAsync(0);
		fireEvent.click(screen.getByRole("button", { name: REFRESH }));
		await vi.advanceTimersByTimeAsync(0);
		routine.resolve("unlocked");
		await vi.advanceTimersByTimeAsync(0);
		expect(screen.getByRole("button", { name: REFRESH })).toHaveClass(
			/loading/
		);
		fireEvent.click(screen.getByRole("button", { name: REFRESH }));
		await vi.advanceTimersByTimeAsync(3000);
		expect(freshCalls()).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(1500);
		expect(freshCalls()).toHaveLength(2);
		await vi.advanceTimersByTimeAsync(10_000);
		expect(freshCalls()).toHaveLength(2);
	} finally {
		vi.useRealTimers();
	}
});

test("starting an action clears a scheduled refresh: its timer fires nothing", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		positionAsync.mockResolvedValue("unlocked");
		setAttempt(LOCK_ATTEMPT, attemptRow("actuated", 60_000));
		renderCard();
		await vi.advanceTimersByTimeAsync(0);
		fireEvent.click(screen.getByRole("button", { name: REFRESH }));
		await vi.advanceTimersByTimeAsync(1000);
		fireEvent.click(screen.getByRole("button", { name: REFRESH }));
		await vi.advanceTimersByTimeAsync(0);
		fireEvent.click(
			screen.getByRole("button", { name: "Lock Upstairs (4th floor)" })
		);
		await vi.advanceTimersByTimeAsync(0);
		const before = freshCalls().length;
		await vi.advanceTimersByTimeAsync(10_000);
		expect(freshCalls()).toHaveLength(before);
	} finally {
		vi.useRealTimers();
	}
});

test("a refresh more than 5s after the last fresh request sends at once", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		renderCard();
		await vi.advanceTimersByTimeAsync(0);
		expect(freshCalls()).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(5001);
		expect(freshCalls()).toHaveLength(1);
		fireEvent.click(screen.getByRole("button", { name: REFRESH }));
		await vi.advanceTimersByTimeAsync(0);
		expect(freshCalls()).toHaveLength(2);
	} finally {
		vi.useRealTimers();
	}
});

test("unmounting with a scheduled refresh fires no request afterwards", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		renderCard();
		await vi.advanceTimersByTimeAsync(0);
		fireEvent.click(screen.getByRole("button", { name: REFRESH }));
		await vi.advanceTimersByTimeAsync(1000);
		fireEvent.click(screen.getByRole("button", { name: REFRESH }));
		await vi.advanceTimersByTimeAsync(0);
		cleanup();
		positionAsync.mockClear();
		await vi.advanceTimersByTimeAsync(10_000);
		expect(positionAsync).not.toHaveBeenCalled();
	} finally {
		vi.useRealTimers();
	}
});

test("after an upstairs unlock's hold ends it re-reads fresh, and an unlocked door shows the Lock button", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		renderCard();
		const unlockButton = await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		});
		positionAsync.mockClear();
		positionAsync.mockResolvedValue("unlocked");
		fireEvent.click(unlockButton);
		await vi.advanceTimersByTimeAsync(0);
		expect(screen.getByText("Door is unlocking")).toBeInTheDocument();
		expect(positionAsync).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(5000);
		expect(positionAsync).toHaveBeenCalledWith({
			lock: "upstairs",
			fresh: true,
		});
		expect(
			await screen.findByRole("button", {
				name: "Lock Upstairs (4th floor)",
			})
		).toBeInTheDocument();
	} finally {
		vi.useRealTimers();
	}
});

test("a poll or visibility read during an upstairs action's hold sends no routine read", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		setAttempt(
			UNLOCK_ATTEMPT,
			attemptRow("actuated", POSITION_POLL_MS * 2)
		);
		renderCard();
		const unlockButton = await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		});
		fireEvent.click(unlockButton);
		await vi.advanceTimersByTimeAsync(0);
		expect(screen.getByText("Door is unlocking")).toBeInTheDocument();
		positionAsync.mockClear();
		await vi.advanceTimersByTimeAsync(POSITION_POLL_MS);
		document.dispatchEvent(new Event("visibilitychange"));
		await vi.advanceTimersByTimeAsync(0);
		expect(positionAsync).not.toHaveBeenCalledWith({ lock: "upstairs" });
	} finally {
		vi.useRealTimers();
	}
});

test("a downstairs action ending never reads a position", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		renderCard();
		await vi.advanceTimersByTimeAsync(0);
		positionAsync.mockClear();
		fireEvent.click(
			screen.getByRole("button", { name: "Unlock Downstairs" })
		);
		await vi.advanceTimersByTimeAsync(6000);
		expect(positionAsync).not.toHaveBeenCalled();
	} finally {
		vi.useRealTimers();
	}
});

test("polls the position again every 30s while the page is visible", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		renderCard();
		await vi.advanceTimersByTimeAsync(0);
		expect(positionAsync).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(POSITION_POLL_MS);
		expect(positionAsync).toHaveBeenCalledTimes(2);
	} finally {
		vi.useRealTimers();
	}
});

test("does not poll while the page is hidden, and reads again when it becomes visible", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	const visibility = vi
		.spyOn(document, "visibilityState", "get")
		.mockReturnValue("hidden");
	try {
		renderCard();
		await vi.advanceTimersByTimeAsync(0);
		positionAsync.mockClear();
		await vi.advanceTimersByTimeAsync(POSITION_POLL_MS * 2);
		expect(positionAsync).not.toHaveBeenCalled();
		visibility.mockReturnValue("visible");
		document.dispatchEvent(new Event("visibilitychange"));
		await vi.advanceTimersByTimeAsync(0);
		expect(positionAsync).toHaveBeenCalledTimes(1);
	} finally {
		visibility.mockRestore();
		vi.useRealTimers();
	}
});

test("stops polling once the card is unmounted", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		renderCard();
		await vi.advanceTimersByTimeAsync(0);
		cleanup();
		positionAsync.mockClear();
		await vi.advanceTimersByTimeAsync(POSITION_POLL_MS * 2);
		expect(positionAsync).not.toHaveBeenCalled();
	} finally {
		vi.useRealTimers();
	}
});

test("an older read that resolves after a newer one is discarded", async () => {
	renderCard();
	await screen.findByRole("button", { name: "Unlock Upstairs (4th floor)" });
	const older = pendingPosition();
	document.dispatchEvent(new Event("visibilitychange"));
	await waitFor(() => {
		expect(positionAsync).toHaveBeenCalledTimes(2);
	});
	positionAsync.mockResolvedValueOnce("locked");
	document.dispatchEvent(new Event("visibilitychange"));
	await waitFor(() => {
		expect(positionAsync).toHaveBeenCalledTimes(3);
	});
	await settle();
	older.resolve("unlocked");
	await settle();
	expect(
		screen.queryByRole("button", { name: "Lock Upstairs (4th floor)" })
	).not.toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: "Unlock Upstairs (4th floor)" })
	).toBeInTheDocument();
});

test("a routine read issued before a re-check cannot overwrite the re-check's result", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		positionAsync.mockResolvedValue("unlocked");
		renderCard();
		await screen.findByRole("button", {
			name: "Lock Upstairs (4th floor)",
		});
		await pastFirstFresh();
		const refresh = screen.getByRole("button", { name: REFRESH });
		const routine = pendingPosition();
		document.dispatchEvent(new Event("visibilitychange"));
		await waitFor(() => {
			expect(positionAsync).toHaveBeenCalledTimes(2);
		});
		const recheck = pendingPosition();
		fireEvent.click(refresh);
		await waitFor(() => {
			expect(positionAsync).toHaveBeenCalledTimes(3);
		});
		recheck.resolve("locked");
		expect(
			await screen.findByRole("button", {
				name: "Unlock Upstairs (4th floor)",
			})
		).toBeInTheDocument();
		routine.resolve("unlocked");
		await vi.advanceTimersByTimeAsync(0);
		expect(
			screen.queryByRole("button", { name: "Lock Upstairs (4th floor)" })
		).not.toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: "Unlock Upstairs (4th floor)" })
		).toBeInTheDocument();
	} finally {
		vi.useRealTimers();
	}
});

test("no tabs: Upstairs on top, the route row, then Downstairs, each button naming its action and door", async () => {
	renderCard();
	expect(screen.queryByRole("tab")).not.toBeInTheDocument();
	const upstairs = await screen.findByRole("button", {
		name: "Unlock Upstairs (4th floor)",
	});
	const downstairs = screen.getByRole("button", {
		name: "Unlock Downstairs",
	});
	expect(upstairs).toHaveTextContent("Unlock Upstairs (4th floor)");
	expect(downstairs).toHaveTextContent("Unlock Downstairs");
	const card = upstairs.closest("section");
	expect(card).toHaveTextContent(
		/Unlock Upstairs \(4th floor\)stairsorelevatorUnlock Downstairs/
	);
});

test("an unlocked upstairs door shows the Lock button, which locks through lockDoor", async () => {
	positionAsync.mockResolvedValue("unlocked");
	renderCard();
	const lockButton = await screen.findByRole("button", {
		name: "Lock Upstairs (4th floor)",
	});
	expect(lockButton).toHaveTextContent("Lock Upstairs (4th floor)");
	expect(
		screen.queryByRole("button", { name: "Unlock Upstairs (4th floor)" })
	).not.toBeInTheDocument();
	fireEvent.click(lockButton);
	await waitFor(() => {
		expect(lockAsync).toHaveBeenCalledWith({
			lock: "upstairs",
			presence: "tok",
		});
	});
	expect(mutateAsync).not.toHaveBeenCalled();
	expect(await screen.findByText("Door is locking")).toBeInTheDocument();
	for (const [args] of positionAsync.mock.calls)
		expect(args).toMatchObject({ lock: "upstairs" });
});

test("downstairs never offers Lock and shows no lock note", async () => {
	positionAsync.mockResolvedValue("unknown");
	renderCard();
	await screen.findByText("Upstairs (4th floor)", { selector: "p" });
	expect(
		screen.queryByRole("button", { name: /Lock Downstairs/ })
	).not.toBeInTheDocument();
	expect(
		screen.queryByText("The street door locks by itself.")
	).not.toBeInTheDocument();
});

test("a backend with no door provider says door control isn't set up, with no buttons", async () => {
	positionAsync.mockRejectedValue(
		new ConvexError({
			code: "DoorProviderNotConfigured",
			message: "The door provider is not configured.",
		})
	);
	renderCard();
	expect(await screen.findAllByText(NOT_CONFIGURED_TEXT)).not.toHaveLength(0);
	expect(
		screen.queryByRole("button", { name: /Upstairs/ })
	).not.toBeInTheDocument();
});

test("an unlock on a backend with no presence secret says door control isn't set up, not the Wi-Fi", async () => {
	fetchPresenceToken.mockResolvedValue(
		err({
			code: "DoorNotConfigured",
			message: NOT_CONFIGURED_TEXT,
		})
	);
	renderCard();
	fireEvent.click(screen.getByRole("button", { name: "Unlock Downstairs" }));
	const line = await screen.findByText(NOT_CONFIGURED_TEXT);
	expect(line).toBeInTheDocument();
	expect(line.closest("[role='status']")).not.toBeNull();
	expect(spokenAlerts()).toEqual([]);
	expect(
		screen.queryByText(/Join the J floor Wi-Fi/)
	).not.toBeInTheDocument();
	expect(mutateAsync).not.toHaveBeenCalled();
});

test.each([
	["unknown", () => positionAsync.mockResolvedValue("unknown")],
	["a failed read", () => positionAsync.mockRejectedValue(new Error("boom"))],
] as const)(
	"%s shows the door heading and both actions side by side, with no error",
	async (_label, arrange) => {
		arrange();
		renderCard();
		expect(
			await screen.findByText("Upstairs (4th floor)", { selector: "p" })
		).toBeInTheDocument();
		const unlockButton = screen.getByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		});
		const lockButton = screen.getByRole("button", {
			name: "Lock Upstairs (4th floor)",
		});
		expect(unlockButton).toHaveTextContent("Unlock");
		expect(lockButton).toHaveTextContent("Lock");
		expect(spokenAlerts()).toEqual([]);
		expect(screen.queryByText("boom")).not.toBeInTheDocument();
	}
);

test("an offline result names the door contacts when they are configured", async () => {
	doorContacts.value = "Alex or Sam";
	mutateAsync.mockResolvedValue({ status: "offline" });
	renderCard();
	fireEvent.click(
		await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		})
	);
	expect(
		await screen.findByText(
			"Upstairs lock is disconnected — contact Alex or Sam for the key box code."
		)
	).toBeInTheDocument();
});

test("an offline reading names the door contacts when they are configured", async () => {
	doorContacts.value = "Alex or Sam";
	positionAsync.mockResolvedValue("offline");
	renderCard();
	expect(
		await screen.findByText(
			"Upstairs lock is disconnected — contact Alex or Sam for the key box code."
		)
	).toBeInTheDocument();
});

test("an offline reading shows the offline text, not the buttons, until the lock is back", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		positionAsync.mockResolvedValue("offline");
		renderCard();
		expect(
			await screen.findByText(
				"Upstairs lock is disconnected — contact the board for the key box code."
			)
		).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: /Upstairs/ })
		).not.toBeInTheDocument();
		await pastFirstFresh();
		positionAsync.mockResolvedValue("locked");
		fireEvent.click(screen.getByRole("button", { name: REFRESH }));
		expect(
			await screen.findByRole("button", { name: /Unlock Upstairs/ })
		).toBeInTheDocument();
	} finally {
		vi.useRealTimers();
	}
});

test("tapping one of the two side-by-side buttons replaces both with that action's status", async () => {
	positionAsync.mockResolvedValue("unknown");
	renderCard();
	fireEvent.click(
		await screen.findByRole("button", { name: "Lock Upstairs (4th floor)" })
	);
	expect(await screen.findByText("Door is locking")).toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: /Upstairs/ })
	).not.toBeInTheDocument();
	await waitFor(() => {
		expect(
			screen.queryByText("Upstairs (4th floor)", { selector: "p" })
		).not.toBeInTheDocument();
	});
});

test.each([
	["unlocking", "Door is unlocking"],
	["locking", "Door is locking"],
] as const)(
	"a bolt reading %s shows '%s' with no button, then re-reads fresh",
	async (position, text) => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		try {
			positionAsync.mockResolvedValueOnce(position);
			positionAsync.mockResolvedValue("locked");
			renderCard();
			expect(await screen.findByText(text)).toBeInTheDocument();
			expect(
				screen.queryByRole("button", { name: /Upstairs/ })
			).not.toBeInTheDocument();
			await vi.advanceTimersByTimeAsync(
				FRESH_MIN_AGE_MS - EARLY_MARGIN_MS
			);
			expect(freshCalls()).toHaveLength(1);
			await vi.advanceTimersByTimeAsync(EARLY_MARGIN_MS);
			await waitFor(() => {
				expect(freshCalls()).toHaveLength(2);
			});
			expect(
				await screen.findByRole("button", {
					name: "Unlock Upstairs (4th floor)",
				})
			).toBeInTheDocument();
		} finally {
			vi.useRealTimers();
		}
	}
);

test("before the first read lands, upstairs is a button-shaped skeleton: no text, no buttons", async () => {
	const pending = pendingPosition();
	const { container } = renderCard();
	await waitFor(() => {
		expect(container.querySelector("[data-door-skeleton]")).not.toBeNull();
	});
	expect(screen.getByText("Doors")).toBeInTheDocument();
	expect(screen.queryByText("Checking door…")).not.toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: /Upstairs/ })
	).not.toBeInTheDocument();
	pending.resolve("locked");
	expect(
		await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		})
	).toBeInTheDocument();
	expect(container.querySelector("[data-door-skeleton]")).toBeNull();
});

test("the first read after mount is fresh, a later poll tick is routine", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		renderCard();
		await vi.advanceTimersByTimeAsync(0);
		expect(positionAsync).toHaveBeenCalledTimes(1);
		expect(positionAsync).toHaveBeenNthCalledWith(1, {
			lock: "upstairs",
			fresh: true,
		});
		document.dispatchEvent(new Event("visibilitychange"));
		await vi.advanceTimersByTimeAsync(0);
		expect(positionAsync).toHaveBeenCalledTimes(2);
		expect(positionAsync).toHaveBeenNthCalledWith(2, {
			lock: "upstairs",
		});
		await vi.advanceTimersByTimeAsync(POSITION_POLL_MS);
		expect(positionAsync).toHaveBeenLastCalledWith({ lock: "upstairs" });
	} finally {
		vi.useRealTimers();
	}
});

// The skeleton shows without waiting for a paint (it is not behind Deferred), so
// it is there the moment the card mounts.
test("a second mount after a resolved read starts with the skeleton again", async () => {
	const first = renderCard();
	await screen.findByRole("button", { name: "Unlock Upstairs (4th floor)" });
	first.unmount();
	const pending = pendingPosition();
	const { container } = renderCard();
	expect(container.querySelector("[data-door-skeleton]")).not.toBeNull();
	expect(
		screen.queryByRole("button", { name: /Upstairs/ })
	).not.toBeInTheDocument();
	pending.resolve("unlocked");
	expect(
		await screen.findByRole("button", { name: "Lock Upstairs (4th floor)" })
	).toBeInTheDocument();
});

test("a refresh keeps the last button, still tappable, while it reads", async () => {
	positionAsync.mockResolvedValue("unlocked");
	renderCard();
	const lockButton = await screen.findByRole("button", {
		name: "Lock Upstairs (4th floor)",
	});
	pendingPosition();
	fireEvent.click(screen.getByRole("button", { name: REFRESH }));
	await waitFor(() => {
		expect(screen.getByRole("button", { name: REFRESH })).toHaveClass(
			/loading/
		);
	});
	expect(lockButton).toBeInTheDocument();
	expect(lockButton).not.toBeDisabled();
	expect(screen.queryByText("Checking door…")).not.toBeInTheDocument();
});

test("the refresh button sits in the card header and is disabled while the upstairs action runs", async () => {
	const pending: {
		resolve: (result: { status: "ok"; attemptId: string }) => void;
	} = { resolve() {} };
	mutateAsync.mockReturnValue(
		new Promise((resolve) => {
			pending.resolve = resolve;
		})
	);
	renderCard();
	const refresh = screen.getByRole("button", { name: REFRESH });
	expect(refresh.closest("header")).not.toBeNull();
	fireEvent.click(
		await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		})
	);
	await waitFor(() => {
		expect(screen.getByRole("button", { name: REFRESH })).toBeDisabled();
	});
	pending.resolve({ status: "ok", attemptId: UNLOCK_ATTEMPT });
});

test("an action on one door leaves the other door's button enabled", async () => {
	mutateAsync.mockReturnValue(new Promise(() => {}));
	renderCard();
	fireEvent.click(
		await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		})
	);
	expect(await screen.findByText("Sending…")).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: "Unlock Downstairs" })
	).not.toBeDisabled();
});

test("focus lands on the Lock button when an upstairs unlock's fresh read returns unlocked", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		setAttempt(UNLOCK_ATTEMPT, attemptRow("actuated", 3000));
		renderCard();
		const unlockButton = await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		});
		unlockButton.focus();
		positionAsync.mockResolvedValue("unlocked");
		fireEvent.click(unlockButton);
		await screen.findByText("Door is unlocking");
		await vi.advanceTimersByTimeAsync(3000);
		const lockButton = await screen.findByRole("button", {
			name: "Lock Upstairs (4th floor)",
		});
		await waitFor(() => {
			expect(document.activeElement).toBe(lockButton);
		});
	} finally {
		vi.useRealTimers();
	}
});

test("once focus has returned to the slot, a later view change never pulls it back from elsewhere", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		setAttempt(UNLOCK_ATTEMPT, attemptRow("actuated", 3000));
		renderCard();
		const unlockButton = await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		});
		unlockButton.focus();
		positionAsync.mockResolvedValue("unlocked");
		fireEvent.click(unlockButton);
		await screen.findByText("Door is unlocking");
		await vi.advanceTimersByTimeAsync(3000);
		const lockButton = await screen.findByRole("button", {
			name: "Lock Upstairs (4th floor)",
		});
		await waitFor(() => {
			expect(document.activeElement).toBe(lockButton);
		});
		lockButton.blur();
		expect(document.activeElement).toBe(document.body);
		positionAsync.mockResolvedValue("unknown");
		document.dispatchEvent(new Event("visibilitychange"));
		await vi.advanceTimersByTimeAsync(0);
		await screen.findByRole("button", {
			name: "Unlock Upstairs (4th floor)",
		});
		expect(document.activeElement).toBe(document.body);
	} finally {
		vi.useRealTimers();
	}
});

test("unknown position, focus Lock, a reading says locked: focus lands on Unlock, the button that stays", async () => {
	positionAsync.mockResolvedValue("unknown");
	renderCard();
	const lockButton = await screen.findByRole("button", {
		name: UPSTAIRS_LOCK,
	});
	lockButton.focus();
	positionAsync.mockResolvedValue("locked");
	document.dispatchEvent(new Event("visibilitychange"));
	const unlockButton = await screen.findByRole("button", {
		name: UPSTAIRS_UNLOCK,
	});
	await waitFor(() => {
		expect(document.activeElement).toBe(unlockButton);
	});
});

test("unknown position, focus Unlock, a reading says unlocked: focus lands on Lock, past the inert Unlock before it", async () => {
	positionAsync.mockResolvedValue("unknown");
	renderCard();
	const unlockButton = await screen.findByRole("button", {
		name: UPSTAIRS_UNLOCK,
	});
	unlockButton.focus();
	positionAsync.mockResolvedValue("unlocked");
	document.dispatchEvent(new Event("visibilitychange"));
	const lockButton = await screen.findByRole("button", {
		name: UPSTAIRS_LOCK,
	});
	await waitFor(() => {
		expect(document.activeElement).toBe(lockButton);
	});
});

test("the first read landing never takes focus", async () => {
	renderCard();
	await screen.findByRole("button", { name: "Unlock Upstairs (4th floor)" });
	expect(document.activeElement).toBe(document.body);
});

test("the visibilitychange listener is removed on unmount", async () => {
	const remove = vi.spyOn(document, "removeEventListener");
	try {
		renderCard();
		await settle();
		cleanup();
		expect(remove.mock.calls.map(([type]) => type)).toContain(
			"visibilitychange"
		);
		positionAsync.mockClear();
		document.dispatchEvent(new Event("visibilitychange"));
		await settle();
		expect(positionAsync).not.toHaveBeenCalled();
	} finally {
		remove.mockRestore();
	}
});

test("while the action is in flight the slot reads 'Sending…' with no button", async () => {
	mutateAsync.mockReturnValue(new Promise(() => {}));
	renderCard();
	fireEvent.click(screen.getByRole("button", { name: "Unlock Downstairs" }));
	expect(await screen.findByText("Sending…")).toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: "Unlock Downstairs" })
	).not.toBeInTheDocument();
});

test("once the server accepts, the slot reads 'Waking the door…' while the attempt loads and while it is accepted", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		mutateAsync.mockResolvedValue({
			status: "ok",
			attemptId: "attempt-loading",
		});
		renderCard();
		fireEvent.click(
			screen.getByRole("button", { name: "Unlock Downstairs" })
		);
		expect(await screen.findByText("Waking the door…")).toBeInTheDocument();
		setAttempt("attempt-loading", attemptRow("accepted", 3000));
		await vi.advanceTimersByTimeAsync(10_000);
		expect(screen.getByText("Waking the door…")).toBeInTheDocument();
		expect(
			screen.queryByRole("button", { name: "Unlock Downstairs" })
		).not.toBeInTheDocument();
	} finally {
		vi.useRealTimers();
	}
});

test("the countdown runs on the phone's clock: a server actuatedAt a minute off still counts the full durationMs", async () => {
	setAttempt(UNLOCK_ATTEMPT, {
		actuation: "actuated",
		durationMs: 3000,
		requestedAt: NOW - 60_000,
		actuatedAt: NOW - 58_000,
	});
	renderCard();
	fireEvent.click(screen.getByRole("button", { name: "Unlock Downstairs" }));
	expect(await screen.findByText("Open — pull now (3s)")).toBeInTheDocument();
});

test("a door that never responds says so as a warning, and the button returns after 5s", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		setAttempt(UNLOCK_ATTEMPT, attemptRow("unconfirmed"));
		renderCard();
		fireEvent.click(
			screen.getByRole("button", { name: "Unlock Downstairs" })
		);
		const text = await screen.findByText(
			"Downstairs door didn't respond — try again."
		);
		expect(text.closest("[data-tone]")).toHaveAttribute(
			"data-tone",
			"warning"
		);
		vi.advanceTimersByTime(5000);
		await waitFor(() => {
			expect(
				screen.getByRole("button", { name: "Unlock Downstairs" })
			).toBeInTheDocument();
		});
	} finally {
		vi.useRealTimers();
	}
});

test.each([
	[
		"the attempt row was not written",
		() => {
			mutateAsync.mockResolvedValue({ status: "ok", attemptId: null });
		},
	],
	[
		"the attempt query has nothing",
		() => {
			setAttempt(UNLOCK_ATTEMPT, null);
		},
	],
] as const)(
	"when %s the provider still took the command, so the slot says so without a warning, then the button returns after 5s",
	async (_label, arrange) => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		try {
			arrange();
			renderCard();
			fireEvent.click(
				screen.getByRole("button", { name: "Unlock Downstairs" })
			);
			const text = await screen.findByText(
				"Sent — the door should open shortly."
			);
			expect(text.closest("[data-tone]")).toHaveAttribute(
				"data-tone",
				"neutral"
			);
			expect(
				screen.queryByText("Couldn't open the door.")
			).not.toBeInTheDocument();
			vi.advanceTimersByTime(5000);
			await waitFor(() => {
				expect(
					screen.getByRole("button", { name: "Unlock Downstairs" })
				).toBeInTheDocument();
			});
		} finally {
			vi.useRealTimers();
		}
	}
);

test("a lock whose attempt row was not written says the door should lock shortly", async () => {
	positionAsync.mockResolvedValue("unlocked");
	lockAsync.mockResolvedValue({ status: "ok", attemptId: null });
	renderCard();
	fireEvent.click(
		await screen.findByRole("button", {
			name: "Lock Upstairs (4th floor)",
		})
	);
	const text = await screen.findByText(
		"Sent — the door should lock shortly."
	);
	expect(text.closest("[data-tone]")).toHaveAttribute("data-tone", "neutral");
});

test("a second tap follows its own attempt, never the last one's outcome", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		setAttempt(UNLOCK_ATTEMPT, attemptRow("actuated", 3000));
		renderCard();
		fireEvent.click(
			screen.getByRole("button", { name: "Unlock Downstairs" })
		);
		expect(
			await screen.findByText("Open — pull now (3s)")
		).toBeInTheDocument();
		await vi.advanceTimersByTimeAsync(3000);
		mutateAsync.mockResolvedValue({
			status: "ok",
			attemptId: "attempt-second",
		});
		fireEvent.click(
			await screen.findByRole("button", { name: "Unlock Downstairs" })
		);
		expect(await screen.findByText("Waking the door…")).toBeInTheDocument();
		await vi.advanceTimersByTimeAsync(5000);
		expect(screen.getByText("Waking the door…")).toBeInTheDocument();
	} finally {
		vi.useRealTimers();
	}
});

test("unmounting while the action is in flight leaves no timer and never follows its attempt", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		const pending: {
			resolve: (result: { status: "ok"; attemptId: string }) => void;
		} = { resolve() {} };
		mutateAsync.mockReturnValue(
			new Promise((resolve) => {
				pending.resolve = resolve;
			})
		);
		renderCard();
		fireEvent.click(
			screen.getByRole("button", { name: "Unlock Downstairs" })
		);
		await screen.findByText("Sending…");
		cleanup();
		pending.resolve({ status: "ok", attemptId: UNLOCK_ATTEMPT });
		await vi.advanceTimersByTimeAsync(0);
		expect(liveAttemptQueries.count).toBe(0);
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		vi.useRealTimers();
	}
});

test("unmounting while waking the door closes its attempt: a later reaction starts no countdown", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		setAttempt(UNLOCK_ATTEMPT, attemptRow("accepted", 3000));
		renderCard();
		fireEvent.click(
			screen.getByRole("button", { name: "Unlock Downstairs" })
		);
		await screen.findByText("Waking the door…");
		expect(liveAttemptQueries.count).toBe(1);
		cleanup();
		expect(liveAttemptQueries.count).toBe(0);
		setAttempt(UNLOCK_ATTEMPT, attemptRow("actuated", 3000));
		await vi.advanceTimersByTimeAsync(0);
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		vi.useRealTimers();
	}
});

test("a visibility change during the in-flight first fresh read sends no routine read", async () => {
	pendingPosition();
	renderCard();
	await waitFor(() => {
		expect(positionAsync).toHaveBeenCalledTimes(1);
	});
	document.dispatchEvent(new Event("visibilitychange"));
	await settle();
	expect(positionAsync).toHaveBeenCalledTimes(1);
});

// Keys. A door key is live only while that door shows the button it names.

function press(key: string, init: KeyboardEventInit = {}, target?: Element) {
	fireEvent.keyDown(target ?? document, { key, ...init });
}

const UPSTAIRS_UNLOCK = "Unlock Upstairs (4th floor)";
const UPSTAIRS_LOCK = "Lock Upstairs (4th floor)";

test("a door's key unlocks it once, with the tap's own presence check", async () => {
	render(() => <UnlockCard active />);
	press("d");
	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledTimes(1);
	});
	expect(fetchPresenceToken).toHaveBeenCalledTimes(1);
	expect(mutateAsync).toHaveBeenCalledWith({
		lock: "downstairs",
		presence: "tok",
	});
	// The slot now shows a status line, not its button: a second press has
	// no button to name.
	await screen.findByText(/Open — pull now/);
	press("d");
	await settle();
	expect(mutateAsync).toHaveBeenCalledTimes(1);
});

test("a held key does not repeat the door action", async () => {
	render(() => <UnlockCard active />);
	press("d", { repeat: true });
	await settle();
	expect(mutateAsync).not.toHaveBeenCalled();
});

test("the off-network refusal still comes from a key press", async () => {
	fetchPresenceToken.mockResolvedValue(ok(null));
	render(() => <UnlockCard active />);
	press("d");
	expect(
		await screen.findByText(/Join the J floor Wi-Fi to unlock/)
	).toBeInTheDocument();
	expect(mutateAsync).not.toHaveBeenCalled();
});

test("a door whose bolt is still being read cannot be reached by its key", async () => {
	const pending = pendingPosition();
	render(() => <UnlockCard active />);
	press("u");
	press("u", { shiftKey: true });
	await settle();
	expect(mutateAsync).not.toHaveBeenCalled();
	expect(lockAsync).not.toHaveBeenCalled();
	pending.resolve("locked");
	await screen.findByRole("button", { name: UPSTAIRS_UNLOCK });
	press("u");
	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledWith({
			lock: "upstairs",
			presence: "tok",
		});
	});
});

test("an unlocked door answers to its lock key only, and a locked one to unlock only", async () => {
	positionAsync.mockResolvedValue("unlocked");
	render(() => <UnlockCard active />);
	await screen.findByRole("button", { name: UPSTAIRS_LOCK });
	press("u");
	await settle();
	expect(mutateAsync).not.toHaveBeenCalled();
	press("U", { shiftKey: true });
	await waitFor(() => {
		expect(lockAsync).toHaveBeenCalledWith({
			lock: "upstairs",
			presence: "tok",
		});
	});
	expect(mutateAsync).not.toHaveBeenCalled();
});

test("a door that cannot lock never answers to a lock key", async () => {
	render(() => <UnlockCard active />);
	await screen.findByRole("button", { name: UPSTAIRS_UNLOCK });
	press("D", { shiftKey: true });
	await settle();
	expect(lockAsync).not.toHaveBeenCalled();
	expect(mutateAsync).not.toHaveBeenCalled();
});

test("with the position unknown both buttons show, each with its own key", async () => {
	positionAsync.mockResolvedValue("unknown");
	render(() => <UnlockCard active />);
	await screen.findByRole("button", { name: UPSTAIRS_LOCK });
	press("u");
	await waitFor(() => {
		expect(mutateAsync).toHaveBeenCalledTimes(1);
	});
	expect(lockAsync).not.toHaveBeenCalled();
});

test("door keys are ignored while typing, while inactive and before the person loads", async () => {
	const { unmount } = render(() => (
		<>
			<input aria-label="note" />
			<UnlockCard active />
		</>
	));
	press("d", {}, screen.getByLabelText("note"));
	await settle();
	expect(mutateAsync).not.toHaveBeenCalled();
	unmount();
	render(() => <UnlockCard />);
	press("d");
	await settle();
	expect(mutateAsync).not.toHaveBeenCalled();
	cleanup();
	currentPerson.value = undefined;
	render(() => <UnlockCard active />);
	press("d");
	await settle();
	expect(mutateAsync).not.toHaveBeenCalled();
});

test("a door the person has no access to cannot be reached by its key", async () => {
	currentPerson.value = {
		tier: "member",
		stage: "active",
		door: { override: "force_off" },
	};
	render(() => <UnlockCard active />);
	press("d");
	await settle();
	expect(mutateAsync).not.toHaveBeenCalled();
});

test("R checks the doors again, once, while they are not held", async () => {
	render(() => <UnlockCard active />);
	await screen.findByRole("button", { name: UPSTAIRS_UNLOCK });
	const before = positionAsync.mock.calls.length;
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		await pastFirstFresh();
		press("r");
		await settle();
		expect(positionAsync.mock.calls.length).toBeGreaterThan(before);
	} finally {
		vi.useRealTimers();
	}
});

test("the door buttons and Check again name their keys in a chip while peeking", async () => {
	render(() => (
		<ShortcutPeekProvider>
			<ShortcutPeekButton />
			<UnlockCard active />
		</ShortcutPeekProvider>
	));
	const downstairs = screen.getByRole("button", {
		name: "Unlock Downstairs",
	});
	const upstairs = await screen.findByRole("button", {
		name: UPSTAIRS_UNLOCK,
	});
	expect(downstairs).toHaveAttribute("aria-keyshortcuts", "D");
	expect(upstairs).toHaveAttribute("aria-keyshortcuts", "U");
	expect(screen.getByRole("button", { name: REFRESH })).toHaveAttribute(
		"aria-keyshortcuts",
		"R"
	);
	expect(downstairs.querySelector("kbd")).toBeNull();
	fireEvent.click(screen.getByRole("button", { name: /shortcut/i }));
	expect(downstairs.querySelector("kbd")).not.toBeNull();
	expect(upstairs.querySelector("kbd")).not.toBeNull();
});

const WIFI_WARNING = "Join the J floor Wi-Fi to unlock.";

test("off the Wi-Fi the warning and its Wi-Fi details link stay past 10 s, and a tap on the button brings Unlock back", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		fetchPresenceToken.mockResolvedValue(ok(null));
		renderCard({ wifiCard: true });
		fireEvent.click(
			await screen.findByRole("button", { name: "Unlock Downstairs" })
		);
		expect(await screen.findByText(WIFI_WARNING)).toBeInTheDocument();
		expect(
			screen.getByRole("link", { name: "Wi-Fi details" })
		).toHaveAttribute("href", "#wifi-card");
		await vi.advanceTimersByTimeAsync(10_000);
		expect(screen.getByText(WIFI_WARNING)).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "Unlock" }));
		await waitFor(() => {
			expect(
				screen.getByRole("button", { name: "Unlock Downstairs" })
			).toBeInTheDocument();
		});
		expect(screen.queryByText(WIFI_WARNING)).not.toBeInTheDocument();
	} finally {
		vi.useRealTimers();
	}
});

test("without the Wi-Fi card on the page the warning has no Wi-Fi details link", async () => {
	fetchPresenceToken.mockResolvedValue(ok(null));
	renderCard({ wifiCard: false });
	fireEvent.click(
		await screen.findByRole("button", { name: "Unlock Downstairs" })
	);
	expect(await screen.findByText(WIFI_WARNING)).toBeInTheDocument();
	expect(
		screen.queryByRole("link", { name: "Wi-Fi details" })
	).not.toBeInTheDocument();
});

test("the Wi-Fi details link scrolls the Wi-Fi card into view and dismisses the warning", async () => {
	const wifiCard = document.createElement("div");
	wifiCard.id = WIFI_CARD_ID;
	const scrollIntoView = vi.fn();
	wifiCard.scrollIntoView = scrollIntoView;
	document.body.append(wifiCard);
	try {
		fetchPresenceToken.mockResolvedValue(ok(null));
		renderCard({ wifiCard: true });
		fireEvent.click(
			await screen.findByRole("button", { name: "Unlock Downstairs" })
		);
		fireEvent.click(
			await screen.findByRole("link", { name: "Wi-Fi details" })
		);
		expect(scrollIntoView).toHaveBeenCalledWith({
			behavior: "smooth",
			block: "center",
		});
		expect(screen.queryByText(WIFI_WARNING)).not.toBeInTheDocument();
	} finally {
		wifiCard.remove();
	}
});

test("unknown position, press Lock: the door's name folds, the Unlock button leaves, and one busy Lock button remains", async () => {
	positionAsync.mockResolvedValue("unknown");
	// The server call never answers, so the press stays in flight.
	lockAsync.mockReturnValue(new Promise(() => {}));
	renderCard();
	const lockButton = await screen.findByRole("button", {
		name: UPSTAIRS_LOCK,
	});
	fireEvent.click(lockButton);
	const heading = screen.getByText("Upstairs (4th floor)", {
		selector: "p",
	});
	expect(heading).toHaveAttribute("data-folded");
	const leaving = document.querySelector("[data-exit='start']");
	expect(leaving).toHaveAttribute("inert");
	expect(leaving).toHaveAttribute("aria-hidden", "true");
	await waitFor(() => {
		expect(
			screen.queryByText("Upstairs (4th floor)", { selector: "p" })
		).not.toBeInTheDocument();
	});
	expect(document.querySelector("[data-exit]")).toBeNull();
	const upstairsButtons = screen
		.queryAllByRole("button", { hidden: true })
		.filter((button) => button.closest("div[class*='slot']") !== null)
		.filter((button) => !button.textContent.includes("Downstairs"));
	expect(upstairsButtons.map((button) => button.textContent)).toEqual([
		"Lock",
	]);
	// The survivor is the button that was pressed, not a remount of it.
	expect(upstairsButtons[0]).toBe(lockButton);
	expect(upstairsButtons[0]).toHaveAttribute("inert");
	expect(await screen.findByText("Sending…")).toBeInTheDocument();
	expect(upstairsButtons[0].closest("[data-progress]")).toHaveAttribute(
		"data-progress",
		"busy"
	);
});

/** Fires a `transitionend` for `propertyName` from `target`, as a browser
 *  does when a CSS transition ends. */
function transitionEnd(target: Element, propertyName: string): void {
	const event = new Event("transitionend", { bubbles: true });
	Object.defineProperty(event, "propertyName", { value: propertyName });
	target.dispatchEvent(event);
}

test("unknown position, press Lock: only the leaving wrapper's own width transition ends the exit, before the 250 ms fallback", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		positionAsync.mockResolvedValue("unknown");
		lockAsync.mockReturnValue(new Promise(() => {}));
		renderCard();
		fireEvent.click(
			await screen.findByRole("button", { name: UPSTAIRS_LOCK })
		);
		const leaving = document.querySelector("[data-exit='start']")!;
		expect(leaving).toBeInTheDocument();
		// A child's transition bubbles up; it is not the wrapper's exit.
		const child = leaving.querySelector("button")!;
		transitionEnd(child, "max-inline-size");
		expect(leaving).toBeInTheDocument();
		// Another property on the wrapper is not the width transition.
		transitionEnd(leaving, "opacity");
		expect(leaving).toBeInTheDocument();
		// The wrapper's own width transition ends the exit at once.
		transitionEnd(leaving, "max-inline-size");
		expect(leaving).not.toBeInTheDocument();
		expect(document.querySelector("[data-exit]")).toBeNull();
	} finally {
		vi.useRealTimers();
	}
});

test("a failed Lock from unknown, then a reading of unknown again: both buttons and the door's name are back, nothing exits", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		positionAsync.mockResolvedValue("unknown");
		lockAsync.mockResolvedValue({ status: "busy" });
		renderCard();
		fireEvent.click(
			await screen.findByRole("button", { name: UPSTAIRS_LOCK })
		);
		expect(
			await screen.findByText(/door is still locking/)
		).toBeInTheDocument();
		// The failure holds for 5s, then the door is read again.
		await vi.advanceTimersByTimeAsync(5000);
		await screen.findByRole("button", { name: UPSTAIRS_UNLOCK });
		await waitFor(() => {
			expect(
				screen.getByRole("button", { name: UPSTAIRS_LOCK })
			).toBeInTheDocument();
		});
		expect(
			screen.getByText("Upstairs (4th floor)", { selector: "p" })
		).not.toHaveAttribute("data-folded");
		expect(document.querySelector("[data-exit]")).toBeNull();
	} finally {
		vi.useRealTimers();
	}
});

test("an upstairs unlock that reacted shows 'Checking the door…' (not the skeleton) until the next reading lands, then Lock", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	const held: { release?: (reading: DoorPosition) => void } = {};
	try {
		positionAsync.mockResolvedValueOnce("locked");
		positionAsync.mockImplementation(
			() =>
				new Promise<DoorPosition>((resolve) => {
					held.release = resolve;
				})
		);
		renderCard();
		fireEvent.click(
			await screen.findByRole("button", { name: UPSTAIRS_UNLOCK })
		);
		await vi.advanceTimersByTimeAsync(5000);
		expect(
			await screen.findByText("Checking the door…")
		).toBeInTheDocument();
		expect(document.querySelector("[data-door-skeleton]")).toBeNull();
		held.release?.("unlocked");
		expect(
			await screen.findByRole("button", { name: UPSTAIRS_LOCK })
		).toBeInTheDocument();
		expect(
			screen.queryByText("Checking the door…")
		).not.toBeInTheDocument();
	} finally {
		vi.useRealTimers();
	}
});

test("a downstairs unlock that opens the door buzzes once with the long pulse", async () => {
	const vibrate = vi.fn();
	Object.defineProperty(navigator, "vibrate", {
		value: vibrate,
		configurable: true,
		writable: true,
	});
	try {
		mutateAsync.mockResolvedValue({
			status: "ok",
			attemptId: UNLOCK_ATTEMPT,
		});
		setAttempt(UNLOCK_ATTEMPT, attemptRow("actuated", 5000));
		renderCard();
		fireEvent.click(
			await screen.findByRole("button", { name: "Unlock Downstairs" })
		);
		await waitFor(() => {
			expect(vibrate).toHaveBeenCalledWith([250]);
		});
		expect(vibrate).toHaveBeenCalledTimes(1);
	} finally {
		Reflect.deleteProperty(navigator, "vibrate");
	}
});

test("after an upstairs unlock, a failed settling read shows both buttons at once, not the waiting state", async () => {
	vi.useFakeTimers({ shouldAdvanceTime: true });
	try {
		positionAsync.mockResolvedValueOnce("locked");
		positionAsync.mockRejectedValue(new Error("boom"));
		renderCard();
		fireEvent.click(
			await screen.findByRole("button", { name: UPSTAIRS_UNLOCK })
		);
		await vi.advanceTimersByTimeAsync(5000);
		expect(positionAsync).toHaveBeenLastCalledWith({
			lock: "upstairs",
			fresh: true,
		});
		expect(
			await screen.findByRole("button", { name: UPSTAIRS_LOCK })
		).toBeInTheDocument();
		expect(
			screen.getByRole("button", { name: UPSTAIRS_UNLOCK })
		).toBeInTheDocument();
		expect(
			screen.queryByText("Checking the door…")
		).not.toBeInTheDocument();
	} finally {
		vi.useRealTimers();
	}
});

const TROUBLE_BOTH =
	"Upstairs door is having trouble. Try unlocking, or contact the board for the key box code.";
const TROUBLE_LOCK_ONLY = "Upstairs door is having trouble. Try locking.";

/** The warning's status box, or null when no warning is shown. */
function troubleWarning(): HTMLElement | null {
	return (
		screen
			.queryByText(/is having trouble/)
			?.closest<HTMLElement>('[role="status"]') ?? null
	);
}

function requiredWarning(): HTMLElement {
	const box = troubleWarning();
	if (!box) throw new Error("no warning shown");
	return box;
}

test("a door not responding shows the warning above its one Unlock button, and keeps the button", async () => {
	positionAsync.mockResolvedValue("locked");
	setNotRespondingList(["upstairs"]);
	renderCard();
	const button = await screen.findByRole("button", { name: UPSTAIRS_UNLOCK });
	const warning = requiredWarning();
	expect(warning).toHaveTextContent(TROUBLE_BOTH);
	expect(
		warning.compareDocumentPosition(button) &
			Node.DOCUMENT_POSITION_FOLLOWING
	).toBeTruthy();
	expect(warning.querySelector("[data-icon]")).toHaveAttribute(
		"aria-hidden",
		"true"
	);
});

test("a door not responding with both buttons shows the warning above the door's name and both buttons", async () => {
	positionAsync.mockResolvedValue("unknown");
	setNotRespondingList(["upstairs"]);
	renderCard();
	const name = await screen.findByText("Upstairs (4th floor)", {
		selector: "p",
	});
	const unlockButton = screen.getByRole("button", { name: UPSTAIRS_UNLOCK });
	const lockButton = screen.getByRole("button", { name: UPSTAIRS_LOCK });
	const warning = requiredWarning();
	expect(
		warning.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING
	).toBeTruthy();
	expect(
		name.compareDocumentPosition(unlockButton) &
			Node.DOCUMENT_POSITION_FOLLOWING
	).toBeTruthy();
	expect(lockButton).toBeInTheDocument();
});

test("an unlocked door not responding offers only Lock, and the warning says 'Try locking'", async () => {
	positionAsync.mockResolvedValue("unlocked");
	setNotRespondingList(["upstairs"]);
	renderCard();
	expect(await screen.findByText(TROUBLE_LOCK_ONLY)).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: UPSTAIRS_LOCK })
	).toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: UPSTAIRS_UNLOCK })
	).not.toBeInTheDocument();
});

test("the offline banner shows with no warning, even when the list names the door", async () => {
	doorContacts.value = "Alex or Sam";
	positionAsync.mockResolvedValue("offline");
	setNotRespondingList(["upstairs"]);
	renderCard();
	expect(
		await screen.findByText(
			"Upstairs lock is disconnected — contact Alex or Sam for the key box code."
		)
	).toBeInTheDocument();
	expect(troubleWarning()).not.toBeInTheDocument();
});

test("a pending position shows no warning, even when the list names the door", () => {
	pendingPosition();
	setNotRespondingList(["upstairs"]);
	renderCard();
	expect(troubleWarning()).not.toBeInTheDocument();
});

test("a door that is not in the list shows no warning", async () => {
	positionAsync.mockResolvedValue("locked");
	setNotRespondingList(["downstairs"]);
	renderCard();
	await screen.findByRole("button", { name: UPSTAIRS_UNLOCK });
	expect(screen.queryByText(/Upstairs door is having trouble/)).toBeNull();
	expect(
		screen.getByText(
			"Downstairs door is having trouble. Try unlocking, or contact the board for the key box code."
		)
	).toBeInTheDocument();
});

test("the warning appears and goes away when the list changes, without a reload", async () => {
	positionAsync.mockResolvedValue("locked");
	renderCard();
	await screen.findByRole("button", { name: UPSTAIRS_UNLOCK });
	expect(troubleWarning()).not.toBeInTheDocument();
	setNotRespondingList(["upstairs"]);
	expect(await screen.findByText(TROUBLE_BOTH)).toBeInTheDocument();
	setNotRespondingList([]);
	await waitFor(() => {
		expect(troubleWarning()).not.toBeInTheDocument();
	});
});

test("the warning appearing does not take focus from a focused button", async () => {
	positionAsync.mockResolvedValue("locked");
	renderCard();
	const button = await screen.findByRole("button", { name: UPSTAIRS_UNLOCK });
	button.focus();
	setNotRespondingList(["upstairs"]);
	await screen.findByText(TROUBLE_BOTH);
	expect(document.activeElement).toBe(button);
});

test("the warning stays in place while an unlock runs", async () => {
	positionAsync.mockResolvedValue("locked");
	setNotRespondingList(["upstairs"]);
	renderCard();
	fireEvent.click(
		await screen.findByRole("button", { name: UPSTAIRS_UNLOCK })
	);
	expect(troubleWarning()).toBeInTheDocument();
	await settle();
	expect(troubleWarning()).toBeInTheDocument();
});

test("the warning's status element is mounted, and empty, before any warning, and the warning appears in it", async () => {
	positionAsync.mockResolvedValue("locked");
	renderCard();
	await screen.findByRole("button", { name: UPSTAIRS_UNLOCK });
	const status = document.querySelector<HTMLElement>('[role="status"]:empty');
	expect(status).not.toBeNull();
	setNotRespondingList(["upstairs"]);
	expect(await screen.findByText(TROUBLE_BOTH)).toBeInTheDocument();
	expect(troubleWarning()).toBe(status);
});

test("a press keeps the warning on screen, as the same node, and does not replace its text", async () => {
	positionAsync.mockResolvedValue("unknown");
	setNotRespondingList(["upstairs"]);
	lockAsync.mockReturnValue(new Promise(() => {}));
	renderCard();
	await screen.findByRole("button", { name: UPSTAIRS_UNLOCK });
	const lockButton = await screen.findByRole("button", {
		name: UPSTAIRS_LOCK,
	});
	const warning = requiredWarning();
	expect(warning).toHaveTextContent(TROUBLE_BOTH);
	fireEvent.click(lockButton);
	expect(await screen.findByText("Sending…")).toBeInTheDocument();
	expect(troubleWarning()).toBe(warning);
	expect(warning).toHaveTextContent(TROUBLE_BOTH);
});

test("a press refused as offline hides the warning, and its result says the lock is disconnected", async () => {
	positionAsync.mockResolvedValue("locked");
	setNotRespondingList(["upstairs"]);
	mutateAsync.mockResolvedValue({ status: "offline" });
	renderCard();
	fireEvent.click(
		await screen.findByRole("button", { name: UPSTAIRS_UNLOCK })
	);
	expect(
		await screen.findByText(/Upstairs lock is disconnected/)
	).toBeInTheDocument();
	expect(troubleWarning()).toBeNull();
});

test("the warning's status element is mounted while the bolt is unread, and gains its text in place", async () => {
	const read = pendingPosition();
	setNotRespondingList(["upstairs"]);
	renderCard();
	const statusBefore = Array.from(
		document.querySelectorAll<HTMLElement>('[role="status"]')
	).filter((node) => !node.hasAttribute("data-door-skeleton"));
	read.resolve("locked");
	expect(await screen.findByText(TROUBLE_BOTH)).toBeInTheDocument();
	expect(statusBefore).toContain(troubleWarning());
});

test("a failed warning query reads as no warning, and the buttons stay", async () => {
	positionAsync.mockResolvedValue("locked");
	notRespondingError.set(new Error("query failed"));
	renderCard();
	expect(
		await screen.findByRole("button", { name: UPSTAIRS_UNLOCK })
	).toBeInTheDocument();
	expect(troubleWarning()).toBeNull();
});

test("a warning query that fails after the card is up keeps the buttons, and the page stays up", async () => {
	positionAsync.mockResolvedValue("locked");
	setNotRespondingList(["upstairs"]);
	renderCardInBoundary();
	expect(await screen.findByText(TROUBLE_BOTH)).toBeInTheDocument();
	notRespondingError.set(new Error("query failed"));
	expect(
		await screen.findByRole("button", { name: UPSTAIRS_UNLOCK })
	).toBeInTheDocument();
	expect(screen.queryByText("the page crashed")).toBeNull();
	expect(troubleWarning()).toBeNull();
});

test("a warning query that fails, recovers and fails again is contained each time", async () => {
	positionAsync.mockResolvedValue("locked");
	setNotRespondingList(["upstairs"]);
	renderCardInBoundary();
	expect(await screen.findByText(TROUBLE_BOTH)).toBeInTheDocument();
	notRespondingError.set(new Error("first failure"));
	expect(
		await screen.findByRole("button", { name: UPSTAIRS_UNLOCK })
	).toBeInTheDocument();
	notRespondingError.set(null);
	expect(await screen.findByText(TROUBLE_BOTH)).toBeInTheDocument();
	notRespondingError.set(new Error("second failure"));
	expect(
		await screen.findByRole("button", { name: UPSTAIRS_UNLOCK })
	).toBeInTheDocument();
	expect(screen.queryByText("the page crashed")).toBeNull();
	expect(troubleWarning()).toBeNull();
});

test("a contacts query that fails after the card is up reads as the board, and the page stays up", async () => {
	positionAsync.mockResolvedValue("locked");
	doorContacts.value = "Alex or Sam";
	setNotRespondingList(["upstairs"]);
	renderCardInBoundary();
	expect(
		await screen.findByText(
			TROUBLE_BOTH.replace("the board", "Alex or Sam")
		)
	).toBeInTheDocument();
	contactsError.set(new Error("contacts failed"));
	expect(await screen.findByText(TROUBLE_BOTH)).toBeInTheDocument();
	expect(screen.queryByText("the page crashed")).toBeNull();
	expect(
		screen.getByRole("button", { name: UPSTAIRS_UNLOCK })
	).toBeInTheDocument();
});

test("an offline lock keeps its banner through a failed read, with no buttons", async () => {
	positionAsync.mockResolvedValueOnce("offline");
	renderCard();
	expect(
		await screen.findByText(/Upstairs lock is disconnected/)
	).toBeInTheDocument();
	positionAsync.mockRejectedValue(new Error("boom"));
	document.dispatchEvent(new Event("visibilitychange"));
	await waitFor(() => {
		expect(positionAsync).toHaveBeenCalledTimes(2);
	});
	expect(
		screen.getByText(/Upstairs lock is disconnected/)
	).toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: UPSTAIRS_UNLOCK })
	).not.toBeInTheDocument();
	expect(
		screen.queryByRole("button", { name: UPSTAIRS_LOCK })
	).not.toBeInTheDocument();
});
