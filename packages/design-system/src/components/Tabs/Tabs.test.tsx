import { readFileSync } from "node:fs";

import { render, screen, fireEvent, waitFor } from "@solidjs/testing-library";
import { Show, createContext, createSignal, useContext } from "solid-js";
import { afterEach, describe, vi } from "vitest";

import {
	fakeViewTransitions,
	restoreViewTransitions,
	transitionSettled,
} from "../../test/viewTransitionFakes.ts";
import { PHONE_QUERY } from "../../utils/media.ts";
import { OWN_GESTURES_ATTR } from "../../utils/swipe.ts";
import {
	FloatingStack,
	FloatingStackProvider,
} from "../FloatingStack/FloatingStack.tsx";

import { Tabs } from "./Tabs.tsx";

afterEach(async () => {
	// A transition keeps absorbing updates until its settle cap passes; let it
	// end so the next test starts its own.
	await transitionSettled();
	restoreViewTransitions();
});

test("switches panel on tab click", async () => {
	render(() => (
		<Tabs.Root defaultValue="a">
			<Tabs.List>
				<Tabs.Trigger value="a">A</Tabs.Trigger>
				<Tabs.Trigger value="b">B</Tabs.Trigger>
			</Tabs.List>
			<Tabs.Content value="a">PanelA</Tabs.Content>
			<Tabs.Content value="b">PanelB</Tabs.Content>
		</Tabs.Root>
	));
	fireEvent.click(screen.getByText("B"));
	await waitFor(() => {
		expect(screen.getByText("PanelB")).toBeVisible();
	});
});

test("Actions render only for the active tab", async () => {
	render(() => (
		<Tabs.Root defaultValue="a">
			<Tabs.Bar>
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
					<Tabs.Trigger value="b">B</Tabs.Trigger>
				</Tabs.List>
				<Tabs.Actions value="a">ActionsA</Tabs.Actions>
				<Tabs.Actions value="b">ActionsB</Tabs.Actions>
			</Tabs.Bar>
		</Tabs.Root>
	));
	expect(screen.getByText("ActionsA")).toBeInTheDocument();
	expect(screen.queryByText("ActionsB")).not.toBeInTheDocument();
	fireEvent.click(screen.getByText("B"));
	await waitFor(() => {
		expect(screen.getByText("ActionsB")).toBeInTheDocument();
	});
	expect(screen.queryByText("ActionsA")).not.toBeInTheDocument();
});

/** Each tab declares its own actions inside its panel. */
function actionsInPanels(onA: () => void, onB: () => void) {
	render(() => (
		<Tabs.Root defaultValue="a">
			<Tabs.Bar data-testid="bar">
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
					<Tabs.Trigger value="b">B</Tabs.Trigger>
				</Tabs.List>
			</Tabs.Bar>
			<Tabs.Content value="a" data-testid="panel-a">
				<Tabs.Actions value="a">
					<button type="button" onClick={onA}>
						ActionA
					</button>
				</Tabs.Actions>
				PanelA
			</Tabs.Content>
			<Tabs.Content value="b" data-testid="panel-b">
				<Tabs.Actions value="b">
					<button type="button" onClick={onB}>
						ActionB
					</button>
				</Tabs.Actions>
				PanelB
			</Tabs.Content>
		</Tabs.Root>
	));
}

test("Actions declared inside a panel render in the bar while that tab is active", async () => {
	actionsInPanels(vi.fn(), vi.fn());
	const bar = screen.getByTestId("bar");
	expect(bar).toContainElement(screen.getByText("ActionA"));
	expect(screen.getByTestId("panel-a")).not.toContainElement(
		screen.getByText("ActionA")
	);
	expect(screen.queryByText("ActionB")).not.toBeInTheDocument();
	fireEvent.click(screen.getByText("B"));
	await waitFor(() => {
		expect(bar).toContainElement(screen.getByText("ActionB"));
	});
	expect(screen.queryByText("ActionA")).not.toBeInTheDocument();
});

