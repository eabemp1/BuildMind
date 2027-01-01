/** Coach-only sizing; never mutate the shared app shell or viewport. */
export function getCoachViewportHeight({
  containerTop, containerBottom, containerHeight, viewportTop, viewportHeight, paddingTop, paddingBottom,
}: {
  containerTop: number; containerBottom: number; containerHeight: number;
  viewportTop: number; viewportHeight: number; paddingTop: number; paddingBottom: number;
}): number | null {
  const visible = Math.min(containerBottom, viewportTop + viewportHeight) - Math.max(containerTop, viewportTop);
  const available = Math.floor(Math.min(containerHeight, visible) - Math.max(0, paddingTop) - Math.max(0, paddingBottom));
  if (!Number.isFinite(available) || available <= 0) return null;
  // Short keyboards/landscape can leave less space than the header + composer.
  // Let the existing outer page scroll rather than collapsing or overlaying either.
  return Math.max(280, available);
}
