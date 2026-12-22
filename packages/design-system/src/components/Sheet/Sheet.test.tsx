import { readFileSync } from "node:fs";

import {
	cleanup,
	render,
	screen,
	fireEvent,
	waitFor,
	within,
} from "@solidjs/testing-library";
import {
	type JSX,
	Show,
	createEffect,
	createRoot,
	createSignal,
} from "solid-js";
import {
	afterEach,
	describe,
	expect,
	it,
	onTestFinished,
	test,
	vi,
} from "vitest";

import {
	fakeViewTransitions,
	installViewTransitions,
	mockLayoutBoxes,
	namedIds,
	restoreViewTransitions,
	transitionSettled,
} from "../../test/viewTransitionFakes.ts";
import { trackActivation } from "../../utils/activation.ts";
import { DIRTY_DRAFT_ATTRIBUTE } from "../../utils/commitDraft.ts";
import { defineFields } from "../../utils/fields.ts";
import {
	MORPH_HIDDEN,
	MORPH_SCRIM,
	MORPH_TITLE,
} from "../../utils/morphNames.ts";
import { SHEET_SKELETON } from "../../utils/morphPairing.ts";
import {
	OVERLAYS_ABOVE_VAR,
	OVERLAY_COVERED,
	useOverlayCovered,
} from "../../utils/overlayLayer.tsx";
import {
	type SaveTracker,
	createSaveTracker,
	useSaveTracker,
} from "../../utils/saveTracker.ts";
import { canAnimate, stackedName } from "../../utils/viewTransition.ts";
import { setDeferredImmediate } from "../Deferred/Deferred.tsx";
import { Dialog } from "../Dialog/Dialog.tsx";
import { NumberInput } from "../NumberInput/NumberInput.tsx";
import { PropertyRow } from "../PropertyRow/PropertyRow.tsx";

import {
	type AskToDiscard,
	SHEET_BANNER,
	SHEET_SKELETON_ROW,
	Sheet,
} from "./Sheet.tsx";

function stubViewTransition(onSnapshot?: () => void): void {
	mockLayoutBoxes();
	fakeViewTransitions({ sync: true, onSnapshot });
}

/** The tags of the marked titles that hold a transition name. */
function namedTitleTags(): string[] {
	return [...document.querySelectorAll<HTMLElement>("[data-morph-title]")]
		.filter((element) =>
			element.style.getPropertyValue("view-transition-name")
		)
		.map((element) => element.tagName);
}

/** Records which entity elements hold a name at each new snapshot. */
function recordEntityNames(): string[] {
	const names: string[] = [];
	stubViewTransition(() => names.push(...namedIds("[data-morph-of]")));
	return names;
}

/** jsdom loads no stylesheet: a morph source paints its background inline. */
function fill(element: HTMLElement): void {
	element.style.setProperty("background-color", "rgb(0, 0, 0)");
}

async function openFromButton(morph: false | undefined): Promise<{
	opener: HTMLElement | null;
}> {
	const uninstall = trackActivation();
	onTestFinished(uninstall);
	stubViewTransition();
	const [open, setOpen] = createSignal(false);
	render(() => (
		<>
			{/* Filled: a container, which the sheet takes the place of. */}
			<button id="opener" ref={fill}>
				Open
			</button>
			<Sheet.Root open={open()} onOpenChange={setOpen} morphId={morph}>
				<Sheet.Header>
					<Sheet.Title>Task</Sheet.Title>
				</Sheet.Header>
				<Sheet.Body>body</Sheet.Body>
			</Sheet.Root>
		</>
	));
	// Let the shut-at-mount gate settle so the open below is a real change.
	await new Promise((resolve) => setTimeout(resolve, 5));
	const opener = document.getElementById("opener");
	opener?.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
	setOpen(true);
	return { opener };
}

// Only what this compound adds is worth asserting — Ark's dialog machine (open
// state, focus trap, Escape) is Ark's own coverage. Here: the parts render where
// they should, and the Close part is wired to Ark's close trigger.
/** A caller that asks for the sheet in its own mount effect: `open` is
 *  false while Sheet.Root renders, true before the first flush ends. */
function OpensOnMount(): JSX.Element {
	const [open, setOpen] = createSignal(false);
	createEffect(() => {
		setOpen(true);
	});
	return (
		<Sheet.Root open={open()} onOpenChange={setOpen}>
			<Sheet.Header>
				<Sheet.Title>Task</Sheet.Title>
			</Sheet.Header>
		</Sheet.Root>
	);
}

// Every describe and the tests between them install fakes: a fake left
// installed turns the next tests' closes into real morphs.
afterEach(() => {
	restoreViewTransitions();
});

