/** The user points with a finger. Such a device most often has no Shift key to make a new line with. */
export const touch = () => window.matchMedia?.("(pointer: coarse)").matches ?? false;

type Key = { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; nativeEvent: { isComposing: boolean } };

/** Enter sends and Shift+Enter is a new line. On a phone Enter is a new line and the button sends. */
export const sends = (event: Key) => event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing
  && (!touch() || event.ctrlKey || event.metaKey);
