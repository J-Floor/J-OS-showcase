import { vi } from "vitest";

type Watch<Callback> = { callback: Callback; targets: Set<Node> };

/** x, y, width, height. */
type Box = [number, number, number, number];

type Mutated = { added?: Node[]; removed?: Node[] };

/** Gives an element the box layout would give it. */
export function place(element: Element, box: Box): void {
	element.getBoundingClientRect = () => new DOMRect(...box);
}

/** A class of observer that only records what it watches. */
function fakeObserver<Callback>(watches: Watch<Callback>[]) {
	return class {
		private readonly watch: Watch<Callback>;
		constructor(callback: Callback) {
			this.watch = { callback, targets: new Set() };
			watches.push(this.watch);
		}
		observe(target: Node): void {
			this.watch.targets.add(target);
		}
		unobserve(target: Node): void {
			this.watch.targets.delete(target);
		}
		disconnect(): void {
			this.watch.targets.clear();
		}
	};
}

function fakeFrames() {
	const frames = new Map<number, FrameRequestCallback>();
	let last = 0;
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
		last += 1;
		frames.set(last, callback);
		return last;
	});
	vi.stubGlobal("cancelAnimationFrame", (frame: number) => {
		frames.delete(frame);
	});
	return {
		/** Runs the frames asked for so far; one asked for during them waits. */
		frame(now: number): void {
			const due = [...frames.values()];
			frames.clear();
			for (const callback of due) callback(now);
		},
		pendingFrames: () => frames.size,
	};
}

/** The observers and animation frames, fired by hand. */
export function fakeBrowser() {
	const mutations: Watch<MutationCallback>[] = [];
	const resizes: Watch<ResizeObserverCallback>[] = [];
	const sights: Watch<IntersectionObserverCallback>[] = [];
	vi.stubGlobal("MutationObserver", fakeObserver(mutations));
	vi.stubGlobal("ResizeObserver", fakeObserver(resizes));
	vi.stubGlobal("IntersectionObserver", fakeObserver(sights));

	function intersect(target: Element, isIntersecting: boolean): void {
		for (const { callback, targets } of sights) {
			if (!targets.has(target)) continue;
			callback(
				[{ target, isIntersecting } as IntersectionObserverEntry],
				{} as IntersectionObserver
			);
		}
	}

	return {
		...fakeFrames(),
		intersect,
		/** Reports every watched element as on screen. */
		show(): void {
			for (const { targets } of sights)
				for (const target of targets)
					intersect(target as Element, true);
		},
		mutate(target: Node, { added = [], removed = [] }: Mutated): void {
			const record = { addedNodes: added, removedNodes: removed };
			for (const { callback, targets } of mutations)
				if (targets.has(target))
					callback(
						[record as unknown as MutationRecord],
						{} as MutationObserver
					);
		},
		resize(): void {
			for (const { callback, targets } of resizes)
				if (targets.size > 0) callback([], {} as ResizeObserver);
		},
		watched: () =>
			[...mutations, ...resizes, ...sights].reduce(
				(sum, watch) => sum + watch.targets.size,
				0
			),
	};
}

export type FakeBrowser = ReturnType<typeof fakeBrowser>;
