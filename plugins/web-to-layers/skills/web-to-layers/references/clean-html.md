# HTML that imports cleanly

The capture reads computed styles and geometry, then maps them to Figma. These choices give the best result.

## Layout

- Use flexbox with `gap` for every row and stack. It maps directly to auto layout: direction, gap, padding, alignment and wrap. Equal margins between blocks are inferred, but `gap` is exact.
- Prefer flex over grid for simple rows of cards. Grid is inferred from positions and is harder to edit afterwards.
- Avoid wrappers that add nothing. Every painted or laid-out box becomes a frame.
- Keep `position: absolute` for things that really float, such as badges. Give them `top`/`right`/`bottom`/`left`, which become constraints.

## Repeated things

Cards, rows and menu items become one component with instances when their structure matches. Keep the same elements in the same order in each one, and vary only the text and the images. An extra tag in one card is enough to split it from the rest.

## Names

Layer names come from the element: its `id`, its class or its text. `header.site-nav` and `article.price-card` give a layer list a person can read. Utility-only class lists do not.

## Text

- One paragraph per element. Inline `<strong>`, `<em>` and `<a>` stay as formatting ranges inside a single text layer.
- Choose a family Figma already has, which covers Google Fonts, or tell the person which font to install.

## Color and type

A color or a type combination used at least three times becomes a local style by default. Reuse a small set of values instead of near duplicates.

## Graphics

- Inline `<svg>` and SVG image files arrive as editable vectors. An SVG used as a CSS background is rasterized.
- Raster images are embedded. Keep each one below 4 MB or it is skipped with a warning.

## State

Show what should be captured. Open the menu, select the tab and finish entrance animations, because a capture is a single moment.
