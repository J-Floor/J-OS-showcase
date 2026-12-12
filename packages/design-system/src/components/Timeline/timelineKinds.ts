import { type Accessor, createMemo, createSignal } from "solid-js";

type KindEntry = { kind: string; muted?: boolean | undefined };

type KindCount = { kind: string; count: number };

export type KindFilter = {
	/** Distinct kinds in first-seen order, with their entry counts. */
	kinds: Accessor<KindCount[]>;
	/** Whether a kind's entries are shown. */
	on: (kind: string) => boolean;
	/** Flips one kind. */
	toggle: (kind: string) => void;
	/** Turns every kind on. */
	clear: () => void;
};

/**
 * The per-kind filter state of a timeline. A kind the user has toggled is an
 * override; any other kind takes its default (muted kinds off when
 * `collapseMuted`, everything else on). A controlled timeline shows every kind.
 */
export function createKindFilter(options: {
	entries: () => readonly KindEntry[];
	collapseMuted: () => boolean;
	controlled: () => boolean;
}): KindFilter {
	// Kinds the user has explicitly toggled. Absent = use the default for that
	// kind (muted kinds off, everything else on).
	const [overrides, setOverrides] = createSignal<Record<string, boolean>>({});

	const kinds = createMemo(() => {
		const counts = new Map<string, number>();
		for (const entry of options.entries()) {
			counts.set(entry.kind, (counts.get(entry.kind) ?? 0) + 1);
		}
		return [...counts].map(([kind, count]) => ({ kind, count }));
	});

	/** A kind is off by default only when every one of its entries is muted. */
	const mutedKinds = createMemo(() => {
		const set = new Set(options.entries().map((entry) => entry.kind));
		for (const entry of options.entries()) {
			if (entry.muted !== true) set.delete(entry.kind);
		}
		return set;
	});

	function on(kind: string): boolean {
		// The parent filters (server-side): every entry it sends is shown.
		if (options.controlled()) return true;
		return (
			overrides()[kind] ??
			!(options.collapseMuted() && mutedKinds().has(kind))
		);
	}

	function toggle(kind: string): void {
		setOverrides((prev) => ({ ...prev, [kind]: !on(kind) }));
	}

	function clear(): void {
		setOverrides(
			Object.fromEntries(kinds().map((group) => [group.kind, true]))
		);
	}

	return { kinds, on, toggle, clear };
}
