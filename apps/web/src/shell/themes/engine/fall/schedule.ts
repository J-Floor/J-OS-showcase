/** When to read the ledges again: after something may have moved, on every
 * frame while it goes on moving, and, while snow falls, now and then for what
 * moved with nothing to tell. */
const SETTLE_MS = 600;
const REMEASURE_MS = 500;

export function scheduleMeasures() {
	let isDirty = true;
	let isStartingToMove = false;
	let movingUntil = 0;
	let measuredAt = 0;
	return {
		markDirty(isMoving: boolean): void {
			isDirty = true;
			isStartingToMove ||= isMoving;
		},
		isDue(now: number, isFalling: boolean): boolean {
			if (isStartingToMove) movingUntil = now + SETTLE_MS;
			isStartingToMove = false;
			const isDue =
				isDirty ||
				now < movingUntil ||
				(isFalling && now - measuredAt >= REMEASURE_MS);
			if (isDue) measuredAt = now;
			isDirty = false;
			return isDue;
		},
	};
}

const PRESS_BLOCKERS =
	"a, button, input, select, textarea, label, summary, tr, [role]";
/** Roles that only hold content. */
const PASSIVE_ROLES = new Set([
	"group",
	"list",
	"listitem",
	"main",
	"none",
	"presentation",
	"region",
	"tabpanel",
]);

/** The cursors of what a press or a drag does something to. */
const PRESS_CURSORS = new Set(["pointer", "grab"]);

/** Whether a press lands on a control, link or row, or on anything whose cursor
 *  says that it can be pressed. The stage ignores such a press. A role that only
 *  holds content is not a control. */
export function isControl(
	target: EventTarget | null,
	root: HTMLElement
): boolean {
	let element = target instanceof Element ? target : null;
	if (element && PRESS_CURSORS.has(getComputedStyle(element).cursor))
		return true;
	while (element && element !== root) {
		if (
			element.matches(PRESS_BLOCKERS) &&
			!PASSIVE_ROLES.has(element.getAttribute("role") ?? "")
		)
			return true;
		element = element.parentElement;
	}
	return false;
}