test("Actions declared inside a panel keep their handlers", async () => {
	const onA = vi.fn();
	const onB = vi.fn();
	actionsInPanels(onA, onB);
	fireEvent.click(screen.getByText("ActionA"));
	expect(onA).toHaveBeenCalledOnce();
	fireEvent.click(screen.getByText("B"));
	await waitFor(() => {
		expect(screen.getByText("ActionB")).toBeInTheDocument();
	});
	fireEvent.click(screen.getByText("ActionB"));
	expect(onB).toHaveBeenCalledOnce();
	expect(onA).toHaveBeenCalledOnce();
});

test("Actions see the context of the place they are declared", () => {
	const Scope = createContext("bar");
	function Reader() {
		return <span>{useContext(Scope)}</span>;
	}
	render(() => (
		<Tabs.Root defaultValue="a">
			<Tabs.Bar data-testid="bar">
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
				</Tabs.List>
			</Tabs.Bar>
			<Tabs.Content value="a">
				<Scope.Provider value="panel">
					<Tabs.Actions value="a">
						<Reader />
					</Tabs.Actions>
				</Scope.Provider>
			</Tabs.Content>
		</Tabs.Root>
	));
	expect(screen.getByTestId("bar")).toHaveTextContent("panel");
});

test("Actions outside a Tabs.Root throw", () => {
	expect(() => render(() => <Tabs.Actions>Lost</Tabs.Actions>)).toThrow(
		/Tabs.Root/
	);
});

test("each part builds its children once", () => {
	let built = 0;
	function Probe() {
		built += 1;
		return <span>probe</span>;
	}
	render(() => (
		<Tabs.Root defaultValue="a">
			<Tabs.Bar>
				<Tabs.List>
					<Tabs.Trigger value="a">
						<Probe />
					</Tabs.Trigger>
					<Probe />
				</Tabs.List>
			</Tabs.Bar>
			<Tabs.Content value="a">
				<Probe />
			</Tabs.Content>
		</Tabs.Root>
	));
	expect(built).toBe(3);
});

test("an Actions declared in a panel shows once", () => {
	render(() => (
		<Tabs.Root defaultValue="a">
			<Tabs.Bar>
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
				</Tabs.List>
			</Tabs.Bar>
			<Tabs.Content value="a">
				<Tabs.Actions value="a">Once</Tabs.Actions>
			</Tabs.Content>
		</Tabs.Root>
	));
	expect(screen.getAllByText("Once")).toHaveLength(1);
});

/** Bar holds a global Actions; panel A declares two, the first behind a
 *  `Show` so it mounts after the second. */
function layeredActions() {
	const [isShown, setIsShown] = createSignal(false);
	render(() => (
		<Tabs.Root defaultValue="a">
			<Tabs.Bar data-testid="bar">
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
				</Tabs.List>
				<Tabs.Actions>Global</Tabs.Actions>
			</Tabs.Bar>
			<Tabs.Content value="a">
				<Show when={isShown()}>
					<Tabs.Actions value="a">First</Tabs.Actions>
				</Show>
				<Tabs.Actions value="a">Second</Tabs.Actions>
			</Tabs.Content>
		</Tabs.Root>
	));
	return (isFirstShown: boolean): void => {
		setIsShown(isFirstShown);
	};
}

/** The bar's one actions part as text, or "" when it has none. */
function barActionTexts(): string {
	return (
		screen.getByTestId("bar").querySelector('[data-part="tab-actions"]')
			?.textContent ?? ""
	);
}

test("Actions that unmount leave the bar", () => {
	const showFirst = layeredActions();
	showFirst(true);
	expect(barActionTexts()).toBe("GlobalFirstSecond");
	showFirst(false);
	expect(barActionTexts()).toBe("GlobalSecond");
	expect(screen.queryByText("First")).not.toBeInTheDocument();
});

test("the bar shows Actions in declaration order, not mount order", () => {
	const showFirst = layeredActions();
	expect(barActionTexts()).toBe("GlobalSecond");
	showFirst(true);
	expect(barActionTexts()).toBe("GlobalFirstSecond");
});

