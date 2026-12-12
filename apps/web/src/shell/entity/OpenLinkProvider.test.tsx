// @vitest-environment happy-dom
import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { AbilityProvider, type Role } from "../../lib/ability.tsx";
import { type OpenLink, useOpenLink } from "../../shared/entity/openLink.tsx";

import { OpenLinkProvider } from "./OpenLinkProvider.tsx";

const { navigate, openEntity, preloadPeek, preloadEventPeek } = vi.hoisted(
	() => ({
		navigate: vi.fn(),
		openEntity: vi.fn(),
		preloadPeek: vi.fn(() => Promise.resolve()),
		preloadEventPeek: vi.fn(() => Promise.resolve()),
	})
);

vi.mock("@solidjs/router", () => ({ useNavigate: () => navigate }));
vi.mock("../../shared/entity/openEntity.ts", () => ({
	useOpenEntity: () => openEntity,
}));
vi.mock("./entityDescriptors.ts", () => ({
	entityDescriptors: [
		{
			key: "person",
			route: "/community",
			param: "person",
			ability: { action: "view", subject: "Applications" },
			peek: Object.assign(() => null, { preload: preloadPeek }),
		},
		{
			key: "event",
			route: "/events",
			param: "event",
			ability: { action: "view", subject: "Events" },
			peek: Object.assign(() => null, { preload: preloadEventPeek }),
		},
	],
}));

const PERSON = { key: "person" };

/** Renders the provider for one role and returns the opener it provides. */
function openerFor(role: Role): OpenLink {
	let opener: OpenLink | undefined;
	function Probe() {
		opener = useOpenLink();
		return null;
	}
	render(() => (
		<AbilityProvider role={role}>
			<OpenLinkProvider>
				<Probe />
			</OpenLinkProvider>
		</AbilityProvider>
	));
	if (!opener) throw new Error("the provider gave no opener");
	return opener;
}

beforeEach(() => {
	vi.clearAllMocks();
});

afterEach(() => {
	cleanup();
});

test("a record link the viewer may open opens as a peek, not a navigation", () => {
	const { open } = openerFor("board");
	open("/community?person=p1");
	expect(openEntity).toHaveBeenCalledTimes(1);
	expect(openEntity).toHaveBeenCalledWith(
		expect.objectContaining(PERSON),
		"p1"
	);
	expect(navigate).not.toHaveBeenCalled();
});

test("a record link the viewer may not open navigates, after beforeNavigate", () => {
	const { open } = openerFor("guest");
	const beforeNavigate = vi.fn();
	open("/community?person=p1", { beforeNavigate });
	expect(openEntity).not.toHaveBeenCalled();
	expect(beforeNavigate).toHaveBeenCalledTimes(1);
	expect(navigate).toHaveBeenCalledWith("/community?person=p1");
	expect(beforeNavigate.mock.invocationCallOrder[0]).toBeLessThan(
		navigate.mock.invocationCallOrder[0] ?? Number.NaN
	);
});

test("a link that names no record navigates, even for a viewer who may open records", () => {
	const { open } = openerFor("board");
	const beforeNavigate = vi.fn();
	open("/community", { beforeNavigate });
	expect(openEntity).not.toHaveBeenCalled();
	expect(beforeNavigate).toHaveBeenCalledTimes(1);
	expect(navigate).toHaveBeenCalledWith("/community");
});

test("warm preloads the peek of an openable record, once per kind", () => {
	const { warm } = openerFor("board");
	warm("/community?person=p1");
	warm("/community?person=p2");
	expect(preloadPeek).toHaveBeenCalledTimes(1);
	warm("/events?event=e1");
	expect(preloadEventPeek).toHaveBeenCalledTimes(1);
	expect(preloadPeek).toHaveBeenCalledTimes(1);
});

test("warm loads nothing for a record the viewer may not open, or a link that names none", () => {
	const { warm } = openerFor("guest");
	warm("/community?person=p1");
	warm("/community");
	expect(preloadPeek).not.toHaveBeenCalled();
	expect(preloadEventPeek).not.toHaveBeenCalled();
});
