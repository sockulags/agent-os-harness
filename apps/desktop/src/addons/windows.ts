/** The window that an add-on opens beside Squad's own: the slide that the audience sees. */
export const startAudience = async (root: HTMLElement) => (await import("./slides/Audience")).start(root);
