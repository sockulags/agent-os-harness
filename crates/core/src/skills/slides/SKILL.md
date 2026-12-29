---
name: slides
description: Make or change a presentation (slides, a deck) that the user edits, comments on and presents beside the conversation.
---
# Slides the user can edit

Write one HTML file in the project whose name ends in `.slides.html`, such as `docs/launch.slides.html`. Harness shows it as slides beside the conversation. The user edits its text, comments on its parts and presents it from there, and it opens in any browser. Name the file in your reply as inline code, so that the user can click it. Do not also show it with show_html.

If the user asks for PowerPoint, PDF or Google Slides, make that format instead.

## The file

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Launch plan</title>
<style>
  body { margin: 0; }
  section { box-sizing: border-box; position: relative; width: 1280px; height: 720px; overflow: hidden; padding: 72px 88px; background: #f7f4ee; color: #1d1b18; font: 28px/1.4 system-ui, sans-serif; }
  h1 { margin: 0; font-size: 76px; line-height: 1.05; letter-spacing: -0.02em; }
  h2 { margin: 0 0 40px; font-size: 48px; line-height: 1.1; }
</style>
</head>
<body>

<section>
  <h1>Checkout opens in three steps</h1>
</section>

<section>
  <h2>Norway goes first</h2>
  <p>12 January, with our own orders a week before.</p>
</section>

</body>
</html>
```

- Each `<section>` directly in the body is one slide, always 1280 by 720 pixels. Never put a section inside a section.
- No scripts, external styles, web fonts or `@import`. They do not run. Draw charts as inline SVG or with sized elements.
- Pictures are `<img>` files in the project, with a path from the slides file, or `data:` addresses. CSS cannot load files.
- Video and sound are `<video src="…" controls>` and `<audio src="…" controls>`, also files in the project (mp4, webm, mov, mp3, wav, m4a). They start by themselves when their slide or `data-step` is shown. A video is silent unless it has `data-sound`.
- The user moves and sizes things by hand. That is written in the element's own `style` as `translate`, `left`, `top`, `width` and `height`. Keep those when you change something else.
- Put text in elements of its own, such as `h2`, `p` and `li`, and not in SVG when the user may want to rewrite it. Put one element on each line, so that a change touches few lines.
- Share the design in one `<style>` with a few classes and variables. Use inline styles only for what one slide needs.

## Speaker notes

When the user asks for notes or a talk, put what to say in one `<aside data-notes hidden>` last in the slide's section, with each paragraph in a `<p>`. Only the speaker sees it, next to the slide, so write it to be read aloud or at a glance, and do not repeat the slide. The user writes in the same notes under the slide.

```html
  <aside data-notes hidden>
    <p>Norway is small enough to watch closely.</p>
  </aside>
```

## The slides

- One idea on each slide, and a heading that says it: "Norway goes first", not "Schedule".
- Few words. Body text at least 24 pixels. What does not fit belongs on another slide. Check that nothing runs outside 1280 by 720.
- Choose one typeface, two or three colors and one kind of layout grid, and let some slides breathe. Avoid decorative icons, gradients and rows of identical cards.
- Never invent numbers, quotes or logos. Say what is missing.

## Motion

Use it only where it helps the talk. It plays when the user presents; while editing, slides stand still.

- `data-transition` on `<body>` for all slides, or on one `<section>` for how that slide comes in: `fade`, `push` or `morph`. Without it the slide changes at once. `fade` is a good default.
- `morph` moves what two slides in a row share: give the same thing the same `data-morph="price"` on both, and it glides from its old place, size and color. The rest fades in.
- `data-step="1"`, `data-step="2"` and so on: the element comes on that click. Equal numbers come together. Its room is kept from the start.
- `data-enter` on such an element says how it comes: `fade` (the default), `rise`, `left`, `right` or `zoom`.
- Other motion is CSS `@keyframes`. It starts when the slide or its step is shown. The state without animation must look finished. Avoid loops.

## When you change slides

Edit only the slides and elements the user points at, and leave every other byte as it is. The user may be writing in the file at the same time, so read it again first. The user sees each change on its slide and can keep or undo it.
