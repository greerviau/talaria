# Coding standards

[AGENTS.md](AGENTS.md) records the design decisions behind these rules.

## Styles

- Select a control by its class or role. Do not select it by position, such as `.bar button:first-child`.
  A rule that dimmed the first button in the reply bar also dimmed Photo library in the menu inside it.
- Take colors from `web/src/tokens.css`, and add a light and dark token when none fits.
  The install and browser colors cannot read tokens. When `--paper` changes, also change `web/public/manifest.webmanifest`, `web/index.html` and `web/src/theme.ts`.
- Give a scroll container `position: relative` when its content includes absolutely positioned elements.
  Without it, elements such as `.sr-only` labels extend the page, and dragging the reply field scrolls the whole app.
- Keep the 48 px tap target when a control should look smaller. Draw the visible shape on the icon and leave the button transparent, as `.latest` does.
- Keep the browser's tap highlight off. Give touch a neutral `:active` style, put hover styles inside `@media (hover: hover)`, and leave focus rings visible for keyboards.
- Size answer buttons from their labels with `flex-basis: auto` in a row that wraps.
  A fixed basis of 100 px squeezed three buttons onto one row and split "(Recommended)" inside the word.

## Inputs

- Spread `typingHints()` from `web/src/typing.ts` on every field where the owner writes a message or an answer.
  Setting `autoComplete="off"` turns off suggestions in Android Chrome, and the browser's spelling menu competes with the keyboard.

## Browser tests

- Test a layout fix by measuring the rendered result at 320 px and at a phone width near 400 px, as `e2e/prompts.spec.ts` does for line counts.