describe("Sheet", () => {
	it("renders title, body and footer parts when open", () => {
		render(() => (
			<Sheet.Root open={true} onOpenChange={() => {}}>
				<Sheet.Header>
					<Sheet.Title>Details</Sheet.Title>
					<Sheet.HeaderActions>
						<Sheet.Close />
					</Sheet.HeaderActions>
				</Sheet.Header>
				<Sheet.Body>
					<p>Body content</p>
				</Sheet.Body>
				<Sheet.Footer>
					<span>FOOT</span>
				</Sheet.Footer>
			</Sheet.Root>
		));
		expect(screen.getByText("Details")).toBeInTheDocument();
		expect(screen.getByText("Body content")).toBeInTheDocument();
		expect(screen.getByText("FOOT")).toBeInTheDocument();
	});

	it("Sheet.Close activates Ark's close trigger", async () => {
		const onOpenChange = vi.fn();
		render(() => (
			<Sheet.Root open={true} onOpenChange={onOpenChange}>
				<Sheet.Header>
					<Sheet.Title>Details</Sheet.Title>
					<Sheet.HeaderActions>
						<Sheet.Close />
					</Sheet.HeaderActions>
				</Sheet.Header>
				<Sheet.Body>
					<p>Body</p>
				</Sheet.Body>
			</Sheet.Root>
		));
		fireEvent.click(screen.getByRole("button", { name: /close/i }));
		await waitFor(() => {
			expect(onOpenChange).toHaveBeenCalledWith(false);
		});
	});

	test("Body with loading shows the skeleton, not children", () => {
		render(() => (
			<Sheet.Root open onOpenChange={() => {}}>
				<Sheet.Header>
					<Sheet.Title>T</Sheet.Title>
				</Sheet.Header>
				<Sheet.Body loading>
					<p>fields</p>
				</Sheet.Body>
			</Sheet.Root>
		));
		expect(screen.queryByText("fields")).toBeNull();
		expect(
			document.querySelectorAll(`[${SHEET_SKELETON_ROW}]`)
		).toHaveLength(6);
		expect(
			document.querySelector(`[${SHEET_SKELETON}]`)
		).toBeInTheDocument();
	});

	test("a Sheet.Skeleton shows its placeholder shape while loading, not the generic bars or children", () => {
		render(() => (
			<Sheet.Root open onOpenChange={() => {}}>
				<Sheet.Header>
					<Sheet.Title>T</Sheet.Title>
				</Sheet.Header>
				<Sheet.Skeleton>
					<p>placeholder shape</p>
				</Sheet.Skeleton>
				<Sheet.Body loading>
					<p>real fields</p>
				</Sheet.Body>
			</Sheet.Root>
		));
		expect(screen.queryByText("real fields")).toBeNull();
		// jsdom has no layout, so the measured Skeleton falls back to
		// rendering its (hidden-in-a-browser) children as-is — assert the
		// container plus the placeholder content, per Skeleton's own test.
		expect(
			document.querySelector("[data-shimmer-container]")
		).toBeInTheDocument();
		expect(screen.getByText("placeholder shape")).toBeInTheDocument();
		expect(
			document.querySelector(`[${SHEET_SKELETON}]`)
		).toBeInTheDocument();
		expect(
			document.querySelectorAll(`[${SHEET_SKELETON_ROW}]`)
		).toHaveLength(0);
	});

	test("a Sheet.Skeleton goes once the body has loaded", () => {
		const [loading, setLoading] = createSignal(true);
		render(() => (
			<Sheet.Root open onOpenChange={() => {}}>
				<Sheet.Skeleton>
					<p>placeholder shape</p>
				</Sheet.Skeleton>
				<Sheet.Body loading={loading()}>
					<p>real fields</p>
				</Sheet.Body>
			</Sheet.Root>
		));
		expect(screen.getByText("placeholder shape")).toBeInTheDocument();
		setLoading(false);
		expect(screen.queryByText("placeholder shape")).toBeNull();
		expect(
			document.querySelector(`[${SHEET_SKELETON}]`)
		).not.toBeInTheDocument();
		expect(screen.getByText("real fields")).toBeInTheDocument();
	});

	test("a Sheet.Skeleton's placeholder is built once", () => {
		const built = vi.fn();
		function Placeholder(): JSX.Element {
			built();
			return <p>placeholder shape</p>;
		}
		render(() => (
			<Sheet.Root open onOpenChange={() => {}}>
				<Sheet.Skeleton>
					<Placeholder />
				</Sheet.Skeleton>
				<Sheet.Body loading>
					<p>real fields</p>
				</Sheet.Body>
			</Sheet.Root>
		));
		expect(screen.getByText("placeholder shape")).toBeInTheDocument();
		expect(built).toHaveBeenCalledTimes(1);
	});

	test("a Sheet.Skeleton placed after the body still replaces the generic bars", () => {
		render(() => (
			<Sheet.Root open onOpenChange={() => {}}>
				<Sheet.Body loading>
					<p>real fields</p>
				</Sheet.Body>
				<Sheet.Skeleton>
					<p>placeholder shape</p>
				</Sheet.Skeleton>
			</Sheet.Root>
		));
		expect(screen.getByText("placeholder shape")).toBeInTheDocument();
		expect(
			document.querySelectorAll(`[${SHEET_SKELETON_ROW}]`)
		).toHaveLength(0);
	});

	test("a second Sheet.Skeleton is refused", () => {
		// A throw leaves the root half-built and never returned by `render`, so
		// nothing unmounts it: dispose it here, or its open sheet stays in the
		// overlay stack for the rest of the worker.
		let dispose: (() => void) | undefined;
		expect(() =>
			createRoot((disposeRoot) => {
				dispose = disposeRoot;
				return (
					<Sheet.Root open onOpenChange={() => {}}>
						<Sheet.Skeleton>
							<p>one</p>
						</Sheet.Skeleton>
						<Sheet.Skeleton>
							<p>two</p>
						</Sheet.Skeleton>
						<Sheet.Body loading>
							<p>real fields</p>
						</Sheet.Body>
					</Sheet.Root>
				);
			})
		).toThrow("one Sheet.Skeleton");
		dispose?.();
	});

	test("classOverride restyles the backdrop, positioner and content", () => {
		render(() => (
			<Sheet.Root
				open
				onOpenChange={() => {}}
				classOverride={{
					backdropClass: "my-backdrop",
					positionerClass: "my-positioner",
					contentClass: "my-content",
				}}
			>
				<Sheet.Body>body</Sheet.Body>
			</Sheet.Root>
		));
		for (const [part, name] of [
			["backdrop", "my-backdrop"],
			["positioner", "my-positioner"],
			["content", "my-content"],
		]) {
			expect(
				document.querySelector(
					`[data-scope="dialog"][data-part="${part}"]`
				)
			).toHaveClass(name);
		}
	});

	test("Title with loading shows a shimmer, not the text", () => {
		render(() => (
			<Sheet.Root open onOpenChange={() => {}}>
				<Sheet.Header>
					<Sheet.Title loading>Name</Sheet.Title>
				</Sheet.Header>
				<Sheet.Body>
					<p>fields</p>
				</Sheet.Body>
			</Sheet.Root>
		));
		expect(screen.queryByText("Name")).toBeNull();
	});

	test("a loading Title is no morph title (nothing flies into a shimmer); a loaded one is", () => {
		const [isLoading, setLoading] = createSignal(true);
		render(() => (
			<Sheet.Root open onOpenChange={() => {}}>
				<Sheet.Header>
					<Sheet.Title loading={isLoading()}>Name</Sheet.Title>
				</Sheet.Header>
				<Sheet.Body>
					<p>fields</p>
				</Sheet.Body>
			</Sheet.Root>
		));
		expect(document.querySelector(`[${MORPH_TITLE}]`)).toBeNull();
		setLoading(false);
		expect(document.querySelector(`[${MORPH_TITLE}]`)).toHaveTextContent(
			"Name"
		);
	});

	test("Title loading still gives the dialog an accessible name", () => {
		render(() => (
			<Sheet.Root open onOpenChange={() => {}}>
				<Sheet.Header>
					<Sheet.Title loading>Name</Sheet.Title>
				</Sheet.Header>
				<Sheet.Body>
					<p>fields</p>
				</Sheet.Body>
			</Sheet.Root>
		));
		expect(
			screen.getByRole("dialog", { name: "Loading" })
		).toBeInTheDocument();
	});

	test("Body paints the skeleton first, then the children", async () => {
		setDeferredImmediate(false);
		vi.useFakeTimers();
		try {
			render(() => (
				<Sheet.Root open onOpenChange={() => {}}>
					<Sheet.Header>
						<Sheet.Title>T</Sheet.Title>
					</Sheet.Header>
					<Sheet.Body>
						<p>fields</p>
					</Sheet.Body>
				</Sheet.Root>
			));
			expect(screen.queryByText("fields")).toBeNull();
			await vi.runAllTimersAsync();
			expect(screen.getByText("fields")).toBeInTheDocument();
		} finally {
			vi.useRealTimers();
			setDeferredImmediate(true);
		}
	});

	test("initialFocusEl inside a deferred body receives focus once it mounts", async () => {
		setDeferredImmediate(false);
		vi.useFakeTimers();
		let input: HTMLInputElement | undefined;
		try {
			render(() => (
				<Sheet.Root
					open
					onOpenChange={() => {}}
					initialFocusEl={() => input ?? null}
				>
					<Sheet.Header>
						<Sheet.Title>T</Sheet.Title>
					</Sheet.Header>
					<Sheet.Body>
						<input
							ref={(element) => (input = element)}
							aria-label="title"
						/>
					</Sheet.Body>
				</Sheet.Root>
			));
			await vi.runAllTimersAsync();
			expect(document.activeElement).toBe(input);
		} finally {
			vi.useRealTimers();
			setDeferredImmediate(true);
		}
	});

	test("onExitComplete fires once for each close, after the close has played out", async () => {
		const onExitComplete = vi.fn();
		const [open, setOpen] = createSignal(true);
		render(() => (
			<Sheet.Root
				open={open()}
				onOpenChange={setOpen}
				morphId={false}
				onExitComplete={onExitComplete}
			>
				<Sheet.Header>
					<Sheet.Title>Task</Sheet.Title>
				</Sheet.Header>
				<Sheet.Body>body</Sheet.Body>
			</Sheet.Root>
		));
		expect(onExitComplete).not.toHaveBeenCalled();
		setOpen(false);
		await vi.waitFor(() => {
			expect(onExitComplete).toHaveBeenCalledTimes(1);
		});
		setOpen(true);
		setOpen(false);
		await vi.waitFor(() => {
			expect(onExitComplete).toHaveBeenCalledTimes(2);
		});
	});

	describe("morph", () => {
		test("closes into the on-screen element for its entity when the source is gone", async () => {
			const names = recordEntityNames();
			const [open, setOpen] = createSignal(true);
			render(() => (
				<>
					<div id="row" data-morph-of="t1" />
					<Sheet.Root
						open={open()}
						onOpenChange={setOpen}
						morphId={"t1"}
					>
						<Sheet.Header>
							<Sheet.Title>Task</Sheet.Title>
						</Sheet.Header>
						<Sheet.Body>body</Sheet.Body>
					</Sheet.Root>
				</>
			));
			setOpen(false);
			await vi.waitFor(() => {
				expect(names).toEqual(["row"]);
			});
		});

		test("stepping to another entity releases the source; close goes to the new one", async () => {
			const names = recordEntityNames();
			const uninstall = trackActivation();
			onTestFinished(uninstall);
			const [open, setOpen] = createSignal(false);
			const [entity, setEntity] = createSignal("a");
			render(() => (
				<>
					<div id="row-a" role="row" data-morph-of="a" />
					<div id="row-b" role="row" data-morph-of="b" />
					<Sheet.Root
						open={open()}
						onOpenChange={setOpen}
						morphId={entity()}
					>
						<Sheet.Header>
							<Sheet.Title>Task</Sheet.Title>
						</Sheet.Header>
						<Sheet.Body>body</Sheet.Body>
					</Sheet.Root>
				</>
			));
			await new Promise((resolve) => setTimeout(resolve, 5));
			const rowA = document.getElementById("row-a");
			rowA?.dispatchEvent(
				new PointerEvent("pointerdown", { bubbles: true })
			);
			setOpen(true);
			await transitionSettled();
			expect(rowA).toHaveAttribute(MORPH_HIDDEN);
			setEntity("b");
			expect(rowA).not.toHaveAttribute(MORPH_HIDDEN);
			names.length = 0;
			setOpen(false);
			await vi.waitFor(() => {
				expect(names).toEqual(["row-b"]);
			});
			expect(rowA).not.toHaveAttribute(MORPH_HIDDEN);
		});

		test("opening and naming the entity in one flush still hides the source", async () => {
			stubViewTransition();
			const uninstall = trackActivation();
			onTestFinished(uninstall);
			const [selected, setSelected] = createSignal<string>();
			render(() => (
				<>
					<div id="row-b" role="row" data-morph-of="b" />
					<Sheet.Root
						open={selected() !== undefined}
						onOpenChange={() => {
							setSelected(undefined);
						}}
						morphId={selected()}
					>
						<Sheet.Header>
							<Sheet.Title>Task</Sheet.Title>
						</Sheet.Header>
						<Sheet.Body>body</Sheet.Body>
					</Sheet.Root>
				</>
			));
			await new Promise((resolve) => setTimeout(resolve, 5));
			const row = document.getElementById("row-b");
			row?.dispatchEvent(
				new PointerEvent("pointerdown", { bubbles: true })
			);
			setSelected("b");
			await transitionSettled();
			expect(row).toHaveAttribute(MORPH_HIDDEN);
		});

		test("a sheet that names its entity once it has loaded keeps its source hidden; a later step releases it", async () => {
			stubViewTransition();
			const uninstall = trackActivation();
			onTestFinished(uninstall);
			const [open, setOpen] = createSignal(false);
			const [entity, setEntity] = createSignal<string>();
			render(() => (
				<>
					<div id="row-b" role="row" data-morph-of="b" />
					<Sheet.Root
						open={open()}
						onOpenChange={setOpen}
						morphId={entity()}
					>
						<Sheet.Header>
							<Sheet.Title>Task</Sheet.Title>
						</Sheet.Header>
						<Sheet.Body>body</Sheet.Body>
					</Sheet.Root>
				</>
			));
			await new Promise((resolve) => setTimeout(resolve, 5));
			const row = document.getElementById("row-b");
			row?.dispatchEvent(
				new PointerEvent("pointerdown", { bubbles: true })
			);
			setOpen(true);
			await transitionSettled();
			expect(row).toHaveAttribute(MORPH_HIDDEN);
			setEntity("b");
			expect(row).toHaveAttribute(MORPH_HIDDEN);
			setEntity("c");
			expect(row).not.toHaveAttribute(MORPH_HIDDEN);
		});

		test("a sheet opened from a plain button, then named, releases its source", async () => {
			stubViewTransition();
			const uninstall = trackActivation();
			onTestFinished(uninstall);
			const [open, setOpen] = createSignal(false);
			const [entity, setEntity] = createSignal<string>();
			render(() => (
				<>
					<div id="row-x" role="row" data-morph-of="x" />
					{/* Filled: a container, which the sheet takes the place of. */}
					<button id="new" ref={fill}>
						New
					</button>
					<Sheet.Root
						open={open()}
						onOpenChange={setOpen}
						morphId={entity()}
					>
						<Sheet.Header>
							<Sheet.Title>Task</Sheet.Title>
						</Sheet.Header>
						<Sheet.Body>body</Sheet.Body>
					</Sheet.Root>
				</>
			));
			await new Promise((resolve) => setTimeout(resolve, 5));
			const button = document.getElementById("new");
			button?.dispatchEvent(
				new PointerEvent("pointerdown", { bubbles: true })
			);
			setOpen(true);
			await transitionSettled();
			expect(button).toHaveAttribute(MORPH_HIDDEN);
			setEntity("x");
			expect(button).not.toHaveAttribute(MORPH_HIDDEN);
		});

		test("a cold open from one row, then named for another, releases its source", async () => {
			stubViewTransition();
			const uninstall = trackActivation();
			onTestFinished(uninstall);
			const [open, setOpen] = createSignal(false);
			const [entity, setEntity] = createSignal<string>();
			render(() => (
				<>
					<div id="row-a" role="row" data-morph-of="a" />
					<div id="row-b" role="row" data-morph-of="b" />
					<Sheet.Root
						open={open()}
						onOpenChange={setOpen}
						morphId={entity()}
					>
						<Sheet.Header>
							<Sheet.Title>Task</Sheet.Title>
						</Sheet.Header>
						<Sheet.Body>body</Sheet.Body>
					</Sheet.Root>
				</>
			));
			await new Promise((resolve) => setTimeout(resolve, 5));
			const rowA = document.getElementById("row-a");
			rowA?.dispatchEvent(
				new PointerEvent("pointerdown", { bubbles: true })
			);
			setOpen(true);
			await transitionSettled();
			expect(rowA).toHaveAttribute(MORPH_HIDDEN);
			setEntity("b");
			expect(rowA).not.toHaveAttribute(MORPH_HIDDEN);
		});

		test("closing flies the sheet's title into the row's title", async () => {
			mockLayoutBoxes();
			const seen = { old: [] as string[][], new: [] as string[][] };
			fakeViewTransitions({
				sync: true,
				onStart: () => seen.old.push(namedTitleTags()),
				onSnapshot: () => seen.new.push(namedTitleTags()),
			});
			const [open, setOpen] = createSignal(true);
			render(() => (
				<>
					<div id="row" data-morph-of="t1">
						<span data-morph-title="">Task</span>
					</div>
					<Sheet.Root
						open={open()}
						onOpenChange={setOpen}
						morphId={"t1"}
					>
						<Sheet.Header>
							<Sheet.Title>Task</Sheet.Title>
						</Sheet.Header>
						<Sheet.Body>body</Sheet.Body>
					</Sheet.Root>
				</>
			));
			setOpen(false);
			await transitionSettled();
			expect(seen.old).toEqual([["H2"]]);
			expect(seen.new).toEqual([["SPAN"]]);
		});

		test("a first open over the skeleton names nothing inside it, and the surface still morphs; real fields pair", async () => {
			const fields = defineFields({ status: { label: "Status" } });
			mockLayoutBoxes();
			const seen: { names: string[]; kinds: string }[] = [];
			function record(): void {
				seen.push({
					names: [...document.querySelectorAll<HTMLElement>("*")]
						.filter((element) =>
							element.style.getPropertyValue(
								"view-transition-name"
							)
						)
						.map((element) => {
							const inSkeleton = element.closest(
								`[${SHEET_SKELETON}]`
							);
							const name = element.style.getPropertyValue(
								"view-transition-name"
							);
							return `${inSkeleton ? "skeleton:" : ""}${name}`;
						}),
					kinds: document.documentElement.dataset.vt ?? "",
				});
			}
			fakeViewTransitions({ sync: true, onSnapshot: record });
			const uninstall = trackActivation();
			onTestFinished(uninstall);
			const [open, setOpen] = createSignal(false);
			function Fields(): JSX.Element {
				return (
					<PropertyRow field={fields.status}>
						<span>Done</span>
					</PropertyRow>
				);
			}
			setDeferredImmediate(false);
			onTestFinished(() => {
				setDeferredImmediate(true);
			});
			render(() => (
				<>
					<div id="row" role="row" data-morph-of="t1">
						<span data-morph-title="title">Task</span>
						<span data-morph-key="status">Done</span>
					</div>
					<Sheet.Root
						open={open()}
						onOpenChange={setOpen}
						morphId={"t1"}
					>
						<Sheet.Header>
							<Sheet.Title>Task</Sheet.Title>
						</Sheet.Header>
						<Sheet.Skeleton>
							<Fields />
						</Sheet.Skeleton>
						<Sheet.Body>
							<Fields />
						</Sheet.Body>
					</Sheet.Root>
				</>
			));
			await new Promise((resolve) => setTimeout(resolve, 5));
			document
				.getElementById("row")
				?.dispatchEvent(
					new PointerEvent("pointerdown", { bubbles: true })
				);
			setOpen(true);
			await transitionSettled();
			expect(
				seen[0].names.some((name) => name.startsWith("skeleton:"))
			).toBe(false);
			expect(
				seen[0].names.some((name) => name.startsWith("jf-morph-part-"))
			).toBe(false);
			expect(seen[0].kinds.split(" ")).toContain("morph-grow");
			// Once the real fields are in, a reopen pairs them.
			await new Promise((resolve) => setTimeout(resolve, 20));
			setOpen(false);
			await transitionSettled();
			document
				.getElementById("row")
				?.dispatchEvent(
					new PointerEvent("pointerdown", { bubbles: true })
				);
			setOpen(true);
			await transitionSettled();
			expect(
				seen
					.at(-1)
					?.names.some((name) => name.startsWith("jf-morph-part-"))
			).toBe(true);
		});

		test("with nothing activated, opens out of morphFrom", async () => {
			mockLayoutBoxes();
			const oldNames: string[] = [];
			fakeViewTransitions({
				onStart: () => oldNames.push(...namedIds("#bell")),
			});
			const [open, setOpen] = createSignal(false);
			render(() => (
				<>
					<button id="bell" ref={fill}>
						Bell
					</button>
					<Sheet.Root
						open={open()}
						onOpenChange={setOpen}
						morphFrom={() => document.getElementById("bell")}
					>
						<Sheet.Header>
							<Sheet.Title>Notifications</Sheet.Title>
						</Sheet.Header>
						<Sheet.Body>body</Sheet.Body>
					</Sheet.Root>
				</>
			));
			await new Promise((resolve) => setTimeout(resolve, 5));
			setOpen(true);
			await transitionSettled();
			expect(oldNames).toEqual(["bell"]);
		});

		test("opening hides its source while it morphs out of it", async () => {
			const { opener } = await openFromButton(undefined);
			await vi.waitFor(() => {
				expect(opener).toHaveAttribute(MORPH_HIDDEN);
			});
		});

		test("morphId={false} opens without hiding its source", async () => {
			const { opener } = await openFromButton(false);
			await screen.findByRole("dialog");
			await new Promise((resolve) => setTimeout(resolve, 20));
			expect(opener).not.toHaveAttribute(MORPH_HIDDEN);
		});

		test("the first open morphs into the sheet: its box exists before it opens", async () => {
			mockLayoutBoxes();
			const morphHolders: string[] = [];
			// Async, like a browser: the update runs a task after the call.
			fakeViewTransitions({
				onSnapshot: () => {
					for (const element of document.querySelectorAll<HTMLElement>(
						"*"
					)) {
						if (
							element.style.getPropertyValue(
								"view-transition-name"
							) === "jf-morph"
						) {
							morphHolders.push(
								element.getAttribute("role") ?? element.id
							);
						}
					}
				},
			});
			const uninstall = trackActivation();
			onTestFinished(uninstall);
			const [open, setOpen] = createSignal(false);
			render(() => (
				<>
					<div id="row" role="row" data-morph-of="t1">
						Task
					</div>
					<Sheet.Root
						open={open()}
						onOpenChange={setOpen}
						morphId={"t1"}
					>
						<Sheet.Header>
							<Sheet.Title>Task</Sheet.Title>
						</Sheet.Header>
						<Sheet.Body>body</Sheet.Body>
					</Sheet.Root>
				</>
			));
			await new Promise((resolve) => setTimeout(resolve, 5));
			document
				.getElementById("row")
				?.dispatchEvent(
					new PointerEvent("pointerdown", { bubbles: true })
				);
			setOpen(true);
			await transitionSettled();
			expect(morphHolders).toEqual(["dialog"]);
		});

		test("a never-opened sheet has its shell but builds none of its parts", async () => {
			const built = vi.fn();
			function Probe(): JSX.Element {
				built();
				return <span>probe</span>;
			}
			const [open, setOpen] = createSignal(false);
			render(() => (
				<Sheet.Root open={open()} onOpenChange={setOpen}>
					<Sheet.Header>
						<Sheet.Title>Task</Sheet.Title>
					</Sheet.Header>
					<Probe />
				</Sheet.Root>
			));
			await new Promise((resolve) => setTimeout(resolve, 5));
			const shell = document.querySelector("[data-shortcut-surface]");
			expect(shell).not.toBeNull();
			expect(shell).toHaveAttribute("data-state", "closed");
			expect(shell?.childElementCount).toBe(0);
			expect(built).not.toHaveBeenCalled();
			expect(screen.queryByRole("dialog")).toBeNull();
			setOpen(true);
			await screen.findByRole("dialog");
			expect(built).toHaveBeenCalledTimes(1);
			setOpen(false);
			await waitFor(() => {
				expect(shell).toHaveAttribute("data-state", "closed");
			});
			// Kept once built: a reopen does not rebuild it.
			expect(built).toHaveBeenCalledTimes(1);
		});

		test("prebuild builds the parts while closed, hidden, and the open reuses them", async () => {
			const built = vi.fn();
			function Probe(): JSX.Element {
				built();
				return <button aria-keyshortcuts="E">probe</button>;
			}
			const [open, setOpen] = createSignal(false);
			const [prebuild, setPrebuild] = createSignal(false);
			render(() => (
				<Sheet.Root
					open={open()}
					onOpenChange={setOpen}
					prebuild={prebuild()}
				>
					<Sheet.Header>
						<Sheet.Title>Task</Sheet.Title>
					</Sheet.Header>
					<Sheet.Body>
						<Probe />
					</Sheet.Body>
				</Sheet.Root>
			));
			expect(built).not.toHaveBeenCalled();
			setPrebuild(true);
			await waitFor(() => {
				expect(built).toHaveBeenCalledTimes(1);
			});
			const shell = document.querySelector("[data-shortcut-surface]");
			// Mounted but not shown: really hidden, so its shortcut buttons
			// match no key press.
			expect(shell).toHaveAttribute("data-state", "closed");
			expect(shell).toHaveAttribute("hidden");
			setOpen(true);
			await screen.findByRole("dialog");
			expect(built).toHaveBeenCalledTimes(1);
		});

		test("a sheet asked open in its caller's mount effect opens", async () => {
			render(() => <OpensOnMount />);
			await waitFor(() => {
				expect(screen.getByRole("dialog")).toHaveAttribute(
					"data-state",
					"open"
				);
			});
		});
	});
});

