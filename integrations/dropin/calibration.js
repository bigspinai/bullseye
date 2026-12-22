/** Lightweight zero-video Look Lab v3 calibration sink for `/store-glance` (hands samples to local worker). */

import {
  buildAutoScreenSpec,
  computeEar,
  computeSkull3dGeom56AndCues7,
  defaultWebcamCamera,
  isPopFrameInFixationWindow,
  mpLandmarksToPx3d,
  solveHeadPose6,
  warpFrontalEyeStrip36x144,
} from '/look-lab-fl/fl/browser_features.js';

const BOX_IDXS = [226, 446, 27, 257, 23, 253, 33, 263];
const BLINK_EAR_MIN = 0.15;
const MAX_CAL_POPS = 48;
const MAX_CAL_FIREFLY = 55;
const MAX_CAL_STATUE = 60;
const MAX_CAL_FALLBACK = 140;
const MAX_EVAL_DOTS = 48;

function percentile(arr, p) {
  if (!arr.length) {
    return 0;
  }
  const s = Float64Array.from(arr).sort();
  const pos = (p / 100.0) * (s.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, s.length - 1);
  return s[lo] + (pos - lo) * (s[hi] - s[lo]);
}

function subsampleEven(arr, maxN) {
  if (arr.length <= maxN) {
    return arr;
  }
  const out = Array.from({ length: maxN });
  const step = (arr.length - 1) / Math.max(maxN - 1, 1);
  for (let i = 0; i < maxN; i++) {
    out[i] = arr[Math.round(i * step)];
  }
  return out;
}

function selectBalancedByBlock(frames, maxTotal) {
  if (frames.length <= maxTotal) {
    return frames;
  }
  const b0 = frames.filter(f => (f.block ?? 0) === 0);
  const b1 = frames.filter(f => (f.block ?? 0) === 1);
  if (!b0.length || !b1.length) {
    return subsampleEven(frames, maxTotal);
  }
  const half = Math.floor(maxTotal / 2);
  const n0 = Math.min(b0.length, Math.max(half, maxTotal - b1.length));
  const n1 = Math.min(b1.length, maxTotal - n0);
  return [...subsampleEven(b0, n0), ...subsampleEven(b1, n1)];
}

export class GlanceCalSink {
  constructor(meta, stateRef) {
    this.meta = meta || {};
    this.S = stateRef;
    this.closed = false;
    this.calRawFrames = [];
    this.evalRawFrames = [];
    this.popEvents = new Map();
    this.ffEvents = new Map();
    this.dotEvents = new Map();
    this.prevPoseGuess = null;
    this.lastCaptureAt = 0;
    this._grabCanvas = document.createElement('canvas');
    this._grabCtx = this._grabCanvas.getContext('2d', { willReadFrequently: true });
  }

  backlog() {
    return 0;
  }

  sendPacket() {}

  frame() {}

  async locate() {
    return { note: 'glance_cal_local' };
  }

  abort() {
    this.closed = true;
    this.calRawFrames = [];
    this.evalRawFrames = [];
  }

  event(ev) {
    if (!ev || typeof ev !== 'object') {
      return;
    }
    if (ev.ev === 'pop' && ev.id != null) {
      this.popEvents.set(ev.id, ev);
    } else if (ev.ev === 'trial' && ev.mech === 'firefly' && ev.id != null) {
      this.ffEvents.set(ev.id, ev);
    } else if ((ev.ev === 'dot' || ev.ev === 'verify') && ev.id != null) {
      this.dotEvents.set(`${ev.mech || 'dots'}:${ev.block ?? 0}:${ev.id}`, ev);
    }
  }

