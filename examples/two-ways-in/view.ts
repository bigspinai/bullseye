// The scene on screen. Painted layers (paint.ts) stacked and shifted a little with the head, then one
// shader for all the light: lamp, moon, the pool of light that follows the gaze, and dawn.
// It draws what it is told and decides nothing: which place, which beat and who gets in come from night.ts.
import { Application, Container, Filter, GlProgram, Sprite, Texture } from 'pixi.js';
// Pixi normally builds small functions from strings, which the site's content security policy forbids.
// This module, part of the package, replaces them with ordinary code.
import 'pixi.js/unsafe-eval';
import { seededRandom } from '../_demo-app/shared/filters';
import { DOOR, H, LAMP, layoutFor, W, WINDOW, type Layout } from './layout';
import type { Snapshot } from './night';
import * as art from './paint';
import { PLACES } from './steps';
import { AT_THE_EDGE, DAWN_AT, LAMP_AT, NEAREST, NIGHT_S, type Level } from './tuning';
import type { Side, Vec } from './zones';

export type Mode = 'title' | 'opening' | 'night' | 'lost' | 'survived' | 'replay';
export interface Frame {
  mode: Mode;
  /** Seconds since this mode began. */
  s: number;
  /** The way in that a reading says is being looked at: it catches the light. Null without a reading. */
  lookedAt: Side | null;
  /** The night goes on from the opening: the light is already up. */
  continues: boolean;
  night: Snapshot;
  /** The latest gaze reading in viewport pixels and how old it is, or null. Lights the dark; never shown as a point. */
  gaze: { x: number; y: number; ageMs: number } | null;
  /** Head offset, -1..1 each way. */
  head: Vec;
  now: number;
}
export interface View {
  readonly layout: () => Layout;
  resize(): void;
  render(frame: Frame): void;
  /** How bright each light was in the last frame: for tests of flashes and for the debug line. */
  lights(): { lamp: number; gaze: number; dawn: number; fade: number; fps: number; door: number; window: number };
  destroy(): void;
}

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
const smooth = (a: number, b: number, v: number) => { const k = clamp((v - a) / (b - a)); return k * k * (3 - 2 * k); };

const VERTEX = `in vec2 aPosition;
out vec2 vTextureCoord;
uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;
void main(void) {
  vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
  position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
  position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
  gl_Position = vec4(position, 0.0, 1.0);
  vTextureCoord = aPosition * (uOutputFrame.zw * uInputSize.zw);
}`;

