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
	expect(() => {
		storage.setToken("t");
		storage.setSchedule("x");
		storage.clearToken();
		storage.clearSchedule();
	}).not.toThrow();
});
