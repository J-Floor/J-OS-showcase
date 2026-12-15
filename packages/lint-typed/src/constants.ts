/** Values shared by the lint:typed runner (cli.ts) and the oxlint wrapper (oxlint.ts). */
import { resolve } from "node:path";

/** The repo root: this file sits in packages/lint-typed/src. */
export const ROOT = resolve(import.meta.dir, "../../..");
export const CLEAN_EXIT = 0;
export const FINDINGS_EXIT = 1;
export const TOOL_ERROR_EXIT = 2;
/** How much of a failing tool's stderr (or stdout) an error message quotes. */
export const STDERR_TAIL_CHARS = 2000;
/** The rule a directive reports as unused: a finding id, not an oxlint rule. */
export const UNUSED_RULE = "unused-disable-directive";
