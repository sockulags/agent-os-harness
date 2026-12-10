// Mock only: media in the thread, for screenshots before the real build.
import { useState } from "react";

import type { ThreadView } from "../contracts/ThreadView";
import { SAMPLE_THREAD } from "../fixtures/sample-thread";
import { Markdown } from "@/components/markdown";
import { DiffFold, FileChip, Lightbox, MediaSingle, MediaStrip, type MediaImage } from "@/components/media";

const shot = (name: string, video = false): MediaImage => ({ path: `C:\\NextJs\\wt\\shots\\${name}`, src: `/mock-media/${name}`, video });

export const SHOTS: MediaImage[] = ["b-adress-dator", "a-adress-dator", "c-adress-dator", "b-kontakt-dator", "a-adress-mobil", "b-adress-mobil", "c-adress-mobil", "a-kontakt-dator", "c-kontakt-dator", "a-kontakt-mobil", "b-kontakt-mobil", "c-kontakt-mobil"].map((n) => shot(`skisser-${n}.png`));

const DIFF = `-  <header style={{ backgroundColor: theme.header }}>
-    <h1>{title}</h1>
+  <Stepper steps={steps} current="address" />
+  <h1 className="text-2xl font-semibold">{title}</h1>
   <Field name="postcode" label="Postnummer" />`;

export function MockBlock({ name }: { name: string }) {
  const [open, setOpen] = useState<number | null>(new URLSearchParams(window.location.search).has("lightbox") && name === "shots" ? 0 : null);
  if (name === "shots")
    return (
      <>
        <MediaStrip images={SHOTS} folder="C:\NextJs\wt\shots" total={32} onOpen={setOpen} />
        {open !== null && <Lightbox images={SHOTS} total={32} start={open} onClose={() => setOpen(null)} />}
      </>
    );
  if (name === "diff")
    return (
      <div className="flex flex-col gap-1">
        <DiffFold open={new URLSearchParams(window.location.search).has("diff")} file="src/steps/AddressStep.tsx" added={2} removed={2}>
          <Markdown text={"```diff src/steps/AddressStep.tsx\n" + DIFF + "\n```"} />
        </DiffFold>
        <DiffFold file="src/steps/ContactStep.tsx" added={14} removed={3}>
          <pre />
        </DiffFold>
      </div>
    );
  if (name === "files")
    return (
      <div className="flex flex-wrap gap-2">
        <FileChip path="C:\NextJs\wt\.agent-os\evidence\layout-skisser\resume.md" size="2 KB" />
        <FileChip path="C:\NextJs\wt\shots\genomgang-b.mp4" size="4.1 MB" />
      </div>
    );
  if (name === "single") return <MediaSingle image={shot("skisser-b-kontakt-dator.png")} onOpen={() => setOpen(0)} />;
  return null;
}

/** The user's own image, above their bubble. */
export function MockUserImage() {
  return (
    <div className="flex justify-end">
      <div className="h-36 w-20 overflow-hidden rounded-2xl ring-1 ring-black/[0.07] dark:ring-white/[0.08]">
        <img src="/mock-media/skisser-c-kontakt-mobil.png" alt="" className="size-full object-cover object-top" />
      </div>
    </div>
  );
}

const fence = (name: string) => "```mock\n" + name + "\n```";

export const MEDIA_THREAD: ThreadView = {
  ...SAMPLE_THREAD,
  meta: { ...SAMPLE_THREAD.meta, title: "Layoutskisser för adress och kontakt", project: "C:\\NextJs\\e-forms" },
  workers: [],
  turnRunning: false,
  plan: [],
  items: [
    { type: "user", text: "Gör layoutskisser för adress- och kontaktsteget. Tre varianter, mobil och dator." },
    { type: "turn", summary: "4 edits · 3 commands · read_playbook · write_task_list · begin_stage", items: [] },
    {
      type: "agent",
      text: [
        "Skisserna är klara: tre varianter (A, B, C) för två skärmar, i mobil och dator.",
        "",
        fence("shots"),
        "",
        "Min rekommendation är **B**. Stegen syns hela tiden på dator, och rubriken ligger inte längre i sidhuvudet, så ett eget tenant-tema kan inte dölja den.",
        "",
        fence("diff"),
        "",
        "Noten för återupptagning och en kort genomgång av variant B:",
        "",
        fence("files"),
      ].join("\n"),
    },
    { type: "user", text: "@image\nKan rubriken ligga så här i stället, ovanför stegen?" },
    { type: "turn", summary: "1 edit · 1 command", items: [] },
    {
      type: "agent",
      text: ["Ja. Jag har flyttat rubriken ovanför stegen i variant B. Så här ser kontaktsteget ut nu:", "", fence("single")].join("\n"),
    },
  ],
};
