// @vitest-environment happy-dom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

import { ProjectSelect } from "./ProjectSelect.tsx";

afterEach(cleanup);

test("a cleared project commits null", async () => {
	const onCommit = vi.fn();
	render(() => (
		<ProjectSelect
			label="Project"
			projects={[{ _id: "pr1", name: "Launch" } as never]}
			value={"pr1" as never}
			onCommit={onCommit}
		/>
	));
	fireEvent.click(screen.getByRole("button", { name: /clear/i }));
	await waitFor(() => {
		expect(onCommit).toHaveBeenCalledOnce();
	});
	expect(onCommit.mock.calls[0]?.[0]).toBeNull();
});
