// A wide picture in a tall window shows a third of itself. Which third: the one with what the picture is
// of. Four things say where that is: what is in focus, detail, what is unlike the picture's ground, and
// skin that has some detail in it (a wall has the colour of skin too). The middle wins unless another
// place is clearly better. Tuned on 150 backgrounds judged by eye, 2026-12-23.
// (The apps have the same in PictureSense.kt; test/aim.test.js and PictureSenseTest.kt hold both to the same answers.)
export const AIM_W = 384;
export const AIM_H = 216;

/** `rgba`: the picture, bw by bh; `seen`: the share of its width that shows. Answers the middle of that part, 0 to 1. */
export const aimAt = (rgba, bw, bh, seen) => {
  // the big one says what is in focus; everything else is read off a quarter of it
  const W = bw >> 2, H = bh >> 2, n = W * H;
  const big = new Float32Array(bw * bh), focus = new Float32Array(n);
  const r = new Float32Array(n), g = new Float32Array(n), b = new Float32Array(n), light = new Float32Array(n);
  for (let y = 0; y < H * 4; y++) for (let x = 0; x < W * 4; x++) {
    const i = y * bw + x, p = i * 4, at = (y >> 2) * W + (x >> 2);
    big[i] = 0.3 * rgba[p] + 0.59 * rgba[p + 1] + 0.11 * rgba[p + 2];
    r[at] += rgba[p] / 16; g[at] += rgba[p + 1] / 16; b[at] += rgba[p + 2] / 16;
  }
  for (let y = 1; y < H * 4 - 1; y++) for (let x = 1; x < W * 4 - 1; x++) {
    const i = y * bw + x;
    focus[(y >> 2) * W + (x >> 2)] += Math.min(60, Math.abs(4 * big[i] - big[i - 1] - big[i + 1] - big[i - bw] - big[i + bw]));
  }
  for (let i = 0; i < n; i++) light[i] = 0.3 * r[i] + 0.59 * g[i] + 0.11 * b[i];
  const edge = new Float32Array(n);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x, dx = light[i + 1] - light[i - 1], dy = light[i + W] - light[i - W];
    edge[i] = Math.min(90, Math.sqrt(dx * dx + dy * dy));
  }
  const detail = soften(edge, W, H, 2), sr = soften(r, W, H, 1), sg = soften(g, W, H, 1), sb = soften(b, W, H, 1);
  const top = Math.ceil(H * 0.7) * W; // (its foot lies under the words)
  const mean = (c) => { let s = 0; for (let i = 0; i < top; i++) s += c[i]; return s / top; };
  const mr = mean(sr), mg = mean(sg), mb = mean(sb);
  const other = new Float32Array(n), skin = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = sr[i] - mr, y = sg[i] - mg, z = sb[i] - mb;
    other[i] = Math.sqrt(x * x + y * y + z * z);
    const cb = 128 - 0.169 * r[i] - 0.331 * g[i] + 0.5 * b[i], cr = 128 + 0.5 * r[i] - 0.419 * g[i] - 0.081 * b[i];
    if (light[i] > 50 && light[i] < 245 && cb > 80 && cb < 124 && cr > 136 && cr < 172) skin[i] = Math.min(1, detail[i] / 13);
  }
  const cols = new Float64Array(W);
  // each of them counts by where it is, not by how much there is of it; `full`: except when there is next to none
  const add = (a, weight, full) => {
    const c = new Float64Array(W);
    let sum = 0;
    for (let y = 0; y < H; y++) {
      const at = y / H, row = at < 0.05 ? 0.5 : at < 0.6 ? 1 : Math.max(0.06, 1 - (at - 0.6) * 3);
      for (let x = 0; x < W; x++) { const v = a[y * W + x] * row; c[x] += v; sum += v; }
    }
    if (sum > 0) for (let x = 0; x < W; x++) cols[x] += (c[x] / sum) * weight * (full ? Math.min(1, sum / n / full) : 1);
  };
  add(focus, 1);
  add(edge, 1);
  add(other, 1);
  add(skin, 0.5, 0.03);
  const wide = Math.min(W, Math.max(4, Math.round(seen * W)));
  let best = 0, at = 0.5, middle = 0;
  for (let x = 0; x + wide <= W; x++) {
    let sum = 0;
    // (what matters stands in the middle of the window)
    for (let k = 0; k < wide; k++) { const off = (2 * k + 1) / wide - 1; sum += cols[x + k] * (1 - 0.4 * off * off); }
    const mid = (x + wide / 2) / W;
    sum *= 1 - 0.5 * Math.abs(mid - 0.5);
    if (Math.abs(mid - 0.5) <= 0.5 / W + 1e-6) middle = Math.max(middle, sum);
    if (sum > best) { best = sum; at = mid; }
  }
  return best > middle * 1.05 ? at : 0.5;
};

const soften = (a, W, H, r) => {
  const pass = (from, step, len, others, stride) => {
    const to = new Float32Array(from.length);
    for (let o = 0; o < others; o++) for (let i = 0; i < len; i++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += from[o * stride + Math.min(len - 1, Math.max(0, i + k)) * step];
      to[o * stride + i * step] = s / (2 * r + 1);
    }
    return to;
  };
  return pass(pass(a, 1, W, H, W), W, H, W, 1);
};
