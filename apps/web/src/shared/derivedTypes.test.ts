import type { ComponentProps } from "solid-js";
import { expectTypeOf, test } from "vitest";

import type { NotificationsSheet } from "../shell/notifications/NotificationsSheet.tsx";

import type { LinkConfirmationStatus } from "./publicForm/linkConfirmation.ts";
import type { OpenProps } from "./types.ts";

test("a confirm page's status is loading, invalid, or the response's own", () => {
	expectTypeOf<
		LinkConfirmationStatus<{ status: "verified" | "expired" }>
	>().toEqualTypeOf<"loading" | "invalid" | "verified" | "expired">();
});

test("the notifications sheet takes the shared controlled-open pair", () => {
	expectTypeOf<
		ComponentProps<typeof NotificationsSheet>
	>().toExtend<OpenProps>();
});
