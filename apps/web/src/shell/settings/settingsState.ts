import { createSignal } from "solid-js";

/** One Settings sheet for the whole shell: the topbar gear, the folded topbar
 *  menu and the `?settings=security` deep link all open the same instance. */
const [open, setOpen] = createSignal(false);

export const isSettingsOpen = open;

export function openSettings(): void {
	setOpen(true);
}

export function setSettingsOpen(isOpen: boolean): void {
	setOpen(isOpen);
}
