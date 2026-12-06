import { describe, it } from "bun:test";
import { fileURLToPath } from "node:url";

import { RuleTester } from "eslint";
import tseslint from "typescript-eslint";

import { noDomainDecisions } from "./noDomainDecisions.js";

RuleTester.describe = describe;
RuleTester.it = it;

const fixtures = fileURLToPath(new URL("fixtures", import.meta.url));
// Each case is linted as one of these files, which the fixture project
// includes. Globs match paths relative to ESLint's working directory: run the
// tests from the package folder.
const VIEW_FILE = `${fixtures}/view/case.tsx`;
const DOMAIN_FILE = `${fixtures}/domain/case.ts`;
const OPTIONS = {
	viewFiles: ["rules/fixtures/view/**"],
	domainSources: ["rules/fixtures/domain/**"],
};

const ruleTester = new RuleTester({
	languageOptions: {
		parser: tseslint.parser,
		parserOptions: {
			project: "./tsconfig.json",
			tsconfigRootDir: fixtures,
			// typescript-eslint switches to "single run" when CI=true: it builds
			// the program once from disk and never sees RuleTester's in-memory
			// code, so every import in a case resolved to the fixture file and
			// TypeScript crashed reporting the missing exports.
			disallowAutomaticSingleRunInference: true,
			ecmaFeatures: { jsx: true },
		},
	},
});

const VIEW_IMPORTS = `
import type { Invoice, Lookup, Outcome, Shipment } from "../domain/model.ts";
import type { Order, Tagged } from "../domain/schema.ts";
import type { OrderRow } from "./viewAlias.ts";

declare const invoice: Invoice;
declare const other: Invoice;
declare const shipment: Shipment;
declare const outcome: Outcome;
declare const lookup: Lookup;
declare const order: Order;
declare const row: OrderRow;
void [invoice, other, shipment, outcome, lookup, order, row];
`;

function valid(name, body) {
	return {
		name,
		filename: VIEW_FILE,
		code: `${VIEW_IMPORTS}\n${body}`,
		options: [OPTIONS],
	};
}
function invalid(name, body) {
	return {
		...valid(name, body),
		errors: [{ messageId: "askTheBackend" }],
	};
}

ruleTester.run("no-domain-decisions", noDomainDecisions, {
	valid: [
		valid(
			"narrows a discriminated union by its tag",
			'export const isParcel = shipment.kind === "parcel";'
		),
		valid(
			"narrows a discriminated union by its tag after an early return",
			`export function label(shipment: Shipment): number {
        if (shipment.kind === "parcel") return 1;
        if (shipment.kind === "letter") return 2;
        return 0;
      }`
		),
		valid(
			"keeps the tag of a validator-inferred union exempt",
			`export const isFirst = (u: Tagged) => u.kind === "first";`
		),
		valid(
			"skips a spread argument to includes",
			'export const sent = ["sent", "paid"].includes(...[invoice.state]);'
		),
		valid(
			"narrows a union whose tag is a literal in one member and a literal union in another",
			'export const notOk = outcome.status !== "ok";'
		),
		valid(
			"compares a union declared in the view",
			`type Tab = "one" | "two";
      declare const tab: Tab;
      export const onFirst = tab === "one";`
		),
		valid(
			"compares a property a view type adds to a domain type",
			`type Row = Invoice & { tab: "one" | "two" };
      declare const tabbed: Row;
      export const onFirst = tabbed.tab === "one";`
		),
		valid(
			"maps a domain value with a Record lookup",
			`const LABELS: Record<Invoice["state"], string> = { draft: "Draft", sent: "Sent", paid: "Paid" };
      export const label = LABELS[invoice.state];`
		),
		valid(
			"compares two domain values",
			"export const same = invoice.state === other.state;"
		),
		valid(
			"compares a plain string field to a literal",
			'export const isFirst = invoice.id === "first";'
		),
		{
			name: "compares a domain value outside the view files",
			filename: DOMAIN_FILE,
			code: `import type { Invoice } from "./model.ts";
      declare const invoice: Invoice;
      export const isPaid = invoice.state === "paid";`,
			options: [OPTIONS],
		},
	],
	invalid: [
		invalid(
			"compares a domain value to a literal",
			'export const isPaid = invoice.state === "paid";'
		),
		invalid(
			"compares a literal to a domain value",
			'export const unpaid = "paid" !== invoice.state;'
		),
		invalid(
			"switches over a domain value",
			`export function describe(): string {
        switch (invoice.state) {
          case "draft":
            return "Not sent";
          default:
            return "Sent";
        }
      }`
		),
		invalid(
			"checks a domain value against a list of literals",
			'export const sent = ["sent", "paid"].includes(invoice.state);'
		),
		invalid(
			"compares a validator-inferred domain value",
			'export const isOpen = order.status === "open";'
		),
		invalid(
			"compares a literal-union field whose union members share a literal",
			'export const isOpen = lookup.state === "open";'
		),
		invalid(
			"compares a domain value through a view alias",
			'export const isClosed = row.status === "closed";'
		),
		invalid(
			"compares a field after narrowing a validator-inferred union",
			`export function isOpenFirst(u: Tagged): boolean {
        if (u.kind !== "first") return false;
        return u.state === "open";
      }`
		),
	],
});
