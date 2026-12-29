/** A fixed action message in the screen's language. Anything else is shown as written. */
export const said = (message: string, t: { messages: Record<string, string> }) =>
  Object.hasOwn(t.messages, message) ? (t.messages[message] ?? message) : message;
