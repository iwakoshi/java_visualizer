/**
 * Calls `start` once, the first time `el` intersects the viewport (for an iframe, the top-level
 * viewport). Without IntersectionObserver it starts right away. Returns a cancel function.
 */
export function whenVisible(el: Element, start: () => void): () => void {
  const IO = (globalThis as { IntersectionObserver?: typeof IntersectionObserver }).IntersectionObserver;
  if (!IO) { start(); return () => {}; }
  let done = false;
  const io = new IO((entries) => {
    if (done || !entries.some((e) => e.isIntersecting)) return;
    done = true;
    io.disconnect();
    start();
  });
  io.observe(el);
  return () => { done = true; io.disconnect(); };
}
