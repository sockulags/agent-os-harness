# Charts on slides

A chart is a `<figure data-chart>` that holds a small table with the numbers. Squad draws it from the table, in the colors and typeface of the deck, and the user changes the numbers in a table under the slide.

```html
<figure data-chart="column" data-unit="%" data-mark="Friday">
  <table>
    <caption>Share of the week's orders</caption>
    <tr><th></th><th>2026</th></tr>
    <tr><th>Monday</th><td>14</td></tr>
    <tr><th>Friday</th><td>34</td></tr>
  </table>
</figure>
```

- `data-chart`: `column`, `bar`, `stacked`, `line`, `area`, `pie` or `donut`.
- The first row names the series and the first column names what they are measured on. One row on each line. Leave a cell empty when a number is missing.
- `data-unit`: `%`, `$` and other units of one or two characters stand beside each number. A longer unit, such as `MSEK`, is said once.
- `data-mark`, if one thing matters: the row, or with several series the series, that keeps its color while the rest turn grey.
- For a plain count, leave the unit out and let the heading or the series say what is counted. Write numbers without spaces or commas between thousands: `4200`.
- `<caption>` only when the slide's heading does not already say what is measured.
- `data-enter="grow"` lets the drawing grow in when it is presented, with or without `data-step`.
- **Write only the table.** The `<svg>` that may stand in the figure is Squad's drawing of it. Never write or edit one, and delete it when you change the table, so that no other program shows old numbers. In a browser of your own, a chart that Squad has not drawn shows as its table. That is as it should be, so do not fill the room around it.
- Outside the `chart` layout, give the figure a height, such as `style="height: 400px"`.

## Which kind

- Compare things: `bar`, and always when names are long. Over time: `column` for a few points, `line` for many. A whole and its parts: `stacked`, or `pie` and `donut` for at most five parts of one whole.
- At most 12 rows and 5 series. Sort bars by size unless they have an order of their own.
- One or two numbers need no chart. Use the `numbers` layout.
- The heading says what the chart shows, and `<p class="source">` where the numbers come from. Never invent numbers.
