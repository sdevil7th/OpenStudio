/** One mounted consumer owns its projection. Read scalar/immutable fields
 * without constructing a candidate object on every unrelated store update.
 * Retain only selected values, never the complete input store/document. Keep
 * useShallow at the subscription boundary, including on selector replacement. */
export function createStateFieldSelector<State>() {
  return <Fields extends Record<string, (state: State) => unknown>>(fields: Fields) => {
    type Selection = { [Key in keyof Fields]: ReturnType<Fields[Key]> };
    const keys = Object.keys(fields) as Array<keyof Fields>;
    let selected: Selection | undefined;
    return (state: State): Selection => {
      let next: Selection | undefined;
      for (const key of keys) {
        const value = fields[key](state) as Selection[typeof key];
        if (!selected || !Object.is(selected[key], value)) {
          next ??= { ...selected } as Selection;
          next[key] = value;
        }
      }
      return selected = next ?? selected ?? {} as Selection;
    };
  };
}
