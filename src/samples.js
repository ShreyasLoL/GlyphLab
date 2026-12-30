// Procedural studio-lit sample gallery — 100% self-contained, zero broken external links.
// Designed specifically to test portrait facial geometry, smooth gradients, and vivid color.

function createCanvas(w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
}

/**
 * 1. Sculpted Studio Portrait — classic Rembrandt key + cool rim lighting on a human bust/face.
 * Specifically crafted to showcase facial detail clarity, cheekbones, eyes, and silky skin shading.
 */
function buildStudioPortrait() {
  const w = 640;
  const h = 760;
  const c = createCanvas(w, h);
  const ctx = c.getContext("2d");

  // Deep studio backdrop with soft radial key falloff behind subject
  const bg = ctx.createRadialGradient(w * 0.44, h * 0.36, 30, w * 0.5, h * 0.46, w * 0.78);
  bg.addColorStop(0, "#2c3144");
  bg.addColorStop(0.48, "#141722");
  bg.addColorStop(1, "#07080c");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Warm atmospheric key halo on left
  const halo = ctx.createRadialGradient(w * 0.24, h * 0.3, 20, w * 0.3, h * 0.38, 360);
  halo.addColorStop(0, "rgba(255, 204, 152, 0.28)");
  halo.addColorStop(0.6, "rgba(180, 125, 95, 0.08)");
  halo.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);

  // Cool cobalt rim light from right
  const rimGlow = ctx.createRadialGradient(w * 0.8, h * 0.4, 15, w * 0.76, h * 0.44, 300);
  rimGlow.addColorStop(0, "rgba(96, 165, 250, 0.34)");
  rimGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = rimGlow;
  ctx.fillRect(0, 0, w, h);

  // Shoulders & Draped Coat (wider, framing portrait cleanly)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(w * 0.04, h);
  ctx.bezierCurveTo(w * 0.09, h * 0.73, w * 0.23, h * 0.68, w * 0.38, h * 0.65);
  ctx.lineTo(w * 0.62, h * 0.65);
  ctx.bezierCurveTo(w * 0.77, h * 0.68, w * 0.91, h * 0.73, w * 0.96, h);
  ctx.closePath();
  const coatGrad = ctx.createLinearGradient(w * 0.12, h * 0.68, w * 0.88, h * 0.94);
  coatGrad.addColorStop(0, "#63554e");
  coatGrad.addColorStop(0.32, "#32303a");
  coatGrad.addColorStop(0.76, "#1b1f2c");
  coatGrad.addColorStop(1, "#558be0");
  ctx.fillStyle = coatGrad;
  ctx.fill();
  ctx.restore();

  // Neck with warm-to-cool cylinder shading
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(w * 0.39, h * 0.54);
  ctx.quadraticCurveTo(w * 0.39, h * 0.65, w * 0.35, h * 0.71);
  ctx.quadraticCurveTo(w * 0.5, h * 0.76, w * 0.65, h * 0.71);
  ctx.quadraticCurveTo(w * 0.61, h * 0.65, w * 0.61, h * 0.54);
  ctx.closePath();
  const neckGrad = ctx.createLinearGradient(w * 0.35, h * 0.62, w * 0.65, h * 0.64);
  neckGrad.addColorStop(0, "#ecc09f");
  neckGrad.addColorStop(0.4, "#c68b6b");
  neckGrad.addColorStop(0.76, "#664844");
  neckGrad.addColorStop(0.95, "#80b2f5");
  ctx.fillStyle = neckGrad;
  ctx.fill();

  // Soft cast shadow under chin onto neck
  const chinShadow = ctx.createRadialGradient(w * 0.5, h * 0.585, 10, w * 0.5, h * 0.605, 86);
  chinShadow.addColorStop(0, "rgba(22, 14, 18, 0.76)");
  chinShadow.addColorStop(0.65, "rgba(28, 18, 22, 0.38)");
  chinShadow.addColorStop(1, "rgba(28, 18, 22, 0)");
  ctx.fillStyle = chinShadow;
  ctx.fill();
  ctx.restore();

  // Back hair crown & sides
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(w * 0.5, h * 0.31, w * 0.27, h * 0.235, 0, 0, Math.PI * 2);
  const hairBack = ctx.createLinearGradient(w * 0.23, h * 0.08, w * 0.78, h * 0.5);
  hairBack.addColorStop(0, "#755948");
  hairBack.addColorStop(0.42, "#2f2526");
  hairBack.addColorStop(0.84, "#1b1d29");
  hairBack.addColorStop(1, "#6da4f5");
  ctx.fillStyle = hairBack;
  ctx.fill();
  ctx.restore();

  // Ears
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(w * 0.5 + side * w * 0.215, h * 0.415, 22, 42, side * 0.1, 0, Math.PI * 2);
    ctx.fillStyle = side < 0 ? "#e6b08c" : "#6c89ba";
    ctx.fill();
    ctx.restore();
  }

  // Head / Face contour (slightly larger so facial features shine in ASCII)
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(w * 0.5, h * 0.13);
  ctx.bezierCurveTo(w * 0.68, h * 0.13, w * 0.73, h * 0.26, w * 0.715, h * 0.41);
  ctx.bezierCurveTo(w * 0.705, h * 0.52, w * 0.625, h * 0.615, w * 0.5, h * 0.635);
  ctx.bezierCurveTo(w * 0.375, h * 0.615, w * 0.295, h * 0.52, w * 0.285, h * 0.41);
  ctx.bezierCurveTo(w * 0.27, h * 0.26, w * 0.32, h * 0.13, w * 0.5, h * 0.13);
  ctx.closePath();

  // Balanced studio portrait lighting (warm key left, sculpted fill mid, cool cobalt rim right)
  const faceGrad = ctx.createLinearGradient(w * 0.27, h * 0.24, w * 0.73, h * 0.52);
  faceGrad.addColorStop(0, "#ffe4ca");
  faceGrad.addColorStop(0.28, "#f2bc96");
  faceGrad.addColorStop(0.56, "#c98b6a");
  faceGrad.addColorStop(0.8, "#724e48");
  faceGrad.addColorStop(0.93, "#5a6b8f");
  faceGrad.addColorStop(1, "#9bc9ff");
  ctx.fillStyle = faceGrad;
  ctx.fill();
  ctx.clip();

  // Forehead key highlight
  const forehead = ctx.createRadialGradient(w * 0.42, h * 0.28, 10, w * 0.44, h * 0.29, 130);
  forehead.addColorStop(0, "rgba(255, 246, 235, 0.75)");
  forehead.addColorStop(0.55, "rgba(255, 218, 185, 0.25)");
  forehead.addColorStop(1, "rgba(255, 218, 185, 0)");
  ctx.fillStyle = forehead;
  ctx.fillRect(0, 0, w, h);

  // Left cheekbone specular light
  const cheekL = ctx.createRadialGradient(w * 0.38, h * 0.455, 8, w * 0.39, h * 0.465, 96);
  cheekL.addColorStop(0, "rgba(255, 238, 218, 0.68)");
  cheekL.addColorStop(0.6, "rgba(240, 180, 145, 0.22)");
  cheekL.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = cheekL;
  ctx.fillRect(0, 0, w, h);

  // Classic Rembrandt triangle highlight on right cheek
  const cheekR = ctx.createRadialGradient(w * 0.595, h * 0.458, 6, w * 0.595, h * 0.465, 64);
  cheekR.addColorStop(0, "rgba(245, 198, 162, 0.64)");
  cheekR.addColorStop(1, "rgba(245, 198, 162, 0)");
  ctx.fillStyle = cheekR;
  ctx.fillRect(0, 0, w, h);

  // Sculpted eye sockets
  for (const [ex, ey, alpha] of [
    [w * 0.408, h * 0.388, 0.36],
    [w * 0.592, h * 0.388, 0.44],
  ]) {
    const sock = ctx.createRadialGradient(ex, ey, 6, ex, ey, 56);
    sock.addColorStop(0, `rgba(34, 18, 20, ${alpha})`);
    sock.addColorStop(1, "rgba(34, 18, 20, 0)");
    ctx.fillStyle = sock;
    ctx.fillRect(0, 0, w, h);
  }

  // Nose bridge highlight & right-side cast shadow
  ctx.beginPath();
  ctx.moveTo(w * 0.496, h * 0.34);
  ctx.lineTo(w * 0.542, h * 0.468);
  ctx.lineTo(w * 0.496, h * 0.488);
  ctx.closePath();
  ctx.fillStyle = "rgba(42, 24, 24, 0.42)";
  ctx.fill();

  const noseTip = ctx.createRadialGradient(w * 0.486, h * 0.462, 2, w * 0.49, h * 0.452, 38);
  noseTip.addColorStop(0, "rgba(255, 248, 236, 0.88)");
  noseTip.addColorStop(0.6, "rgba(255, 218, 185, 0.32)");
  noseTip.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = noseTip;
  ctx.fillRect(0, 0, w, h);

  // Nostrils shadow
  ctx.fillStyle = "rgba(28, 15, 16, 0.7)";
  ctx.beginPath();
  ctx.ellipse(w * 0.47, h * 0.486, 9, 4.5, -0.2, 0, Math.PI * 2);
  ctx.ellipse(w * 0.53, h * 0.486, 9, 4.5, 0.2, 0, Math.PI * 2);
  ctx.fill();

  // Eyebrows
  ctx.strokeStyle = "#1f1412";
  ctx.lineWidth = 10;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(w * 0.345, h * 0.356);
  ctx.quadraticCurveTo(w * 0.408, h * 0.332, w * 0.462, h * 0.35);
  ctx.moveTo(w * 0.538, h * 0.35);
  ctx.quadraticCurveTo(w * 0.592, h * 0.332, w * 0.655, h * 0.356);
  ctx.stroke();

  // Eyes (both clearly sculpted with catchlights)
  for (const [ex, lit] of [
    [w * 0.408, 1.0],
    [w * 0.592, 0.88],
  ]) {
    const ey = h * 0.39;
    ctx.beginPath();
    ctx.moveTo(ex - 34, ey);
    ctx.quadraticCurveTo(ex, ey - 17, ex + 34, ey);
    ctx.quadraticCurveTo(ex, ey + 14, ex - 34, ey);
    ctx.closePath();
    ctx.fillStyle = lit > 0.92 ? "#efe8e2" : "#cdc4c2";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(ex, ey, 13.2, 0, Math.PI * 2);
    ctx.fillStyle = "#3a2722";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(ex, ey, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = "#080607";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(ex - 4.4, ey - 4, 3.6, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();

    ctx.strokeStyle = "#140c0c";
    ctx.lineWidth = 4.8;
    ctx.beginPath();
    ctx.moveTo(ex - 35, ey + 1);
    ctx.quadraticCurveTo(ex, ey - 18, ex + 35, ey + 1);
    ctx.stroke();
  }

  // Lips
  ctx.beginPath();
  ctx.moveTo(w * 0.425, h * 0.542);
  ctx.quadraticCurveTo(w * 0.472, h * 0.52, w * 0.5, h * 0.53);
  ctx.quadraticCurveTo(w * 0.528, h * 0.52, w * 0.575, h * 0.542);
  ctx.quadraticCurveTo(w * 0.5, h * 0.55, w * 0.425, h * 0.542);
  ctx.fillStyle = "#783c38";
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(w * 0.432, h * 0.545);
  ctx.quadraticCurveTo(w * 0.5, h * 0.578, w * 0.568, h * 0.545);
  ctx.quadraticCurveTo(w * 0.5, h * 0.551, w * 0.432, h * 0.545);
  const lipGrad = ctx.createLinearGradient(w * 0.43, h * 0.545, w * 0.57, h * 0.565);
  lipGrad.addColorStop(0, "#dd8b76");
  lipGrad.addColorStop(0.5, "#bd685c");
  lipGrad.addColorStop(1, "#723c3e");
  ctx.fillStyle = lipGrad;
  ctx.fill();

  // Chin glow
  const chinGlow = ctx.createRadialGradient(w * 0.485, h * 0.598, 5, w * 0.49, h * 0.6, 42);
  chinGlow.addColorStop(0, "rgba(255, 228, 202, 0.6)");
  chinGlow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = chinGlow;
  ctx.fillRect(0, 0, w, h);

  // Seamless swept hairline covering top of forehead cleanly (no forehead gap)
  ctx.beginPath();
  ctx.moveTo(w * 0.22, h * 0.06);
  ctx.lineTo(w * 0.78, h * 0.06);
  ctx.lineTo(w * 0.76, h * 0.34);
  ctx.bezierCurveTo(w * 0.68, h * 0.24, w * 0.56, h * 0.23, w * 0.43, h * 0.215);
  ctx.bezierCurveTo(w * 0.35, h * 0.215, w * 0.3, h * 0.265, w * 0.26, h * 0.33);
  ctx.closePath();
  const hairFront = ctx.createLinearGradient(w * 0.26, h * 0.12, w * 0.74, h * 0.3);
  hairFront.addColorStop(0, "#6d503f");
  hairFront.addColorStop(0.36, "#2c2222");
  hairFront.addColorStop(0.8, "#181a25");
  hairFront.addColorStop(1, "#75adf8");
  ctx.fillStyle = hairFront;
  ctx.fill();

  ctx.restore();
  return c;
}

/**
 * 2. Chromatic Sphere — pixel-exact Phong + Fresnel ray-shaded orb.
 * Ultimate stress test for silky smooth ASCII gradients with zero banding.
 */
function buildChromaticSphere() {
  const w = 640;
  const h = 640;
  const c = createCanvas(w, h);
  const ctx = c.getContext("2d");
  const img = ctx.createImageData(w, h);
  const d = img.data;

  const cx = w * 0.5;
  const cy = h * 0.48;
  const rad = w * 0.34;

  // Light directions (normalized)
  const kL = normalize(-0.58, -0.56, 0.59); // warm key top-left
  const rL = normalize(0.76, 0.18, 0.62); // cool cobalt rim right
  const bL = normalize(0.0, 0.85, 0.52); // subtle rose bounce below

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = (x - cx) / rad;
      const dy = (y - cy) / rad;
      const r2 = dx * dx + dy * dy;
      const idx = (y * w + x) << 2;

      if (r2 <= 1) {
        const nz = Math.sqrt(1 - r2);
        const nx = dx;
        const ny = dy;

        const diffKey = Math.max(0, nx * kL[0] + ny * kL[1] + nz * kL[2]);
        const diffRim = Math.max(0, nx * rL[0] + ny * rL[1] + nz * rL[2]);
        const diffBounce = Math.max(0, nx * bL[0] + ny * bL[1] + nz * bL[2]);

        // Specular half-vector for key light (view = 0,0,1)
        const hx = kL[0];
        const hy = kL[1];
        const hz = kL[2] + 1;
        const hLen = Math.hypot(hx, hy, hz);
        const spec = Math.pow(
          Math.max(0, (nx * hx + ny * hy + nz * hz) / hLen),
          42
        );

        const fresnel = Math.pow(1 - nz, 3.0);

        let r = 14 + diffKey * 228 + diffRim * 36 + diffBounce * 54 + spec * 255 + fresnel * 62;
        let g = 16 + diffKey * 192 + diffRim * 118 + diffBounce * 26 + spec * 245 + fresnel * 118;
        let b = 24 + diffKey * 165 + diffRim * 238 + diffBounce * 68 + spec * 255 + fresnel * 220;

        d[idx] = Math.min(255, r);
        d[idx + 1] = Math.min(255, g);
        d[idx + 2] = Math.min(255, b);
        d[idx + 3] = 255;
      } else {
        // Studio floor & soft halo backdrop
        const dist = Math.sqrt(r2);
        const glow = Math.exp(-(dist - 1) * 2.4) * 0.42;
        const floorFactor = y > h * 0.78 ? Math.min(1, (y - h * 0.78) / (h * 0.22)) : 0;
        const shadow = Math.exp(-Math.pow((x - cx) / (rad * 0.95), 2) - Math.pow((y - (cy + rad * 1.05)) / (rad * 0.16), 2));

        let r = 9 + glow * 44 + floorFactor * 16 - shadow * 18;
        let g = 10 + glow * 64 + floorFactor * 18 - shadow * 18;
        let b = 15 + glow * 112 + floorFactor * 26 - shadow * 18;

        d[idx] = Math.max(0, Math.min(255, r));
        d[idx + 1] = Math.max(0, Math.min(255, g));
        d[idx + 2] = Math.max(0, Math.min(255, b));
        d[idx + 3] = 255;
      }
    }
  }

  ctx.putImageData(img, 0, 0);
  return c;
}

