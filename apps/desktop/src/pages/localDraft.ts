// Keep editing possible if the WebView denies persistence or runs out of space.
const memory = new Map<string, string>();
export function read(key: string) {
  if (memory.has(key)) return memory.get(key) ?? "";
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export function write(key: string, value: string) {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
    memory.delete(key);
  } catch {
    memory.set(key, value);
  }
}
