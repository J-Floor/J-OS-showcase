// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library";
import { ok } from "neverthrow";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

const mutateAsync = vi.fn(() => Promise.resolve(ok(undefined)));
// The profile the mocked query serves. A signal, so a test can push a change
// the way a live query does.
const { profileSource } = vi.hoisted(() => ({
	profileSource: {
		read: (): Record<string, unknown> | null | undefined => undefined,
	},
}));
const PROFILE = {
	_id: "p1",
	email: "mia@example.com",
	firstName: "Mia",
	lastName: "Chen",
	phone: "123",
	vertical: ["ai"],
	venture: {
		name: "OldCo",
		description: "desc",
		whyJoin: "secret why",
		pastBuilt: "secret past",
		links: [{ label: "", url: "https://old.example.com" }],
	},
};
const [profile, setProfile] = createSignal<
	Record<string, unknown> | null | undefined
>(PROFILE);
profileSource.read = profile;
vi.mock("convex-solidjs", () => ({
	useQuery: () => ({
		isLoading: () => false,
		data: () => profileSource.read(),
	}),
	useMutation: () => ({ mutateAsync }),
}));

import { MyProfile } from "./MyProfile.tsx";

/** The profile as the server would push it after a links change. */
function withLinks(urls: string[]): Record<string, unknown> {
	return {
		...PROFILE,
		venture: {
			...PROFILE.venture,
			links: urls.map((url) => ({ label: "", url })),
		},
	};
}

afterEach(() => {
	cleanup();
	mutateAsync.mockClear();
	setProfile(PROFILE);
});

describe("MyProfile", () => {
	it("shows name and email read-only", () => {
		render(() => <MyProfile />);
		expect(screen.getByText("mia@example.com")).toBeInTheDocument();
		expect(screen.getByText("Mia Chen")).toBeInTheDocument();
	});

	it("never renders the locked application answers", () => {
		render(() => <MyProfile />);
		expect(screen.queryByText("secret why")).not.toBeInTheDocument();
		expect(screen.queryByText("secret past")).not.toBeInTheDocument();
		expect(screen.queryByText(/why join/i)).not.toBeInTheDocument();
		expect(screen.queryByText(/past built/i)).not.toBeInTheDocument();
	});

	it("shows a loading skeleton, not the empty copy, while the profile loads", () => {
		setProfile(undefined);
		render(() => <MyProfile />);
		expect(screen.getByRole("status")).toBeInTheDocument();
		expect(screen.queryByText("No profile found.")).toBeNull();
	});

	it("says no profile was found only once the query resolves to null", () => {
		setProfile(null);
		render(() => <MyProfile />);
		expect(screen.getByText("No profile found.")).toBeInTheDocument();
		expect(screen.queryByRole("status")).toBeNull();
	});

	describe("links", () => {
		it("blurring link 1 with no change sends nothing", () => {
			render(() => <MyProfile />);
			fireEvent.blur(screen.getByRole("textbox", { name: "Link 1" }));
			expect(mutateAsync).not.toHaveBeenCalled();
		});

		it("a push while a link has focus, with nothing typed, shows and saves nothing on blur", () => {
			render(() => <MyProfile />);
			const link = screen.getByRole("textbox", { name: "Link 1" });
			link.focus();
			setProfile(withLinks(["https://pushed.example.com"]));
			expect(link).toHaveValue("https://pushed.example.com");
			fireEvent.blur(link);
			expect(mutateAsync).not.toHaveBeenCalled();
		});

		it("a phone that sanitises to nothing is sent as null", () => {
			render(() => <MyProfile />);
			const phone = screen.getByRole("textbox", { name: "Phone" });
			fireEvent.input(phone, { target: { value: "abc" } });
			fireEvent.blur(phone);
			expect(mutateAsync).toHaveBeenCalledWith({ phone: null });
		});

		it("saves an edited link 1 on blur", () => {
			render(() => <MyProfile />);
			const link = screen.getByRole("textbox", { name: "Link 1" });
			fireEvent.input(link, {
				target: { value: "https://new.example.com" },
			});
			fireEvent.blur(link);
			expect(mutateAsync).toHaveBeenCalledWith({
				links: [{ label: "", url: "https://new.example.com" }],
			});
		});

		it("shows links the server pushes while no link is focused", () => {
			render(() => <MyProfile />);
			setProfile(withLinks(["https://pushed.example.com"]));
			expect(screen.getByRole("textbox", { name: "Link 1" })).toHaveValue(
				"https://pushed.example.com"
			);
		});

		it("keeps the link being typed when the server pushes links", () => {
			render(() => <MyProfile />);
			const link = screen.getByRole("textbox", { name: "Link 1" });
			link.focus();
			fireEvent.input(link, {
				target: { value: "https://typed.example.com" },
			});
			setProfile(withLinks(["https://pushed.example.com"]));
			expect(link).toHaveValue("https://typed.example.com");
		});
	});
});
