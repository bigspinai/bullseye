# Demo credits and provenance

Every asset is listed here when it is added. Nothing is downloaded at run time, and the demos hold no font, sound, video or image file; all artwork is drawn, and all sound synthesised, in code. Text uses the visitor's system font.

| Asset | Source | License |
| --- | --- | --- |
| The Shy Thing (creature) | Original work by Bigspin AI, drawn in code in `shy-thing/view.ts`. Not based on any existing character. | MIT, with this repository |
| The Shy Thing's still life: lamp, mug, books, plant, table, berry | Original work by Bigspin AI, drawn in code in `shy-thing/scene.ts` and `view.ts`. | MIT, with this repository |
| Director's Cut: the film "The Last One" (story, the characters Pell and Ombo, the small visitor, tea room, props, animation, camera work, 21 set-ups) | Original work by Bigspin AI, written and built in code in `directors-cut/story.ts`, `cameras.ts` and `stage.ts`, and rendered live with three.js. No downloaded models, textures, motion data or fonts. The visitor is a cameo by the Shy Thing. | MIT, with this repository |
| Look Where You're Going: skater, board, cone, box, hydrant and rail sprites, the palette (`#0A1F12`, `#5CAD70`, `#874FFF`, `#DA3724`) and "WIPEOUT!" | Pixel art by Bigspin AI, adapted from the 404 game on bigspin.ai, in `look-where-youre-going/game.js`. The brand font is not included; the game uses the system monospace font. | MIT, with this repository |
| Two Ways In: the bedroom, the corridor, the yard, the morning, and both visitors in every pose | Original work by Bigspin AI, drawn in code in `two-ways-in/paint.ts`. The visitors are not based on any existing character. | MIT, with this repository |
| Two Ways In: the light (lamp, moon, the light that follows the eyes, dawn) and the film grain | Original work by Bigspin AI, a shader in `two-ways-in/view.ts`. | MIT, with this repository |
| Two Ways In: every sound (rain, a low rumble, creaks, taps, branches, scratching, breath, heartbeat, birds, a bell) | Original work by Bigspin AI, synthesised in the browser in `two-ways-in/sound.ts`. No recordings. | MIT, with this repository |
| Two Ways In: all words on screen | Original work by Bigspin AI, in `two-ways-in/index.ts`, `opening.ts`, `replay.ts` and `strip.ts`. | MIT, with this repository |
| Page icon | Original work by Bigspin AI, inline SVG in `_demo-app/index.html`. | MIT, with this repository |

The Shy Thing, the film and Two Ways In are original Bigspin AI work, released under this repository's license.

## Software

| Package | Use | License |
| --- | --- | --- |
| `three` 0.187.0 | Draws the film in Director's Cut | MIT |
| `pixi.js` 8.23.0 | Draws Two Ways In | MIT. It brings `colord`, `eventemitter3`, `ismobilejs` and `parse-svg-path` (MIT) and `earcut` (ISC) into the built code |
| `@mediapipe/tasks-vision` 0.10.35 | The demos' face loop: blinks, head position | Apache-2.0. It runs on the MediaPipe runtime and the face-landmarker file in the tracker's model folder, also Apache-2.0 |
