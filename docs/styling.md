# Styling guide for module authors

MCRS runs on waiters' phones first. Every module looks like part of one app because it uses the
same **design tokens**: CSS custom properties defined by the core in
`packages/core-client/src/styles/tokens.css` (spec 11.4). This guide shows how to use them.

## The rules

1. **Never hard-code a colour, a distance or a font.** Use a token: `var(--mcrs-color-accent)`, not
   `#1f6feb`. Then light, dark and every future theme work without changes in your module.
2. **Anything a finger hits is at least `--mcrs-tap-target` (44 px)** high, and wide if it is an
   icon. The core already gives buttons, inputs and selects that height.
3. **Phones first.** Lay out for 375 px wide, then let it grow (`grid-template-columns:
repeat(auto-fill, minmax(min(10rem, 45%), 1fr))` is the tile grid of the catalog and tables).
   Inputs use at least 16 px text, so iOS does not zoom in.
4. **Respect the safe area** where something touches the edge of the screen:
   `padding-bottom: max(var(--mcrs-space-2), env(safe-area-inset-bottom))`.
5. **Keep your styles to yourself.** Component styles (`styles:` in `@Component`) are encapsulated
   by Angular. CSS that goes to the whole page (`styles` of your `ClientModule`) is scoped with
   `[data-mcrs-module="<your id>"]`.

## The tokens

| Token                               | Use                                                   |
| ----------------------------------- | ----------------------------------------------------- |
| `--mcrs-color-bg`                   | Page background, and greyed-out (unavailable) entries |
| `--mcrs-color-surface`              | Cards, tiles, bars, dialogs, inputs                   |
| `--mcrs-color-text`                 | Text                                                  |
| `--mcrs-color-muted`                | Secondary text: hints, prices, notes                  |
| `--mcrs-color-border`               | Borders and separators                                |
| `--mcrs-color-accent`               | Main actions, links, highlights (open bill, selected) |
| `--mcrs-color-on-accent`            | Text on an accent background                          |
| `--mcrs-color-danger`               | Errors and destructive actions                        |
| `--mcrs-color-on-danger`            | Text on a danger background                           |
| `--mcrs-color-backdrop`             | Behind dialogs                                        |
| `--mcrs-shadow`                     | Things that float above the page                      |
| `--mcrs-radius`                     | Corners                                               |
| `--mcrs-space-1` … `--mcrs-space-4` | 4, 8, 16, 24 px: gaps and padding                     |
| `--mcrs-font-size-base`             | Body text (16 px)                                     |
| `--mcrs-font-family`                | The system font                                       |
| `--mcrs-tap-target`                 | 44 px: the smallest thing a finger has to hit         |

A lighter or darker shade of a token is made with `color-mix()`, for example the open-bill tile:
`background: color-mix(in srgb, var(--mcrs-color-accent) 12%, var(--mcrs-color-surface))`.

## Light and dark

The tokens have a light and a dark palette. Dark is used when the device prefers it
(`prefers-color-scheme`); `data-theme="light"` or `"dark"` on `<html>` overrides that (the `theme`
module sets it from the user's choice in the settings). A module that only uses tokens needs nothing else. If you really need a colour of
your own, define it as a token of your own for both palettes:

```css
[data-mcrs-module='reports'] {
  --reports-chart-1: #2b8a3e;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme='light']) [data-mcrs-module='reports'] {
    --reports-chart-1: #69db7c;
  }
}
:root[data-theme='dark'] [data-mcrs-module='reports'] {
  --reports-chart-1: #69db7c;
}
```

## Your scope: `data-mcrs-module`

The core marks everything of your module with `data-mcrs-module="<your id>"`:

- `<main>` carries the id of the module whose page is shown;
- every component you put into a slot sits inside an element with your id (it has
  `display: contents`, so it does not change the layout).

So CSS from the `styles` of your `ClientModule` reaches your pages and your slot components, and
nothing else:

```ts
const reports: ClientModule = {
  id: 'reports',
  styles: [
    `
    [data-mcrs-module='reports'] {
      --mcrs-color-accent: #6741d9; /* reports use purple for their actions */
    }
    [data-mcrs-module='reports'] .reports-total {
      font-variant-numeric: tabular-nums;
    }
  `,
  ],
};
```

Overriding a token inside your scope changes it for your module only; the rest of the app keeps
the core's value. Keep such overrides rare: the app should look like one app.

## Checklist

- [ ] No colour, size or font literal in your CSS except inside your own tokens.
- [ ] Every button, link and input you add is at least 44 px high.
- [ ] Looked at it at 375 px wide, in light and in dark.
- [ ] Page-wide CSS starts with `[data-mcrs-module='<your id>']`.
