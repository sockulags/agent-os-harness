import { useRef, useState, type RefObject } from "react";

import { langOf, readSheet, type Sheet } from "./chart-data";
import { chartWritten } from "./chart-source";
import { drawFigure } from "./chart-view";
import { ChartEditor } from "./ChartEditor";
import type { Slide } from "./deck";
import { standStill } from "./motion";
import type { FrameHandle } from "./SlideFrame";

interface Open { slide: Slide; number: number; sheet: Sheet; lang: string }

/** Opens a chart on the slide for its numbers. */
export function useChart(frame: RefObject<FrameHandle | null>, slide: Slide, edit?: (drawn: Slide, source: string) => void) {
  const [chart, setChart] = useState<Open | null>(null);
  const drawing = useRef("");
  const show = (sheet?: Sheet) => {
    const figure = chart && frame.current?.chart(chart.number);
    // When the slide has gone away, the last drawing is still the right one.
    if (figure) {
      drawing.current = drawFigure(figure, sheet);
      standStill(figure.ownerDocument);
    }
    return drawing.current;
  };
  const open = edit && ((number: number) => {
    const figure = frame.current?.chart(number);
    const sheet = figure && readSheet(figure);
    if (sheet) setChart({ slide, number, sheet, lang: langOf(figure) });
  });
  const editor = chart && edit && (
    <ChartEditor key={`${chart.slide.from}/${chart.number}`} sheet={chart.sheet} lang={chart.lang} drawn={slide.source} show={show}
      done={(sheet) => {
        const svg = show(sheet);
        // Without its numbers there is no drawing, and then the table stays as it was written.
        if (JSON.stringify(sheet) !== JSON.stringify(chart.sheet)) edit(chart.slide, chartWritten(chart.slide, chart.number, chart.sheet, sheet, svg));
        setChart(null);
      }}
      cancel={() => { show(); setChart(null); }} />
  );
  return { open, editor };
}