test("its scrim is marked to fade with the morph", () => {
	render(() => (
		<Sheet.Root open onOpenChange={() => {}}>
			<Sheet.Header>
				<Sheet.Title>Task</Sheet.Title>
			</Sheet.Header>
		</Sheet.Root>
	));
	expect(
		document.querySelector('[data-scope="dialog"][data-part="backdrop"]')
	).toHaveAttribute(MORPH_SCRIM);
});

test("its scrim runs no fade of its own while a morph fades it", () => {
	const styles = readFileSync(
		`${import.meta.dirname}/Sheet.module.scss`,
		"utf8"
	);
	const start = styles.indexOf(".backdrop {");
	const backdrop = styles.slice(start, styles.indexOf("\n}\n", start));
	expect(backdrop).toMatch(
		/:root\[data-vt~="morph"\] & \{\s*transition: none;\s*\}/
	);
});

test("on a phone it fills the screen: no margin around it, no card edges", () => {
	const styles = readFileSync(
		`${import.meta.dirname}/Sheet.module.scss`,
		"utf8"
	);
	/** The `bp.phone` block inside the top-level rule `selector`. */
	function phoneBlock(selector: string): string {
		const start = styles.indexOf(`\n${selector} {`);
		const rule = styles.slice(start, styles.indexOf("\n}\n", start));
		const phone = rule.indexOf("@include bp.phone {");
		return phone === -1
			? ""
			: rule.slice(phone, rule.indexOf("\t}", phone));
	}
	expect(phoneBlock(".positioner")).toContain("padding: 0;");
	const content = phoneBlock(".content");
	for (const declaration of [
		"inline-size: 100%;",
		"block-size: 100%;",
		"border: none;",
		"border-radius: 0;",
		"box-shadow: none;",
	]) {
		expect(content).toContain(declaration);
	}
});

