// @vitest-environment happy-dom
import { render, screen } from "@solidjs/testing-library";
import { createMemo, createSignal } from "solid-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => ({
	fails: false,
	data: (): unknown => undefined,
	options: (): { enabled?: boolean } => ({}),
}));
const ability = vi.hoisted(() => ({ canView: true }));

vi.mock("./data/useQuery.ts", () => ({
	useQuery: (
		_query: unknown,
		_args: unknown,
		options: () => { enabled?: boolean }
	) => {
		query.options = options;
		// As convex-solidjs does: its own memo throws a failed query's error.
		const data = createMemo(() => {
			const value = query.data();
			if (query.fails) throw new Error("no such function");
			return value;
		});
		return { data };
	},
}));
vi.mock("../lib/ability.tsx", () => ({
	useCan: () => ({ I: () => ({ the: () => ability.canView }) }),
}));

import { useWeather } from "./weather.ts";

function Page() {
	const weather = useWeather();
	return <p>door, {weather()?.look ?? "no weather"}</p>;
}

beforeEach(() => {
	query.fails = false;
	query.data = () => null;
	ability.canView = true;
});

describe("useWeather", () => {
	it("follows the query, and reads no answer as no weather", () => {
		const [data, setData] = createSignal<unknown>();
		query.data = data;
		render(() => <Page />);
		expect(screen.getByText("door, no weather")).toBeInTheDocument();
		setData({ look: "rain", intensity: 1, wind: 0 });
		expect(screen.getByText("door, rain")).toBeInTheDocument();
		setData(null);
		expect(screen.getByText("door, no weather")).toBeInTheDocument();
	});

	it("leaves the page standing when the query fails at once", () => {
		query.fails = true;
		render(() => <Page />);
		expect(screen.getByText("door, no weather")).toBeInTheDocument();
	});

	it("leaves the page standing when the query fails later", () => {
		const [data, setData] = createSignal<unknown>({ look: "rain" });
		query.data = data;
		render(() => <Page />);
		query.fails = true;
		setData({ look: "sun" });
		expect(screen.getByText("door, no weather")).toBeInTheDocument();
	});

	it("asks only for a person who may see the space's information", () => {
		ability.canView = false;
		render(() => <Page />);
		expect(query.options().enabled).toBe(false);
	});
});
