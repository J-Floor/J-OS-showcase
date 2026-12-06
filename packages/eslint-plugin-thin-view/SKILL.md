---
name: thin-view
description: Use when writing or reviewing view-layer code (components, pages, client hooks) that reads or writes backend data, or when a thin-view lint rule reports a line. The view shows what the backend decided and sends what the user asked for. Business decisions, joins, validation and multi-item writes belong in the backend.
---

# Thin view

The backend owns the rules. The view renders the backend's answers and
sends the user's requests. When the view decides, the rule exists twice, or
only in the client, where any caller can skip it.

## Finding classes

- **filter**: the view drops rows the user may not see.
  `orders.filter((order) => order.ownerId === me.id)`. The backend returns
  only the rows the caller may see.
- **derive**: the view computes a business value.
  `const overdue = invoice.state === "sent" && invoice.dueAt < now`. The
  backend returns `overdue` as a field.
- **permission**: the view decides who may act.
  `{user.role === "admin" && <DeleteButton />}`. The backend returns
  `allowed: { delete: true }` and checks it again on the write.
- **join**: the view resolves ids to names from a list it loaded.
  `users.find((user) => user.id === task.assigneeId)?.name`. The list
  can miss entries. The backend returns `assigneeName`.
- **validation**: only the view checks the input.
  `if (quantity > stock) showError()`. The backend validates and returns the
  reason; the view may repeat the check for fast feedback.
- **dup-rule**: the same rule is written in the view and in the backend, so
  they drift. Keep the backend copy and return its result.
- **multi-write**: the view fires several writes together.
  `Promise.all(ids.map((id) => archive({ id })))`. One write can fail after
  the others succeeded.

## What stays in the view

- Formatting: dates, numbers, plurals, copy.
- Sorting, search and paging of rows the backend already returned.
- Layout and UI state: open panels, tabs, focus, drafts.
- Narrowing a discriminated union to render a variant:
  `shipment.kind === "parcel"`.
- UI gating that a backend gate repeats: hiding a button the backend would
  refuse anyway, read from the backend's allowed-actions map.

## How to fix each class

- **filter, derive, join**: add the field or the filtered query to the
  backend. Return the decision, not the inputs to it.
- **permission**: return an allowed-actions map with a reason for each
  refusal, such as `{ archive: { allowed: false, reason: "Already paid" } }`.
  Gate the button on it. Check the same rule in the write.
- **validation**: validate in the write and return a typed refusal with a
  reason. Show that reason.
- **multi-write**: add one batch mutation. It validates every item before it
  writes any. Bound it with a maximum batch size, and chunk large selections
  in the client.
- **copy per state**: map the value with a lookup, not a comparison:
  `const LABEL: Record<Invoice["state"], string> = { draft: "Draft", sent: "Sent", paid: "Paid" }`.

## The rules

- `thin-view/no-domain-decisions` (typed linting): reports a view that
  compares a domain value to a string literal with `===`, `!==`, `switch` or
  `[...].includes()`. Options: `viewFiles`, `domainSources`. A value is a
  domain value when its type is a union of string literals declared, or
  owned by a type declared, in a domain source. Discriminant narrowing is
  allowed.
- `thin-view/no-client-transactions`: reports `Promise.all` or
  `Promise.allSettled` over calls named in `mutationCallees`, in an array or
  a `.map` callback. Options: `viewFiles`, `mutationCallees`.
- `thin-view/gated-endpoints`: reports an export (`const`, `let`, `var` or
  default) in a backend file built from a call whose chain does not start
  at an allowed builder. Casts, `!`, `?.` and `await` are looked through.
  It matches names in the source, not bindings: an import renamed to an
  allowed name passes. Options: `backendFiles`, `allowedBuilders`,
  `ignoreCallees`.

Globs match the file's path relative to ESLint's working directory.

```js
import thinView from "eslint-plugin-thin-view";

export default [
	{
		plugins: { "thin-view": thinView },
		rules: {
			"thin-view/no-domain-decisions": [
				"error",
				{ viewFiles: ["src/views/**"], domainSources: ["server/**"] },
			],
			"thin-view/no-client-transactions": [
				"error",
				{ viewFiles: ["src/views/**"], mutationCallees: ["mutateAsync"] },
			],
			"thin-view/gated-endpoints": [
				"error",
				{
					backendFiles: ["server/endpoints/**"],
					allowedBuilders: ["guarded"],
					ignoreCallees: ["defineSchema"],
				},
			],
		},
	},
];
```

## Review questions lint cannot answer

- Does the view hide or disable something the backend would accept?
- Does the backend accept something the view hides?
- Does the view resolve ids to names from a list that can miss entries?
- Does a list filter run only in the client?
- Is any rule written twice?
- Does any export reach the raw builder through an alias or a re-export
  (`export { x }`)?
