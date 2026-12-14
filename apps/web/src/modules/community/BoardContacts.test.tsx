// @vitest-environment happy-dom
import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../shared/data/useQuery.ts", () => ({
	useQuery: () => ({
		data: () => [{ name: "Ada Example", phone: "+41 00 000 00 00" }],
	}),
}));

import { BoardContacts } from "./BoardContacts.tsx";

describe("BoardContacts", () => {
	it("shows each board member's name and phone", () => {
		render(() => <BoardContacts />);
		expect(screen.getByText("Ada Example")).toBeInTheDocument();
		expect(screen.getByText("+41 00 000 00 00")).toBeInTheDocument();
	});
});
