import { describe, expect, it, vi } from "vitest";
import { observeElementVisibility } from "../utils/elementVisibility";

describe("meter visibility observation", () => {
  it("shares observations per document and retires callbacks without affecting other meters", () => {
    let publish: (entries: unknown[]) => void = () => {};
    const observe = vi.fn(), unobserve = vi.fn(), disconnect = vi.fn();
    const Observer = vi.fn(function (this: unknown, callback: typeof publish) {
      publish = callback; return { observe, unobserve, disconnect };
    });
    const ownerDocument = { defaultView: { IntersectionObserver: Observer } };
    const a = { ownerDocument } as unknown as Element, b = { ownerDocument } as unknown as Element;
    const first = vi.fn(), second = vi.fn();
    const stopA = observeElementVisibility(a, first), stopB = observeElementVisibility(b, second);
    expect(Observer).toHaveBeenCalledTimes(1); expect(observe).toHaveBeenCalledTimes(2);
    publish([{ target: a, isIntersecting: true, intersectionRect: { width: 8, height: 60 } },
      { target: b, isIntersecting: true, intersectionRect: { width: 0, height: 60 } }]);
    expect(first).toHaveBeenLastCalledWith(true); expect(second).toHaveBeenLastCalledWith(false);
    stopA(); expect(disconnect).not.toHaveBeenCalled(); first.mockClear();
    publish([{ target: a, isIntersecting: false, intersectionRect: { width: 0, height: 0 } }]);
    expect(first).not.toHaveBeenCalled(); stopB(); expect(disconnect).toHaveBeenCalledTimes(1);
    const stopAgain = observeElementVisibility(a, first); expect(Observer).toHaveBeenCalledTimes(2); stopAgain();
  });
  it("keeps meters usable where intersection observation is unavailable", () => {
    const listener = vi.fn();
    const stop = observeElementVisibility({ ownerDocument: { defaultView: {} } } as unknown as Element, listener);
    expect(listener).toHaveBeenCalledWith(true); stop();
  });
});
