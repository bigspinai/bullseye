export const STYLE = `
.twi { position: absolute; inset: 0; background: #000; color: #d9d6cf; overflow: clip; font-size: 17px; }
.twi-picture { position: absolute; inset: 0; }
.twi-canvas { position: absolute; inset: 0; display: block; }
.twi[data-mode=night], .twi[data-mode=opening] { cursor: crosshair; }
.twi-lids { position: absolute; inset: 0; pointer-events: none; --shut: 0; }
.twi-lids i { position: absolute; left: -10%; right: -10%; height: 54%; background: #000; }
.twi-lids i:first-child { top: 0; transform: translateY(calc((var(--shut) - 1) * 104%)); border-radius: 0 0 50% 50% / 0 0 14% 14%; }
.twi-lids i:last-child { bottom: 0; transform: translateY(calc((1 - var(--shut)) * 104%)); border-radius: 50% 50% 0 0 / 14% 14% 0 0; }
/* The bars, the clock and the ring. */
.twi-over { position: absolute; inset: 0; pointer-events: none; opacity: 0; transition: opacity .35s; }
.twi[data-mode=night] .twi-over, .twi[data-mode=opening] .twi-over { opacity: 1; }
.twi-hud { position: absolute; overflow: visible; }
.twi-hud .track { fill: rgb(8 9 13 / .78); stroke: #5b6068; stroke-width: 1.5; }
.twi-hud .track.held { stroke: #cfe0ff; stroke-width: 3; }
.twi-hud .ghost { fill: #c62828; }
.twi-hud .heal { fill: #fff; }
.twi-hud .notches { stroke: rgb(8 9 13 / .7); stroke-width: 1.5; fill: none; }
.twi-hud .lid { stroke: #ff8a80; stroke-width: 2.5; stroke-linecap: round; fill: none; }
.twi-hud .ring-track, .twi-hud .ring-arc, .twi-hud .ring-glow { fill: none; }
.twi-hud .ring-track { stroke: rgb(190 212 255 / .1); stroke-width: 2.5; }
.twi-hud .ring-arc { stroke: rgb(176 200 242 / .8); stroke-width: 2.5; }
.twi-hud .ring-glow { stroke: rgb(140 175 245 / .13); stroke-width: 15; }
/* The moment it closes is the one bright one. */
.twi-hud .burst .ring-arc { stroke: #dfe9ff; stroke-width: 3.5; }
.twi-hud .night { fill: #4b5160; }
.twi-hud .gone { fill: #eda23f; }
.twi-hud .sun { fill: #ffc56b; }
.twi-hud .seconds { font: 600 38px/1 system-ui, sans-serif; font-variant-numeric: tabular-nums; fill: #f3efe4; text-anchor: middle; }
.twi-hud .until { font: 15px system-ui, sans-serif; fill: #b9bec7; text-anchor: middle; }
.twi-alarm { position: absolute; top: 0; bottom: 0; width: 34%; opacity: 0; }
.twi-alarm.door { left: 0; background: radial-gradient(ellipse 100% 75% at 0 50%, rgb(190 20 20 / .5), transparent 100%); }
.twi-alarm.window { right: 0; background: radial-gradient(ellipse 100% 75% at 100% 50%, rgb(190 20 20 / .5), transparent 100%); }
.twi-words { position: absolute; left: 0; right: 0; bottom: 15%; margin: 0; text-align: center; pointer-events: none; opacity: 0; transition: opacity .7s;
  font: italic 1.5rem/1.4 Georgia, "Iowan Old Style", serif; color: #ece7db; text-shadow: 0 1px 12px #000, 0 0 3px #000; }
.twi-words.on { opacity: 1; }
.twi-skip { position: absolute; left: 50%; bottom: 8.5%; transform: translateX(-50%); font: inherit; font-size: .84rem; color: #c5cad2; background: rgb(20 23 30 / .8);
  border: 1px solid #363c48; border-radius: 99px; padding: .35rem 1rem; cursor: pointer; }
.twi-skip[hidden] { display: none; }
.twi-skip:focus-visible { outline: 2px solid #f3efe4; outline-offset: 3px; }
.twi-strain { position: absolute; left: 12px; bottom: 14px; display: flex; align-items: center; gap: .7rem; white-space: nowrap;
  font-size: .78rem; color: #aeb4bd; background: rgb(12 14 19 / .72); border-radius: 99px; padding: .3rem .4rem .3rem .8rem; }
.twi-strain[hidden] { display: none; }
.twi-eye { width: 26px; height: 15px; border: 1.5px solid #98a0ab; border-radius: 50% / 62%; overflow: hidden; display: grid; place-items: center; }
.twi-eye i { width: 100%; height: 100%; background: radial-gradient(circle, #12141b 0 2.5px, #d8dde4 3px 6px, transparent 6.5px), #4d5560; }
.twi-strain.dry .twi-eye { border-color: #e39a6a; }
.twi-strain.dry .twi-eye i { background: radial-gradient(circle, #12141b 0 2.5px, #e8b793 3px 6px, transparent 6.5px), #7a4b3a; }
.twi-blink { font: inherit; color: #e6e2d8; background: #2a2f39; border: 0; border-radius: 99px; padding: .3rem .8rem; cursor: pointer; }
.twi-panel { position: absolute; inset: 0; display: grid; place-items: center; overflow: auto; padding: 56px 16px 64px; pointer-events: none; }
.twi-panel > * { pointer-events: auto; }
.twi-card { width: min(37rem, 100%); background: rgb(14 16 22 / .9); border: 1px solid #2a2f3a; border-radius: 14px; padding: 1.5rem 1.8rem 1.6rem; }
.twi-card.wide { width: min(58rem, 100%); }
.twi-card h1 { font: 500 2rem/1.2 Georgia, "Iowan Old Style", serif; color: #f3efe4; }
.twi-card p { margin: 0 0 .8em; }
.twi-rule { font-size: 1.12rem; color: #f3efe4; }
.twi-soft { font-size: .86rem; color: #a5abb5; line-height: 1.5; }
.twi-soft b { color: #d0d3d8; font-weight: 600; }
.twi-card fieldset { border: 0; margin: 0 0 1em; padding: 0; }
.twi-card legend { padding: 0; margin-bottom: .3rem; color: #a5abb5; font-size: .86rem; }
.twi-level { display: flex; gap: .6rem; align-items: baseline; padding: .22rem 0; cursor: pointer; font-size: .95rem; color: #b7bcc5; }
.twi-level b { color: #f3efe4; font-weight: 600; margin-right: .3rem; }
.twi-level input { accent-color: #c98500; }
.twi-go, .twi-plain { font: inherit; font-size: 1rem; border-radius: 10px; padding: .6em 1.4em; cursor: pointer; border: 0; }
.twi-go { background: #e3b467; color: #191309; font-weight: 600; }
.twi-go:disabled { opacity: .6; cursor: default; }
.twi-plain { background: none; color: #d9d6cf; box-shadow: inset 0 0 0 1.5px #474d59; }
.twi-go:focus-visible, .twi-plain:focus-visible, .twi-strip:focus-visible { outline: 2px solid #f3efe4; outline-offset: 3px; }
.twi-row { display: flex; gap: .7rem; flex-wrap: wrap; margin-top: 1.1rem; }
.twi-strip { display: block; width: 100%; height: auto; margin-top: .3rem; cursor: crosshair; }
.twi-strip text { font: 12.5px system-ui, sans-serif; fill: #d9d6cf; }
.twi-strip text.soft { fill: #9aa1ac; font-size: 11.5px; }
.twi-key { display: flex; gap: 1.2rem; font-size: .8rem; color: #a5abb5; }
.twi-tip { font-size: .86rem; color: #c8ccd3; min-height: 1.5em; margin: .2rem 0 .6rem; font-variant-numeric: tabular-nums; }
.twi-away { border-collapse: collapse; font-size: .9rem; color: #c8ccd3; }
.twi-away caption { text-align: left; color: #a5abb5; font-size: .84rem; padding-bottom: .2rem; }
.twi-away td { padding: .12rem 1.4rem .12rem 0; font-variant-numeric: tabular-nums; }
/* In a narrow window the badge takes the whole bottom edge. */
@media (max-width: 1000px) { .twi-strain { bottom: 88px; } }
/* The camera badge and the way back stay where they are, in colours that do not light up a dark room. */
.twi-on .badge { background: #14171e; color: #b4bac3; border-color: #2c313c; box-shadow: none; }
.twi-on .badge .btn, .twi-on .stage-back { background: #1d212a; color: #c5cad2; border-color: #363c48; }
.twi-on, .twi-on .stage { background: #000; }
`;
