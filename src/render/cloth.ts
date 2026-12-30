// The one small texture behind the soldiers' cloth, skin, leather and coats, worked out at start-up (nothing to
// download): rg = slope of the creases (0.5 level), b = fibre, a = blotches of wear and dirt. It repeats without a seam.
export const CLOTH_SIZE = 256;

/** smooth noise on a repeating grid of nx by ny cells, -1..1 */
function noise(nx: number, ny: number, seed: number): Float32Array {
  const N = CLOTH_SIZE, out = new Float32Array(N * N);
  const h = (i: number, j: number) => { const v = Math.sin(((i + nx) % nx) * 127.1 + ((j + ny) % ny) * 311.7 + seed * 74.7) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };
  const s = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N * nx, v = y / N * ny, i = Math.floor(u), j = Math.floor(v), a = s(u - i), b = s(v - j);
    out[y * N + x] = (h(i, j) * (1 - a) + h(i + 1, j) * a) * (1 - b) + (h(i, j + 1) * (1 - a) + h(i + 1, j + 1) * a) * b;
  }
  return out;
}

export function clothTexture(): Uint8Array {
  const N = CLOTH_SIZE, n = N * N, out = new Uint8Array(n * 4), at = (x: number, y: number) => ((y + N) % N) * N + ((x + N) % N);
  // creases: ridges longer across than up, wandering, some deep and some faint
  const wander = noise(3, 3, 1), a = noise(3, 9, 2), b = noise(6, 16, 3), deep = noise(4, 5, 4), crease = new Float32Array(n);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = at(x, y), j = at(x, y + Math.round(wander[i] * 14));
    crease[i] = (1 - Math.abs(a[j])) ** 2 * (0.65 + 0.5 * deep[i]) + 0.35 * (1 - Math.abs(b[j])) ** 2;
  }
  const f1 = noise(20, 90, 5), f2 = noise(90, 24, 6), f3 = noise(128, 128, 7);
  const b1 = noise(3, 3, 8), b2 = noise(8, 8, 9), b3 = noise(24, 24, 10);
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = at(x, y);
    out[i * 4] = byte(0.5 + (crease[at(x + 1, y)] - crease[at(x - 1, y)]) * 2.5);
    out[i * 4 + 1] = byte(0.5 + (crease[at(x, y + 1)] - crease[at(x, y - 1)]) * 2.5);
    out[i * 4 + 2] = byte(0.5 + f1[i] * 0.3 + f2[i] * 0.12 + f3[i] * 0.12);
    out[i * 4 + 3] = byte(0.5 + b1[i] * 0.3 + b2[i] * 0.22 + b3[i] * 0.12);
  }
  return out;
}
