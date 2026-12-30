import { expect, it } from "vitest";
import { WeakLastValue } from "../utils/weakLastValue";

it("keeps only the latest source memo even when Undo still owns older sources", () => {
  const cache = new WeakLastValue<object, number>(), oldSource = {}, current = {};
  expect(cache.get(current)).toBeUndefined();
  cache.set(oldSource, 42);
  expect(cache.get(oldSource)).toBe(42);
  cache.set(current, 0);
  expect(cache.get(current)).toBe(0);
  expect(cache.get(oldSource)).toBeUndefined();
  cache.set(current, 7);
  expect(cache.get(current)).toBe(7);
});
