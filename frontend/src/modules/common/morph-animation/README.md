<!-- review:unreviewed -->
# Morph animation

A generative WebGL2 rendering of the brand mark: a single fragment shader draws a "liquid pixel" cell that continuously morphs around the logo.

## Variants

Three variants share the engine:

- `single`: one resting cell for the marketing hero. Fills its caller's container; the host page handles positioning and blending.
- `colony`: divides 1 → 2 → 3 → 5 and merges back for the auth background. Renders bare as a fixed, non-interactive layer at 20% opacity with `mix-blend-multiply` (normal blending in dark mode). Apps replacing this module own that layout and blending.
- `database`: renders the lucide database icon in the same grain style for the features page. Fills its caller's container like `single`.

## Shader design

- **One curve, five shapes:** a single parametric closed curve produces the logo squircle (superellipse `n = 3.54`, matching `brand/mark.app.svg` at the axes and diagonals), a circle, a rounded triangle, an organic blob, and a soft diamond. Band centerlines sit at `0.4628` and `0.25` in `[-0.5, 0.5]`, with half-width `0.05` (thickened from the mark's `0.0372`).
- **Drift without a timeline:** each shape carries a slowly drifting score driven by layered off-beat sine waves, blended via sharpened softmax. The logo has the highest standing bias. The flow returns to the mark at irregular intervals without resetting.
- **Fixed gradient:** color runs from orchid at the bottom through violet to periwinkle at the top, matching the warm marketing gradient accent. Grain hue depends on screen position, keeping colors stationary while the shape moves through them.
- **Brand palette:** on plain page backgrounds, `palette="brand"` substitutes the four marketing hues, slowly rotating through one- or two-hue frame palettes.
- **Soft-edge grains:** the field quantizes to a fine grid of small `+` grains. Cells outside the boundary survive probabilistically, shrink, and fade individually to create a granular edge.
- **Theme-aware shading:** dark mode glows with a bright band core and white rim. Light mode uses saturated hues with an even body and faint contour for low-opacity `mix-blend-multiply` layers. `palette="brand"` uses a pale body with a thin vivid contour.
- **Database icon:** `database` replaces the morphing curve with the distance field of lucide's database icon strokes, using rounded joins, thicker strokes, and extra warp to emphasize the blob silhouette before the three discs. Grains, color, entrance, and fizz behave identically.
- **Mitosis:** `colony` cells combine through a smooth minimum that pinches shared membranes apart during splits. Each daughter cell runs at a time offset scaled by separation, diverging as it splits and re-synchronizing on merge.
- **Condensing entrance:** on mount, grain survival falloff starts wide open across the full frame and tightens over `enterSeconds` to precipitate the mark from the outside in without moving any grain. One uniform (`uEnter`) controls it; at `1` the shader equals the resting state with no extra work.
- **Reduced motion:** `prefers-reduced-motion` reduces `speed` to one-fifth and replaces the condensing entrance with an opacity fade. A `still` instance holds its frame without fizzing.

## Props and modes

Component props configure each call site: `variant`, `grid` (pixel density), `speed` (clock scale; `1` matches prototype pace), `overscan` (canvas margin; values below `1` magnify), `palette`, `still`, and `fizz`.

`still` freezes the clock at a chosen value. The piece condenses in on mount (in view or not), then holds that frame and redraws only when the theme or another prop changes, incurring zero ongoing render cost.

`fizz` animates a `still` instance's grains on an independent clock while the shape stays fixed: the grid wavers gently and edge grains flicker in and out. A fizzing still draws whenever it is in view.

`grid` counts cells across the canvas, shrinking grains as it rises. `minGrainPx` caps the minimum desktop grain size so grains stay legible as pixels, and `minGrainPxPhone` applies below the `sm` breakpoint to keep phone grains larger.

Static non-animated surfaces share this `+` pixel language via `styling/plus-grain.css`.

## Cost

Rendering runs in one fullscreen pass with no textures or feedback buffers; at rest, the shader evaluates only one cell. Canvases larger than Full HD render at a capped resolution to bound GPU cost. Prototypes under `.todos/morph-animation/` record the design exploration; the shader and call sites hold the final tuned values.
