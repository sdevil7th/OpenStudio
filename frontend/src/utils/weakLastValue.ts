/** A one-entry memo that does not keep its source document alive. Replacing the
 * weak map also bounds derived data when Undo still owns older source arrays. */
export class WeakLastValue<Key extends object, Value> {
  private entry = new WeakMap<Key, Value>();
  get(key: Key): Value | undefined { return this.entry.get(key); }
  set(key: Key, value: Value): void { this.entry = new WeakMap([[key, value]]); }
}
