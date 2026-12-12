import { fireEvent, render, screen } from "@solidjs/testing-library";
import { createSignal, type JSX } from "solid-js";

import { Icon } from "../Icon/Icon.tsx";

import { type ButtonProgress, ProgressButton } from "./ProgressButton.tsx";

function root(container: HTMLElement): HTMLElement {
	const element = container.querySelector<HTMLElement>("[data-progress]");
	if (!element) throw new Error("no root");
	return element;
}

test("idle: an operable button with the icon as prefix and the label", () => {
	const onClick = vi.fn();
	const { container } = render(() => (
		<ProgressButton icon={<Icon>lock</Icon>} onClick={onClick}>
			Unlock
		</ProgressButton>
	));
	expect(root(container)).toHaveAttribute("data-progress", "idle");
	const button = screen.getByRole("button", { name: "Unlock" });
	expect(button).toHaveAttribute("data-prefix", "true");
	fireEvent.click(button);
	expect(onClick).toHaveBeenCalledOnce();
});

test.each<[ButtonProgress, string, string | null]>([
	[{ state: "busy" }, "busy", null],
	[{ state: "running", durationMs: 4000 }, "running", null],
	[{ state: "done", tone: "warning" }, "done", "warning"],
])("progress %j sets data-progress and data-tone", (progress, state, tone) => {
	const { container } = render(() => (
		<ProgressButton progress={progress} message="Working">
			Unlock
		</ProgressButton>
	));
	expect(root(container)).toHaveAttribute("data-progress", state);
	if (tone === null) expect(root(container)).not.toHaveAttribute("data-tone");
	else expect(root(container)).toHaveAttribute("data-tone", tone);
});

test("while progress is set the button is inert, hidden and ignores clicks", () => {
	const onClick = vi.fn();
	const { container } = render(() => (
		<ProgressButton progress={{ state: "busy" }} onClick={onClick}>
			Unlock
		</ProgressButton>
	));
	expect(screen.queryByRole("button")).not.toBeInTheDocument();
	const button = container.querySelector("button");
	// jsdom does not reflect `inert` to an attribute; Solid sets the property.
	expect(button).toHaveProperty("inert", true);
	expect(button).toHaveAttribute("aria-hidden", "true");
	if (button) fireEvent.click(button);
	expect(onClick).not.toHaveBeenCalled();
});

test("the message speaks in the alert region for an error, the status region otherwise; both stay mounted", () => {
	const [progress, setProgress] = createSignal<ButtonProgress>({
		state: "busy",
	});
	render(() => (
		<ProgressButton progress={progress()} message="Nope">
			Unlock
		</ProgressButton>
	));
	const status = screen.getByRole("status");
	const alert = screen.getByRole("alert");
	expect(status).toHaveTextContent("Nope");
	expect(alert).toBeEmptyDOMElement();
	setProgress({ state: "done", tone: "error" });
	expect(screen.getByRole("status")).toBe(status);
	expect(screen.getByRole("alert")).toBe(alert);
	expect(alert).toHaveTextContent("Nope");
	expect(status).toBeEmptyDOMElement();
});

test("a duration reaches the CSS as --progress-duration", () => {
	const { container } = render(() => (
		<ProgressButton progress={{ state: "running", durationMs: 4000 }}>
			Unlock
		</ProgressButton>
	));
	expect(root(container).style.getPropertyValue("--progress-duration")).toBe(
		"4000ms"
	);
});

test("focus returns to the button when its progress ends", () => {
	const [progress, setProgress] = createSignal<ButtonProgress | undefined>();
	const { container } = render(() => (
		<ProgressButton progress={progress()}>Unlock</ProgressButton>
	));
	const button = container.querySelector("button");
	button?.focus();
	setProgress({ state: "busy" });
	button?.blur();
	setProgress(undefined);
	expect(document.activeElement).toBe(button);
});

test("an async onClick does not make Button show its own spinner", () => {
	const { container } = render(() => (
		<ProgressButton onClick={() => new Promise<void>(vi.fn())}>
			Unlock
		</ProgressButton>
	));
	const button = container.querySelector("button");
	if (button) fireEvent.click(button);
	expect(button).not.toHaveAttribute("data-loading", "true");
});

test("the live regions stay mounted and only speak while progress is set", () => {
	const [progress, setProgress] = createSignal<ButtonProgress | undefined>();
	render(() => (
		<ProgressButton progress={progress()} message="Working">
			Unlock
		</ProgressButton>
	));
	const status = screen.getByRole("status");
	const alert = screen.getByRole("alert");
	expect(status).toBeEmptyDOMElement();
	expect(alert).toBeEmptyDOMElement();
	setProgress({ state: "busy" });
	expect(status).toHaveTextContent("Working");
	expect(alert).toBeEmptyDOMElement();
});

test("focus is left alone when it was elsewhere", () => {
	const [progress, setProgress] = createSignal<ButtonProgress | undefined>({
		state: "busy",
	});
	const { container } = render(() => (
		<ProgressButton progress={progress()}>Unlock</ProgressButton>
	));
	setProgress(undefined);
	expect(document.activeElement).not.toBe(container.querySelector("button"));
});

test("a done button with onDismiss stays operable and a click dismisses it", () => {
	const onClick = vi.fn();
	const onDismiss = vi.fn();
	const { container } = render(() => (
		<ProgressButton
			progress={{ state: "done", tone: "warning" }}
			onClick={onClick}
			onDismiss={onDismiss}
		>
			Unlock
		</ProgressButton>
	));
	const button = container.querySelector("button");
	expect(button).not.toHaveProperty("inert", true);
	if (button) fireEvent.click(button);
	expect(onDismiss).toHaveBeenCalledOnce();
	expect(onClick).not.toHaveBeenCalled();
});

test("a done button without onDismiss stays inert and ignores clicks", () => {
	const onClick = vi.fn();
	const { container } = render(() => (
		<ProgressButton
			progress={{ state: "done", tone: "warning" }}
			onClick={onClick}
		>
			Unlock
		</ProgressButton>
	));
	const button = container.querySelector("button");
	expect(button).toHaveProperty("inert", true);
	if (button) fireEvent.click(button);
	expect(onClick).not.toHaveBeenCalled();
});

test("a message may hold a link, which sits inside the live region", () => {
	render(() => (
		<ProgressButton
			progress={{ state: "done", tone: "warning" }}
			message={
				<>
					Join. <a href="#x">Wi-Fi details</a>
				</>
			}
		>
			Unlock
		</ProgressButton>
	));
	const link = screen.getByRole("link", { name: "Wi-Fi details" });
	expect(screen.getByRole("status")).toContainElement(link);
});

test("the message width is measured onto the root and measured again when the message changes", async () => {
	const [message, setMessage] = createSignal<JSX.Element>("Working");
	const measure = vi
		.spyOn(HTMLElement.prototype, "getBoundingClientRect")
		.mockReturnValue({ width: 40 } as DOMRect);
	const { container } = render(() => (
		<ProgressButton progress={{ state: "busy" }} message={message()}>
			Unlock
		</ProgressButton>
	));
	await Promise.resolve();
	expect(root(container).style.getPropertyValue("--message-width")).toBe(
		"40px"
	);
	measure.mockReturnValue({ width: 90 } as DOMRect);
	setMessage("Longer message");
	await Promise.resolve();
	expect(root(container).style.getPropertyValue("--message-width")).toBe(
		"90px"
	);
	measure.mockRestore();
});
