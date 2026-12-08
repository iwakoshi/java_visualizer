/**
 * Whether animations may run: false with `prefers-reduced-motion: reduce` and where matchMedia is
 * missing (tests, very old browsers), so those get the static, cut version.
 */
export function motionAllowed(): boolean {
  return typeof matchMedia === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
}
