/** Reports the embed's content height to the parent page (iframe auto-resize). */
export function startHeightReporter(el: HTMLElement, target: Window = window.parent): () => void {
  const post = () => target.postMessage({ type: 'jvm-visualizer:height', height: Math.ceil(el.scrollHeight) }, '*');
  const RO = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  if (!RO) { post(); return () => {}; }
  const ro = new RO(post);
  ro.observe(el);
  post();
  return () => ro.disconnect();
}