test("in development, Actions under a root with no Bar warn once", () => {
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
	try {
		render(() => (
			<Tabs.Root defaultValue="a">
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
				</Tabs.List>
				<Tabs.Actions value="a">One</Tabs.Actions>
				<Tabs.Actions>Two</Tabs.Actions>
			</Tabs.Root>
		));
		expect(warn).toHaveBeenCalledOnce();
		expect(warn.mock.calls[0]?.[0]).toMatch(/Tabs.Bar/);
	} finally {
		warn.mockRestore();
	}
});

test("Actions under a root with a Bar do not warn", () => {
	const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
	try {
		actionsInPanels(vi.fn(), vi.fn());
		expect(warn).not.toHaveBeenCalled();
	} finally {
		warn.mockRestore();
	}
});

test("on a phone the active tab's actions join the floating stack and follow the tab", async () => {
	vi.stubGlobal("matchMedia", (query: string) => ({
		matches: query === PHONE_QUERY,
		addEventListener: () => {},
		removeEventListener: () => {},
	}));
	try {
		render(() => (
			<FloatingStackProvider>
				<Tabs.Root defaultValue="a">
					<Tabs.Bar data-testid="bar">
						<Tabs.List>
							<Tabs.Trigger value="a">A</Tabs.Trigger>
							<Tabs.Trigger value="b">B</Tabs.Trigger>
						</Tabs.List>
					</Tabs.Bar>
					<Tabs.Content value="a">
						<Tabs.Actions value="a">ActionA</Tabs.Actions>
					</Tabs.Content>
					<Tabs.Content value="b">
						<Tabs.Actions value="b">ActionB</Tabs.Actions>
					</Tabs.Content>
				</Tabs.Root>
				<FloatingStack>
					<p>pill</p>
				</FloatingStack>
			</FloatingStackProvider>
		));
		const stack = document.querySelector('[data-part="floating-stack"]');
		expect(stack).toContainElement(screen.getByText("ActionA"));
		expect(screen.getByTestId("bar")).not.toContainElement(
			screen.getByText("ActionA")
		);
		fireEvent.click(screen.getByText("B"));
		await waitFor(() => {
			expect(stack).toContainElement(screen.getByText("ActionB"));
		});
		expect(screen.queryByText("ActionA")).not.toBeInTheDocument();
	} finally {
		vi.unstubAllGlobals();
	}
});

/** data-vt as each transition starts. */
function fakeTransition(): string[] {
	const kinds: string[] = [];
	fakeViewTransitions({
		sync: true,
		onStart: () => kinds.push(document.documentElement.dataset.vt ?? ""),
	});
	return kinds;
}

function threeTabs(initial: string) {
	render(() => (
		<Tabs.Root defaultValue={initial}>
			<Tabs.List>
				<Tabs.Trigger value="a">A</Tabs.Trigger>
				<Tabs.Trigger value="b">B</Tabs.Trigger>
				<Tabs.Trigger value="c">C</Tabs.Trigger>
			</Tabs.List>
			<Tabs.Content value="a">PanelA</Tabs.Content>
			<Tabs.Content value="b">PanelB</Tabs.Content>
			<Tabs.Content value="c">PanelC</Tabs.Content>
		</Tabs.Root>
	));
}

test("a later tab slides forward", async () => {
	const kinds = fakeTransition();
	threeTabs("a");
	fireEvent.click(screen.getByText("C"));
	await waitFor(() => {
		expect(screen.getByText("PanelC")).toBeVisible();
	});
	expect(kinds).toEqual(["tab-forward"]);
});

test("an earlier tab slides back", async () => {
	const kinds = fakeTransition();
	threeTabs("c");
	fireEvent.click(screen.getByText("A"));
	await waitFor(() => {
		expect(screen.getByText("PanelA")).toBeVisible();
	});
	expect(kinds).toEqual(["tab-back"]);
});

