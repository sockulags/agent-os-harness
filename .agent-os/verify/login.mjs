export default async function login({ page, url, with: options }) {
  if (options.user !== "preview") throw new Error("Use the anonymous preview only");
  await page.goto(url);
  await page.locator('[data-thread-entry="result"]').getByRole("button", {
    name: "Bookmark message",
  }).waitFor();
  const empty = await page.evaluate(() => {
    const thread = new URL(location.href).searchParams.get("thread");
    return !("__TAURI_INTERNALS__" in window)
      && localStorage.getItem("harness.thread." + thread + ".bookmarks") === null;
  });
  if (!empty) throw new Error("Expected an unbookmarked browser preview");
}
