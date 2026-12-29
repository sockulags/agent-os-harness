---
name: slides
description: Make or change a presentation (slides, a deck) that the user edits, comments on and presents beside the conversation.
---
# Slides the user can edit

Write one HTML file in the project whose name ends in `.slides.html`, such as `docs/launch.slides.html`. Harness shows it as slides beside the conversation. The user edits its text, comments on its parts and presents it from there, and it opens in any browser. Name the file in your reply as inline code, so that the user can click it. Do not also show it with show_html.

If the user asks for PowerPoint, PDF or Google Slides, make that format instead.

## The style

Before you make a new deck, read this skill's file `style` (read_skill with id `slides` and file `style`). It holds the user's own style if they have chosen one, and says how to start from it. Follow it, also when you would have chosen another look.

If there is none, it names the styles that come with Squad. Read the one that suits the subject, take its `<style data-style>` block over as it is, and write the slides in its layouts. Make a style of your own only when the user describes a look or has a brand to follow.

The user can move a deck to another style with one click, because all styles are built alike. Keep it so:

- One `<style data-style="Name">` holds the whole look. What only this deck needs goes in a second `<style>` after it, written with the variables.
- Variables on `:root`: `--paper`, `--ink`, `--soft` for quieter text, `--line`, `--accent`, `--on-accent`, `--head` and `--body` for typefaces, `--series-1` to `--series-5` for charts, `--logo` and `--logo-dark` for dark slides.
- A layout is a class on the section: `title`, `chapter`, `statement`, `points`, `picture`, `compare`, `numbers`, `chart`, `quote`, `closing`. Use the same elements in the same order as the style's own slides do.
- `<i class="logo"></i>` shows the logo. The logo itself is `--logo: url("data:...")`, and `--logo-dark` when it needs other colors on dark. Put long data in with a command, never by writing it out.
- Typefaces must exist on Windows, macOS and iPhone: Helvetica with Arial, Georgia, Verdana, Trebuchet MS, Times New Roman, Courier New or `system-ui`.

When the user wants a style of their own, make it as such a deck, with one slide for each layout, in `slides-style.slides.html` in the project's root. New decks in the project then follow it. For all their projects, they choose **Use as my style** in the menu above the slide.

## The file

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Launch plan</title>
<style data-style="Signal">
  ...
</style>
</head>
<body data-transition="fade">

<section class="title">
  <h1>Checkout opens in three steps</h1>
  <p class="lead">Plan for January</p>
  <i class="logo"></i>
</section>

</body>
</html>
```

- Each `<section>` directly in the body is one slide, always 1280 by 720 pixels. Never put a section inside a section.
- No scripts, external styles, web fonts or `@import`. They do not run.
- Pictures are `<img>` files in the project, with a path from the slides file, or `data:` addresses. CSS cannot load files.
- Video and sound are `<video src="…" controls>` and `<audio src="…" controls>`, also files in the project (mp4, webm, mov, mp3, wav, m4a). They start by themselves when their slide or `data-step` is shown. A video is silent unless it has `data-sound`.
- The user moves and sizes things by hand. That is written in the element's own `style` as `translate`, `left`, `top`, `width` and `height`. Keep those when you change something else.
- Charts are tables that Squad draws. Read this skill's file `charts.md` before you make or change one. Other drawings are inline SVG.
- Put text in elements of its own, such as `h2`, `p` and `li`, and not in SVG when the user may want to rewrite it. Put one element on each line, so that a change touches few lines.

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
- Vary the layouts and let some slides breathe. Avoid decorative icons, gradients and rows of identical cards.
- Never invent numbers, quotes or logos. Say what is missing.

## Motion

Use it only where it helps the talk. It plays when the user presents; while editing, slides stand still.

- `data-transition` on `<body>` for all slides, or on one `<section>` for how that slide comes in: `fade`, `push` or `morph`. Without it the slide changes at once. `fade` is a good default.
- `morph` moves what two slides in a row share: give the same thing the same `data-morph="price"` on both, and it glides from its old place, size and color. The rest fades in.
- `data-step="1"`, `data-step="2"` and so on: the element comes on that click. Equal numbers come together. Its room is kept from the start.
- `data-enter` on such an element says how it comes: `fade` (the default), `rise`, `left`, `right` or `zoom`, and `grow` for charts.
- Other motion is CSS `@keyframes`. It starts when the slide or its step is shown. The state without animation must look finished. Avoid loops.

## When you change slides

Edit only the slides and elements the user points at, and leave every other byte as it is. The user may be writing in the file at the same time, so read it again first. The user sees each change on its slide and can keep or undo it.
