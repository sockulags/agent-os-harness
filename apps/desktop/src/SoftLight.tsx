import grain from "./assets/grain.svg";

/** Spec 62, "soft light": a faint teal glow from the top-left corner and a light grain, no lines. */
export function SoftLight() {
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {/* Lucas: the glass looked flat on a calm wallpaper, so the window carries its own light:
          teal from the top left, a warm glow on the right, a cool one at the bottom. */}
      <div className="absolute inset-0 bg-[radial-gradient(60rem_40rem_at_0%_0%,rgb(13_148_136/0.16),transparent_70%),radial-gradient(40rem_36rem_at_100%_45%,rgb(245_158_11/0.045),transparent_70%),radial-gradient(50rem_30rem_at_45%_110%,rgb(99_102_241/0.05),transparent_70%)] dark:bg-[radial-gradient(60rem_40rem_at_0%_0%,rgb(45_212_191/0.14),transparent_70%),radial-gradient(40rem_36rem_at_100%_45%,rgb(245_158_11/0.035),transparent_70%),radial-gradient(50rem_30rem_at_45%_110%,rgb(99_102_241/0.05),transparent_70%)]" />
      <div className="absolute inset-0 opacity-[0.05] dark:opacity-[0.03]" style={{ backgroundImage: `url(${grain})` }} />
    </div>
  );
}
