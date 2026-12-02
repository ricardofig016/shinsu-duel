# UI Theme

The site's look comes from one set of tokens in `public/styles/theme.css`, imported by `public/global.css`, which every page links. Page and component sheets read the tokens instead of hardcoding colors or surfaces.

## Buttons

Every button is the themed site button: the card-background texture as its face, the card frame image (`/assets/images/card/frame.png`) as its border, and warm parchment text. `global.css` draws it for every `button` and `.button` from the `--button-*` tokens, so a plain `<button>` or a link with `class="button"` gets it with no page CSS.

- **Use it as is.** Write the bare element and let the theme style it. To group or space buttons, style the container. A page sheet that sets a button's `background*` or `border*` replaces the images with a flat box.
- **The board is the exception.** `body:has(#game-container)` in `global.css` resets the `--button-*` tokens, so the board's in-play controls (`#fire-charge-container`, `#decision-prompt`, `#position-chooser`) keep their own compact styling.
- **Site chrome on the board opts back in.** A board element that is not an in-play control, such as the end-of-game screen, carries `class="themed-buttons"`, which declares the tokens again for everything inside it.

`public/tests/pages/button-theme.test.js` enforces this. It fails when a board button sits outside both the in-play controls and a `.themed-buttons` scope, when the scope misses a token the board resets, or when a sheet outside the in-play controls restyles a button's face or border.
