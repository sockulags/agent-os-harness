// Spec 62: everything sits on the window's one sheet of glass. Only a few things are raised off
// it, and they share these looks so they read as one family.

/** The composer: the most raised part, a light top edge, a hairline and a soft shadow. */
export const RAISED =
  "bg-white/70 shadow-[inset_0_1px_0_rgb(255_255_255/1),0_0_0_1px_rgb(0_0_0/0.07),0_8px_24px_-12px_rgb(0_0_0/0.2)] dark:bg-white/[0.06] dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.1),0_0_0_1px_rgb(255_255_255/0.06)]";

/** Panels: the work card, and the tables and forms on the app's own pages. */
export const PANEL =
  "bg-white/60 shadow-[inset_0_1px_0_rgb(255_255_255/1),0_0_0_1px_rgb(0_0_0/0.06),0_6px_20px_-10px_rgb(0_0_0/0.2)] ring-0 dark:bg-white/[0.05] dark:ring-0 dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.08),0_0_0_1px_rgb(255_255_255/0.06)]";

/** A chosen item, such as the open thread or the picked project: a faint top-down tone. */
export const SELECTED =
  "bg-gradient-to-b from-white/90 to-white/60 shadow-[inset_0_1px_0_rgb(255_255_255/1),0_0_0_1px_rgb(0_0_0/0.07),0_4px_10px_-4px_rgb(0_0_0/0.12)] dark:from-white/[0.11] dark:to-white/[0.05] dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.12),0_0_0_1px_rgb(255_255_255/0.06),0_4px_12px_-4px_rgb(0_0_0/0.6)]";

/** An unchosen item that can be picked: a faint tone that firms up on hover. */
export const PICKABLE =
  "bg-white/30 shadow-[0_0_0_1px_rgb(0_0_0/0.05)] transition-colors duration-150 hover:bg-white/55 dark:bg-white/[0.025] dark:shadow-[0_0_0_1px_rgb(255_255_255/0.05)] dark:hover:bg-white/[0.06]";

/** The window's soft light, for a panel that covers the window's own. */
export const GLOW = "bg-[radial-gradient(40rem_28rem_at_0%_0%,rgb(13_148_136/0.16),transparent_70%)] dark:bg-[radial-gradient(40rem_28rem_at_0%_0%,rgb(45_212_191/0.14),transparent_70%)]";

/** A dialog over the window: exactly the window's tone and soft light, with no lift of its own. Only the edge and the shadow set it apart. */
export const WINDOW = [
  "bg-stone-50/78 bg-[radial-gradient(60rem_40rem_at_0%_0%,rgb(13_148_136/0.16),transparent_70%),radial-gradient(40rem_36rem_at_100%_45%,rgb(245_158_11/0.045),transparent_70%)] shadow-[inset_0_1px_0_rgb(255_255_255/1),0_0_0_1px_rgb(0_0_0/0.08),0_24px_60px_-20px_rgb(0_0_0/0.35)] backdrop-blur-2xl backdrop-saturate-150",
  "dark:bg-stone-950/80 dark:bg-[radial-gradient(60rem_40rem_at_0%_0%,rgb(45_212_191/0.14),transparent_70%),radial-gradient(40rem_36rem_at_100%_45%,rgb(245_158_11/0.035),transparent_70%)] dark:shadow-[inset_0_1px_0_rgb(255_255_255/0.08),0_0_0_1px_rgb(255_255_255/0.07),0_24px_60px_-20px_rgb(0_0_0/0.8)]",
].join(" ");
