/** How fast the rows drift while the pointer is over them, against their normal pace. */
const SLOWED = 0.25;

/**
 * Slows every animation under `group` while the pointer is over it and
 * restores them when it leaves. One change of rate per move, so there is
 * nothing to compute per frame. Returns the cleanup.
 */
export function slowOnHover(group: HTMLElement) {
	function setPace(pace: number) {
		const animations = group.getAnimations({ subtree: true });
		for (const animation of animations) animation.updatePlaybackRate(pace);
	}
	function slow() {
		setPace(SLOWED);
	}
	function resume() {
		setPace(1);
	}
	group.addEventListener("pointerenter", slow);
	group.addEventListener("pointerleave", resume);
	return () => {
		group.removeEventListener("pointerenter", slow);
		group.removeEventListener("pointerleave", resume);
	};
}
