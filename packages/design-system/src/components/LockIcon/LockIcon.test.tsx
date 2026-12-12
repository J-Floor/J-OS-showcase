import { render, screen } from "@solidjs/testing-library";

import { Button } from "../Button/Button.tsx";

import { LockIcon } from "./LockIcon.tsx";

test("open reaches the DOM as data-open on the svg", () => {
	const { container } = render(() => <LockIcon open />);
	expect(container.querySelector("svg")).toHaveAttribute("data-open", "true");
});

test("closed by default reads data-open=false", () => {
	const { container } = render(() => <LockIcon open={false} />);
	expect(container.querySelector("svg")).toHaveAttribute(
		"data-open",
		"false"
	);
});

test("renders inside Icon's data-icon span, so Button sees a prefix", () => {
	const { container } = render(() => (
		<Button>
			<LockIcon open={false} />
			Unlock
		</Button>
	));
	const icon = container.querySelector("[data-icon]");
	expect(icon).toHaveAttribute("aria-hidden", "true");
	expect(icon?.querySelector("svg")).toHaveAttribute("data-open", "false");
	expect(screen.getByRole("button")).toHaveAttribute("data-prefix", "true");
});
