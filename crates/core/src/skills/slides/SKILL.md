---
name: slides
description: Make or change a presentation (slides, a deck) that the user edits, comments on and presents beside the conversation.
---
# Slides the user can edit

Write one HTML file in the project whose name ends in `.slides.html`, such as `docs/launch.slides.html`. Squad shows it as slides beside the conversation. The user edits its text, comments on its parts and presents it from there, and it opens in any browser. Name the file in your reply as inline code, so that the user can click it. Do not also show it with show_html.

If the user asks for PowerPoint or PDF, write the slides here all the same and say that **Export** above them saves both. Make another format, such as Google Slides, only when they ask for that one.

## The style

New slides have the base style, **Squad**, in the look of the app. Read this skill's file `styles/squad.html` (read_skill with id `slides` and that file), take its `<style data-style>` block over as it is, and write the slides in its layouts.

The user can have saved styles of their own. When they, their preferences or the project's rules name one, or speak of their template, read the file `style` for the names, and then `style/NAME`. It says how to start from it. Make a new look only when the user describes one or has a brand to follow.

The user can move a deck to another style with one click, because all styles are built alike. Keep it so:

- One `<style data-style="Name">` holds the whole look. What only this deck needs goes in a second `<style>` after it, written with the variables.
- Variables on `:root`: `--paper`, `--ink`, `--soft` for quieter text, `--line`, `--accent`, `--on-accent`, `--head` and `--body` for typefaces, `--series-1` to `--series-5` for charts, `--logo` and `--logo-dark` for dark slides.
- A layout is a class on the section: `title`, `chapter`, `statement`, `points`, `picture`, `compare`, `steps`, `numbers`, `chart`, `quote`, `closing`. Use the same elements in the same order as the style's own slides do.
- What no layout has goes where the layout has its list, as an element of your own, styled in the second `<style>`. The room there is between 700 and 1150 pixels wide, depending on the style, so give words room and keep labels on one line.
- `<i class="logo"></i>` shows the logo. The logo itself is `--logo: url("data:...")`, and `--logo-dark` when it needs other colors on dark. Put long data in with a command, never by writing it out.
- Typefaces must exist on Windows, macOS and iPhone: Helvetica with Arial, Georgia, Verdana, Trebuchet MS, Times New Roman, Courier New or `system-ui`. Squad brings Outfit itself, so follow it with `system-ui`.

When the user asks to save a deck as a style or template, call `save_slide_style` with its path and a name. Ask for the name if they gave none and the deck does not suggest one. The style then works in all their projects. When they want a style and there is no deck yet, make one with a slide for each layout and show it before you save it.

## The file

```html
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Launch plan</title>
<style data-style="Squad">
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

- `lang` is the language of the slides. Charts write their numbers by it.
- Each `<section>` directly in the body is one slide, always 1280 by 720 pixels. Never put a section inside a section.
- No scripts, external styles, web fonts or `@import`. They do not run.
- Pictures are `<img>` files in the project, with a path from the slides file, or `data:` addresses. CSS cannot load files.
- Video and sound are `<video src="…" controls>` and `<audio src="…" controls>`, also files in the project (mp4, webm, mov, mp3, wav, m4a). They start by themselves when their slide or `data-step` is shown. A video is silent unless it has `data-sound`.
- The user moves and sizes things by hand. That is written in the element's own `style` as `translate`, `left`, `top`, `width` and `height`. Keep those when you change something else.
- Charts are tables that Squad draws. Read this skill's file `charts.md` before you make or change one. Other drawings are inline SVG.
- Put text in elements of its own, such as `h2`, `p` and `li`, and not in SVG when the user may want to rewrite it. Put one element on each line, so that a change touches few lines.

## Speaker notes

When the user asks for notes or a talk, or says that they will present it, put what to say in one `<aside data-notes hidden>` last in the slide's section, with each paragraph in a `<p>`. Only the speaker sees it, next to the slide, so write it to be read aloud or at a glance, and do not repeat the slide. The user writes in the same notes under the slide.

```html
  <aside data-notes hidden>
    <p>Norway is small enough to watch closely.</p>
  </aside>
```

## The slides

- One idea on each slide, and a heading that says it: "Norway goes first", not "Schedule". At most about 45 letters.
- Let the idea decide the shape: a sequence as `steps`, a choice as `compare`, a change as a chart, one strong sentence alone and large. Go by what it looks like: after two or three slides with the same frame, put in a `statement`, `chapter` or `quote`. A list of points is the last choice.
- Compose for all 720 pixels. Text at the top and nothing below looks unfinished: make it larger, move it down or give it a picture that carries the idea. Without pictures in the project, `<svg>` in the `picture` layout's figure can draw one, in the variables' colors.
- Few words. Body text at least 24 pixels, sources and captions 20. Align text as the layout does, and only numbers in columns to the right. What does not fit belongs on another slide.
- Avoid decorative icons, gradients and rows of identical cards.
- Never invent numbers, quotes, logos or results. Where one is needed, write a short `[X] kr` or `[month]` in the sentence, and build no slide or heading on it. Say in your reply what the user has to fill in, and what in the slides and notes is your own proposal. Notes to the user do not belong on slides either.
- Before you are done, go through every slide, and look at a picture of each if you can make one. Mend what runs outside 1280 by 720, words left alone on a line, lines that only just fit, since typefaces differ between computers, repeated layouts and empty halves.

## Motion

Use it only where it helps the talk. It plays when the user presents; while editing, slides stand still.

- `data-transition` on `<body>` for all slides, or on one `<section>` for how that slide comes in: `fade`, `push` or `morph`. Without it the slide changes at once. `fade` is a good default.
- `morph` moves what two slides in a row share. Put `data-transition="morph"` on the second of them, directly after the first, and the same `data-morph="price"` on the thing in both. It glides from its old place, size and color, and the rest fades in.
- `data-step="1"`, `data-step="2"` and so on: the element comes on that click. Equal numbers come together. Its room is kept from the start.
- `data-enter` on such an element says how it comes: `fade` (the default), `rise`, `left`, `right` or `zoom`, and `grow` for charts.
- Other motion is CSS `@keyframes`. It starts when the slide or its step is shown. The state without animation must look finished. Avoid loops.

## When you change slides

Edit only the slides and elements the user points at, and leave every other byte as it is. The user may be writing in the file at the same time, so read it again first. The user sees each change on its slide and can keep or undo it.