/** The sheet's content panel (a dialog's has no shortcut surface). */
function sheetContent(): HTMLElement {
	const content = document.querySelector<HTMLElement>(
		'[data-part="content"][data-shortcut-surface]'
	);
	if (!content) throw new Error("no sheet content");
	return content;
}

test("an overlay opened over a sheet steps it back inside the update, and its close brings it forward there too", async () => {
	type Seen = { above: string; isCovered: boolean; name: string };
	const seen: Seen[] = [];
	stubViewTransition(() => {
		const content = sheetContent();
		seen.push({
			above: content.style.getPropertyValue(OVERLAYS_ABOVE_VAR),
			isCovered: content.hasAttribute(OVERLAY_COVERED),
			name: content.style.getPropertyValue("view-transition-name"),
		});
	});
	const [isDialogOpen, setDialogOpen] = createSignal(false);
	render(() => (
		<>
			<Sheet.Root open onOpenChange={() => {}}>
				<Sheet.Header>
					<Sheet.Title>Task</Sheet.Title>
				</Sheet.Header>
			</Sheet.Root>
			<Dialog.Root open={isDialogOpen()} onOpenChange={setDialogOpen}>
				<Dialog.Content>
					<Dialog.Header>
						<Dialog.Title>Confirm</Dialog.Title>
					</Dialog.Header>
				</Dialog.Content>
			</Dialog.Root>
		</>
	));
	await new Promise((resolve) => setTimeout(resolve, 5));
	expect(sheetContent().style.getPropertyValue(OVERLAYS_ABOVE_VAR)).toBe("0");
	setDialogOpen(true);
	await transitionSettled();
	setDialogOpen(false);
	await transitionSettled();
	expect(seen).toEqual([
		{ above: "1", isCovered: true, name: stackedName(0) },
		{ above: "0", isCovered: false, name: stackedName(0) },
	]);
});

