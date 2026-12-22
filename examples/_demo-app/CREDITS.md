# Demo credits and provenance

Every asset is listed here when it is added. Nothing is downloaded at run time, and the demos hold no font, sound, video or image file; all artwork is drawn in code. Text uses the visitor's system font.

| Asset | Source | License |
| --- | --- | --- |
| The Shy Thing (creature) | Original work by Bigspin AI, drawn in code in `shy-thing/view.ts`. Not based on any existing character. | MIT, with this repository |
| The Shy Thing's still life: lamp, mug, books, plant, table, berry | Original work by Bigspin AI, drawn in code in `shy-thing/scene.ts` and `view.ts`. | MIT, with this repository |
| Director's Cut: the film "The Last One" (story, the characters Pell and Ombo, the small visitor, tea room, props, animation, camera work, 21 set-ups) | Original work by Bigspin AI, written and built in code in `directors-cut/story.ts`, `cameras.ts` and `stage.ts`, and rendered live with three.js. No downloaded models, textures, motion data or fonts. The visitor is a cameo by the Shy Thing. | MIT, with this repository |
| Look Where You're Going: skater, board, cone, box, hydrant and rail sprites, the palette (`#0A1F12`, `#5CAD70`, `#874FFF`, `#DA3724`) and "WIPEOUT!" | Pixel art by Bigspin AI, adapted from the 404 game on bigspin.ai, in `look-where-youre-going/game.js`. The brand font is not included; the game uses the system monospace font. | MIT, with this repository |
| Page icon | Original work by Bigspin AI, inline SVG in `_demo-app/index.html`. | MIT, with this repository |

The Shy Thing and the film are original Bigspin AI work, released under this repository's license.

## Software

| Package | Use | License |
| --- | --- | --- |
| `three` 0.187.0 | Draws the film in Director's Cut | MIT |
| `@mediapipe/tasks-vision` 0.10.35 | The demos' face loop: blinks, head position | Apache-2.0. It runs on the MediaPipe runtime and the face-landmarker file in the tracker's model folder, also Apache-2.0 |