test("onValueChange still fires and urlParam still writes", async () => {
	const set = vi.fn();
	const onValueChange = vi.fn();
	render(() => (
		<Tabs.Root
			urlParam={{ get: () => "a", set, fallback: "a" }}
			onValueChange={onValueChange}
		>
			<Tabs.List>
				<Tabs.Trigger value="a">A</Tabs.Trigger>
				<Tabs.Trigger value="b">B</Tabs.Trigger>
			</Tabs.List>
		</Tabs.Root>
	));
	fireEvent.click(screen.getByText("B"));
	await waitFor(() => {
		expect(set).toHaveBeenCalledWith("b");
	});
	expect(onValueChange).toHaveBeenCalledWith(
		expect.objectContaining({ value: "b" })
	);
});

test("nested tabs: the outer switch uses the outer order and names the outer panel", async () => {
	const kinds = fakeTransition();
	render(() => (
		<Tabs.Root defaultValue="a">
			<Tabs.List>
				<Tabs.Trigger value="a">OuterA</Tabs.Trigger>
				<Tabs.Trigger value="b">OuterB</Tabs.Trigger>
			</Tabs.List>
			<Tabs.Content value="a">
				<Tabs.Root defaultValue="x">
					<Tabs.List>
						<Tabs.Trigger value="y">InnerY</Tabs.Trigger>
						<Tabs.Trigger value="x">InnerX</Tabs.Trigger>
					</Tabs.List>
					<Tabs.Content value="x">PanelX</Tabs.Content>
					<Tabs.Content value="y">PanelY</Tabs.Content>
				</Tabs.Root>
			</Tabs.Content>
			<Tabs.Content value="b">PanelB</Tabs.Content>
		</Tabs.Root>
	));
	fireEvent.click(screen.getByText("OuterB"));
	await waitFor(() => {
		expect(screen.getByText("PanelB")).toBeVisible();
	});
	expect(kinds).toEqual(["tab-forward"]);
	expect(
		document.querySelectorAll('[style*="jf-tab"]').length
	).toBeLessThanOrEqual(1);
});

function barWithActions(initial: string) {
	render(() => (
		<Tabs.Root defaultValue={initial}>
			<Tabs.Bar data-testid="bar">
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
					<Tabs.Trigger value="b">B</Tabs.Trigger>
					<Tabs.Trigger value="c">C</Tabs.Trigger>
				</Tabs.List>
				<Tabs.Actions value="a">
					<button type="button">ActionA</button>
				</Tabs.Actions>
				<Tabs.Actions value="b">
					<button type="button">ActionB</button>
				</Tabs.Actions>
			</Tabs.Bar>
		</Tabs.Root>
	));
}

function actionParts(): NodeListOf<Element> {
	return screen
		.getByTestId("bar")
		.querySelectorAll('[data-part="tab-actions"]');
}

test("Bar holds the list and the active tab's actions once, in one actions part", () => {
	barWithActions("a");
	const bar = screen.getByTestId("bar");
	expect(bar).toHaveAttribute("data-part", "tab-bar");
	expect(bar).toContainElement(screen.getByRole("tablist"));
	expect(actionParts()).toHaveLength(1);
	expect(actionParts()[0]).toContainElement(screen.getByText("ActionA"));
	expect(screen.getAllByText("ActionA")).toHaveLength(1);
});

test("page-wide and tab actions share one actions part, page-wide first", () => {
	render(() => (
		<Tabs.Root defaultValue="a">
			<Tabs.Bar data-testid="bar">
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
				</Tabs.List>
			</Tabs.Bar>
			<Tabs.Content value="a">
				<Tabs.Actions value="a">
					<button type="button">New</button>
				</Tabs.Actions>
			</Tabs.Content>
			<Tabs.Actions>
				<button type="button">View log</button>
			</Tabs.Actions>
		</Tabs.Root>
	));
	expect(actionParts()).toHaveLength(1);
	const names = [...actionParts()[0].querySelectorAll("button")].map(
		(button) => button.textContent
	);
	expect(names).toEqual(["View log", "New"]);
});

test("no actions part while the active tab has no actions", async () => {
	barWithActions("a");
	fireEvent.click(screen.getByText("C"));
	await waitFor(() => {
		expect(actionParts()).toHaveLength(0);
	});
});