/** An open sheet guarded by `confirmClose`; its `onOpenChange` spy. */
function renderGuarded(isDirty: boolean) {
	const onOpenChange = vi.fn();
	render(() => (
		<Sheet.Root
			open
			onOpenChange={onOpenChange}
			confirmClose={() => isDirty}
			discardLabel="new item"
		>
			<Sheet.Header>
				<Sheet.Title>New item</Sheet.Title>
				<Sheet.HeaderActions>
					<Sheet.Close />
				</Sheet.HeaderActions>
			</Sheet.Header>
			<input aria-label="Name" />
		</Sheet.Root>
	));
	return onOpenChange;
}

function discardDialog(): HTMLElement | null {
	return screen.queryByRole("dialog", { name: "Discard new item?" });
}

/** Whose backdrop holds `jf-morph-scrim`: the sheet's portal holds the
 *  sheet's content. */
function namedScrimOwner(): string {
	const scrim = [...document.querySelectorAll<HTMLElement>("*")].find(
		(element) =>
			element.style.getPropertyValue("view-transition-name") ===
			"jf-morph-scrim"
	);
	if (!scrim) return "none";
	return scrim.parentElement?.querySelector("[data-shortcut-surface]")
		? "sheet"
		: "dialog";
}

/** A guarded sheet whose prompt the caller asks for (`discardRef`). */
function renderAskedFromOutside() {
	const onOpenChange = vi.fn();
	let ask!: AskToDiscard;
	render(() => (
		<Sheet.Root
			open
			onOpenChange={onOpenChange}
			confirmClose={() => true}
			discardLabel="new item"
			discardRef={(asker) => {
				ask = asker;
			}}
		>
			<Sheet.Header>
				<Sheet.Title>New item</Sheet.Title>
				<Sheet.HeaderActions>
					<Sheet.Close />
				</Sheet.HeaderActions>
			</Sheet.Header>
		</Sheet.Root>
	));
	return { onOpenChange, ask };
}

