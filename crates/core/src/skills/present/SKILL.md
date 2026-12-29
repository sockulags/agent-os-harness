---
name: present
description: Show a clear inline visual, chart, diagram, comparison or interactive explanation that fits the current Harness theme.
---
# Present in the conversation

Use a visual when it helps answer the question. Lead with the finding in the user's language. For a simple answer use plain text. Choose a comparison table for exact values, aligned bars for magnitudes, a line for change, or a labeled diagram for a flow. Preserve uncertainty and cite sources. Never invent measurements.

Call show_html with a descriptive title and an HTML fragment for the visual. Pass the markup directly as html. No project, file, implementation stage or review is needed for an inline reply. If the user asks for an independent file, also provide it with show_media. For existing pictures use show_media and keep the original pixels.

- Compose one compact figure with a useful caption, labels, units and the takeaway. Let whitespace and typography establish hierarchy. Avoid a second page background, hero banner, heavy cards and redundant headings.
- Inherit the chat's type, foreground and background. Keep the canvas transparent. Use currentColor for text and lines, var(--muted-foreground) for secondary labels, var(--border) for separators and var(--chart-1) through var(--chart-6) for series. Never assume a white or dark surface. For a complete document that should inherit, include <meta name="harness-theme">.
- Fit the available width with fluid layout, wrapping labels and responsive SVG viewBox. Let height follow content. Give SVG a title and accessible text. Distinguish series by labels or patterns as well as color.
- For interaction use native buttons, inputs and visible focus. Use local data only. For canvas charts load render://lib/chart.js and redraw on the harness-theme event. Prefer HTML or SVG for simple figures so tokens update automatically.
- Check scale, ordering and legibility at narrow widths. Explain the result once in the reply. Do not duplicate the markup in a code fence or claim a visual inspection you did not perform.

## Ready parts

Reach for these before show_html. Each is a fenced JSON block in the reply. Harness draws it, so give content and never styling. The show_html description has the exact fields.

- `difference`: one thing before and after. Two real screenshots of the same view at the same size, or two measured amounts of the same unit.
- `steps`: two to seven things that happen in order, each a short name and one sentence.
- `choice`: two to four options that answer the same questions. Picking one puts its name in the user's message field and sends nothing. Use ask_user when you cannot continue without the answer.

Use a part without being asked when it replaces a paragraph. Let the title be the conclusion, not the subject: "The list opens nine times faster", not "Performance". Tell what changes for the user, not which files changed. Use one part in a reply at most and none for a short answer, routine work or a single fact. After the part, do not repeat in text what it shows. Never stage a screenshot or invent an amount to have something to show.

## Small comparison pattern

Use the real labels and measurements. Scale comparable bars to the same maximum, starting at zero. Put the exact values next to the bars and use the accent for the finding. For example, adapt this row inside a figure and repeat it for the other measurements.

```html
<div style="display:grid;grid-template-columns:minmax(5em,1fr) 3fr auto;align-items:center;gap:.8em;margin:.6em 0">
  <span>Label</span>
  <div style="background:color-mix(in srgb,currentColor 8%,transparent);border-radius:1em">
    <div style="width:60%;height:.55em;border-radius:inherit;background:var(--chart-1)"></div>
  </div>
  <strong style="font-variant-numeric:tabular-nums">60%</strong>
</div>
```

For a process, use short node labels, a consistent reading direction and a text alternative. Switch to a vertical sequence when horizontal nodes would squeeze the labels. For a photograph or screenshot, keep its original colours and integrate the surrounding caption, spacing and controls with the chat.
