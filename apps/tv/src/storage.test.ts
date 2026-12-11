import { afterEach, expect, it, vi } from "vitest";

import { storage } from "./storage.ts";

afterEach(() => {
	localStorage.clear();
	vi.restoreAllMocks();
});

it("keeps the token and the schedule under separate keys", () => {
	storage.setToken("token-1");
	storage.setSchedule("<schedule/>");
	expect(storage.getToken()).toBe("token-1");
	expect(storage.getSchedule()).toBe("<schedule/>");
	storage.clearToken();
	expect(storage.getToken()).toBeNull();
	expect(storage.getSchedule()).toBe("<schedule/>");
	storage.clearSchedule();
	expect(storage.getSchedule()).toBeNull();
});

it("defaults the display mode to the slideshow", () => {
	expect(storage.getMode()).toBe("slideshow");
});

it("round-trips the display mode", () => {
	storage.setMode("demo");
	expect(storage.getMode()).toBe("demo");
	storage.setMode("slideshow");
	expect(storage.getMode()).toBe("slideshow");
});

it("treats an unknown stored mode as the slideshow", () => {
	localStorage.setItem("jfloor-tv-mode", "bogus");
	expect(storage.getMode()).toBe("slideshow");
});

it("treats unavailable storage as empty and never throws", () => {
	vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
		throw new Error("blocked");
	});
	vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
		throw new Error("blocked");
	});
	vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
		throw new Error("blocked");
	});
	expect(storage.getToken()).toBeNull();
	expect(storage.getSchedule()).toBeNull();
	expect(storage.getMode()).toBe("slideshow");
	expect(() => {
		storage.setToken("t");
		storage.setSchedule("x");
		storage.setMode("demo");
		storage.clearToken();
		storage.clearSchedule();
	}).not.toThrow();
});