test("a page-wide block whose content shows nothing renders no actions part", () => {
	render(() => (
		<Tabs.Root defaultValue="a">
			<Tabs.Bar data-testid="bar">
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
				</Tabs.List>
				<Tabs.Actions>
					<Show when={false}>
						<button type="button">Hidden</button>
					</Show>
				</Tabs.Actions>
			</Tabs.Bar>
			<Tabs.Content value="a">PanelA</Tabs.Content>
		</Tabs.Root>
	));
	expect(actionParts()).toHaveLength(0);
});

test("Actions without a value show on every tab", async () => {
	render(() => (
		<Tabs.Root defaultValue="a">
			<Tabs.Bar>
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
					<Tabs.Trigger value="b">B</Tabs.Trigger>
				</Tabs.List>
				<Tabs.Actions>Always</Tabs.Actions>
			</Tabs.Bar>
		</Tabs.Root>
	));
	expect(screen.getByText("Always")).toBeInTheDocument();
	fireEvent.click(screen.getByText("B"));
	await waitFor(() => {
		expect(screen.getByRole("tab", { name: "B" })).toHaveAttribute(
			"data-selected"
		);
	});
	expect(screen.getByText("Always")).toBeInTheDocument();
});

test("page-wide actions come before the active tab's own", () => {
	render(() => (
		<Tabs.Root defaultValue="a">
			<Tabs.Bar>
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
				</Tabs.List>
			</Tabs.Bar>
			<Tabs.Actions value="a">
				<button type="button">New</button>
			</Tabs.Actions>
			<Tabs.Actions>
				<button type="button">View log</button>
			</Tabs.Actions>
			<Tabs.Content value="a">a</Tabs.Content>
		</Tabs.Root>
	));
	const names = screen
		.getAllByRole("button")
		.map((button) => button.textContent);
	expect(names.indexOf("View log")).toBeLessThan(names.indexOf("New"));
});

test("each group keeps declaration order", () => {
	render(() => (
		<Tabs.Root defaultValue="a">
			<Tabs.Bar>
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
				</Tabs.List>
			</Tabs.Bar>
			<Tabs.Actions>
				<button type="button">P1</button>
			</Tabs.Actions>
			<Tabs.Actions value="a">
				<button type="button">T1</button>
			</Tabs.Actions>
			<Tabs.Actions>
				<button type="button">P2</button>
			</Tabs.Actions>
			<Tabs.Actions value="a">
				<button type="button">T2</button>
			</Tabs.Actions>
			<Tabs.Content value="a">a</Tabs.Content>
		</Tabs.Root>
	));
	const names = screen
		.getAllByRole("button")
		.map((button) => button.textContent);
	expect(names).toEqual(["P1", "P2", "T1", "T2"]);
});

test("Bar scrolls the active trigger into view, and again when it changes", async () => {
	const scrolled: string[] = [];
	Element.prototype.scrollIntoView = function record(this: Element) {
		scrolled.push(this.textContent);
	};
	try {
		barWithActions("a");
		await waitFor(() => {
			expect(scrolled).toEqual(["A"]);
		});
		fireEvent.click(screen.getByText("C"));
		await waitFor(() => {
			expect(scrolled).toEqual(["A", "C"]);
		});
	} finally {
		delete (Element.prototype as { scrollIntoView?: unknown })
			.scrollIntoView;
	}
});

function pointer(
	type: string,
	target: Element,
	x: number,
	pointerType = "touch"
): void {
	target.dispatchEvent(
		new PointerEvent(type, {
			bubbles: true,
			pointerId: 1,
			pointerType,
			isPrimary: true,
			clientX: x,
			clientY: 100,
		})
	);
}

/** A finger moving 120px left (to the next tab) or right (back). */
function swipe(
	target: Element,
	way: "left" | "right",
	pointerType = "touch"
): void {
	pointer("pointerdown", target, 200, pointerType);
	pointer("pointerup", target, way === "left" ? 80 : 320, pointerType);
}