describe("confirmClose", () => {
	const WAYS_OUT = {
		"the close button": () => {
			fireEvent.click(screen.getByRole("button", { name: /close/i }));
		},
		Escape: () => {
			fireEvent.keyDown(sheetContent(), { key: "Escape" });
		},
		"an outside click": () => {
			fireEvent.pointerDown(document.body);
		},
	};

	// First in the describe, after a test outside it that installs a fake:
	// a fake left installed makes these tests run real morphs, and one still
	// running when the morph test below starts takes in its first morph.
	test("starts with no view-transition fake left over from an earlier test", () => {
		expect(canAnimate()).toBe(false);
	});

	for (const [way, leave] of Object.entries(WAYS_OUT)) {
		test(`while dirty, ${way} asks instead of closing`, async () => {
			const onOpenChange = renderGuarded(true);
			// Ark starts listening for a press outside some time after the
			// open, later on a loaded machine: press until the prompt shows.
			await waitFor(() => {
				if (!discardDialog()) leave();
				expect(discardDialog()).toBeInTheDocument();
			});
			expect(onOpenChange).not.toHaveBeenCalled();
		});
	}

	test("while clean, a way out closes at once", async () => {
		const onOpenChange = renderGuarded(false);
		fireEvent.click(screen.getByRole("button", { name: /close/i }));
		await waitFor(() => {
			expect(onOpenChange).toHaveBeenCalledWith(false);
		});
		expect(discardDialog()).toBeNull();
	});

	test("Keep editing closes the prompt; the sheet is open again, its draft intact", async () => {
		const onOpenChange = renderGuarded(true);
		const name = screen.getByRole<HTMLInputElement>("textbox", {
			name: "Name",
		});
		name.value = "Drill";
		fireEvent.click(screen.getByRole("button", { name: /close/i }));
		await waitFor(() => {
			expect(discardDialog()).toBeInTheDocument();
		});
		expect(sheetContent()).toHaveAttribute("data-state", "closed");
		fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
		await waitFor(() => {
			expect(sheetContent()).toHaveAttribute("data-state", "open");
		});
		expect(onOpenChange).not.toHaveBeenCalled();
		expect(name.value).toBe("Drill");
		expect(name.isConnected).toBe(true);
	});

	test("Discard closes the sheet", async () => {
		const onOpenChange = renderGuarded(true);
		fireEvent.click(screen.getByRole("button", { name: /close/i }));
		await waitFor(() => {
			expect(discardDialog()).toBeInTheDocument();
		});
		fireEvent.click(screen.getByRole("button", { name: "Discard" }));
		await waitFor(() => {
			expect(onOpenChange).toHaveBeenCalledWith(false);
		});
	});

	test("the sheet morphs into the prompt, and the prompt back into the sheet", async () => {
		const named: string[][] = [];
		const scrims: string[] = [];
		const kinds: string[] = [];
		stubViewTransition(() => {
			kinds.push(document.documentElement.dataset.vt ?? "");
			scrims.push(namedScrimOwner());
			named.push(
				[
					...document.querySelectorAll<HTMLElement>(
						'[data-part="content"]'
					),
				]
					.filter(
						(content) =>
							content.style.getPropertyValue(
								"view-transition-name"
							) === "jf-morph"
					)
					.map((content) =>
						content.hasAttribute("data-shortcut-surface")
							? "sheet"
							: "dialog"
					)
			);
		});
		renderGuarded(true);
		await new Promise((resolve) => setTimeout(resolve, 5));
		// Ark hears a close a moment after the press, so each step waits
		// for its end state before the transition can be waited out.
		fireEvent.click(screen.getByRole("button", { name: /close/i }));
		await waitFor(() => {
			expect(discardDialog()).toBeInTheDocument();
		});
		await transitionSettled();
		fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
		await waitFor(() => {
			expect(sheetContent()).toHaveAttribute("data-state", "open");
		});
		await transitionSettled();
		// One transition each way: the closer names the claimant.
		expect(named).toEqual([["dialog"], ["sheet"]]);
		// Each way, the surface is drawn and the claimant's scrim takes over.
		expect(scrims).toEqual(["dialog", "sheet"]);
		for (const snapshotKinds of kinds) {
			expect(snapshotKinds.split(" ")).toContain("morph-handoff");
		}
	});

	test("discardRef asks from outside: Discard runs the caller's way out instead of closing", async () => {
		const { onOpenChange, ask } = renderAskedFromOutside();
		const onDiscard = vi.fn();
		ask(onDiscard);
		await waitFor(() => {
			expect(discardDialog()).toBeInTheDocument();
		});
		expect(sheetContent()).toHaveAttribute("data-state", "closed");
		fireEvent.click(screen.getByRole("button", { name: "Discard" }));
		await waitFor(() => {
			expect(onDiscard).toHaveBeenCalledOnce();
		});
		expect(onOpenChange).not.toHaveBeenCalled();
	});

	test("the dialog goes and the sheet comes back once there is nothing left to discard", async () => {
		const [isDirty, setDirty] = createSignal(true);
		const onOpenChange = vi.fn();
		render(() => (
			<Sheet.Root
				open
				onOpenChange={onOpenChange}
				confirmClose={isDirty}
				discardLabel="new item"
			>
				<Sheet.Header>
					<Sheet.Title>New item</Sheet.Title>
					<Sheet.HeaderActions>
						<Sheet.Close />
					</Sheet.HeaderActions>
				</Sheet.Header>
			</Sheet.Root>
		));
		fireEvent.click(screen.getByRole("button", { name: /close/i }));
		await waitFor(() => {
			expect(discardDialog()).toBeInTheDocument();
		});
		setDirty(false);
		await waitFor(() => {
			expect(sheetContent()).toHaveAttribute("data-state", "open");
		});
		await waitFor(() => {
			expect(
				screen
					.queryByRole("button", { name: "Discard" })
					?.closest("[data-state]")
					?.getAttribute("data-state") ?? "closed"
			).toBe("closed");
		});
		expect(onOpenChange).not.toHaveBeenCalled();
	});

	test("discardRef: a way out that stays open brings the sheet back after Discard", async () => {
		const { onOpenChange, ask } = renderAskedFromOutside();
		const onDiscard = vi.fn();
		ask(onDiscard, { staysOpen: true });
		await waitFor(() => {
			expect(discardDialog()).toBeInTheDocument();
		});
		fireEvent.click(screen.getByRole("button", { name: "Discard" }));
		await waitFor(() => {
			expect(sheetContent()).toHaveAttribute("data-state", "open");
		});
		expect(onDiscard).toHaveBeenCalledOnce();
		expect(onOpenChange).not.toHaveBeenCalled();
	});

	test("discardRef: Discard that goes on to another record brings the sheet back; a record that changes under the question does not", async () => {
		const [record, setRecord] = createSignal("one");
		let ask!: AskToDiscard;
		render(() => (
			<Sheet.Root
				open
				onOpenChange={() => {}}
				confirmClose={() => true}
				discardLabel="new item"
				discardRef={(asker) => {
					ask = asker;
				}}
				morphId={record()}
			>
				<Sheet.Header>
					<Sheet.Title>New item</Sheet.Title>
				</Sheet.Header>
			</Sheet.Root>
		));
		ask(() => {
			setRecord("three");
		});
		await waitFor(() => {
			expect(discardDialog()).toBeInTheDocument();
		});
		setRecord("two");
		// Long enough for a sheet that came back by mistake to show.
		await new Promise((resolve) => {
			setTimeout(resolve, 100);
		});
		expect(sheetContent()).toHaveAttribute("data-state", "closed");
		fireEvent.click(screen.getByRole("button", { name: "Discard" }));
		await waitFor(() => {
			expect(sheetContent()).toHaveAttribute("data-state", "open");
		});
	});

	test("discardRef: Keep editing drops the caller's way out", async () => {
		const { onOpenChange, ask } = renderAskedFromOutside();
		const onDiscard = vi.fn();
		ask(onDiscard);
		await waitFor(() => {
			expect(discardDialog()).toBeInTheDocument();
		});
		fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
		await waitFor(() => {
			expect(sheetContent()).toHaveAttribute("data-state", "open");
		});
		// A later close the sheet hears closes as usual, once it is back.
		fireEvent.click(
			await within(sheetContent()).findByRole("button", {
				name: "Close",
			})
		);
		await waitFor(() => {
			expect(discardDialog()).toBeInTheDocument();
		});
		fireEvent.click(screen.getByRole("button", { name: "Discard" }));
		await waitFor(() => {
			expect(onOpenChange).toHaveBeenCalledWith(false);
		});
		expect(onDiscard).not.toHaveBeenCalled();
	});
});

