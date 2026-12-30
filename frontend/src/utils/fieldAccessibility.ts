/** Combine field help/error associations without losing caller-owned descriptions. */
export function fieldDescription(
  existing: string | undefined,
  messageId: string,
  hasMessage: boolean,
): string | undefined {
  const ids = [
    ...(existing?.trim().split(/\s+/) || []),
    ...(hasMessage ? [messageId] : []),
  ].filter(Boolean);
  return ids.length ? [...new Set(ids)].join(" ") : undefined;
}
