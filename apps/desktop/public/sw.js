// Shows notifications on a phone while Harness is closed. It handles no requests and keeps no
// files, so the app always comes from the computer.
const WORDS = {
  answer: "Needs your answer",
  problem: "Hit a problem",
  finished: "Finished",
  quiet: "Nothing has happened for a while. It may be stuck.",
};

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

const windows = () => self.clients.matchAll({ type: "window", includeUncontrolled: true });

async function show(data) {
  let message = {};
  try {
    message = data.json();
  } catch {
    // Still show something: iOS ends a subscription that stays silent.
  }
  const open = (await windows()).some((client) => client.visibilityState === "visible");
  await self.registration.showNotification(message.title || "Harness", {
    body: WORDS[message.kind] ?? "Something needs you",
    icon: "/icon-180.png",
    // A thread's newer notification takes the place of its older one.
    tag: message.thread ?? "harness",
    renotify: true,
    silent: open,
    data: { thread: message.thread ?? null },
  });
}

async function openThread(thread) {
  const [client] = await windows();
  if (!client) {
    await self.clients.openWindow(thread ? "/?thread=" + encodeURIComponent(thread) : "/");
    return;
  }
  const shown = await client.focus();
  if (thread) (shown ?? client).postMessage({ kind: "open-thread", thread });
}

self.addEventListener("push", (event) => event.waitUntil(show(event.data)));
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(openThread(event.notification.data?.thread));
});
