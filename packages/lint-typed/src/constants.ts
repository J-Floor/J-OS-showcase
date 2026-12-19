/** Values shared by the lint:typed runner (cli.ts), the oxlint wrapper (oxlint.ts) and the typecheck runner (typecheck.ts). */
import { resolve } from "node:path";

/** The repo root: this file sits in packages/lint-typed/src. */
export const ROOT = resolve(import.meta.dir, "../../..");
export const TOOL_ERROR_EXIT = 2;
