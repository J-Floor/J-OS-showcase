import { Result } from "neverthrow";
import { onMount } from "solid-js";

const UPDATE_BOOT_KEY = "jf-update-boot";

const writeMarker = Result.fromThrowable(() => {
	sessionStorage.setItem(UPDATE_BOOT_KEY, "1");
});

const takeMarker = Result.fromThrowable(() => {
	if (sessionStorage.getItem(UPDATE_BOOT_KEY) !== "1") return false;
	sessionStorage.removeItem(UPDATE_BOOT_KEY);
	return true;
});

export function markUpdateBoot(): void {
	// Storage is optional. The update must still reload.
	writeMarker().unwrapOr(undefined);
}

export function consumeUpdateBoot(): boolean {
	return takeMarker().unwrapOr(false);
}

// Protected routes consume the marker synchronously in RoleGate. A public
// launch must discard it before later navigation mounts an unrelated gate.
export function expireUnusedUpdateBoot(): void {
	onMount(() => {
		consumeUpdateBoot();
	});
}
