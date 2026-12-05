/** Orders strings by UTF-16 code unit, as `Array.prototype.sort` does by
 *  default: stable across machines, unlike a locale-aware comparison. */
export function compareCodeUnits(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