test("a sheet given a saveTracker provides that one to its parts", () => {
	let seen: SaveTracker | undefined;
	function Reader(): JSX.Element {
		seen = useSaveTracker();
		return null;
	}
	const tracker = createRoot(() => createSaveTracker());
	render(() => (
		<Sheet.Root open onOpenChange={() => {}} saveTracker={tracker}>
			<Reader />
		</Sheet.Root>
	));
	expect(seen).toBe(tracker);
});

test("a sheet steps back and forward with a morph, not inside it: its own transitions are off while one runs", () => {
	const styles = readFileSync(
		`${import.meta.dirname}/Sheet.module.scss`,
		"utf8"
	);
	const start = styles.indexOf("\n.content {");
	const content = styles.slice(start, styles.indexOf("\n}\n", start));
	expect(content).toMatch(
		/:root\[data-vt~="morph"\] & \{\s*transition: none;\s*\}/
	);
	// The overlay layer's count, written as the overlay above is shown;
	// Ark's own count arrives a frame later, after the new snapshot.
	expect(content).toContain(`var(${OVERLAYS_ABOVE_VAR})`);
	expect(content).toContain(`&[${OVERLAY_COVERED}]`);
	expect(content).not.toMatch(/nested-layer-count|data-has-nested/);
});

test("useOverlayCovered: a sheet's parts are covered by an overlay asked open above it, the page by any", async () => {
	let isSheetCovered: (() => boolean) | undefined;
	let isPageCovered: (() => boolean) | undefined;
	function SheetReader(): JSX.Element {
		isSheetCovered = useOverlayCovered();
		return null;
	}
	function PageReader(): JSX.Element {
		isPageCovered = useOverlayCovered();
		return null;
	}
	const [isDialogOpen, setDialogOpen] = createSignal(false);
	render(() => (
		<>
			<PageReader />
			<Sheet.Root open onOpenChange={() => {}}>
				<SheetReader />
			</Sheet.Root>
			<Dialog.Root open={isDialogOpen()} onOpenChange={setDialogOpen}>
				<Dialog.Content>
					<Dialog.Header>
						<Dialog.Title>Confirm</Dialog.Title>
					</Dialog.Header>
				</Dialog.Content>
			</Dialog.Root>
		</>
	));
	await new Promise((resolve) => setTimeout(resolve, 5));
	expect(isSheetCovered?.()).toBe(false);
	expect(isPageCovered?.()).toBe(true);
	setDialogOpen(true);
	await waitFor(() => {
		expect(isSheetCovered?.()).toBe(true);
	});
	// Closing counts at once: it is on its way out.
	setDialogOpen(false);
	expect(isSheetCovered?.()).toBe(false);
});

/** Two sheets, `below` shown first; `mountAbove` mounts the other already
 *  open. */
