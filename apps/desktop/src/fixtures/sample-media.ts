import type { MediaFile } from "../contracts/MediaFile";
import type { ThreadView } from "../contracts/ThreadView";
import { SAMPLE_META, SAMPLE_THREAD } from "./sample-thread";

/** Spec 68: a thread with the media the agent named and the user attached. Invented sketches. */
const SHOTS = "C:\\NextJs\\wt\\shots";

const shot = (name: string): MediaFile => ({ path: `${SHOTS}\\skisser-${name}.png`, kind: "image", bytes: 48_000, shape: name.endsWith("mobil") ? [390, 780] : [1280, 800] });

export const SAMPLE_SHOTS: MediaFile[] = ["a-adress-dator", "b-adress-dator", "c-adress-dator", "a-kontakt-dator", "b-kontakt-dator", "c-kontakt-dator", "b-kontakt-mobil", "c-kontakt-mobil"].map(shot);

const PATCH = [
  "@@ -12,4 +12,4 @@",
  "   return (",
  "-    <header style={{ backgroundColor: theme.header }}>",
  "-      <h1>{title}</h1>",
  "+    <Stepper steps={steps} current=\"address\" />",
  "+    <h1 className=\"text-2xl font-semibold\">{title}</h1>",
  "     <Field name=\"postcode\" label=\"Postnummer\" />",
].join("\n");

export const SAMPLE_MEDIA_THREAD: ThreadView = {
  ...SAMPLE_THREAD,
  meta: { ...SAMPLE_META, title: "Layoutskisser för adress och kontakt", project: "C:\\code\\my-store" },
  workers: [],
  plan: [],
  subagents: [],
  turnRunning: false,
  items: [
    { type: "user", at: "2026-12-10T10:11:00.000Z", text: "Gör layoutskisser för adress- och kontaktsteget. Tre varianter, mobil och dator.", attachments: [], steered: false },
    { type: "turn", seconds: 71, inputTokens: 18000, outputTokens: 900,  summary: "4 edits · ran 3 commands · read_playbook · begin_stage", items: [] },
    {
      type: "agent", at: "2026-12-10T10:13:00.000Z",
      text: [
        "Skisserna är klara: tre varianter (A, B, C) för två skärmar, i mobil och dator.",
        "",
        `Skärmbilder: \`${SHOTS}\\\` (32 PNG). Noten för återupptagning ligger i \`.agent-os/evidence/layout-skisser/resume.md\`.`,
        "",
        "Min rekommendation är **B**. Stegen syns hela tiden på dator, och rubriken ligger inte längre i sidhuvudet.",
      ].join("\n"),
      media: [
        { folder: SHOTS, files: SAMPLE_SHOTS, total: 32 },
        {
          folder: null,
          files: [
            { path: "C:\\code\\my-store\\.agent-os\\evidence\\layout-skisser\\resume.md", kind: "file", bytes: 2_100 },
          ],
          total: 0,
        },
      ],
      diffs: [
        { path: "src/steps/AddressStep.tsx", added: 2, removed: 2, patch: PATCH },
        { path: "src/steps/ContactStep.tsx", added: 14, removed: 3, patch: "@@ -1,2 +1,2 @@\n-old\n+new" },
      ],
    },
    { type: "turnEnded", stopReason: "end_turn" },
    { type: "user", at: "2026-12-10T10:12:00.000Z", text: "Kan rubriken ligga så här i stället, ovanför stegen?", attachments: [{ ...shot("c-kontakt-mobil"), path: "C:\\Users\\you\\.harness\\media\\1765360000-0\\skisser-c-kontakt-mobil.png" }], steered: false },
    { type: "turn", seconds: 71, inputTokens: 18000, outputTokens: 900,  summary: "1 edit · ran 1 command", items: [] },
    {
      type: "agent", at: "2026-12-10T10:14:00.000Z",
      text: `Ja. Jag har flyttat rubriken ovanför stegen i variant B. Så här ser kontaktsteget ut nu: \`${SHOTS}\\skisser-b-kontakt-dator.png\``,
      media: [{ folder: null, files: [shot("b-kontakt-dator")], total: 1 }],
      diffs: [],
    },
    { type: "turnEnded", stopReason: "end_turn" },
  ],
};
