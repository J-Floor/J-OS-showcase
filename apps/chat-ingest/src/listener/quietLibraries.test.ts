import { describe, expect, it, vi } from "vitest";

import { quietConsole, silentLogger } from "./quietLibraries.ts";
import { socketOptions } from "./socketOptions.ts";

describe("the chat library's output", () => {
	it("goes to a logger that prints nothing, its children included", () => {
		const hasPrinted = vi
			.spyOn(process.stdout, "write")
			.mockReturnValue(true);
		const child = silentLogger.child({ class: "history" });
		for (const logger of [silentLogger, child]) {
			logger.trace("text");
			logger.debug("text");
			logger.info({ text: "text" }, "got history");
			logger.warn("text");
			logger.error("text");
		}
		expect(hasPrinted).not.toHaveBeenCalled();
		hasPrinted.mockRestore();
		expect(socketOptions.logger).toBe(silentLogger);
	});
	it("is dropped from the console methods the encryption library uses", () => {
		const print = vi.fn();
		const target = { debug: print, info: print, warn: print };
		quietConsole(target);
		target.debug("text");
		target.info("Closing session:", {});
		target.warn("text");
		expect(print).not.toHaveBeenCalled();
	});
});
