// One observer per document handles clipped mixer/TCP panels and detached windows.
const observers = new WeakMap<Document, { observer: IntersectionObserver; listeners: Map<Element, (visible: boolean) => void> }>();
export function observeElementVisibility(element: Element, listener: (visible: boolean) => void): () => void {
  const owner = element.ownerDocument;
  const Observer = owner.defaultView?.IntersectionObserver;
  if (!Observer) { listener(true); return () => {}; }
  let group = observers.get(owner);
  if (!group) {
    const listeners = new Map<Element, (visible: boolean) => void>();
    const observer = new Observer(entries => {
      for (const entry of entries) listeners.get(entry.target)?.(entry.isIntersecting && entry.intersectionRect.width > 0 && entry.intersectionRect.height > 0);
    });
    group = { observer, listeners }; observers.set(owner, group);
  }
  const { observer, listeners } = group;
  listeners.set(element, listener); observer.observe(element);
  return () => {
    if (listeners.get(element) !== listener) return;
    listeners.delete(element); observer.unobserve(element);
    if (!listeners.size) { observer.disconnect(); observers.delete(owner); }
  };
}