describe("swipe", () => {
	test("a swipe left on a panel moves to the next tab, sliding forward", async () => {
		const kinds = fakeTransition();
		threeTabs("a");
		swipe(screen.getByText("PanelA"), "left");
		await waitFor(() => {
			expect(screen.getByText("PanelB")).toBeVisible();
		});
		expect(kinds).toEqual(["tab-forward"]);
	});

	test("a swipe right moves to the previous tab, sliding back", async () => {
		const kinds = fakeTransition();
		threeTabs("b");
		swipe(screen.getByText("PanelB"), "right");
		await waitFor(() => {
			expect(screen.getByText("PanelA")).toBeVisible();
		});
		expect(kinds).toEqual(["tab-back"]);
	});

	test("does nothing past the first or the last tab", () => {
		const onValueChange = vi.fn();
		render(() => (
			<Tabs.Root defaultValue="a" onValueChange={onValueChange}>
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
					<Tabs.Trigger value="b">B</Tabs.Trigger>
				</Tabs.List>
				<Tabs.Content value="a">PanelA</Tabs.Content>
				<Tabs.Content value="b">PanelB</Tabs.Content>
			</Tabs.Root>
		));
		swipe(screen.getByText("PanelA"), "right");
		expect(onValueChange).not.toHaveBeenCalled();
	});

	test("goes through the change path: urlParam writes, onValueChange fires", async () => {
		const set = vi.fn();
		const onValueChange = vi.fn();
		render(() => (
			<Tabs.Root
				urlParam={{ get: () => "b", set, fallback: "a" }}
				onValueChange={onValueChange}
			>
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
					<Tabs.Trigger value="b">B</Tabs.Trigger>
				</Tabs.List>
				<Tabs.Content value="a">PanelA</Tabs.Content>
				<Tabs.Content value="b">PanelB</Tabs.Content>
			</Tabs.Root>
		));
		swipe(screen.getByText("PanelB"), "right");
		await waitFor(() => {
			expect(set).toHaveBeenCalledWith("a");
		});
		expect(onValueChange).toHaveBeenCalledWith(
			expect.objectContaining({ value: "a" })
		);
	});

	test("skips a disabled tab", async () => {
		render(() => (
			<Tabs.Root defaultValue="a">
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
					<Tabs.Trigger value="b" disabled>
						B
					</Tabs.Trigger>
					<Tabs.Trigger value="c">C</Tabs.Trigger>
				</Tabs.List>
				<Tabs.Content value="a">PanelA</Tabs.Content>
				<Tabs.Content value="b">PanelB</Tabs.Content>
				<Tabs.Content value="c">PanelC</Tabs.Content>
			</Tabs.Root>
		));
		swipe(screen.getByText("PanelA"), "left");
		await waitFor(() => {
			expect(screen.getByText("PanelC")).toBeVisible();
		});
	});

	test("a mouse drag, a swipe on the tab bar or on content with its own drags does nothing", () => {
		const onValueChange = vi.fn();
		render(() => (
			<Tabs.Root defaultValue="a" onValueChange={onValueChange}>
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
					<Tabs.Trigger value="b">B</Tabs.Trigger>
				</Tabs.List>
				<Tabs.Content value="a">
					PanelA
					<div {...{ [OWN_GESTURES_ATTR]: "" }}>Card</div>
				</Tabs.Content>
				<Tabs.Content value="b">PanelB</Tabs.Content>
			</Tabs.Root>
		));
		swipe(screen.getByText("Card"), "left");
		swipe(screen.getByRole("tablist"), "left");
		swipe(screen.getByText("PanelA"), "left", "mouse");
		expect(onValueChange).not.toHaveBeenCalled();
	});

	test("a swipe inside a nested tabs moves the inner tabs only", async () => {
		const outer = vi.fn();
		render(() => (
			<Tabs.Root defaultValue="a" onValueChange={outer}>
				<Tabs.List>
					<Tabs.Trigger value="a">OuterA</Tabs.Trigger>
					<Tabs.Trigger value="b">OuterB</Tabs.Trigger>
				</Tabs.List>
				<Tabs.Content value="a">
					<Tabs.Root defaultValue="x">
						<Tabs.List>
							<Tabs.Trigger value="x">InnerX</Tabs.Trigger>
							<Tabs.Trigger value="y">InnerY</Tabs.Trigger>
						</Tabs.List>
						<Tabs.Content value="x">PanelX</Tabs.Content>
						<Tabs.Content value="y">PanelY</Tabs.Content>
					</Tabs.Root>
				</Tabs.Content>
				<Tabs.Content value="b">PanelB</Tabs.Content>
			</Tabs.Root>
		));
		swipe(screen.getByText("PanelX"), "left");
		await waitFor(() => {
			expect(screen.getByText("PanelY")).toBeVisible();
		});
		expect(outer).not.toHaveBeenCalled();
	});
});

