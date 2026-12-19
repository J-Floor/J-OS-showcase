import type { Result } from "neverthrow";

export function compilerOptions(
	options: Record<string, unknown>
): Result<Record<string, unknown>, string>;

export function compileSolid(
	code: string,
	filename: string,
	options: Record<string, unknown>
): { code: string; map: unknown };
