import { fireEvent, render, screen } from "@solidjs/testing-library";
import { err } from "neverthrow";
import { createSignal } from "solid-js";
import { describe, vi } from "vitest";

import { EditableText } from "./EditableText.tsx";

test("the single-line field is named by its label", () => {
	render(() => <EditableText label="Title" value="" onCommit={() => {}} />);
	expect(screen.getByRole("textbox", { name: "Title" })).toBeInTheDocument();
});

test("the multiline field is named by its label", () => {
	render(() => (
		<EditableText multiline label="Notes" value="" onCommit={() => {}} />
	));
	expect(screen.getByRole("textbox", { name: "Notes" }).tagName).toBe(
		"TEXTAREA"
	);
});

test("the label is visually hidden but kept", () => {
	render(() => <EditableText label="Title" value="" onCommit={() => {}} />);
	expect(screen.getByText("Title")).toHaveAttribute("data-hidden");
});

test("single-line field carries maxLength", () => {
	render(() => (
		<EditableText label="Q" value="" maxLength={5} onCommit={() => {}} />
	));
	expect(screen.getByRole("textbox")).toHaveAttribute("maxlength", "5");
});

test("multiline field carries maxLength", () => {
	render(() => (
		<EditableText
			multiline
			label="Q"
			value=""
			maxLength={5}
			onCommit={() => {}}
		/>
	));
	const element = screen.getByRole("textbox");
	expect(element.tagName).toBe("TEXTAREA");
	expect(element).toHaveAttribute("maxlength", "5");
});

function field(): HTMLInputElement {
	return screen.getByRole<HTMLInputElement>("textbox");
}
function type(text: string): void {
	fireEvent.input(field(), { target: { value: text } });
}
function settle(): Promise<unknown> {
	return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("commit contract", () => {
	test.each([
		["single-line", false],
		["multiline", true],
	] as const)(
		"a resetKey change commits the dirty %s draft under the key it began on",
		async (_kind, isMultiline) => {
			const onCommit = vi.fn();
			const [id, setId] = createSignal("r1");
			render(() => (
				<EditableText
					multiline={isMultiline}
					label="T"
					value="a"
					resetKey={id()}
					onCommit={onCommit}
				/>
			));
			type("b");
			setId("r2");
			await settle();
			expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", "r1");
		}
	);

	test("Enter commits the single-line field, trimmed, and the blur after it does not repeat", () => {
		const onCommit = vi.fn();
		render(() => <EditableText label="T" value="a" onCommit={onCommit} />);
		field().focus();
		type("  b  ");
		fireEvent.keyDown(field(), { key: "Enter" });
		fireEvent.blur(field());
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", undefined);
	});

	test("Escape reverts and commits nothing", () => {
		const onCommit = vi.fn();
		render(() => <EditableText label="T" value="a" onCommit={onCommit} />);
		field().focus();
		type("b");
		fireEvent.keyDown(field(), { key: "Escape" });
		fireEvent.blur(field());
		expect(onCommit).not.toHaveBeenCalled();
		expect(field().value).toBe("a");
	});

	test("a cleared optional field commits null", () => {
		const onCommit = vi.fn();
		render(() => <EditableText label="T" value="a" onCommit={onCommit} />);
		type("   ");
		fireEvent.blur(field());
		expect(onCommit).toHaveBeenCalledExactlyOnceWith(null, undefined);
	});

	test("a null value shows an empty field", () => {
		render(() => (
			<EditableText label="T" value={null} onCommit={vi.fn()} />
		));
		expect(field().value).toBe("");
	});

	test("a cleared required field reverts and says Required", () => {
		const onCommit = vi.fn();
		render(() => (
			<EditableText label="T" value="a" required onCommit={onCommit} />
		));
		type("");
		fireEvent.blur(field());
		expect(onCommit).not.toHaveBeenCalled();
		expect(field().value).toBe("a");
		expect(screen.getByText("Required.")).toBeInTheDocument();
	});

	test("the committed text shows until the server answers", () => {
		render(() => <EditableText label="T" value="a" onCommit={vi.fn()} />);
		type("b");
		fireEvent.blur(field());
		expect(field().value).toBe("b");
	});

	test("a refused save reverts", async () => {
		render(() => (
			<EditableText
				label="T"
				value="a"
				onCommit={() => Promise.resolve(err({ message: "No." }))}
			/>
		));
		type("b");
		fireEvent.blur(field());
		await settle();
		expect(field().value).toBe("a");
	});

	test("a dirty multiline field commits when the multiline flag flips", () => {
		const onCommit = vi.fn();
		const [multiline, setMultiline] = createSignal(true);
		render(() => (
			<EditableText
				label="T"
				value="a"
				multiline={multiline()}
				onCommit={onCommit}
			/>
		));
		type("b");
		setMultiline(false);
		expect(onCommit).toHaveBeenCalledExactlyOnceWith("b", undefined);
	});

	test("errorText is shown and linked to the field", () => {
		render(() => (
			<EditableText
				label="T"
				value="a"
				invalid
				errorText="Taken."
				onCommit={vi.fn()}
			/>
		));
		expect(field()).toHaveAccessibleDescription("Taken.");
	});
});
