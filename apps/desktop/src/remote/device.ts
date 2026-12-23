/** An iPhone or iPad browser tab, as opposed to the Home Screen app. */
export function tabOnApple(): boolean {
  const apple = /iPhone|iPad/.test(navigator.userAgent) ||
    (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
  return apple && !matchMedia("(display-mode: standalone)").matches &&
    !("standalone" in navigator && navigator.standalone === true);
}
