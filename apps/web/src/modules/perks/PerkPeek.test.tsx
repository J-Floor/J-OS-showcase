// @vitest-environment happy-dom
import {
	MemoryRouter,
	Route,
	useNavigate,
	useSearchParams,
} from "@solidjs/router";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@solidjs/testing-library";
import { afterEach, expect, test, vi } from "vitest";

afterEach(cleanup);

vi.mock("convex-solidjs", () => ({
	useQuery: () => ({
		data: () => [],
		error: () => {},
		isLoading: () => false,
	}),
	useMutation: () => ({ mutateAsync: vi.fn() }),
}));

import type { PerkRow } from "../../../convex/perks.ts";
import { AbilityProvider } from "../../lib/ability.tsx";
import { ConfirmProvider } from "../../shared/confirm.tsx";
import { PeekContext } from "../../shared/entity/PeekContext.tsx";
import { createLeaveGuards, LeaveGuards } from "../../shared/leaveGuards.ts";

import { perksEntity } from "./entity.ts";
import { PerkPeek } from "./PerkPeek.tsx";

const perk = {
	_id: "perk1",
	_creationTime: 0,
	partner: "Northwind Cloud",
	title: "Hosting credits",
	terms: "Up to 5,000 credits in the first year.",
	category: "cloud",
	contactId: "person1",
	createdAt: Date.parse("2026-09-01T00:00:00Z"),
	contactName: "Grace Hopper",
} as unknown as PerkRow;

const otherPerk = { ...perk, _id: "perk2", title: "Design credits" } as PerkRow;

/** The perk the address names, as the peek host looks it up. */
function useNamedPerk(): () => PerkRow {
	const [params] = useSearchParams();
	return () => (params.open === "perk:perk2" ? otherPerk : perk);
}

let navigate!: ReturnType<typeof useNavigate>;

function renderPeek(onOpenChange: () => void) {
	render(() => (
		<MemoryRouter
			root={(props) => {
				navigate = useNavigate();
				return (
					<LeaveGuards.Provider value={createLeaveGuards()}>
						{props.children}
					</LeaveGuards.Provider>
				);
			}}
		>
			<Route
				path="*"
				component={() => {
					const named = useNamedPerk();
					return (
						<ConfirmProvider>
							<AbilityProvider role="member">
								<PeekContext.Provider
									value={{
										viewIn: {
											label: "View in Perks",
											href: "/perks?perk=perk1",
										},
									}}
								>
									<PerkPeek
										row={named()}
										loading={false}
										open
										prebuild={false}
										onOpenChange={onOpenChange}
									/>
								</PeekContext.Provider>
							</AbilityProvider>
						</ConfirmProvider>
					);
				}}
			/>
		</MemoryRouter>
	));
}

test("the descriptor has a peek", () => {
	expect(perksEntity.peek).toBeDefined();
});

test("the peek shows the perk, its Request button, a View in button and no prev/next", async () => {
	renderPeek(() => {});
	await waitFor(() => {
		expect(
			screen.getByRole("heading", { name: "Hosting credits" })
		).toBeInTheDocument();
	});
	expect(
		screen.getByRole("button", { name: "Request perk" })
	).toBeInTheDocument();
	expect(
		screen.getByRole("button", { name: "View in Perks" })
	).toBeInTheDocument();
	expect(screen.queryByRole("button", { name: /previous|next/i })).toBeNull();
});

test("closing the sheet calls onOpenChange(false)", async () => {
	const onOpenChange = vi.fn();
	renderPeek(onOpenChange);
	await waitFor(() => {
		expect(
			screen.getByRole("button", { name: /close/i })
		).toBeInTheDocument();
	});
	fireEvent.click(screen.getByRole("button", { name: /close/i }));
	await waitFor(() => {
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});
});

test("a note typed in the peek is asked about before another record takes its place", async () => {
	renderPeek(() => {});
	fireEvent.input(await screen.findByRole("textbox", { name: /^Note for/ }), {
		target: { value: "For our build farm" },
	});
	navigate("/?open=person:p1");
	expect(
		await screen.findByRole("button", { name: "Discard" })
	).toBeInTheDocument();
});

function note(): Promise<HTMLElement> {
	return screen.findByRole("textbox", { name: /^Note for/ });
}

test("Discard on the way to another perk shows that perk, and its note is guarded too", async () => {
	renderPeek(() => {});
	fireEvent.input(await note(), { target: { value: "For our build farm" } });
	navigate("/?open=perk:perk2");
	fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
	const title = await screen.findByRole("heading", {
		name: "Design credits",
	});
	await waitFor(() => {
		expect(title.closest('[role="dialog"]')).toHaveAttribute(
			"data-state",
			"open"
		);
	});
	expect(await note()).toHaveValue("");
	fireEvent.input(await note(), { target: { value: "For the studio" } });
	navigate("/?open=person:p1");
	expect(
		await screen.findByRole("button", { name: "Discard" })
	).toBeInTheDocument();
});