/**
 * 3. Golden Horizon — Atmospheric dusk sky, sun disc, and sweeping layered desert dunes.
 */
function buildGoldenHorizon() {
  const w = 720;
  const h = 520;
  const c = createCanvas(w, h);
  const ctx = c.getContext("2d");

  // Sky gradient
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.72);
  sky.addColorStop(0, "#0c1328");
  sky.addColorStop(0.32, "#2a2752");
  sky.addColorStop(0.62, "#a3475c");
  sky.addColorStop(0.84, "#e88b55");
  sky.addColorStop(1, "#fbd38d");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // Sun corona
  const sunX = w * 0.62;
  const sunY = h * 0.44;
  const corona = ctx.createRadialGradient(sunX, sunY, 18, sunX, sunY, 210);
  corona.addColorStop(0, "rgba(255, 248, 224, 0.95)");
  corona.addColorStop(0.24, "rgba(255, 200, 120, 0.55)");
  corona.addColorStop(0.6, "rgba(235, 118, 78, 0.16)");
  corona.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = corona;
  ctx.fillRect(0, 0, w, h);

  // Sun disc
  ctx.beginPath();
  ctx.arc(sunX, sunY, 54, 0, Math.PI * 2);
  const sunGrad = ctx.createLinearGradient(sunX, sunY - 54, sunX, sunY + 54);
  sunGrad.addColorStop(0, "#fffdf4");
  sunGrad.addColorStop(1, "#ffd284");
  ctx.fillStyle = sunGrad;
  ctx.fill();

  // Layered dunes
  const dunes = [
    { yBase: 0.57, amp: 28, freq: 0.0085, phase: 0.8, c1: "#9f4d4f", c2: "#532537" },
    { yBase: 0.67, amp: 38, freq: 0.007, phase: 2.3, c1: "#bd5d46", c2: "#3b1c2a" },
    { yBase: 0.78, amp: 44, freq: 0.006, phase: 4.1, c1: "#7f3834", c2: "#1d1018" },
    { yBase: 0.89, amp: 32, freq: 0.008, phase: 1.4, c1: "#3c1c22", c2: "#0b070b" },
  ];

  for (const dune of dunes) {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 4) {
      const y =
        h * dune.yBase +
        Math.sin(x * dune.freq + dune.phase) * dune.amp +
        Math.cos(x * dune.freq * 1.7 - dune.phase) * (dune.amp * 0.32);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    const g = ctx.createLinearGradient(w * 0.65, h * (dune.yBase - 0.08), w * 0.25, h);
    g.addColorStop(0, dune.c1);
    g.addColorStop(1, dune.c2);
    ctx.fillStyle = g;
    ctx.fill();
  }

  return c;
}