const FRAGMENT = `in vec2 vTextureCoord;
out vec4 finalColor;
uniform sampler2D uTexture;
uniform highp vec4 uInputSize;
uniform highp vec4 uInputClamp;
uniform highp vec4 uPlace;   // offset x, y, scale, time
uniform highp vec4 uLights;  // lamp, moon, dawn, fade
uniform highp vec4 uGaze;    // x, y, strength, radius
uniform highp vec4 uGlow;    // door, window, threat, morning
uniform highp vec4 uScreen;  // width, height, grain, flash
uniform highp vec4 uCatch;   // light caught by the door and the window, 0..1

float box(highp vec2 p, highp vec4 r, float soft) {
  vec2 a = smoothstep(r.xy - soft, r.xy + soft, p);
  vec2 b = 1.0 - smoothstep(r.xy + r.zw - soft, r.xy + r.zw + soft, p);
  return a.x * a.y * b.x * b.y;
}
/** 1 at the edge of a box, fading outward over some distance. */
float rim(highp vec2 p, highp vec4 r, float reach) {
  highp vec2 q = max(max(r.xy - p, p - r.xy - r.zw), vec2(0.0));
  return exp(-length(q) / reach);
}
float hash(highp vec2 p) {
  highp vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
void main(void) {
  highp vec2 px = vTextureCoord * uInputSize.xy;
  highp vec2 p = (px - uPlace.xy) / uPlace.z;
  vec2 c = (px - uScreen.xy * 0.5) / (0.5 * length(uScreen.xy));
  float r = length(c);

  // A very slight split of the colours toward the edges.
  highp vec2 split = c * r * r * (1.1 + 1.6 * uGlow.z) * uInputSize.zw;
  vec3 paint = vec3(
    texture(uTexture, clamp(vTextureCoord + split, uInputClamp.xy, uInputClamp.zw)).r,
    texture(uTexture, vTextureCoord).g,
    texture(uTexture, clamp(vTextureCoord - split, uInputClamp.xy, uInputClamp.zw)).b);

  float door = box(p, vec4(${DOOR.x}.0, ${DOOR.y}.0, ${DOOR.w}.0, ${DOOR.h}.0), 2.0);
  float pane = box(p, vec4(${WINDOW.x}.0, ${WINDOW.y}.0, ${WINDOW.w}.0, ${WINDOW.h}.0), 2.0);
  float room = 1.0 - max(door, pane);
  float lamp = uLights.x, moon = uLights.y, dawn = uLights.z, morning = uGlow.w;

  // The lamp: a warm pool, brighter in the cones above and below the shade.
  highp vec2 l = p - vec2(${LAMP.x}.0, ${LAMP.y}.0);
  float d = length(l * vec2(1.0, 1.08));
  float cone = mix(0.95, 0.62 + 0.55 * smoothstep(0.25, 0.8, abs(l.y) / (d + 1.0)), smoothstep(50.0, 130.0, d));
  float pool = lamp * (1.5 * cone / (1.0 + pow(d / 215.0, 2.0)));
  vec3 light = vec3(1.0, 0.68, 0.36) * pool * mix(0.3, 1.0, room) * mix(1.0, 0.35, pane);

  // Night in the room, and moonlight through the window lying across the floor.
  light += vec3(0.4, 0.55, 0.92) * moon * room;
  float down = clamp((p.y - 770.0) / 330.0, 0.0, 1.0);
  float middle = 1240.0 - 330.0 * down;
  float across = (p.x - middle) / (165.0 + 95.0 * down);
  float beam = (1.0 - smoothstep(0.82, 1.0, abs(across))) * smoothstep(766.0, 776.0, p.y);
  beam *= 0.35 + 0.65 * smoothstep(0.03, 0.09, abs(across));
  light += vec3(0.55, 0.7, 1.0) * beam * moon * 2.3 * (1.0 - dawn);

  // What stands beyond the two ways in has its own light.
  light += vec3(0.7, 0.84, 1.1) * door * uGlow.x;
  light += vec3(0.82, 0.92, 1.08) * pane * uGlow.y;

  // While you look at one of them, moonlight catches the inner edge of its frame, more towards the floor, and what lies
  // beyond it clears. The door also lets a strip of it in across the floor.
  highp vec4 doorBox = vec4(${DOOR.x}.0, ${DOOR.y}.0, ${DOOR.w}.0, ${DOOR.h}.0);
  highp vec4 paneBox = vec4(${WINDOW.x}.0, ${WINDOW.y}.0, ${WINDOW.w}.0, ${WINDOW.h}.0);
  float spill = exp(-abs(p.x - 300.0 - (p.y - 770.0) * 0.5) / 120.0) * smoothstep(766.0, 790.0, p.y) * (1.0 - smoothstep(800.0, 900.0, p.y));
  vec3 caught = vec3(0.62, 0.8, 1.15);
  light += caught * uCatch.x * (room * (mix(0.3, 1.0, smoothstep(${DOOR.y}.0, ${DOOR.y + DOOR.h}.0, p.y)) * (1.15 * rim(p, doorBox, 9.0) + 0.3 * rim(p, doorBox, 90.0)) + 1.3 * spill) + 0.5 * door);
  light += caught * uCatch.y * (room * (mix(0.3, 1.0, smoothstep(${WINDOW.y}.0, ${WINDOW.y + WINDOW.h}.0, p.y)) * (1.15 * rim(p, paneBox, 9.0) + 0.3 * rim(p, paneBox, 90.0)) + 1.5 * beam) + 0.42 * pane);

  // The pool of light that goes where you look.
  float g = length(p - uGaze.xy);
  float look = uGaze.z * (exp(-g * g / (2.0 * uGaze.w * uGaze.w)) + 0.07 * exp(-g / 420.0));
  light += vec3(1.0, 0.95, 0.84) * look * 1.15;

  // Dawn comes in at the window and creeps across the floor to the door.
  float front = mix(1500.0, -700.0, dawn);
  float reach = smoothstep(front - 260.0, front + 260.0, p.x + (900.0 - p.y) * 0.35);
  light += vec3(1.0, 0.74, 0.46) * reach * dawn * (0.35 + 0.75 * smoothstep(690.0, 860.0, p.y)) * room;
  light += vec3(1.0, 0.8, 0.6) * dawn * dawn * (0.42 * room + 0.4 * door + 0.6 * pane);
  light += vec3(1.0, 0.93, 0.84) * morning * (0.78 * room + 0.72 * door + 0.62 * pane + 1.1 * beam);
  light += vec3(0.62, 0.74, 1.0) * uScreen.w * (0.5 * room + 1.1 * door + 1.5 * pane);

  vec3 colour = paint * light;
  colour += vec3(0.004, 0.006, 0.012) * (1.0 - morning);
  // Threat draws the edges of the picture in.
  float edge = smoothstep(0.86 - 0.42 * uGlow.z, 1.22 - 0.3 * uGlow.z, r);
  colour *= 1.0 - edge * (0.62 + 0.36 * uGlow.z) * (1.0 - 0.75 * morning);
  // Film grain, 20 different frames of it a second.
  float grain = hash(px + floor(uPlace.w * 20.0) * vec2(37.0, 91.0)) - 0.5;
  colour += grain * uScreen.z * (0.35 + 0.65 * sqrt(clamp(dot(colour, vec3(0.33)), 0.0, 1.0)));
  finalColor = vec4(clamp(colour, 0.0, 1.0) * uLights.w, 1.0);
}`;

