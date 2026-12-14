import { type Accessor, createSignal } from "solid-js";

/** The parent's hold on the collapsed days: the set it keeps, and the
 *  change it hears. Without `collapsedDays` the Timeline keeps its own set. */
type CollapsedDaysProps = {
	collapsedDays?: ReadonlySet<string> | undefined;
	onCollapsedDaysChange?: ((days: ReadonlySet<string>) => void) | undefined;
};

/** The day keys the reader has closed. A change makes a new set, so the lines
 *  rebuild; a closed day stays closed as its entries change, since its key is
 *  its day. A parent's set (`collapsedDays`) wins over the Timeline's own, so
 *  a list that remounts keeps the days the reader closed. */
export function createCollapsedDays(props: () => CollapsedDaysProps): {
	collapsed: Accessor<ReadonlySet<string>>;
	setOpen: (dayKey: string, isOpen: boolean) => void;
} {
	const [own, setOwn] = createSignal<ReadonlySet<string>>(new Set());
	function collapsed(): ReadonlySet<string> {
		return props().collapsedDays ?? own();
	}
	/** Sets the day's state from zag's value. A state the day already has
	 *  changes nothing, so the lines do not rebuild and the parent hears no
	 *  change. */
	function setOpen(dayKey: string, isOpen: boolean): void {
		const current = collapsed();
		if (current.has(dayKey) === !isOpen) return;
		const next = new Set(current);
		if (isOpen) {
			next.delete(dayKey);
		} else {
			next.add(dayKey);
		}
		setOwn(next);
		props().onCollapsedDaysChange?.(next);
	}
	return { collapsed, setOpen };
}