describe("stylesheet", () => {
	const scss = readFileSync(
		`${import.meta.dirname}/Tabs.module.scss`,
		"utf8"
	);

	test("the bar never shrinks inside a bounded flex column", () => {
		// A phone bar clips overflow, which drops its automatic minimum height
		// to 0; in a bounded flex column that collapsed it to 0px.
		expect(scss).toMatch(/\.bar\s*\{[^}]*flex-shrink: 0;/);
	});

	test("a panel leaves room at its end for the floating toolbar", () => {
		// The pill floats over the page; a panel the page scrolls through
		// ends far enough below its last row for that row to clear it.
		expect(scss).toMatch(
			/\.content\s*\{[^}]*padding-block: var\(--jf-spacing-far\) var\(--jf-floating-stack-block-size\);/
		);
	});

	test("a panel leaves sideways pans to the swipe, keeping scroll and zoom", () => {
		// Left to the browser, a sideways pan ends in pointercancel before it
		// is long enough to be a swipe.
		expect(scss).toMatch(
			/\.content\s*\{[^}]*touch-action: pan-y pinch-zoom;/
		);
	});
});

function Draft() {
	const [text, setText] = createSignal("");
	return (
		<input
			aria-label="Draft"
			value={text()}
			onInput={(event) => {
				setText(event.currentTarget.value);
			}}
		/>
	);
}

function draftTabs(draftAt: "tab" | "page") {
	return (
		<Tabs.Root defaultValue="a">
			<Tabs.Bar>
				<Tabs.List>
					<Tabs.Trigger value="a">A</Tabs.Trigger>
					<Tabs.Trigger value="b">B</Tabs.Trigger>
				</Tabs.List>
				<Show
					when={draftAt === "tab"}
					fallback={
						<Tabs.Actions>
							<Draft />
						</Tabs.Actions>
					}
				>
					<Tabs.Actions value="a">
						<Draft />
					</Tabs.Actions>
				</Show>
			</Tabs.Bar>
			<Tabs.Content value="a">PanelA</Tabs.Content>
			<Tabs.Content value="b">PanelB</Tabs.Content>
		</Tabs.Root>
	);
}

test("a tab's action keeps its local state across A to B and back", async () => {
	render(() => draftTabs("tab"));
	fireEvent.input(screen.getByLabelText("Draft"), {
		target: { value: "typed" },
	});
	fireEvent.click(screen.getByText("B"));
	await waitFor(() => {
		expect(screen.queryByLabelText("Draft")).not.toBeInTheDocument();
	});
	fireEvent.click(screen.getByText("A"));
	await waitFor(() => {
		expect(screen.getByLabelText("Draft")).toBeInTheDocument();
	});
	expect(screen.getByLabelText("Draft")).toHaveValue("typed");
});

test("a page-wide action keeps its local state while the tabs switch", async () => {
	render(() => draftTabs("page"));
	fireEvent.input(screen.getByLabelText("Draft"), {
		target: { value: "typed" },
	});
	fireEvent.click(screen.getByText("B"));
	await waitFor(() => {
		expect(screen.getByRole("tab", { name: "B" })).toHaveAttribute(
			"data-selected"
		);
	});
	fireEvent.click(screen.getByText("A"));
	await waitFor(() => {
		expect(screen.getByRole("tab", { name: "A" })).toHaveAttribute(
			"data-selected"
		);
	});
	expect(screen.getByLabelText("Draft")).toHaveValue("typed");
});