  onFrame(rec, video, headSensor) {
    if (this.closed || !video || video.readyState < 2 || !rec || rec.x == null || rec.y == null) {
      return;
    }
    if (!headSensor || !headSensor.mpReady || !this._grabCtx) {
      return;
    }

    const mech = rec.mech;
    const st = rec.state;
    const isEval = mech === 'dots' || mech === 'verify';
    const wanted
      = (mech === 'pops' && st === 'live')
        || (mech === 'firefly' && st === 'glide')
        || (mech === 'statue' && st === 'stare')
        || (mech === 'dots' && (st === 'window' || st === 'shrinking'))
        || (mech === 'verify' && (st === 'window' || st === 'lock'));
    if (!wanted) {
      return;
    }

    const tNow = performance.now();
    const minGapMs = isEval ? 80 : (mech === 'pops' ? 65 : 80);
    if (tNow - this.lastCaptureAt < minGapMs) {
      return;
    }
    this.lastCaptureAt = tNow;

    const det = headSensor.detectForFL ? headSensor.detectForFL() : null;
    if (!det || !det.lm || det.lm.length < 468) {
      return;
    }

    const vw = det.vw || video.videoWidth || 1280;
    const vh = det.vh || video.videoHeight || 720;
    const cam = defaultWebcamCamera(vw, vh, 0.0, null);
    const lm3dPx = mpLandmarksToPx3d(det.lm, vw, vh);
    if (computeEar(lm3dPx) < BLINK_EAR_MIN) {
      return;
    }

    const pose = solveHeadPose6(lm3dPx, cam, this.prevPoseGuess);
    if (!Number.isFinite(pose.cen[2]) || pose.cen[2] < 120 || pose.cen[2] > 2000) {
      return;
    }
    this.prevPoseGuess = [...pose.rvec, ...pose.tvec];

    let minX = vw;
    let minY = vh;
    let maxX = 0;
    let maxY = 0;
    for (const idx of BOX_IDXS) {
      const px = lm3dPx[idx * 3];
      const py = lm3dPx[idx * 3 + 1];
      if (px < minX) {
        minX = px;
      }
      if (px > maxX) {
        maxX = px;
      }
      if (py < minY) {
        minY = py;
      }
      if (py > maxY) {
        maxY = py;
      }
    }
    const padX = Math.max(24, 0.35 * (maxX - minX));
    const padY = Math.max(24, 0.65 * Math.max(maxY - minY, 0.25 * (maxX - minX)));
    const rx = Math.max(0, Math.floor(minX - padX));
    const ry = Math.max(0, Math.floor(minY - padY));
    const rw = Math.min(vw - rx, Math.ceil(maxX + padX) - rx);
    const rh = Math.min(vh - ry, Math.ceil(maxY + padY) - ry);
    if (rw < 16 || rh < 8) {
      return;
    }

    if (this._grabCanvas.width !== rw || this._grabCanvas.height !== rh) {
      this._grabCanvas.width = rw;
      this._grabCanvas.height = rh;
    }
    this._grabCtx.drawImage(video, rx, ry, rw, rh, 0, 0, rw, rh);
    const rgba = this._grabCtx.getImageData(0, 0, rw, rh).data;
    const stripU8 = warpFrontalEyeStrip36x144(rgba, vw, vh, lm3dPx, pose.RN, cam, { x: rx, y: ry, w: rw, h: rh });
    const { geom56, cues7 } = computeSkull3dGeom56AndCues7(lm3dPx, pose.RN, cam);

    const recObj = {
      mech,
      state: st,
      trial: rec.trial ?? -1,
      block: rec.block ?? 0,
      quadrant: rec.quadrant ?? '',
      unix: rec.unix,
      x: rec.x,
      y: rec.y,
      stripU8,
      geom56,
      cues7,
      RN: Float32Array.from(pose.RN),
      cen: Float32Array.from(pose.cen),
      yawDeg: pose.yawDeg,
      pitchDeg: pose.pitchDeg,
      rollDeg: pose.rollDeg,
    };

    if (isEval) {
      this.evalRawFrames.push(recObj);
    } else {
      this.calRawFrames.push(recObj);
    }
    if (this.S) {
      this.S.saved = this.calRawFrames.length + this.evalRawFrames.length;
    }
  }

  _buildScreenSpec() {
    const viewW = (this.meta.view && this.meta.view[0]) || window.innerWidth || 1280;
    const viewH = (this.meta.view && this.meta.view[1]) || window.innerHeight || 720;
    const scrW = (this.meta.screen && this.meta.screen[0]) || (typeof screen !== 'undefined' ? screen.width : viewW) || viewW;
    const scrH = (this.meta.screen && this.meta.screen[1]) || (typeof screen !== 'undefined' ? screen.height : viewH) || viewH;
    const sc = (this.S && this.S.scale) || this.meta.scale || {};
    const diagIn = Number(this.S && this.S.setup && this.S.setup.diag_in);
    const camLabel = (this.S && this.S.setup && this.S.setup.camera_label) || '';
    const spec = buildAutoScreenSpec({
      diagIn: Number.isFinite(diagIn) && diagIn >= 10 ? diagIn : undefined,
      viewW,
      viewH,
      scrW,
      scrH,
      dpr: this.meta.dpr,
      cameraLabel: camLabel,
      pxPerMm: Number(sc.px_per_mm) || undefined,
    });
    return {
      viewW: spec.viewW,
      viewH: spec.viewH,
      ppm: spec.ppm,
      width_mm: spec.width_mm,
      height_mm: spec.height_mm,
      radius_mm: spec.radius_mm,
    };
  }

