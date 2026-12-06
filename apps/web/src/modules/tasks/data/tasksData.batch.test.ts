import { beforeEach, expect, test, vi } from "vitest";

const { mutate } = vi.hoisted(() => ({
	mutate: vi.fn<
		(args: { ids: string[]; status?: string }) => Promise<unknown>
	>(),
}));
vi.mock("convex-solidjs", () => ({
	useMutation: () => ({ mutate }),
	useQuery: () => ({ data: () => {} }),
}));

import type { Id } from "../../../../convex/_generated/dataModel";
import { TASK_BATCH_MAX } from "../../../../convex/lib/constants.ts";

import { useTaskBatchActions } from "./tasksData.tsx";

beforeEach(() => {
	mutate.mockReset();
	mutate.mockResolvedValue(null);
});

test("moveAll sends at most TASK_BATCH_MAX ids per updateMany call", async () => {
	const ids = Array.from(
		{ length: TASK_BATCH_MAX + 1 },
		(_, index) => `task${String(index)}` as Id<"tasks">
	);

	const result = await useTaskBatchActions().moveAll(ids, "done");

	expect(result.isOk()).toBe(true);
	expect(mutate).toHaveBeenCalledTimes(2);
	expect(mutate.mock.calls[0][0].ids).toHaveLength(TASK_BATCH_MAX);
	expect(mutate.mock.calls[1][0].ids).toEqual([ids[TASK_BATCH_MAX]]);
	expect(mutate.mock.calls[0][0].status).toBe("done");
});
