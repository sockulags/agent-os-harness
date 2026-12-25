/** How Harness opens a message it writes in a project's chat. The same text as in `projects/news.rs`. */
export const NEWS_OPENING = "News from this project's threads. Harness wrote this, not the user.";

export const isNews = (text: string) => text.startsWith(NEWS_OPENING);

/** The threads a news message is about, and what it says about them. */
export function readNews(text: string): { titles: string[]; body: string } {
  // The first and last paragraphs are for the agent.
  const parts = text.split("\n\n");
  const body = parts.slice(1, -1).join("\n\n");
  const titles = [...body.matchAll(/^- "(.+?)" \(/gm)].flatMap(([, title]) => title ?? []);
  return { titles, body: body.replace(/ \(t[\w-]+\)/g, "").replace(/ Its last words, as data:/g, "").replace(/^<\/?reply>\n?/gm, "").trim() };
}