export async function createView(host: HTMLElement, options: { level: Level }): Promise<View> {
  const gentle = options.level === 'gentle';
  let layout = layoutFor(innerWidth, innerHeight);
  const app = new Application();
  await app.init({
    // Only WebGL: the light is a WebGL shader, and without it the room would be drawn fully lit.
    preference: ['webgl'], width: innerWidth, height: innerHeight, antialias: false, background: '#000000',
    resolution: Math.min(devicePixelRatio || 1, 1.5), autoDensity: true, autoStart: false, sharedTicker: false,
  });
  app.ticker.stop();
  app.canvas.setAttribute('aria-hidden', 'true');
  app.canvas.classList.add('twi-canvas');
  host.append(app.canvas);

  // ---- layers, back to front ------------------------------------------------------------------------------
  const q = clamp(layout.scale * app.renderer.resolution, 0.75, 1.6);
  const textures: Texture[] = [];
  const texture = (canvas: HTMLCanvasElement) => { const t = Texture.from(canvas); textures.push(t); return t; };
  // The light is laid over the whole screen, so its container must not be scaled: Pixi scales a filter's area
  // along with the container it is on. The drawing's own scale sits one level further in.
  const shaded = new Container();
  const lit = new Container();
  const glow = new Container();
  shaded.addChild(lit);
  // Whoever gets in stands in front of everything, lit on its own: the two ways in are behind it now.
  const inside = new Container();
  app.stage.addChild(shaded, inside, glow);

  /** Layers that shift with the head. Positive depth is beyond the wall, negative is nearer than it. */
  const shifting: { node: Container; depth: number }[] = [];
  const layer = (depth: number, parent: Container = lit) => {
    const node = new Container();
    parent.addChild(node);
    shifting.push({ node, depth });
    return node;
  };
  const sprite = (p: art.Painting, parent: Container) => {
    const s = new Sprite(texture(p.canvas));
    s.position.set(p.x, p.y);
    s.width = p.w;
    s.height = p.h;
    parent.addChild(s);
    return s;
  };

  const far = layer(34);
  const nightSky = sprite(art.sky(q, false), far);
  const dawnSky = sprite(art.sky(q, true), far);
  sprite(art.trees(q, false), layer(27));
  const nearTrees = layer(14);
  sprite(art.trees(q, true), nearTrees);
  // The Face stands clear of the branches: it has to be seen from the moment it comes.
  const faceNear = layer(5);
  const rainLayer = layer(9);
  const glass = layer(1);
  const corridorLayer = layer(22);
  sprite(art.corridor(q), corridorLayer);
  const tallLayer = layer(20);
  const tallShift = shifting[shifting.length - 1]!;

  const wallLayer = layer(0);
  sprite(art.windowBars(q), wallLayer);
  // The door's sprites sit in front of the corridor, inside the wall's hole.
  const doorShut = sprite(art.doorAjar(q), wallLayer);
  sprite(art.wall(q), wallLayer);
  const doorWide = sprite(art.doorOpen(q), wallLayer);
  sprite(art.curtain(q, -1), wallLayer);
  sprite(art.curtain(q, 1), wallLayer);
  const fingers = sprite(art.fingers(q), wallLayer);
  sprite(art.chest(q), layer(-6));
  const bedLayer = layer(-20);
  const bed = sprite(art.bed(q), bedLayer);
  bed.anchor.set(0, 1);
  bed.y += bed.height;
  const bedHeight = bed.scale.y;

  // One painting for every place. Which one shows is all that ever changes about them.
  const talls = PLACES.map(place => sprite(art.tall(q, place, gentle), tallLayer));
  const faces = PLACES.map(place => sprite(art.face(q, place, gentle), faceNear));
  const breath = sprite(art.breath(q), glass);
  const palms = gentle ? [] : art.PALMS.map(p => sprite(art.palm(q, p.x, p.y, p.mirror), glass));
  const mist = sprite(art.mistedGlass(q), glass);
  const throughs: Partial<Record<Side, Sprite>> = {};

  // Rain, dust and drops.
  const random = seededRandom(77);
  const streakArt = (() => {
    const canvas = document.createElement('canvas');
    canvas.width = 4;
    canvas.height = 64;
    const g = canvas.getContext('2d')!;
    const fill = g.createLinearGradient(0, 0, 0, 64);
    fill.addColorStop(0, 'rgba(200,218,245,0)');
    fill.addColorStop(1, 'rgba(210,226,250,.85)');
    g.fillStyle = fill;
    g.fillRect(1, 0, 2, 64);
    return texture(canvas);
  })();
  const rain = Array.from({ length: 120 }, () => {
    const s = new Sprite(streakArt);
    const near = random();
    s.alpha = 0.12 + near * 0.3;
    s.scale.set(0.5 + near * 0.5, 0.5 + near * 0.9);
    s.rotation = 0.07;
    rainLayer.addChild(s);
    return { s, x: WINDOW.x - 30 + random() * (WINDOW.w + 60), y0: random(), speed: 1.3 + near * 1.1 };
  });
  const dropArt = texture(art.dot(24, 'rgba(215,230,250,.8)', 'rgba(150,175,210,0)', 0.35));
  const drops = Array.from({ length: 64 }, () => {
    const s = new Sprite(dropArt);
    s.anchor.set(0.5);
    const size = 0.1 + random() ** 2 * 0.3;
    s.scale.set(size, size * (1 + random() * 0.6));
    s.alpha = 0.55;
    glass.addChild(s);
    return { s, x: WINDOW.x + random() * WINDOW.w, y: WINDOW.y + random() * WINDOW.h, slides: random() < 0.22, phase: random() * 9 };
  });
  const dustArt = texture(art.dot(16, 'rgba(255,214,150,1)', 'rgba(255,200,130,0)', 0.1));
  const dust = Array.from({ length: 46 }, () => {
    const s = new Sprite(dustArt);
    s.anchor.set(0.5);
    s.blendMode = 'add';
    s.scale.set(0.12 + random() * 0.22);
    glow.addChild(s);
    return { s, x: LAMP.x + (random() - 0.5) * 460, y: LAMP.y + (random() - 0.5) * 360, a: random() * 7, b: random() * 7 };
  });

  // Eyes that catch the light. Drawn over the lighting, so they show a little before anything else does.
  const eyeArt = texture(art.dot(32, 'rgba(238,240,222,1)', 'rgba(150,170,190,0)', 0.22));
  const eyeLayer = layer(3, glow);
  const glint = (x: number, y: number, size: number) => {
    const s = new Sprite(eyeArt);
    s.anchor.set(0.5);
    s.position.set(x, y);
    s.scale.set(size);
    s.blendMode = 'add';
    s.alpha = 0;
    eyeLayer.addChild(s);
    return s;
  };
  const tallEyes = [glint(0, 0, 0.42), glint(0, 0, 0.36)];
  const faceEyes = [glint(0, 0, 0.46), glint(0, 0, 0.46)];

  // The pair of eyes in the dark that ends a lost night.
  const darkEyes = new Container();
  glow.addChild(darkEyes);
  const eyePainting = art.paint(-80, -50, 160, 100, 2, g => {
    g.beginPath();
    g.moveTo(-70, 4);
    g.bezierCurveTo(-36, -36, 32, -40, 70, -2);
    g.bezierCurveTo(34, 30, -34, 32, -70, 4);
    g.fillStyle = '#20262b';
    g.fill();
    g.save();
    g.clip();
    const iris = g.createRadialGradient(0, -3, 7, 0, -3, 31);
    iris.addColorStop(0, '#0a0c0e');
    iris.addColorStop(0.3, '#8d9a8a');
    iris.addColorStop(0.75, '#c3c8ac');
    iris.addColorStop(1, '#2a3032');
    g.fillStyle = iris;
    g.beginPath(); g.arc(0, -3, 31, 0, 7); g.fill();
    g.fillStyle = '#020303';
    g.beginPath(); g.ellipse(0, -3, 7, 13, 0, 0, 7); g.fill();
    const lid = g.createLinearGradient(0, -36, 0, 10);
    lid.addColorStop(0, 'rgba(0,0,0,.95)');
    lid.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = lid;
    g.fillRect(-80, -50, 160, 100);
    g.restore();
    g.fillStyle = 'rgba(255,255,245,.9)';
    g.beginPath(); g.arc(9, -14, 3.6, 0, 7); g.fill();
  });
  const eyeTexture = texture(eyePainting.canvas);
  const pair = [0, 1].map(() => {
    const s = new Sprite(eyeTexture);
    s.anchor.set(0.5);
    s.width = 160;
    s.height = 100;
    darkEyes.addChild(s);
    return s;
  });
  const eyeScale = { x: pair[0]!.scale.x, y: pair[0]!.scale.y };

  // ---- light ------------------------------------------------------------------------------------------------
  const vec4 = () => ({ value: new Float32Array(4), type: 'vec4<f32>' as const });
  const filter = new Filter({
    glProgram: GlProgram.from({ vertex: VERTEX, fragment: FRAGMENT, name: 'two-ways-in-light' }),
    resources: { light: { uPlace: vec4(), uLights: vec4(), uGaze: vec4(), uGlow: vec4(), uScreen: vec4(), uCatch: vec4() } },
    resolution: 'inherit',
  });
  const uniforms = (filter.resources.light as { uniforms: Record<'uPlace' | 'uLights' | 'uGaze' | 'uGlow' | 'uScreen' | 'uCatch', Float32Array> }).uniforms;
  shaded.filters = [filter];
  const place = () => {
    layout = layoutFor(innerWidth, innerHeight);
    for (const part of [lit, inside, glow]) {
      part.scale.set(layout.scale);
      part.position.set(layout.x, layout.y);
    }
    shaded.filterArea = app.screen;
  };
  place();

  const light = { gaze: 0, x: W / 2, y: H / 2, at: false, threat: 0, fade: 0, lamp: 0, dawn: 0, door: 0, window: 0 };
  let last = 0;
  let slow = 0;
  let frames = 0;
  let measured = 0;
  let fps = 60;

  function render(f: Frame): void {
    const dt = Math.min(0.1, last ? (f.now - last) / 1000 : 0.016);
    const rawDt = last ? f.now - last : 16;
    last = f.now;
    const sec = f.now / 1000;
    const n = f.night;
    const { mode, s } = f;
    const inNight = mode === 'night' || mode === 'opening';
    const morning = mode === 'survived' && s > 3.2;
    const t = mode === 'title' ? 0 : n.t;

    // How bright everything is. Nothing here swings faster than twice a second.
    const dying = t - (LAMP_AT - 8);
    const lampDying = dying > 0 && dying < 8 ? 1 - 0.42 * clamp(Math.sin(dying * 5.2) * Math.sin(dying * 1.7) + 0.15) * smooth(0, 2, dying) : 1;
    const lamp = (1 - smooth(LAMP_AT, LAMP_AT + 0.6, t)) * lampDying * (0.97 + 0.03 * Math.sin(sec * 2.1) * Math.sin(sec * 0.77));
    const dark = smooth(LAMP_AT, LAMP_AT + 1.5, t);
    const dawn = smooth(DAWN_AT - 1, NIGHT_S + 1, t);
    let fade = 1;
    if (mode === 'title') fade = 0.55;
    // The opening comes up from black, like eyes opening.
    if (mode === 'opening') fade = smooth(0.25, 1.7, s) * (n.lost ? 0.22 : 1);
    if (mode === 'night') fade = (f.continues ? 1 : Math.min(1, 0.1 + s * 1.1)) * (n.lost ? 0.22 : 1);
    let through = 0;
    if (mode === 'lost') {
      through = 1;
      fade = 1 - smooth(0.35, 1.15, s);
    }
    if (mode === 'survived') fade = s < 3.2 ? 1 - smooth(1.6, 2.9, s) : smooth(3.6, 6, s);
    if (mode === 'replay') fade = 0;
    light.fade += (fade - light.fade) * (inNight && n.lost ? 1 : Math.min(1, dt * 14));
    // One slow swell of far lightning as the lamp goes, and one in the middle of the dark: whole silhouettes for a moment.
    const swell = (at: number) => smooth(at, at + 0.16, t) * (1 - smooth(at + 0.2, at + 1.5, t));
    const flash = gentle || !inNight ? 0 : 0.5 * swell(LAMP_AT + 1.2) + 0.62 * swell(LAMP_AT + 14);

    // The light that follows the eyes: only from real readings, and out when there are none.
    const g = f.gaze;
    const seen = !!g && g.ageMs < 900 && !n.shut && !n.lost && inNight && dark > 0;
    if (g && seen) {
      const x = (g.x - layout.x) / layout.scale;
      const y = (g.y - layout.y) / layout.scale;
      const k = light.at ? 1 - Math.exp(-dt / 0.085) : 1;
      light.x += (x - light.x) * k;
      light.y += (y - light.y) * k;
    }
    light.at = seen && light.gaze > 0.02;
    light.gaze += ((seen ? 1 : 0) - light.gaze) * (1 - Math.exp(-dt / (seen ? 0.1 : 0.16)));
    light.threat += ((inNight || mode === 'lost' ? n.threat : 0) - light.threat) * Math.min(1, dt * 1.5);
    for (const side of ['door', 'window'] as const) {
      const on = f.lookedAt === side && inNight;
      light[side] += ((on ? 1 : 0) - light[side]) * (1 - Math.exp(-dt / (on ? 0.28 : 0.18)));
    }
    // Once the lamp is out, the light that follows the eyes does most of this.
    const catching = 1 - 0.7 * dark;
    uniforms.uCatch.set([light.door * catching, light.window * catching, 0, 0]);
    light.lamp = lamp;
    light.dawn = dawn;

    uniforms.uPlace.set([layout.x, layout.y, layout.scale, sec % 1000]);
    uniforms.uLights.set([morning ? 0 : lamp, morning ? 0.1 : 0.17 - 0.09 * dark, morning ? 0 : dawn, light.fade]);
    // As something comes in, a last grey light on it before the dark.
    if (through) uniforms.uGaze.set([n.outcome?.kind === 'lost' && n.outcome.side === 'door' ? 560 : 1010, 380, 0.5, 300]);
    else uniforms.uGaze.set([light.x, light.y, light.gaze * dark * (1 - 0.75 * dawn), 128]);
    const doorGlow = morning ? 0.12 : 0.8 - 0.54 * dark + 0.3 * dawn + through * 0.6;
    const paneGlow = morning ? 0.4 : 0.85 - 0.64 * dark + 0.38 * dawn + through * 0.5;
    uniforms.uGlow.set([doorGlow, paneGlow, morning ? 0 : clamp(light.threat * light.threat * 1.1) * (1 - dawn * 0.6), morning ? 1 : 0]);
    uniforms.uScreen.set([innerWidth, innerHeight, morning ? 0.025 : 0.05, flash]);

    // Who stands where.
    const visitors = !morning && mode !== 'title' && !through;
    const door = visitors && n.door.here ? n.door.place : -1;
    const pane = visitors && n.window.here ? n.window.place : -1;
    talls.forEach((sp, place) => (sp.visible = place === door));
    faces.forEach((sp, place) => (sp.visible = place === pane));
    tallShift.depth = 20 - 17 * clamp(door / NEAREST);
    const tallNear = door >= AT_THE_EDGE;
    const faceAtGlass = pane >= AT_THE_EDGE;
    fingers.visible = tallNear;
    palms.forEach(sp => (sp.visible = faceAtGlass));
    breath.visible = pane >= 13;
    breath.alpha = 0.35 + 0.5 * (0.5 + 0.5 * Math.sin(sec * 1.5));
    mist.visible = morning;
    doorShut.visible = morning;
    doorWide.visible = !morning;
    dawnSky.alpha = morning ? 1 : smooth(DAWN_AT + 3, NIGHT_S, t);
    nightSky.visible = !morning;
    if (through && n.outcome?.kind === 'lost') {
      const side = n.outcome.side;
      const sp = (throughs[side] ??= sprite(art.through(Math.min(q, 1), side, gentle), inside));
      sp.visible = true;
      const grey = Math.round(150 * light.fade * (1 - 0.35 * smooth(0, 0.9, s)));
      sp.tint = (grey << 16) | (grey << 8) | Math.min(255, Math.round(grey * 1.08));
      sp.alpha = Math.min(1, light.fade * 4);
      // It is still coming.
      const k = 1 + s * 0.035;
      inside.pivot.set(W / 2, H / 2);
      inside.position.set(layout.x + (W / 2) * layout.scale, layout.y + (H / 2) * layout.scale);
      inside.scale.set(layout.scale * k);
    } else for (const sp of Object.values(throughs)) sp.visible = false;

    // Eyes: they catch the lamp or your own light, and a little of the moon.
    const near = (x: number, y: number) => light.gaze * Math.exp(-((light.x - x) ** 2 + (light.y - y) ** 2) / (2 * 190 ** 2));
    const lidT = sec % 5.3;
    const eyeLid = lidT < 0.18 ? 0.1 : 1;
    const setEyes = (sprites: Sprite[], on: boolean) => sprites.forEach(sp => {
      sp.alpha = on && !gentle ? (0.3 + 0.35 * lamp + 0.75 * near(sp.x, sp.y)) * light.fade * eyeLid * (1 - 0.7 * dawn) : 0;
    });
    if (tallNear) art.tallEyes(door).forEach((e, i) => tallEyes[i]!.position.set(e.x, e.y));
    if (faceAtGlass) art.faceEyes(pane).forEach((e, i) => faceEyes[i]!.position.set(e.x, e.y));
    setEyes(tallEyes, tallNear);
    setEyes(faceEyes, faceAtGlass);

    // The ending of a lost night: dark, then a pair of eyes.
    darkEyes.visible = mode === 'lost' && !gentle && s > 2.3 && s < 7;
    if (darkEyes.visible && n.outcome?.kind === 'lost') {
      const tallOne = n.outcome.side === 'door';
      const open = smooth(2.4, 3.3, s) * (1 - smooth(4.75, 4.85, s) + smooth(4.95, 5.15, s));
      darkEyes.position.set(W / 2, H * 0.46);
      darkEyes.alpha = 1 - smooth(6.3, 6.8, s);
      darkEyes.scale.set(1 + (s - 2.3) * 0.022);
      pair.forEach((sp, i) => {
        const side = i ? 1 : -1;
        if (tallOne) {
          sp.position.set(side * 8, side * 74);
          sp.rotation = Math.PI / 2 + 0.06 * side;
        } else {
          sp.position.set(side * 176, side * -7);
          sp.rotation = side * 0.09;
        }
        sp.scale.set(eyeScale.x * (tallOne ? 0.72 : 1) * (i ? -1 : 1), eyeScale.y * (tallOne ? 0.72 : 1) * Math.max(0.02, open));
      });
    }

    // Small movements: rain, drops, dust, the bed breathing.
    rainLayer.visible = !morning;
    for (const r of rain) {
      const y = (r.y0 + sec * r.speed) % 1;
      r.s.position.set(r.x - y * 30, WINDOW.y - 60 + y * (WINDOW.h + 90));
    }
    for (const d of drops) {
      const run = d.slides ? ((sec * 0.05 + d.phase) % 1) ** 3 : 0;
      d.s.position.set(d.x, WINDOW.y + ((d.y - WINDOW.y + run * WINDOW.h) % WINDOW.h));
    }
    for (const d of dust) {
      d.s.position.set(d.x + Math.sin(sec * 0.13 + d.a) * 46, d.y + Math.cos(sec * 0.1 + d.b) * 38 - 8 * Math.sin(sec * 0.05 + d.a));
      d.s.alpha = morning ? 0.16 : lamp * light.fade * (0.12 + 0.16 * Math.sin(sec * 0.6 + d.b * 3) ** 2);
    }
    bed.scale.y = bedHeight * (1 + 0.006 * Math.sin(sec * 1.45));

    for (const { node, depth } of shifting) node.position.set(f.head.x * depth, -f.head.y * depth * 0.6);
    app.render();

    // A machine that cannot keep up gets fewer pixels, not a slideshow.
    frames++;
    measured += rawDt;
    if (measured > 1500) {
      fps = (frames * 1000) / measured;
      slow = fps < 42 ? slow + 1 : 0;
      frames = measured = 0;
      // Drawing without a graphics chip takes the processor from the tracker too, so there the picture goes much coarser.
      const [least, by] = fps < 20 ? [0.35, 0.5] : [0.75, 0.75];
      if (slow >= 2 && app.renderer.resolution > least) {
        app.renderer.resolution = Math.max(least, app.renderer.resolution * by);
        app.renderer.resize(innerWidth, innerHeight);
        slow = 0;
      }
    }
  }

  return {
    layout: () => layout,
    resize() {
      app.renderer.resize(innerWidth, innerHeight);
      place();
    },
    render,
    lights: () => ({ lamp: light.lamp, gaze: light.gaze, dawn: light.dawn, fade: light.fade, fps, door: light.door, window: light.window }),
    destroy() {
      app.destroy({ removeView: true }, { children: true });
      for (const t of textures) t.destroy(true);
    },
  };
}
