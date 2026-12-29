import { titleOf, type Content } from "./model";

export async function saveFile(content: Content, format: string) {
  let blob: Blob;
  if (content.kind === "slides") {
    blob = format === "pptx" ? await (await import("./powerpoint")).presentation(content)
      : new Blob([JSON.stringify(content, null, 2)], { type: "application/json" });
  } else {
    blob = format === "docx" ? await (await import("./word")).documentFile(content.body)
      : new Blob([content.body], { type: "text/markdown;charset=utf-8" });
  }
  const link = document.createElement("a");
  link.download = titleOf(content).replace(/[\\/:*?"<>|\p{Cc}]/gu, "-").slice(0, 120) + "." + format;
  link.href = URL.createObjectURL(blob);
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