async function renderSheetPair() {
	const [isBelowOpen, setBelowOpen] = createSignal(false);
	const [isAboveMounted, setAboveMounted] = createSignal(false);
	const onAboveChange = vi.fn();
	render(() => (
		<>
			<Sheet.Root open={isBelowOpen()} onOpenChange={setBelowOpen}>
				<Sheet.Body>below body</Sheet.Body>
			</Sheet.Root>
			<Show when={isAboveMounted()}>
				<Sheet.Root open onOpenChange={onAboveChange}>
					<Sheet.Body>above body</Sheet.Body>
				</Sheet.Root>
			</Show>
		</>
	));
	setBelowOpen(true);
	await screen.findByText("below body");
	const below = screen
		.getByText("below body")
		.closest<HTMLElement>("[role=dialog]");
	async function mountAbove() {
		setAboveMounted(true);
		await screen.findByText("above body");
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
	return { setBelowOpen, mountAbove, onAboveChange, below };
}

describe("a sheet over one that goes away", () => {
	it("stays open when the one below was already closing", async () => {
		const pair = await renderSheetPair();
		const gate = Promise.withResolvers<undefined>();
		// The close waits in its morph, so the sheet below is still shown.
		installViewTransitions((update: () => Promise<void> | void) => {
			const done = gate.promise.then(update);
			return { finished: done, updateCallbackDone: done };
		});
		onTestFinished(restoreViewTransitions);
		mockLayoutBoxes();
		pair.setBelowOpen(false);
		await pair.mountAbove();
		expect(pair.below).toHaveAttribute("data-state", "open");
		gate.resolve(undefined);
		await transitionSettled();
		await waitFor(() => {
			expect(pair.below).not.toHaveAttribute("data-state", "open");
		});
		expect(pair.onAboveChange).not.toHaveBeenCalled();
	});

	it("closes with the one below when that one was open under it", async () => {
		const pair = await renderSheetPair();
		await pair.mountAbove();
		pair.setBelowOpen(false);
		await waitFor(() => {
			expect(pair.onAboveChange).toHaveBeenCalledWith(false);
		});
	});
});

/** A cancelable Escape keydown, as a field's keys arrive. Returns the event,
 *  so a test can see whether an overlay's handler prevented it. */
function pressEscape(target: Element): KeyboardEvent {
	const event = new KeyboardEvent("keydown", {
		key: "Escape",
		bubbles: true,
		cancelable: true,
	});
	target.dispatchEvent(event);
	return event;
}

test("Escape in a field with a dirty draft is kept by the sheet, and a clean field closes it", async () => {
	const onOpenChange = vi.fn();
	render(() => (
		<Sheet.Root open onOpenChange={onOpenChange}>
			<Sheet.Body>
				<NumberInput label="N" value="3" onCommit={vi.fn()} />
			</Sheet.Body>
		</Sheet.Root>
	));
	const input = screen.getByRole<HTMLInputElement>("spinbutton");
	input.focus();
	// Dirty: marked the way the field marks a dirty draft. Ark binds its Escape
	// listener some time after open, so presses repeat until one is seen.
	input.setAttribute(DIRTY_DRAFT_ATTRIBUTE, "");
	await waitFor(() => {
		expect(pressEscape(input).defaultPrevented).toBe(true);
	});
	expect(onOpenChange).not.toHaveBeenCalledWith(false);
	input.removeAttribute(DIRTY_DRAFT_ATTRIBUTE);
	await waitFor(() => {
		pressEscape(input);
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
});

test("a banner sits above the header, inside the card, and is marked for the banner band", () => {
	render(() => (
		<Sheet.Root
			open
			onOpenChange={() => {}}
			banner={<p>Asked by your CLI</p>}
		>
			<Sheet.Header>
				<Sheet.Title>Approve request</Sheet.Title>
				<Sheet.HeaderActions>
					<Sheet.Close />
				</Sheet.HeaderActions>
			</Sheet.Header>
			<Sheet.Body>
				<p>body</p>
			</Sheet.Body>
		</Sheet.Root>
	));
	const band = document.querySelector(`[${SHEET_BANNER}]`);
	const header = screen.getByRole("dialog").querySelector("header");
	expect(band).not.toBeNull();
	expect(band?.textContent).toBe("Asked by your CLI");
	expect(screen.getByRole("dialog").contains(band)).toBe(true);
	// DOM order: the band first, then the header that holds the title and close.
	expect(
		band!.compareDocumentPosition(header!) &
			Node.DOCUMENT_POSITION_FOLLOWING
	).toBeTruthy();
});

test("a sheet that hugs its content marks its card, and a plain sheet does not", () => {
	render(() => (
		<Sheet.Root open onOpenChange={() => {}} hugsContent>
			<Sheet.Header>
				<Sheet.Title>Short</Sheet.Title>
			</Sheet.Header>
		</Sheet.Root>
	));
	expect(screen.getByRole("dialog").hasAttribute("data-hugs-content")).toBe(
		true
	);
	cleanup();
	render(() => (
		<Sheet.Root open onOpenChange={() => {}}>
			<Sheet.Header>
				<Sheet.Title>Tall</Sheet.Title>
			</Sheet.Header>
		</Sheet.Root>
	));
	expect(screen.getByRole("dialog").hasAttribute("data-hugs-content")).toBe(
		false
	);
});

test("a card that hugs its content has no fixed height on desktop and stays full screen on phone", () => {
	const styles = readFileSync(
		`${import.meta.dirname}/Sheet.module.scss`,
		"utf8"
	);
	const start = styles.indexOf("&[data-hugs-content] {");
	const rule = styles.slice(start, styles.indexOf("\n\t}\n", start));
	expect(rule).toContain("block-size: auto;");
	expect(rule).toContain("max-block-size: min(85dvb, 100%);");
	expect(rule).toMatch(/@include bp\.phone \{\s*block-size: 100%;/);
});

test("a sheet without a banner renders no band", () => {
	render(() => (
		<Sheet.Root open onOpenChange={() => {}}>
			<Sheet.Header>
				<Sheet.Title>Plain</Sheet.Title>
			</Sheet.Header>
		</Sheet.Root>
	));
	expect(document.querySelector(`[${SHEET_BANNER}]`)).toBeNull();
});

test("the banner follows the card's top corners: the card radius less its border, and none on a phone", () => {
	const styles = readFileSync(
		`${import.meta.dirname}/Sheet.module.scss`,
		"utf8"
	);
	const start = styles.indexOf("\n.banner {");
	const rule = styles.slice(start, styles.indexOf("\n}\n", start));
	expect(rule).toContain(
		"border-start-start-radius: calc(\n\t\tvar(--jf-radius-floating-container) - var(--jf-border-width-decorative)\n\t);"
	);
	expect(rule).toContain("@include bp.phone {");
	expect(rule.slice(rule.indexOf("@include bp.phone {"))).toContain(
		"border-start-start-radius: 0;"
	);
});
