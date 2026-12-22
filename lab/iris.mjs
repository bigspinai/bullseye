// Static instrument illustration for the camera-off state, never gaze data.
export function drawIris(canvas) {
  if (canvas.hidden) return;
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const dpr = Math.min(3, devicePixelRatio || 1);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const g = canvas.getContext('2d');
  g.translate(canvas.width / 2, canvas.height / 2);
  const scale = Math.min(width / 540, height / 392) * dpr;
  g.scale(scale, scale);
  const color = name => {
    canvas.style.color = `var(--${name})`;
    return getComputedStyle(canvas).color;
  };
  const mint = color('phosphor'), coral = color('target'), black = color('glass');
  const tau = Math.PI * 2;
  let seed = 25;
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
  function stroke(path, alpha, line = .8, ink = mint) {
    g.globalAlpha = alpha; g.lineWidth = line; g.strokeStyle = ink; g.stroke(path);
  }
  function circle(r, alpha, line, ink, from = 0, to = tau) {
    const p = new Path2D(); p.arc(0, 0, r, from, to); stroke(p, alpha, line, ink);
  }
  function tick(angle, from, to, alpha, line, ink) {
    const p = new Path2D(); const x = Math.cos(angle), y = Math.sin(angle);
    p.moveTo(from * x, from * y); p.lineTo(to * x, to * y); stroke(p, alpha, line, ink);
  }
  circle(144, .18); circle(126, .22); circle(105, .14);
  for (let i = 0; i < 180; i++) {
    const long = i % 15 === 0;
    tick(i * tau / 180, 130, long ? 143 : i % 5 ? 133 : 137, long ? .74 : .35);
  }
  for (let i = 0; i < 4; i++) {
    const a = i * tau / 4;
    tick(a, 115, 154, .86, 1, coral);
    tick(a, 160, i % 2 ? 173 : 245, .38);
    circle(145, .64, 1, mint, a + .16, a + .39);
  }
  const lid = new Path2D('M-202 0 Q0 -188 202 0 Q0 188 -202 0Z');
  g.save(); g.clip(lid);
  g.globalAlpha = .85; g.fillStyle = black; g.fillRect(-202, -100, 404, 200);
  for (let i = -200; i < 214; i += 5) {
    stroke(new Path2D(`M${i} -98 l-64 196`), .08);
  }
  const bloom = g.createRadialGradient(0, 0, 34, 0, 0, 94);
  bloom.addColorStop(0, mint); bloom.addColorStop(.55, black); bloom.addColorStop(1, mint);
  g.fillStyle = bloom; g.globalAlpha = .26; g.beginPath(); g.arc(0, 0, 94, 0, tau); g.fill();
  for (let i = 0; i < 1080; i++) {
    const a = tau * i / 1080;
    const r = 50 + 4 * Math.sin(31 * a) + 4 * Math.cos(17 * a) + random() * 10;
    const p = new Path2D();
    g.save(); g.rotate(a);
    p.moveTo(37 + random() * 6, 0); p.lineTo(r, random() * 3 - 1.5);
    p.quadraticCurveTo(71, random() * 7 - 3.5, 84 + random() * 10, 0);
    stroke(p, random() * .58, .2 + random() * .75, random() < .3 ? black : mint);
    g.restore();
  }
  circle(95, .96, 5, black); circle(92, .74, 1); circle(87, .34); circle(40, .86, 1.3);
  g.globalAlpha = 1; g.fillStyle = black; g.beginPath(); g.arc(0, 0, 37, 0, tau); g.fill();
  circle(24, .42, .8, coral); circle(14, .93, 1, coral); circle(4.5, 1, 8, coral);
  for (let i = 0; i < 4; i++) tick(i * tau / 4, 11, 31, .82, .9, coral);
  g.restore();
  stroke(lid, .92, 1.65);
  for (let i = 1; i <= 4; i++) {
    const x = 202 + i * 6;
    stroke(new Path2D(`M${-x} 0 Q0 ${-188 - i * 9} ${x} 0 Q0 ${188 + i * 9} ${-x} 0`), .36 / i);
  }
}