  finalize() {
    this.closed = true;
    const screen = this._buildScreenSpec();
    const toTmm = (x, y) => Float32Array.from([
      (x - screen.viewW * 0.5) / screen.ppm,
      (y - screen.viewH * 0.5) / screen.ppm,
    ]);

    const pops = [];
    const firefly = [];
    const statue = [];
    for (let i = 0; i < this.calRawFrames.length; i++) {
      const f = this.calRawFrames[i];
      const T_mm = toTmm(f.x, f.y);
      if (f.mech === 'pops') {
        const ev = this.popEvents.get(f.trial);
        if (isPopFrameInFixationWindow(f.unix, ev)) {
          pops.push({ ...f, T_mm, group: `pops_${f.trial}`, act: 'stamp', weight: 1.5 });
        }
      } else if (f.mech === 'firefly' && f.state === 'glide') {
        const ev = this.ffEvents.get(f.trial);
        const startOk = !ev || f.unix >= (ev.on + (ev.cue_ms || 0) + 280);
        if (startOk) {
          firefly.push({ ...f, T_mm, group: `ff_${f.trial}_${Math.floor(firefly.length / 4)}`, act: 'pursuit', weight: 1.0 });
        }
      } else if (f.mech === 'statue' && f.state === 'stare') {
        statue.push({ ...f, T_mm, group: `st_${f.trial}_${f.quadrant}`, act: 'pose', weight: 1.0 });
      }
    }

    const filteredCal = [
      ...subsampleEven(pops, MAX_CAL_POPS),
      ...subsampleEven(firefly, MAX_CAL_FIREFLY),
      ...subsampleEven(statue, MAX_CAL_STATUE),
    ];
    const calSamples = filteredCal.length >= 8
      ? filteredCal
      : subsampleEven(
          this.calRawFrames.map((f, idx) => ({
            ...f,
            T_mm: toTmm(f.x, f.y),
            group: `raw_${Math.floor(idx / 3)}`,
            act: f.mech === 'statue' ? 'pose' : f.mech === 'firefly' ? 'pursuit' : 'stamp',
            weight: 1.0,
          })),
          MAX_CAL_FALLBACK,
        );

    const dots = [];
    for (let i = 0; i < this.evalRawFrames.length; i++) {
      const f = this.evalRawFrames[i];
      const T_mm = toTmm(f.x, f.y);
      const ev = this.dotEvents.get(`${f.mech}:${f.block}:${f.trial}`);
      const okWin = ev && ev.ok && ev.press_t != null
        ? (f.unix >= ev.press_t - 380 && f.unix <= ev.press_t)
        : (f.state === 'window' || f.state === 'lock');
      if (okWin) {
        dots.push({
          ...f,
          T_mm,
          group: `${f.mech}_${f.block}_${f.trial}`,
          block: f.block === 1 ? 1 : 0,
        });
      }
    }
    const evalSamples = selectBalancedByBlock(dots, MAX_EVAL_DOTS);

    const spanSource = calSamples.length ? calSamples : evalSamples;
    const yaws = spanSource.map(f => f.yawDeg);
    const rolls = spanSource.map(f => f.rollDeg);
    const zs = spanSource.map(f => f.cen[2]);
    const yawSpanDeg = yaws.length >= 4 ? Number((percentile(yaws, 95) - percentile(yaws, 5)).toFixed(1)) : 0;
    const rollSpanDeg = rolls.length >= 4 ? Number((percentile(rolls, 95) - percentile(rolls, 5)).toFixed(1)) : 0;
    const zSpanMm = zs.length >= 4 ? Math.round(percentile(zs, 95) - percentile(zs, 5)) : 0;

    return {
      screen,
      calSamples,
      evalSamples,
      yawSpanDeg,
      rollSpanDeg,
      zSpanMm,
    };
  }
}
