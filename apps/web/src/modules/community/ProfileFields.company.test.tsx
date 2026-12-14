// @vitest-environment happy-dom
import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, test } from "vitest";

import { CompanyField } from "./ProfileFields.tsx";

afterEach(() => {
	cleanup();
});

describe("CompanyField: the title", () => {
	test("the member profile passes its own label, so it reads Company", () => {
		render(() => (
			<CompanyField label="Company" value="Acme" onCommit={() => {}} />
		));
		expect(screen.getAllByText("Company").length).toBeGreaterThan(0);
		expect(screen.queryByText("Venture")).toBeNull();
	});

	test("without a label, the roster's Venture title", () => {
		render(() => <CompanyField value="Acme" onCommit={() => {}} />);
		expect(screen.getAllByText("Venture").length).toBeGreaterThan(0);
	});
});
