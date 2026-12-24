import { vi } from "vitest";

export type Attempt = { resolve: () => void; reject: (error: unknown) => void };

/** Every element made since the test last cleared this, oldest first. */
export const made: FakeAudio[] = [];

/** An element that holds its play attempts until the test settles them. */
export class FakeAudio extends EventTarget {
	readonly source: string;
	loop = false;
	volume = 1;
	currentTime = 0;
	muted = false;
	paused = true;
	attempts: Attempt[] = [];
	mutedWhenPlayed: boolean[] = [];
	readonly play = vi.fn(() => {
		this.paused = false;
		this.mutedWhenPlayed.push(this.muted);
		return new Promise<void>((resolve, reject) => {
			this.attempts.push({ resolve, reject });
		});
	});
	readonly pause = vi.fn(() => {
		this.paused = true;
	});

	constructor(source: string) {
		super();
		this.source = source;
		made.push(this);
	}
}