/**
 * 4. Prism Ribbons — Iridescent luminous waves for testing True Color & Half-Block terminal art.
 */
function buildPrismRibbons() {
  const w = 720;
  const h = 520;
  const c = createCanvas(w, h);
  const ctx = c.getContext("2d");

  ctx.fillStyle = "#08090d";
  ctx.fillRect(0, 0, w, h);

  const ribbons = [
    { yOff: 0.3, amp: 76, freq: 0.0075, phase: 0.2, colors: ["#38bdf8", "#818cf8", "#f472b6"] },
    { yOff: 0.5, amp: 92, freq: 0.0065, phase: 1.6, colors: ["#34d399", "#4f8bff", "#c084fc"] },
    { yOff: 0.7, amp: 68, freq: 0.0082, phase: 3.1, colors: ["#fbbf24", "#fb7185", "#60a5fa"] },
  ];

  ctx.globalCompositeOperation = "screen";

  for (const r of ribbons) {
    for (let s = -22; s <= 22; s += 2) {
      ctx.beginPath();
      for (let x = 0; x <= w; x += 6) {
        const y =
          h * r.yOff +
          Math.sin(x * r.freq + r.phase + s * 0.04) * r.amp +
          Math.cos(x * r.freq * 0.55 - s * 0.03) * 34 +
          s * 2.4;
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      const grad = ctx.createLinearGradient(0, 0, w, h);
      grad.addColorStop(0, r.colors[0]);
      grad.addColorStop(0.5, r.colors[1]);
      grad.addColorStop(1, r.colors[2]);
      ctx.strokeStyle = grad;
      const falloff = 1 - Math.abs(s) / 24;
      ctx.globalAlpha = 0.09 + falloff * 0.34;
      ctx.lineWidth = 4.2;
      ctx.stroke();
    }
  }

  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  return c;
}

function normalize(x, y, z) {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

export const SAMPLES = [
  {
    id: "portrait",
    name: "Studio Portrait",
    tag: "Face & skin",
    build: buildStudioPortrait,
  },
  {
    id: "sphere",
    name: "Chromatic Sphere",
    tag: "Smooth gradient",
    build: buildChromaticSphere,
  },
  {
    id: "horizon",
    name: "Golden Horizon",
    tag: "Atmosphere",
    build: buildGoldenHorizon,
  },
  {
    id: "prism",
    name: "Prism Ribbons",
    tag: "True-color ANSI",
    build: buildPrismRibbons,
  },
];
