import { splitProps } from "solid-js";

/** Split consumer-only props from props forwarded to an ark part. */
export function splitArkProps<Source extends object, Key extends keyof Source>(
	props: Source,
	ownKeys: readonly Key[]
): [Pick<Source, Key>, Omit<Source, Key>] {
	return splitProps(props, ownKeys as Key[]) as unknown as [
		Pick<Source, Key>,
		Omit<Source, Key>,
	];
}
