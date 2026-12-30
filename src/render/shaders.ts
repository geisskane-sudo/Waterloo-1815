// GLSL ES 3.0 shaders — "painterly naturalism" look:
// warm low sun, real-time shadow map (+ baked terrain shadows), hemisphere ambient,
// directional aerial perspective with valley-floor haze, sky dome, lit smoke and a colour-grade pass.
import { POSES, POSE_ROWS } from './poses';

const ATMOS = /* glsl */`
uniform vec3 uSun; uniform vec3 uCam;
uniform vec3 uSunCol; uniform vec3 uSkyCol; uniform vec3 uGndCol;
uniform vec3 uFogSun; uniform vec3 uFogAway; uniform float uFogDen; uniform float uHazeY;
vec3 fogColour(vec3 dir) {
  float s = max(dot(dir, uSun), 0.0);
  float sideways = max(dot(normalize(dir.xz + 1e-4), normalize(uSun.xz)), 0.0);
  return mix(uFogAway, uFogSun, clamp(pow(s, 6.0) * 0.8 + sideways * 0.35, 0.0, 1.0));
}
float fogAmount(vec3 wp) {
  vec3 v = wp - uCam; float d = length(v);
  // base aerial perspective + exponential height haze lying in the valley
  float base = 1.0 - exp(-d * uFogDen);
  float yA = max(uCam.y - uHazeY, 0.0), yB = max(wp.y - uHazeY, 0.0);
  float k = 1.0 / 55.0;
  float dy = yB - yA;
  float integ = abs(dy) < 0.5 ? exp(-yA * k) : (exp(-yA * k) - exp(-yB * k)) / (dy * k);
  float haze = 1.0 - exp(-d * uFogDen * 3.2 * integ);
  return clamp(base + haze * (1.0 - base), 0.0, 0.93);
}
vec3 atmos(vec3 col, vec3 wp) {
  vec3 dir = normalize(wp - uCam);
  return mix(col, fogColour(dir), fogAmount(wp));
}`;

const LIGHT = /* glsl */`
${ATMOS}
uniform mat4 uLightVP, uLightNear; uniform highp sampler2DArrayShadow uShadow; uniform float uTexel; uniform float uShadowOn; // 1: the wide map alone, 2: with the sharp one close to
// star shells burning over the field: position and strength
uniform vec4 uFlare[3];
float gSh = 1.0; // the last sun shadow worked out by light(), for highlights
float gLift = 0.0; // more room between a surface and its own shadow (metres), for figures: they cast it as plainer shapes
// one map; the margin against speckling is a few texels, so on the sharp map a shadow begins at the feet. y: how far to trust it
vec2 shadowIn(mat4 m, float layer, vec3 wp, vec3 n) {
  float tx = 2.0 * uTexel / length(vec3(m[0].x, m[1].x, m[2].x)); // metres to a texel
  vec3 c = (m * vec4(wp + n * (tx * 1.6 + 0.015), 1.0)).xyz * 0.5 + 0.5;
  if (c.x < 0.0 || c.y < 0.0 || c.x > 1.0 || c.y > 1.0 || c.z > 1.0) return vec2(1.0, 0.0);
  float s = 0.0, z = c.z - (0.02 + tx * 0.8 + gLift) / 1500.0;
  for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++)
    s += texture(uShadow, vec4(c.xy + vec2(float(i), float(j)) * uTexel * 1.2, layer, z));
  // fade out at the edge of the map
  vec2 e = smoothstep(vec2(0.0), vec2(0.06), c.xy) * smoothstep(vec2(0.0), vec2(0.06), 1.0 - c.xy);
  return vec2(s / 9.0, e.x * e.y);
}
float shadowAt(vec3 wp, vec3 n) {
  if (uShadowOn < 0.5) return 1.0;
  vec2 a = uShadowOn > 1.5 ? shadowIn(uLightNear, 1.0, wp, n) : vec2(1.0, 0.0);
  if (a.y >= 1.0) return a.x;
  vec2 b = shadowIn(uLightVP, 0.0, wp, n);
  return mix(mix(1.0, b.x, b.y), a.x, a.y);
}
vec3 light(vec3 base, vec3 n, vec3 wp, float baked) {
  float nd = dot(n, uSun);
  float sh = min(shadowAt(wp, n), baked); gSh = sh;
  float d = max(nd, 0.0) * sh;
  vec3 hemi = mix(uGndCol, uSkyCol, n.y * 0.5 + 0.5);
  // soft wrap light keeps shadowed faces from going dead
  float wrap = max(nd + 0.35, 0.0) / 1.35 * 0.12;
  vec3 col = base * (hemi * (0.75 + 0.25 * sh) + uSunCol * (d + wrap * sh));
  for (int i = 0; i < 3; i++) {
    if (uFlare[i].w <= 0.0) continue;
    vec3 L = uFlare[i].xyz - wp; float dd = length(L);
    col += base * vec3(1.0, 0.95, 0.82) * uFlare[i].w * max(dot(n, L / dd), 0.2) * (1.0 - smoothstep(40.0, 200.0, length(L.xz)));
  }
  return atmos(col, wp);
}`;

export const SKY_VS = /* glsl */`#version 300 es
out vec2 vNdc;
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0; vNdc = p; gl_Position = vec4(p, 0.9999, 1.0); }`;

export const SKY_FS = /* glsl */`#version 300 es
precision highp float;
in vec2 vNdc; out vec4 o;
uniform mat4 uInvVP; uniform vec3 uZen; uniform float uOvercast; uniform float uCloud;
${ATMOS}
void main() {
  vec4 a = uInvVP * vec4(vNdc, -1.0, 1.0), b = uInvVP * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(b.xyz / b.w - a.xyz / a.w);
  vec3 hz = fogColour(dir);
  vec3 zen = uZen;
  float up = clamp(dir.y, 0.0, 1.0);
  vec3 c = mix(hz, zen, pow(up, 0.55));
  float s = max(dot(dir, uSun), 0.0);
  c += uSunCol * (pow(s, 600.0) * 2.0 + pow(s, 24.0) * 0.18);
  // a few soft high clouds
  vec2 cp = dir.xz / max(dir.y, 0.05) * 1.3;
  float cl = sin(cp.x * 1.7 + sin(cp.y * 2.3)) * sin(cp.y * 1.1 + cp.x * 0.4);
  c = mix(c, mix(vec3(0.95, 0.9, 0.84) * uCloud, hz, 0.35), smoothstep(0.35, 0.9, cl) * 0.35 * smoothstep(0.02, 0.25, up));
  // overcast (rain, snow): a low grey lid over everything
  c = mix(c, hz * (1.0 + 0.08 * up), uOvercast);
  o = vec4(c, 1.0);
}`;

export const TERRAIN_VS = /* glsl */`#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec3 aCol; layout(location=3) in float aSh;
uniform mat4 uVP; uniform float uLower;
out vec3 vNor; out vec3 vCol; out vec3 vPos; out float vSh;
void main() { vNor = aNor; vCol = aCol; vPos = aPos; vSh = aSh; gl_Position = uVP * vec4(aPos - vec3(0.0, uLower, 0.0), 1.0); }`;

export const TERRAIN_FS = /* glsl */`#version 300 es
precision highp float;
in vec3 vNor; in vec3 vCol; in vec3 vPos; in float vSh; out vec4 o;
${LIGHT}
uniform vec4 uBounds; // minX, minZ, maxX, maxZ
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
// ground textures (owner's choice, Poly Haven CC0, 2026-12-08): dusty loess everywhere, stony gravel on scree,
// stream beds, nullahs and steep slopes. Each is divided by its mean colour, so it adds grain and a little hue
// to the painted ground colours rather than replacing them; mipmaps take it back to the plain colour far off.
uniform sampler2D uDust; uniform sampler2D uGravel; uniform sampler2D uMask;
uniform vec3 uDustMean; uniform vec3 uGravelMean; uniform float uTex;
// rock faces (owner's photo, 2026-12-08) on cliffs and steep slopes
uniform sampler2D uRock; uniform vec3 uRockMean; uniform float uRockOn;
// ground the player's men cannot see lies in shade (sim/sight.ts, a realism setting)
uniform sampler2D uSeen; uniform vec3 uSeenK; // on (0..1), grid size over field size in x and z
void main() {
  vec3 n = normalize(vNor);
  // broad painterly mottling + fine grit; steep faces get vertical streaks
  float broad = vn(vPos.xz * 0.045) * 0.6 + vn(vPos.xz * 0.11) * 0.4;
  float grit = vn(vPos.xz * 0.9) * 0.55 + vn(vPos.xz * 3.1) * 0.45;
  float steep = 1.0 - n.y;
  float streak = vn(vec2(vPos.x * 0.25 + vPos.z * 0.25, vPos.y * 0.04)) * steep;
  float pebble = smoothstep(0.82, 0.9, vn(vPos.xz * 1.7 + 13.0)) * 0.12;
  float proc = 1.0 - uTex;
  vec3 c = vCol * (0.8 + 0.22 * broad + (0.2 * grit - pebble) * proc + 0.11 * uTex - 0.12 * streak);
  c = mix(c, c * vec3(1.06, 0.97, 0.88), smoothstep(0.45, 0.75, broad) * 0.5);
  if (uTex > 0.0) {
    vec2 mUV = (vPos.xz - uBounds.xy) / (uBounds.zw - uBounds.xy);
    float rock = max(texture(uMask, mUV).r, smoothstep(0.3, 0.65, steep));
    vec3 dust = mix(texture(uDust, vPos.xz / 5.0).rgb, texture(uDust, vPos.xz / 29.0 + 0.37).rgb, 0.45) / uDustMean;
    // on steep faces the gravel is also laid along the slope so it is not smeared into streaks
    vec2 side = vec2(vPos.x + vPos.z, vPos.y * 1.4);
    vec3 gFlat = mix(texture(uGravel, vPos.xz / 3.5).rgb, texture(uGravel, vPos.xz / 17.0 + 0.61).rgb, 0.4);
    vec3 gSide = mix(texture(uGravel, side / 3.5).rgb, texture(uGravel, side / 17.0 + 0.61).rgb, 0.4);
    vec3 grav = mix(gFlat, gSide, smoothstep(0.35, 0.7, steep)) / uGravelMean;
    // the dust photo is soft, so its grain is drawn out; the gravel a little
    dust = 1.0 + (dust - 1.0) * 2.2; grav = 1.0 + (grav - 1.0) * 1.25;
    vec3 det = mix(dust, grav, clamp(rock, 0.0, 1.0));
    if (uRockOn > 0.5) {
      // laid along the slope (both horizontal axes) and blended by the face's direction, at two scales
      vec2 sa = vec2(vPos.x, vPos.y * 1.2), sb = vec2(vPos.z, vPos.y * 1.2);
      float wx = abs(n.x) / (abs(n.x) + abs(n.z) + 1e-4);
      vec3 rA = mix(texture(uRock, sb / 9.0).rgb, texture(uRock, sb / 37.0 + 0.23).rgb, 0.4);
      vec3 rB = mix(texture(uRock, sa / 9.0).rgb, texture(uRock, sa / 37.0 + 0.23).rgb, 0.4);
      vec3 rk = mix(rB, rA, wx) / uRockMean;
      rk = 1.0 + (rk - 1.0) * 1.7;
      det = mix(det, rk, smoothstep(0.12, 0.3, steep)); // about 28° to 46°
    }
    float d = length(uCam - vPos);
    c *= mix(vec3(1.0), det, uTex * mix(1.0, 0.6, smoothstep(150.0, 900.0, d)));
  }
  vec3 col = light(c, n, vPos, vSh);
  if (uSeenK.x > 0.0) {
    vec2 sUV = (vPos.xz - uBounds.xy) / (uBounds.zw - uBounds.xy);
    if (min(sUV.x, sUV.y) > 0.0 && max(sUV.x, sUV.y) < 1.0) {
      float hid = (1.0 - smoothstep(0.15, 0.85, texture(uSeen, sUV * uSeenK.yz).r)) * uSeenK.x;
      col = mix(col, mix(vec3(dot(col, vec3(0.3, 0.59, 0.11))), col, 0.6) * vec3(0.66, 0.68, 0.74), hid);
    }
  }
  // beyond the field the light cools a little, by degrees (a hard step at the edge drew the map as a slab, 2026-12-22)
  vec2 outside = max(max(uBounds.xy - vPos.xz, vPos.xz - uBounds.zw), vec2(0.0));
  col = mix(col, col * vec3(0.86, 0.85, 0.9), 0.6 * smoothstep(0.0, 420.0, length(outside)));
  o = vec4(col, 1.0);
}`;

export const PROP_VS = /* glsl */`#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec3 aCol;
layout(location=4) in vec3 iPos; layout(location=5) in float iYaw; layout(location=6) in vec3 iScale; layout(location=7) in vec3 iTint;
uniform mat4 uVP;
out vec3 vNor; out vec3 vCol; out vec3 vPos; out float vY;
void main() {
  float c = cos(iYaw), s = sin(iYaw);
  vec3 p = aPos * iScale;
  vec3 wp = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c) + iPos;
  vNor = normalize(vec3(aNor.x * c + aNor.z * s, aNor.y, -aNor.x * s + aNor.z * c));
  vCol = aCol * iTint; vPos = wp; vY = aPos.y;
  gl_Position = uVP * vec4(wp, 1.0);
}`;

export const PROP_FS = /* glsl */`#version 300 es
precision highp float;
in vec3 vNor; in vec3 vCol; in vec3 vPos; in float vY; out vec4 o;
uniform float uAlpha;
// optional photographic detail (mud plaster on houses and walls, rock on boulders), projected from the three
// axes by the surface normal and divided by its mean colour, so it adds grain to the prop's own colour
uniform sampler2D uDet; uniform vec3 uDetMean; uniform float uDetOn; uniform float uDetScale; uniform float uDetGain;
${LIGHT}
void main() {
  // contact darkening near the ground (cheap ambient occlusion)
  float ao = mix(0.72, 1.0, clamp(vY * 2.5, 0.0, 1.0));
  vec3 n0 = normalize(vNor);
  vec3 base = vCol * ao;
  if (uDetOn > 0.5) {
    vec3 wt = pow(abs(n0), vec3(4.0)); wt /= (wt.x + wt.y + wt.z);
    vec3 p = vPos / uDetScale;
    vec3 t = texture(uDet, p.zy).rgb * wt.x + texture(uDet, p.xz + 0.31).rgb * wt.y + texture(uDet, p.xy + 0.57).rgb * wt.z;
    vec3 det = 1.0 + (t / uDetMean - 1.0) * uDetGain;
    float d = length(uCam - vPos);
    base *= mix(det, vec3(1.0), smoothstep(120.0, 700.0, d) * 0.6);
  }
  vec3 c = light(base, n0, vPos, 1.0);
  if (uAlpha < 0.99) {
    // water: sky reflection tint and a slow ripple
    vec3 v = normalize(uCam - vPos);
    float fres = pow(1.0 - max(v.y, 0.0), 2.0);
    float rip = sin(vPos.x * 0.8 + vPos.z * 0.5) * sin(vPos.z * 0.9 - vPos.x * 0.3) * 0.04;
    c = mix(c, fogColour(reflect(-v, vec3(0.0, 1.0, 0.0))), 0.35 + fres * 0.45) + rip;
  }
  o = vec4(c, uAlpha);
}`;

// Trees (foliage.ts). aLeaf = (corner x, corner y, code, extra): code >= 0 is a card of leaves, layer * 4 + corner,
// turned to face the view; -1 bark, -2 a plain crown, -3 the core behind the cards. uWind = direction, strength, time.
export const LEAF_VS = /* glsl */`#version 300 es
precision highp float;
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec3 aCol; layout(location=3) in vec4 aLeaf;
layout(location=4) in vec3 iPos; layout(location=5) in float iYaw; layout(location=6) in vec3 iScale; layout(location=7) in vec3 iTint;
uniform mat4 uVP; uniform vec4 uWind; uniform vec4 uEye; // uEye: the eye, and the size in pixels of a metre a metre off
uniform float uNear; // height in pixels at which a tree gains its leaves
out vec3 vNor; out vec3 vCol; out vec3 vPos; out vec3 vUV; flat out int vKind;
void main() {
  float c = cos(iYaw), s = sin(iYaw);
  // just inside the change from the plain crown the cards are small and the core full, so the one grows into the other
  float full = smoothstep(uNear, uNear * 1.7, iScale.y * uEye.w / max(length(iPos - uEye.xyz), 1.0));
  int code = int(floor(aLeaf.z + 0.5));
  vec3 p = aPos, col = aCol;
  if (code == -3) { p += aNor * vec3(aLeaf.x, aLeaf.y, aLeaf.x) * (1.0 - full); col *= mix(1.1, 0.66, full); }
  p *= iScale;
  vec3 wp = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c) + iPos;
  // gusts cross the field with the wind; a tree gives more towards its top, and a slender one more than a stout one
  float t = uWind.w, along = dot(iPos.xz, uWind.xy), up = max(aPos.y, 0.0), slim = clamp(iScale.y / iScale.x * 0.4, 0.4, 1.4);
  float gust = 0.55 + 0.45 * sin(along * 0.045 - t * 0.9 + sin(iPos.x * 0.02 + iPos.z * 0.031) * 2.0);
  float sway = up * up * iScale.y * 0.034 * slim * uWind.z;
  wp.xz += uWind.xy * sway * (gust * 1.3 + 0.35 * sin(t * 1.7 + iPos.x + iPos.z)) + vec2(-uWind.y, uWind.x) * sway * 0.5 * sin(t * 1.25 + iPos.x * 0.7);
  vKind = code < 0 ? code : 0; vUV = vec3(aPos.y * 2.0, 0.0, aLeaf.w);
  if (code >= 0) {
    int k = code & 3;
    vUV = vec3(k == 1 || k == 2 ? 1.0 : 0.0, k >= 2 ? 0.0 : 1.0, float(code >> 2));
    // across and up the view (the sun's, for shadows); each spray flutters on its own
    vec3 right = normalize(vec3(uVP[0][0], uVP[1][0], uVP[2][0])), over = normalize(vec3(uVP[0][1], uVP[1][1], uVP[2][1]));
    float fl = sin(t * (3.1 + aLeaf.w * 2.0) + aLeaf.w * 40.0 + along * 0.3) * uWind.z * gust;
    vec2 o = aLeaf.xy * iScale.x * mix(0.5, 1.0, full); o = vec2(o.x - o.y * fl * 0.17, o.y + o.x * fl * 0.17);
    wp += right * o.x + over * o.y;
  }
  vNor = normalize(vec3(aNor.x * c + aNor.z * s, aNor.y, -aNor.x * s + aNor.z * c));
  vCol = col * iTint; vPos = wp;
  gl_Position = uVP * vec4(wp, 1.0);
}`;
const LEAF_CUT = /* glsl */`
uniform highp sampler2DArray uLeaf; uniform float uCover; // uCover: 1 when the edges are softened by multisampling
float cut(float a) {
  if (uCover < 0.5) { if (a < 0.5) discard; return 1.0; }
  a = clamp((a - 0.5) / max(fwidth(a), 0.0001) + 0.5, 0.0, 1.0); if (a < 0.02) discard; return a;
}`;
export const LEAF_FS = /* glsl */`#version 300 es
precision highp float;
in vec3 vNor; in vec3 vCol; in vec3 vPos; in vec3 vUV; flat in int vKind; out vec4 o;
${LIGHT}
${LEAF_CUT}
void main() {
  vec3 base = vCol, n = normalize(vNor); float a = 1.0, thin = 0.0;
  if (vKind == 0) {
    vec4 t = texture(uLeaf, vUV); a = cut(t.a);
    base *= (0.2 + t.r * 1.95) * vec3(1.0 + (t.g - 0.5) * 0.5, 1.0, 1.0 - (t.g - 0.5) * 0.6); thin = 0.55;
  } else if (vKind == -1) {
    // bark: furrows up the stem, darker near the ground
    base *= 1.0 + 0.35 * texture(uLeaf, vec3(vec2(vPos.x + vPos.z, vPos.y * 0.12) * 0.9, 2.0)).a;
    base *= mix(0.75, 1.0, clamp(vUV.x * 3.0, 0.0, 1.0));
  } else {
    // a crown without cards: leaves and gaps painted on, fading out with distance as the texture's small copies do
    vec4 t = texture(uLeaf, vec3(vec2(vPos.x + vPos.z * 0.6, vPos.y + vPos.z * 0.35) * 0.55, vUV.z));
    base *= mix(0.72, 0.92 + t.r * 0.62, t.a); thin = 0.4;
  }
  vec3 c = light(base, n, vPos, 1.0);
  // sunlight through the leaves, seen from the shaded side
  float back = pow(max(dot(normalize(vPos - uCam), uSun), 0.0), 3.0);
  c += base * (vec3(1.1, 1.08, 0.55) * uSunCol * (back * 0.65 + 0.05) * mix(0.35, 1.0, gSh) + uSkyCol * 0.42) * thin * (1.0 - fogAmount(vPos));
  o = vec4(c, a);
}`;
export const LEAF_DEPTH_FS = /* glsl */`#version 300 es
precision highp float;
in vec3 vUV; flat in int vKind;
uniform highp sampler2DArray uLeaf;
void main() { if (vKind == 0 && texture(uLeaf, vUV).a < 0.5) discard; }`;

// Standing crops (crops.ts). aTex = along the plot, across it (or 0–1 up a card), height above the ground, what it is:
// 0 the top of the block, 1 its side, 2 stalks cut out of a sheet; +10 for green crops. uNearR: how far tufts reach.
export const CROP_VS = /* glsl */`#version 300 es
precision highp float;
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in vec4 aTex; layout(location=3) in vec3 aCol;
layout(location=4) in vec4 iPos; layout(location=5) in vec4 iShape; layout(location=6) in vec3 iTint;
uniform mat4 uVP; uniform vec4 uWind; uniform vec3 uEye; uniform float uNearR;
out vec3 vNor; out vec3 vCol; out vec3 vPos; out vec4 vTex; flat out int vKind; out float vGust; out float vTuft;
void main() {
  bool tuft = iShape.x > 0.0;
  float c = cos(iPos.w), s = sin(iPos.w), h = tuft ? iShape.x : 1.0;
  vec3 p = aPos; if (tuft) p.y *= h;
  vec2 q = tuft ? vec2(p.x * c + p.z * s, -p.x * s + p.z * c) : p.xz;
  vec3 wp = vec3(q.x, p.y, q.y) + iPos.xyz;
  vec2 mid = tuft ? iPos.xz : wp.xz;
  float near = uNearR > 0.0 ? 1.0 - smoothstep(uNearR * 0.6, uNearR * 0.95, distance(mid, uEye.xz)) : 0.0;
  float up = tuft ? aPos.y * h : aTex.z;
  if (tuft) { wp.y += dot(q, iShape.yz); wp.y -= up * (1.0 - near) * 0.35; } // the tufts grow out of the block as it sinks
  else if (mod(aTex.w, 10.0) < 1.5) wp.y -= up * near * (aTex.w > 9.5 ? 0.35 : 0.5);
  // gusts cross the field: the crop bows and its colour changes with them
  float along = dot(wp.xz, uWind.xy), side = dot(wp.xz, vec2(-uWind.y, uWind.x));
  float g = sin(along * 0.16 - uWind.w * 1.5 + sin(side * 0.06 + uWind.w * 0.2) * 1.8) * (0.6 + 0.4 * sin(along * 0.031 - uWind.w * 0.4 + side * 0.02));
  wp.xz += uWind.xy * up * up * 0.11 * uWind.z * (0.6 + 0.7 * g + (tuft ? 0.25 * sin(uWind.w * 4.0 + aPos.x * 5.0 + iPos.x) : 0.0));
  vGust = g * min(uWind.z, 1.0); vTuft = tuft ? 1.0 : 0.0;
  vKind = int(aTex.w + (tuft ? iShape.w * 10.0 : 0.0) + 0.5); vTex = aTex; vNor = aNor; vCol = aCol * iTint; vPos = wp;
  gl_Position = uVP * vec4(wp, 1.0);
}`;
export const CROP_FS = /* glsl */`#version 300 es
precision highp float;
in vec3 vNor; in vec3 vCol; in vec3 vPos; in vec4 vTex; flat in int vKind; in float vGust; in float vTuft; out vec4 o;
${LIGHT}
uniform highp sampler2DArray uLeaf; uniform float uCover;
float cut(float a) {
  if (uCover < 0.5) { if (a < 0.5) discard; return 1.0; }
  a = clamp((a - 0.5) / max(fwidth(a), 0.0001) + 0.5, 0.0, 1.0); if (a < 0.02) discard; return a;
}
void main() {
  bool green = vKind >= 10; int part = vKind % 10;
  vec3 base = vCol, n = normalize(vNor), v = normalize(uCam - vPos); float a = 1.0;
  // thick and thin, ripe and still green: broad patches across the plot
  float broad = mix(texture(uLeaf, vec3(vPos.xz * 0.0113, 2.0)).g, texture(uLeaf, vec3(mat2(0.8, 0.6, -0.6, 0.8) * vPos.xz * 0.0247, 2.0)).g, 0.45), mid = texture(uLeaf, vec3(vPos.zx * 0.071, 2.0)).g;
  float patchy = clamp((broad - 0.5) * 1.5 + (mid - 0.5) * 0.3, -0.6, 0.6);
  base *= green ? mix(vec3(0.82, 0.88, 0.8), vec3(1.2, 1.12, 1.0), patchy + 0.5) : mix(vec3(0.88, 0.91, 0.84), vec3(1.12, 1.07, 1.05), patchy + 0.5);
  if (part == 0) {
    float ears = texture(uLeaf, vec3(vPos.xz * 0.42, 2.0)).r * 1.275, d = length(uCam - vPos);
    // watered in beds, with a low ridge between each and the next, where the crop is thin
    vec2 bed = vec2(vTex.x / 9.0, vTex.y / 5.0) + (mid - 0.5) * 0.12, e = abs(fract(bed) - 0.5), w = fwidth(bed) * 0.7;
    vec2 ridge = smoothstep(vec2(0.462, 0.435) - w, vec2(0.482, 0.468) + w, e) * clamp(vec2(0.03, 0.05) / max(w, vec2(0.001)), 0.0, 1.0);
    float r = max(ridge.x, ridge.y);
    base = mix(base, green ? vec3(0.4, 0.37, 0.23) : vec3(0.55, 0.45, 0.27), r * 0.42 * smoothstep(-0.35, 0.3, patchy + (mid - 0.5)));
    base *= 1.0 + (mid - 0.5) * 0.12;
    // looked down on, the shade between the stalks shows; along it, only ears
    base *= mix(0.55 + 0.75 * ears, 1.0, smoothstep(60.0, 260.0, d)) * mix(1.04, 0.86, max(v.y, 0.0));
    base *= 1.0 + vGust * (green ? 0.13 : 0.09);
  } else {
    vec4 t = texture(uLeaf, vec3(vTex.x / 1.5, clamp(vTex.y, 0.01, 0.985), green ? 1.0 : 0.0));
    if (part == 2) a = cut(t.a); else if (t.a < 0.5) t.r = 0.35;
    base *= 0.3 + t.r * 1.0;
    base *= mix(green ? 0.7 : 0.62, 1.0, smoothstep(0.0, 0.7, vTex.y)); // darker down among the stalks
    if (!green) base = mix(base * vec3(0.95, 0.95, 0.88), base * 1.05, smoothstep(0.5, 0.85, vTex.y));
    base *= 1.0 + vGust * 0.06;
  }
  vec3 c = light(base, n, vPos, 1.0);
  // the low sun shining through it
  c += base * uSunCol * pow(max(dot(-v, uSun), 0.0), 3.0) * (part == 0 ? 0.3 : 0.55) * gSh * (1.0 - fogAmount(vPos));
  o = vec4(c, a);
}`;

// Standards: a cloth quad hung from the top of a pole, textured from the flag atlas, waving gently.
// iPos = top of the pole; iSize = (width, height); iRect = atlas rect (u0, v0, u1, v1); iHoist = +1 cloth to the
// right of the pole, -1 to the left; iPhase = wave offset.
export const FLAG_VS = /* glsl */`#version 300 es
layout(location=0) in vec2 aUV;
layout(location=4) in vec3 iPos; layout(location=5) in float iYaw; layout(location=6) in vec2 iSize; layout(location=7) in vec4 iRect;
layout(location=8) in float iHoist; layout(location=9) in float iPhase;
uniform mat4 uVP; uniform float uTime;
out vec2 vUV; out vec3 vNor; out vec3 vPos;
void main() {
  float u = aUV.x, v = aUV.y;
  float w = sin(uTime * 3.1 + u * 5.5 + iPhase) * 0.13 * u * iSize.x + sin(uTime * 1.7 + u * 2.3 + iPhase * 1.7) * 0.05 * u * iSize.x;
  vec3 p = vec3(u * iSize.x * iHoist, -v * iSize.y, w);
  float dw = (cos(uTime * 3.1 + u * 5.5 + iPhase) * 5.5 * 0.13 * u + sin(uTime * 3.1 + u * 5.5 + iPhase) * 0.13) ;
  vec3 n = normalize(vec3(-dw * iHoist, 0.0, 1.0));
  float c = cos(iYaw), s = sin(iYaw);
  vPos = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c) + iPos;
  vNor = vec3(n.x * c + n.z * s, n.y, -n.x * s + n.z * c);
  vUV = vec2(mix(iRect.x, iRect.z, iHoist > 0.0 ? u : 1.0 - u), mix(iRect.y, iRect.w, v));
  gl_Position = uVP * vec4(vPos, 1.0);
}`;
export const FLAG_FS = /* glsl */`#version 300 es
precision highp float;
in vec2 vUV; in vec3 vNor; in vec3 vPos; out vec4 o;
uniform sampler2D uFlag;
${LIGHT}
void main() {
  vec4 t = texture(uFlag, vUV);
  if (t.a < 0.5) discard;
  vec3 n = normalize(gl_FrontFacing ? vNor : -vNor);
  o = vec4(light(t.rgb * 0.95, n, vPos, 1.0), 1.0);
}`;

// Animated figures. iAnim = (step phase, pose, t, scale). Animals and guns (uHold 0) use poses 0 stand, 9 horse,
// 10 horse dead, 11 gun; men use the table in poses.ts (uPose), blending from the last pose (iMan.y) by iMan.z.
// t is the time since death (pose 6), since the shot (3, 5), or a running clock.
export const FIG_VS = /* glsl */`#version 300 es
precision highp float;
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aNor; layout(location=2) in float aPart; layout(location=3) in vec3 aPivot;
layout(location=4) in vec3 iPos; layout(location=5) in float iYaw;
layout(location=6) in vec3 iC0; layout(location=7) in vec3 iC1; layout(location=8) in vec3 iC2; layout(location=9) in vec3 iC3;
layout(location=10) in vec4 iAnim;
layout(location=11) in vec4 iMan; // his own number (0 < seed ≤ 1: build, beard, hair, habits), last pose, blend, how far he ducks (0–1); for the fallen the rise of the ground they lie along (radians); a man thrown by a shell (last pose 21, thrown.ts) has his tip in iAnim.x, his roll here, and how far he is doubled up in the blend, less 1
uniform mat4 uVP;
uniform int uHold;
uniform float uLoose; // 1: tribesmen, in clothes of their own
uniform vec4 uPose[${POSES * POSE_ROWS}];
out vec3 vNor; out vec3 vCol; out vec3 vPos;
out vec3 vRest; out vec3 vRestN; flat out int vMat; flat out int vPart; flat out float vOwn; flat out vec3 vVest; // for the cloth, skin and so on: see FIG_FS
const float KNEE_Y = 0.5, HIP_Y = 0.92, SHO_Y = 1.43, ELB_Y = 1.145, UPPER = 0.285, FORE = 0.27;
float own(float k) { return fract(iMan.x * k); }
vec3 rotX(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x, v.y * c - v.z * s, v.y * s + v.z * c); }
vec3 rotY(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x * c - v.z * s, v.y, v.x * s + v.z * c); }
vec3 rotZ(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x * c - v.y * s, v.x * s + v.y * c, v.z); }

// how far each pose, and the last one, is into its repeated movement; and the blend between them
float gBeatA, gBeatB, gMix;
int altOf(int p) { return p == 8 ? 17 : p == 13 ? 18 : p == 14 ? 19 : p == 16 ? 20 : p; }
float beat(int p, float t) {
  if (p == 8 || p == 16) { float c = fract(t * (0.5 + 0.2 * own(23.1))); return smoothstep(0.0, 0.13, c) * (1.0 - smoothstep(0.24, 0.6, c)); }
  if (p == 13 || p == 14) return 0.5 - 0.5 * cos(t * 2.9);
  return 0.0;
}
vec4 row(int p, int r, float k) { vec4 a = uPose[p * ${POSE_ROWS} + r]; int q = altOf(p); return q == p ? a : mix(a, uPose[q * ${POSE_ROWS} + r], k); }
vec4 poseRow(int r) {
  vec4 now = row(int(iAnim.y + 0.5), r, gBeatA);
  return gMix >= 1.0 ? now : mix(row(int(iMan.y + 0.5), r, gBeatB), now, gMix);
}

void animal(int part, int pose, float ph, float t, inout vec3 p, inout vec3 n) {
  // (a horse's hooves, part 9 at the foot of each leg, swing with their legs)
  if (part == 1 || part == 2 || (part == 9 && aPivot.y > 0.5)) {
    float limb = 0.0, knee = 0.0;
    if (pose == 9) {
      // at the walk and trot the legs go in diagonal pairs; at the gallop the forelegs strike one after
      // the other, then the hind legs; each leg folds at the knee (hock) as it comes forward
      bool fore = aPivot.z > 0.0;
      float trotPh = ph + ((aPivot.x < 0.0) == fore ? 0.0 : 3.1416);
      float galPh = ph + (fore ? 0.0 : 2.4) + (aPivot.x < 0.0 ? 0.0 : 0.55);
      float lp = mix(trotPh, galPh, smoothstep(0.55, 0.85, t));
      limb = sin(lp) * (0.22 + 0.5 * t);
      knee = max(0.0, cos(lp)) * (0.3 + 0.7 * t) * (fore ? 1.0 : 0.6);
    }
    // standing, no two horses alike: feet a little before or behind, a hind leg now and then resting
    if (pose != 10) {
      float still = pose == 9 ? 1.0 - smoothstep(0.0, 0.12, t) : 1.0, k = own(aPivot.z > 0.0 ? (aPivot.x > 0.0 ? 31.7 : 57.1) : (aPivot.x > 0.0 ? 83.9 : 23.3));
      limb += (k - 0.5) * 0.2 * still;
      if (aPivot.z < 0.0 && k > 0.8) { limb -= 0.16 * still; knee += 0.42 * still; }
    }
    vec3 kp = vec3(aPivot.x, KNEE_Y, aPivot.z);
    float kw = knee * (1.0 - smoothstep(KNEE_Y - 0.09, KNEE_Y + 0.09, p.y));
    p = rotX(p - kp, kw) + kp; n = rotX(n, kw);
    p = rotX(p - aPivot, limb) + aPivot; n = rotX(n, limb);
  }
  // head and neck: carried higher or lower, nodding with the step, stretched out at the gallop; the tail swings
  if (pose != 11 && (p.y > 0.5 || (part == 4 && aPos.z < -0.8))) {
    float w = smoothstep(0.42, 1.0, p.z) * smoothstep(1.05, 1.25, p.y);
    float a = (own(43.7) - 0.45) * 0.3;
    if (pose == 9) a = mix(a, 0.12, smoothstep(0.0, 0.3, t)) + sin(ph * 2.0) * 0.045 * smoothstep(0.02, 0.2, t) + 0.3 * smoothstep(0.6, 1.0, t);
    vec3 c1 = vec3(0.0, 1.35, 0.5); p = rotX(p - c1, a * w) + c1; n = rotX(n, a * w);
    if (part == 4 && aPos.z < -0.8) {
      float d = smoothstep(1.5, 0.6, p.y); vec3 c2 = vec3(0.0, 1.45, -0.86);
      p = rotX(p - c2, d * (pose == 9 ? 0.75 * smoothstep(0.35, 1.0, t) : 0.0)) + c2;
      p.x += d * 0.09 * (pose == 9 && t > 0.02 ? sin(ph) : own(67.3) - 0.5);
    }
  }
  // the body rises with each stride and rocks fore and aft at the gallop
  if (pose == 9 && t > 0.02) {
    p.y += (abs(sin(ph)) - 0.4) * 0.07 * t;
    vec3 c0 = vec3(0.0, 1.3, 0.0);
    p = rotX(p - c0, sin(ph + 0.8) * 0.07 * smoothstep(0.45, 1.0, t)) + c0;
  }
  if (pose == 11) {
    // a gun: its wheels turn as it is drawn along (ph) and as it runs back
    float back = max(0.0, t) * 0.45;
    if (aPivot.y > 0.0) { float a = ph - back / aPivot.y; p = rotX(p - aPivot, a) + aPivot; n = rotX(n, a); }
    p.z -= back;
  }
  p *= iAnim.w;
  if (pose == 10) { float k = clamp(t * 1.5, 0.0, 1.0) * (1.5708 - iMan.w); p = rotZ(p, k); n = rotZ(n, k); p.y += 0.28 * k; }
}

vec2 freedom(int p) { return p == 6 ? vec2(0.0) : p == 3 || p == 5 ? vec2(0.45, 0.0) : p == 13 || p == 14 ? (uHold == 2 ? vec2(0.0) : vec2(0.8, 0.3)) : p == 8 || p == 16 ? vec2(1.0, 0.3) : vec2(1.0); }
// one leg through a step, its foot on the ground from ph −π/2 to π/2: hip, knee, and how much lower the body passes over it.
// reach: half the step against the length of the leg
vec3 stepOf(float ph, float reach, float run) {
  float a = mod(ph + 1.5708, 6.28318) - 1.5708, A = asin(reach);
  if (a < 1.5708) {
    float h = asin(reach * a / 1.5708), soft = 0.14 * run;
    return vec3(h - soft, soft * 2.0, HIP_Y * (1.0 - cos(h)) * mix(1.0, 0.3, run) + 0.02 * run);
  }
  float s = (a - 1.5708) / 3.14159, up = sin(3.14159 * pow(s, 0.75));
  return vec3(A * cos(3.14159 * s) - up * mix(0.12, 0.4, run) - 0.14 * run, up * mix(0.75, 1.65, run) + 0.28 * run, 0.0);
}

// shoulders turned and body leaning; w is how much of the turn a point takes
vec3 trunk(vec3 v, float twist, float lean, float w) { v = rotY(v, twist * w); v.y -= HIP_Y; v = rotX(v, lean); v.y += HIP_Y; return v; }

void man(int part, int pose, float ph, float t, inout vec3 p, inout vec3 n) {
  gMix = smoothstep(0.0, 1.0, iMan.z);
  gBeatA = beat(pose, t); gBeatB = beat(int(iMan.y + 0.5), t);
  float seed = iMan.x;
  vec4 up = poseRow(2), re = poseRow(5), le = poseRow(6), legs = poseRow(7), misc = poseRow(8);
  float drop = up.w, twist = re.w, lean = le.w, swing = misc.z;
  float side = 1.0; // the fallen: on the back (1) or the face (−1)
  float buckle = 0.0, fall = 0.0; int wayDown = 0; bool thrown = pose == 6 && iMan.y > 20.5; float flop = thrown ? iMan.z - 1.0 : 0.0;
  if (pose == 6) {
    // on his back, his face or his side; a man running falls the way he was going
    float w = own(29.7), last = iMan.y;
    wayDown = last == 2.0 || last == 12.0 ? (w < 0.75 ? 1 : 2) : w < 0.42 ? 0 : w < 0.72 ? 1 : 2;
    side = wayDown == 1 ? -1.0 : 1.0;
    // the knees go first, then the body topples: some drop like a stone, some sink down
    float q = t * mix(0.72, 1.25, own(91.7)), sag = own(13.3);
    fall = smoothstep(0.22, 0.95, q); fall *= fall;
    buckle = smoothstep(0.0, 0.3, q) * (1.0 - smoothstep(0.45, 0.95, q)) * mix(0.45, 1.15, sag);
    if (thrown) { wayDown = 0; side = 1.0; buckle = 0.0; fall = 1.0; }
    drop += buckle * 0.3;
    swing = 0.0;
  }
  bool idle = pose == 0 || pose == 15;
  if (idle) lean += sin(t * 1.3) * 0.006; // breathing

  // no two men alike: x how freely he holds his body and weapon his own way, y his head (none with the cheek on the stock)
  vec2 free = mix(freedom(int(iMan.y + 0.5)), freedom(pose), gMix);
  float duck = pose == 6 ? 0.0 : iMan.w, stand = 1.0 - smoothstep(0.1, 0.3, up.w);

  // hip and knee, left (true left, +x) and right. A foot on the ground stays where it is while he passes over it: the
  // step is as long as the ground he covers (t, metres, while he is on the move)
  float go = clamp(swing * 2.4, 0.0, 1.0), stride = t > 0.3 && t < 2.0 ? t : 0.75, run = smoothstep(0.85, 1.2, stride), sink = 0.0;
  float hipL = legs.x, hipR = legs.z, kneeL = legs.y, kneeR = legs.w;
  if (go > 0.0) {
    float reach = clamp(stride / (2.0 * HIP_Y * iAnim.w), 0.0, 0.72);
    vec3 l = stepOf(ph, reach, run), r = stepOf(ph + 3.14159, reach, run);
    hipL += l.x * go; kneeL += l.y * go; hipR += r.x * go; kneeR += r.y * go; sink = (l.z + r.z) * go;
  }
  // one foot a little before the other, and a knee eased
  float ease = (own(53.9) - 0.5) * 0.16 * free.x * stand * (1.0 - go);
  hipL += ease; hipR -= ease * 0.8; if (ease > 0.0) kneeL += ease * 0.6; else kneeR -= ease * 0.6;
  // ducking under fire: the knees give and the shoulders come up
  hipL -= 0.42 * duck * stand; hipR -= 0.42 * duck * stand; kneeL += 0.84 * duck * stand; kneeR += 0.84 * duck * stand; drop += 0.08 * duck * stand;
  if (buckle > 0.0) { hipL -= buckle * 0.85; kneeL += buckle * 1.6; hipR -= buckle * 0.7; kneeR += buckle * 1.7; }
  float splay = 0.0;
  if (pose == 6) {
    // how the legs come to rest: a knee drawn up, or both when he lies on his side
    float a = own(47.9), c = own(71.3);
    if (wayDown == 2) { hipL -= fall * (0.3 + 0.8 * a); kneeL += fall * (0.4 + 1.1 * a); hipR -= fall * (0.1 + 0.6 * c); kneeR += fall * (0.3 + 0.9 * c); }
    else if (wayDown == 0) { if (a > 0.45) { float q = fall * (a - 0.3); hipL -= q; kneeL += q * 2.1; } if (c > 0.6) { float q = fall * (c - 0.4); hipR -= q; kneeR += q * 2.0; } splay = 0.3 * fall * own(37.1); }
    else { kneeL *= 1.0 - fall; kneeR *= 1.0 - fall; splay = 0.35 * fall * own(37.1); }
    if (thrown) { hipL -= flop * (0.5 + a); kneeL += flop * (0.6 + 1.2 * a); hipR -= flop * (0.5 + c); kneeR += flop * (0.6 + 1.2 * c); lean += 0.7 * flop; }
  }

  bool leg = part == 1 || part == 2 || part == 11 || (part >= 20 && part <= 22);
  bool shield = part == 23 || part == 24;
  bool arm = part == 6 || shield || (part == 3 && aPivot.y > 0.5);
  bool held = part >= 30;
  if (leg) {
    bool left = aPivot.x > 0.0;
    float hip = left ? hipL : hipR, knee = left ? kneeL : kneeR;
    // the bend is shared over a hand's breadth about the joint, so a rounded leg does not pinch
    vec3 kp = vec3(aPivot.x, KNEE_Y, aPivot.z);
    float kw = knee * (1.0 - smoothstep(KNEE_Y - 0.09, KNEE_Y + 0.09, p.y));
    p = rotX(p - kp, kw) + kp; n = rotX(n, kw);
    bool astride = pose == 7 || pose == 9 || pose == 16;
    float sp = astride ? (left ? 0.72 : -0.72) : 0.0; // thighs spread over the saddle, shins hanging down the flanks
    if (astride) { float sw = -sp * (1.0 - smoothstep(KNEE_Y - 0.09, KNEE_Y + 0.09, aPos.y)); p = rotZ(p - kp, sw) + kp; n = rotZ(n, sw); }
    sp += left ? splay : -splay;
    p = rotZ(rotX(p - aPivot, hip), sp); n = rotZ(rotX(n, hip), sp);
    if (!astride) { float toe = (left ? -1.0 : 1.0) * (0.06 + 0.22 * own(left ? 19.7 : 43.1) * free.x) * (1.0 - 0.8 * go); p = rotY(p, toe); n = rotY(n, toe); } // toes turned out
    p += aPivot;
  } else if (arm || held) {
    vec4 at = poseRow(0), dir = poseRow(1);
    vec3 O = at.xyz;
    // the kick of the shot: back into the shoulder, muzzle up
    if ((pose == 3 || pose == 5) && uHold == 1) { float k = exp(-t * 9.0) * step(0.0, t); O.z -= 0.06 * k; dir.y += 0.1 * k; }
    if (pose == 6) O.z *= side;
    // each has his own way of carrying it: a little higher, lower, steeper
    O += (vec3(own(33.1), own(77.7), own(21.9)) - 0.5) * vec3(0.03, 0.04, 0.03) * free.y;
    dir.xyz += (vec3(own(63.7), own(27.3), own(87.1)) - 0.5) * 0.15 * free.y;
    vec3 f = normalize(dir.xyz), r = normalize(cross(up.xyz, f)), u = cross(f, r);
    vec4 fr = poseRow(3), fl = poseRow(4);
    float sw = sin(ph) * misc.w;
    if (pose == 6) {
      // flung out, thrown up or fallen across the body
      fl.xyz += (vec3(own(33.1), own(77.7), own(21.9)) - vec3(0.7, 0.8, 0.3)) * vec3(0.5, 0.9, 0.3) * fall;
      fr.xyz += (vec3(own(63.7), own(27.3), own(87.1)) - vec3(0.6, 0.2, 0.3)) * vec3(0.3, 0.7, 0.3) * fall;
      if (thrown) { fl.xyz += vec3(0.1, 0.25, 0.4) * flop; fr.xyz += vec3(-0.15, 0.6, 0.35) * flop; }
      if (wayDown == 2) { fr.xyz = mix(fr.xyz, vec3(-0.05, 1.4, 0.45), fall); fl.z += 0.25 * fall; }
      fr.z *= side; fl.z *= side;
    }
    vec3 HR = mix(O + f * at.w, fr.xyz + vec3(0.0, abs(sw) * 0.25, -sw), fr.w);
    if (held) {
      vec3 q = p;
      // the ramrod: drawn up by the right hand while he loads, else in its place under the barrel
      if (part == 35) q.z += max(0.0, dot(HR - O, f) - 0.9) * fr.w;
      p = O + r * q.x + u * q.y + f * q.z; n = r * n.x + u * n.y + f * n.z;
    } else {
      float s = shield || aPivot.x > 0.0 ? 1.0 : -1.0;
      vec3 HL = mix(O + f * dir.w - u * 0.015, fl.xyz + vec3(0.0, abs(sw) * 0.25, sw), fl.w);
      vec3 S0 = vec3(0.25 * s, SHO_Y, 0.0), S = trunk(S0, twist, lean, 1.0), H = s > 0.0 ? HL : HR;
      vec3 d = H - S; float L = clamp(length(d), 0.12, UPPER + FORE - 0.002);
      vec3 a = normalize(d), pole = normalize(s > 0.0 ? le.xyz : re.xyz);
      vec3 e = pole - a * dot(pole, a); e = length(e) < 0.02 ? normalize(cross(a, vec3(1.0, 0.0, 0.0))) : normalize(e);
      float along = (UPPER * UPPER - FORE * FORE + L * L) / (2.0 * L), off = sqrt(max(0.0, UPPER * UPPER - along * along));
      vec3 E = S + a * along + e * off, W = S + a * L;
      vec3 hx = cross(a, e), uy = normalize(S - E), fy = normalize(E - W), uz = cross(hx, uy), fz = cross(hx, fy);
      vec3 ru = p - S0, rf = p - vec3(S0.x, ELB_Y, 0.0);
      float k = shield ? 1.0 : 1.0 - smoothstep(ELB_Y - 0.06, ELB_Y + 0.06, p.y);
      vec3 pu = S + hx * ru.x + uy * ru.y + uz * ru.z, pf = E + hx * rf.x + fy * rf.y + fz * rf.z;
      vec3 nu = hx * n.x + uy * n.y + uz * n.z, nf = hx * n.x + fy * n.y + fz * n.z;
      // the top of the sleeve belongs to the shoulder of the coat, the rest to the arm
      float cap = shield ? 0.0 : smoothstep(1.47, 1.502, p.y);
      vec3 rest = p, rn = n;
      p = mix(pu, pf, k); n = normalize(mix(nu, nf, k));
      if (cap > 0.0) { p = mix(p, trunk(rest, twist, lean, 1.0), cap); n = normalize(mix(n, rotX(rotY(rn, twist), lean), cap)); }
      if (shield) {
        // strapped to the forearm, but turned as he turns it: outwards at his side, or to the enemy
        vec3 N = normalize(mix(vec3(0.93, 0.08, 0.36), vec3(0.14, 0.12, 0.98), dir.w)), U = normalize(vec3(0.0, 1.0, 0.0) - N * N.y), Z = cross(N, U);
        vec3 q = vec3(aPos.x - 0.335, aPos.y - 1.0, aPos.z);
        p = mix(E, W, 0.6) + N * (q.x + 0.075) + U * q.y + Z * q.z; n = N * aNor.x + U * aNor.y + Z * aNor.z;
      }
    }
  } else {
    // skirts, kilts and what hangs at the hip follow the thighs, each side its own, cloth chiefly the way it is pushed
    float hang = smoothstep(0.92, 0.74, p.y);
    if (hang > 0.0) {
      float a = mix(hipR, hipL, smoothstep(-0.09, 0.09, p.x)), front = smoothstep(-0.1, 0.1, p.z);
      a *= hang * (a < 0.0 ? mix(0.12, 0.96, front) : mix(0.9, 0.12, front));
      vec3 h = vec3(p.x, 0.9, 0.0);
      p = rotX(p - h, a) + h; n = rotX(n, a);
    }
    bool head = part == 4 || part == 12 || part == 3 || part == 25 || part == 26 || p.y > 1.6;
    if (head) {
      vec3 nk = vec3(0.0, 1.5, 0.0);
      p -= nk;
      float look = idle ? 0.45 * sin(t * 0.21 + seed * 40.0) * smoothstep(0.2, 0.8, sin(t * 0.13 + seed * 90.0)) : 0.0;
      look += (own(51.3) - 0.5) * 0.5 * free.y;
      p = rotY(p, look); n = rotY(n, look);
      float nod = misc.y + (own(39.1) - 0.45) * 0.22 * free.y + 0.35 * duck, roll = misc.x + (own(69.7) - 0.5) * 0.2 * free.y;
      p = rotZ(rotX(p, nod), roll); n = rotZ(rotX(n, nod), roll); p.y -= 0.03 * duck;
      p += trunk(nk, twist, lean, 1.0);
    } else if (p.y > 0.8) {
      float w = smoothstep(0.86, 1.15, p.y);
      p = trunk(p, twist, lean * smoothstep(0.8, 0.95, p.y), w); n = rotX(rotY(n, twist * w), lean);
    }
  }
  if (!leg) {
    // body, arms and weapon together, from the hips: his own bearing, the roll of the step, and ducking
    float w = arm || held ? 1.0 : smoothstep(0.8, 1.0, aPos.y);
    vec3 b = (vec3(own(57.3), own(35.7), own(81.1)) - 0.5) * vec3(0.11, 0.24, 0.07) * free.x + vec3(0.3 * duck, 0.0, 0.0) + vec3(0.0, 0.07, 0.03) * sin(ph) * go;
    b *= w; p.y -= HIP_Y;
    p = rotZ(rotX(rotY(p, b.y), b.x), b.z); n = rotZ(rotX(rotY(n, b.y), b.x), b.z);
    p.y += HIP_Y;
  }
  p.y -= drop + sink; // (a man on the move rises and falls with his step)
  p.x *= mix(0.94, 1.08, own(61.3)); // slight or broad
  p *= iAnim.w;
  if (thrown) {
    // about the middle of him, which is where iPos is
    p.y -= 0.86 * iAnim.w; p = rotX(rotY(p, iMan.w), iAnim.x); n = rotX(rotY(n, iMan.w), iAnim.x);
  } else if (pose == 6) {
    float a = -side * fall * (1.5708 - iMan.w), yaw = (own(83.3) - 0.5) * 1.6 * fall;
    if (wayDown == 2) { a = -a; p = rotZ(p, a); n = rotZ(n, a); p.y += 0.24 * fall; } // on his left side
    else { p = rotX(p, a); n = rotX(n, a); p.y += 0.15 * fall; }
    p = rotY(p, yaw); n = rotY(n, yaw);
  }
}

void main() {
  int part = int(aPart + 0.5);
  int pose = int(iAnim.y + 0.5);
  vec3 p = aPos, n = aNor;
  bool horse = uHold == 0;
  // his own beard: from close-trimmed to a hand's breadth longer
  if (part == 12 && p.y < 1.57) p.y = 1.57 + (p.y - 1.57) * mix(0.45, 1.5, own(37.7));
  if (horse) animal(part, pose, iAnim.x, iAnim.z, p, n); else man(part, pose, iAnim.x, iAnim.z, p, n);
  float c = cos(iYaw), s = sin(iYaw);
  vec3 wp = vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c) + iPos;
  vNor = normalize(vec3(n.x * c + n.z * s, n.y, -n.x * s + n.z * c));
  vec3 col = iC0;
  if (part == 1 || part == 2) col = iC1;
  else if (part == 11) col = vec3(0.16, 0.12, 0.09);
  else if (part == 3) col = iC3;
  else if (part == 4 || part == 25 || part == 26) col = iC2;
  else if (part == 5) col = vec3(0.34, 0.21, 0.11);
  else if (part == 7) col = horse ? vec3(0.33, 0.2, 0.1) : vec3(0.74, 0.64, 0.45);
  else if (part == 8) col = pose == 11 ? iC1 : vec3(0.45, 0.45, 0.48);
  else if (part == 9) col = vec3(0.16, 0.12, 0.09);
  else if (part == 10) col = vec3(0.82, 0.84, 0.88);
  else if (part == 23) col = vec3(0.13, 0.09, 0.07);
  else if (part == 24) col = vec3(0.72, 0.6, 0.36);
  else if (part == 30) col = vec3(0.34, 0.21, 0.11);
  else if (part == 31) col = vec3(0.4, 0.4, 0.43);
  else if (part == 32) col = vec3(0.8, 0.82, 0.86);
  else if (part == 33) col = aPos.y > 0.0 ? vec3(0.75, 0.1, 0.1) : vec3(0.92, 0.9, 0.85);
  else if (part == 34) col = vec3(0.16, 0.11, 0.08);
  else if (part == 35) col = vec3(0.55, 0.55, 0.58);
  else if (part == 13) col = vec3(0.95, 0.92, 0.84);
  else if (part == 14) col = vec3(0.3, 0.17, 0.09);
  else if (part == 15) col = vec3(0.07, 0.065, 0.06);
  else if (part == 16) col = vec3(0.8, 0.75, 0.62);
  else if (part == 17) col = vec3(0.3, 0.31, 0.34);
  else if (part == 18) col = iC0 * 0.55;
  else if (part == 19) col = iC1;
  else if (part == 20) col = iC3;
  else if (part == 21) col = iC1 * 0.62;
  else if (part == 22) col = vec3(0.88, 0.86, 0.78);
  else if (part == 12) {
    // black hair with some brown and grey; among Europeans mostly browns and fair
    float h = own(17.3);
    if (iC3.r > iC3.b * 1.7) col = h < 0.68 ? vec3(0.09, 0.07, 0.06) : h < 0.84 ? vec3(0.2, 0.12, 0.07) : vec3(0.42, 0.4, 0.37);
    else col = h < 0.35 ? vec3(0.2, 0.13, 0.08) : h < 0.7 ? vec3(0.32, 0.2, 0.11) : h < 0.9 ? vec3(0.5, 0.36, 0.19) : vec3(0.45, 0.42, 0.39);
  }
  if (!horse && (part == 5 || part == 7 || part == 9 || part == 11 || part == 13 || part == 14 || part == 16 || part == 17 || part == 22)) col *= mix(0.74, 1.12, own(45.7)); // belts, bags and boots old and new
  // tribesmen: a waistcoat over the shirt on many, or a sheepskin
  vVest = vec3(-1.0);
  if (!horse && uLoose > 0.5) { float q = own(75.1); if (q < 0.55) vVest = q < 0.13 ? vec3(0.2, 0.15, 0.11) : q < 0.24 ? vec3(0.17, 0.2, 0.28) : q < 0.33 ? vec3(0.36, 0.15, 0.11) : q < 0.43 ? vec3(0.24, 0.25, 0.17) : vec3(0.56, 0.42, 0.25); }
  if (horse ? pose == 10 : pose == 6) col *= 0.82; // the fallen read darker against the ground
  vCol = col; vPos = wp;
  // what it is made of, and where on him it is, as he stands at rest (the long way of a weapon or a horse's body as y)
  vPart = part; vOwn = iMan.x;
  bool lengthwise = pose != 11 && (part >= 30 || (horse && part == 0));
  vRest = lengthwise ? aPos.xzy : aPos; vRestN = lengthwise ? aNor.xzy : aNor;
  if (horse) vMat = pose == 11 ? (part == 8 || part == 31 ? 6 : part == 30 || (part == 0 && iC2.r < 0.5) ? 11 : part == 9 || part == 14 ? 5 : 10) : part == 5 || part == 7 || part == 9 ? 5 : part == 8 ? 6 : part == 4 ? 7 : 9;
  else vMat = part == 19 ? 1 : part == 3 || part == 20 ? 2 : part == 25 ? 3 : part == 26 ? 8 : part == 4 ? 4 : part == 12 ? 7
    : part == 7 || part == 9 || part == 11 || part == 14 || part == 15 || part == 23 || part == 34 ? 5
    : part == 8 || part == 10 || part == 24 || part == 31 || part == 32 || part == 35 ? 6
    : part == 5 || part == 30 ? 11 : part == 13 || part == 16 || part == 22 || part == 33 ? 12 : 0;
  gl_Position = uVP * vec4(wp, 1.0);
}`;

// Cloth, skin, leather, steel and so on. vMat: 0 cloth, 1 kilt, 2 skin, 3 turban, 4 helmet, 5 leather, 6 metal, 7 hair,
// 8 fleece and felt, 9 horse, 10 plain, 11 wood, 12 belts and canvas. The patterns lie on the figure as he stands at
// rest, so they move with him. uCloth (cloth.ts): rg slope of the creases, b fibre, a blotches. All of it fades out
// before the change to the middle mesh, so far-off men cost nothing more.
export const FIG_FS = /* glsl */`#version 300 es
precision highp float;
in vec3 vNor; in vec3 vCol; in vec3 vPos; out vec4 o;
in vec3 vRest; in vec3 vRestN; flat in int vMat; flat in int vPart; flat in float vOwn; flat in vec3 vVest;
uniform sampler2D uCloth; uniform float uDetail; uniform float uGhost; // 1: only reported by a scout, a grey shape
${LIGHT}
vec2 wz; vec3 rx, ry;
// a texture laid on from the front and from the side, s across and up; the slope comes back in the figure's own axes
vec4 lay(vec2 s, vec2 off, out vec3 slope) {
  vec4 a = textureGrad(uCloth, vRest.xy * s + off, rx.xy * s, ry.xy * s), b = textureGrad(uCloth, vRest.zy * s + off + 0.37, rx.zy * s, ry.zy * s);
  vec2 ga = (a.rg - 0.5) * wz.x, gb = (b.rg - 0.5) * wz.y;
  slope = vec3(ga.x, ga.y + gb.y, gb.x);
  return a * wz.x + b * wz.y;
}
// the same turned a quarter, so creases hang downwards
vec4 hang(vec2 s, vec2 off, out vec3 slope) {
  vec4 a = textureGrad(uCloth, vRest.yx * s + off, rx.yx * s, ry.yx * s), b = textureGrad(uCloth, vRest.yz * s + off + 0.37, rx.yz * s, ry.yz * s);
  vec2 ga = (a.rg - 0.5) * wz.x, gb = (b.rg - 0.5) * wz.y;
  slope = vec3(ga.y, ga.x + gb.x, gb.y);
  return a * wz.x + b * wz.y;
}
float line(float x, float c, float w) { return 1.0 - smoothstep(w * 0.6, w, abs(x - c)); }
void main() {
  if (uGhost > 0.5) { vec3 g = normalize(vNor); o = vec4(vec3(0.44, 0.43, 0.42) * (0.55 + 0.6 * abs(dot(g, normalize(vec3(0.4, 0.8, 0.45))))), 0.8); return; }
  vec3 n = normalize(vNor), col = vCol, v = normalize(uCam - vPos);
  rx = dFdx(vRest); ry = dFdy(vRest);
  vec3 px = dFdx(vPos), py = dFdy(vPos);
  float mpp = max(length(px), length(py)); // metres to a pixel
  float k = uDetail * (1.0 - smoothstep(0.016, 0.034, min(length(px), length(py)))) * (1.0 - smoothstep(0.06, 0.12, mpp));
  float gloss = 0.0, tight = 20.0, metal = 0.0, y = vRest.y;
  if (vVest.r >= 0.0 && vPart == 0 && y > 0.9 && y < 1.5 && (vRest.z < 0.0 || abs(vRest.x) > 0.018 + 0.06 * smoothstep(1.25, 1.5, y))) col = vVest; // open down the front
  if (k > 0.0) {
    vec3 rn = normalize(vRestN); wz = rn.xz * rn.xz + 0.0001; wz = wz.yx / (wz.x + wz.y);
    vec2 off = vec2(fract(vOwn * 13.7), fract(vOwn * 31.3));
    vec3 g = vec3(0.0), g2 = vec3(0.0);
    vec4 c; float m = 1.0, ang = atan(vRest.x, vRest.z);
    if (vMat == 0) {
      // creases gather at the elbow and knee and above the belt; the skirts of the coat hang in folds
      bool arm = vPart == 6, leg = vPart == 1 || vPart == 2 || vPart == 21;
      float skirt = vPart == 0 ? 1.0 - smoothstep(0.86, 0.95, y) : 0.0;
      float cr = arm ? 0.35 + 0.9 * line(y, 1.13, 0.2) + 0.5 * line(y, 0.95, 0.08) : leg ? 0.3 + 0.9 * line(y, 0.5, 0.2) + 0.5 * line(y, 0.82, 0.12) : 0.25 + 0.8 * line(y, 1.03, 0.13) + 0.4 * line(y, 1.36, 0.1);
      if (vPart == 21) cr = 0.1;
      c = lay(vec2(0.9, 1.5), off, g); g *= cr * (1.0 - skirt) * 0.5;
      if (skirt > 0.0) { vec4 h = hang(vec2(0.45, 1.5), off, g2); g += g2 * skirt * 0.4; c = mix(c, h, skirt); }
      m = 1.0 + (c.b - 0.5) * 0.09 + (c.a - 0.5) * 0.42;
      if (vPart == 21) { float w = fract(y * 17.0 + ang * 0.16); m *= 1.0 - 0.4 * (1.0 - smoothstep(0.0, 0.22, w)); } // the turns of the puttee
      // shade: under the arms, beneath the skirts, under the chin; the shoulders bleached by the sun
      if (vPart == 0) m *= 1.0 - 0.3 * smoothstep(0.14, 0.22, abs(vRest.x)) * line(y, 1.28, 0.24) - 0.3 * smoothstep(1.47, 1.53, y);
      if (arm) m *= 1.0 - 0.28 * smoothstep(0.1, 0.9, -rn.x * sign(vRest.x)) * smoothstep(0.95, 1.2, y);
      if (leg) m *= 1.0 - 0.45 * smoothstep(0.62, 0.84, y);
      if (arm || vPart == 0) m *= 1.0 + 0.1 * smoothstep(1.32, 1.46, y) * max(rn.y, 0.0);
      // worn: bleached where the sun falls, dark with sweat under the arms and down the back, dirt ground in at knee and cuff
      float w1 = fract(vOwn * 47.3), w2 = fract(vOwn * 91.1), spot = c.a - 0.5;
      float lum = dot(col, vec3(0.3, 0.59, 0.11));
      float sun = smoothstep(0.1, 0.8, rn.y + 0.35 * smoothstep(1.2, 1.45, y) + spot * 0.8) * (0.2 + 0.5 * w1);
      col = mix(col, mix(vec3(lum), col, 0.6) * 1.12 + vec3(0.05, 0.04, 0.025), sun);
      float sweat = 0.0;
      if (vPart == 0) sweat = max(smoothstep(0.13, 0.2, abs(vRest.x) + spot * 0.08) * line(y, 1.31, 0.2), step(vRest.z, 0.0) * (1.0 - smoothstep(0.03, 0.1, abs(vRest.x) + spot * 0.1)) * line(y, 1.27, 0.24));
      else if (arm) sweat = smoothstep(0.2, 0.9, -rn.x * sign(vRest.x)) * smoothstep(1.2, 1.36, y);
      m *= 1.0 - 0.3 * sweat * smoothstep(0.25, 0.8, w2);
      float dirt = leg ? line(y, 0.5, 0.16 + 0.1 * spot) * max(rn.z, 0.0) * (0.35 + 0.4 * w2) : arm ? (1.0 - smoothstep(0.93, 1.02, y + spot * 0.1)) * 0.4 : (1.0 - smoothstep(0.7, 0.95, y + spot * 0.2)) * 0.3 * w1;
      col = mix(col, vec3(0.4, 0.32, 0.22), clamp(dirt + 0.16 * smoothstep(0.05, 0.25, spot) * w2, 0.0, 0.7));
    } else if (vMat == 1) {
      // the kilt: dark tartan of blue, black and green with a yellow line, pleated all but the apron in front
      float u = ang * 0.215, s = 1.0 / 0.17;
      vec2 q = abs(fract(vec2(u, y) * s) - 0.5) * 2.0; // the sett runs out and back
      vec3 T[2];
      for (int i = 0; i < 2; i++) {
        float t = i == 0 ? q.x : q.y;
        vec3 z = mix(vec3(0.5, 0.62, 1.05), vec3(0.24, 0.23, 0.27), smoothstep(0.34, 0.38, t));
        z = mix(z, vec3(0.6, 0.98, 0.68), smoothstep(0.58, 0.62, t));
        T[i] = mix(z, vec3(2.5, 2.0, 0.7), line(t, 1.0, 0.045));
      }
      col *= (T[0] + T[1]) * 0.62;
      float apron = smoothstep(0.75, 0.95, abs(ang)), pl = fract(ang * 6.2);
      m = 1.0 - 0.55 * apron * (1.0 - smoothstep(0.0, 0.3, pl)) - 0.25 * smoothstep(0.82, 0.9, y);
      c = lay(vec2(2.0), off, g); g *= 0.012; m *= 1.0 + (c.b - 0.5) * 0.3;
    } else if (vMat == 2) {
      // skin: weathered, redder at cheek, nose, ears and knuckles, shaded under the brim and jaw
      c = lay(vec2(2.4), off, g); g *= 0.01;
      bool face = vPart == 3 && y > 1.5;
      float red = face ? line(y, 1.625, 0.055) * smoothstep(0.015, 0.05, abs(vRest.x)) + smoothstep(0.115, 0.13, vRest.z) : 0.35;
      col *= mix(vec3(1.0), vec3(1.1, 0.86, 0.8), clamp(red, 0.0, 1.0) * 0.6);
      m = 1.0 + (c.a - 0.5) * 0.28 + (c.b - 0.5) * 0.14;
      if (face) m *= 1.0 - 0.32 * smoothstep(1.675, 1.73, y) - 0.3 * (1.0 - smoothstep(1.53, 1.575, y)) - 0.18 * smoothstep(0.06, 0.1, abs(vRest.x));
      if (face && vRest.z > 0.06) m *= 1.0 - 0.45 * line(y, 1.588, 0.005) * (1.0 - smoothstep(0.02, 0.028, abs(vRest.x))) - 0.22 * line(y, 1.668, 0.016) * line(abs(vRest.x), 0.034, 0.026); // the mouth, the sockets of the eyes
      gloss = 0.1; tight = 14.0;
      // light comes through the edge of the shadow warm
      float e = dot(n, uSun); col.r *= 1.0 + 0.16 * smoothstep(0.45, 0.05, abs(e - 0.05));
    } else if (vMat == 3) {
      // a turban: cloth wound round and round, the turns crossing over the brow
      c = lay(vec2(2.2, 3.4), off, g); g *= 0.04;
      float t = y * 21.0 + sqrt(vRest.x * vRest.x + 0.0009) * 9.0 * clamp(vRest.z * 12.0, -0.6, 1.0) + (c.a - 0.5) * 0.5, w = fract(t);
      if (y < 1.72) { c = hang(vec2(0.8, 4.0), off, g); g *= 0.04; w = 0.5; } // the loose end
      m = (0.74 + 0.3 * smoothstep(0.0, 0.35, w) - 0.12 * smoothstep(0.7, 1.0, w)) * (1.0 + (c.b - 0.5) * 0.25);
      g.y += (0.5 - w) * 0.8 * (y < 1.72 ? 0.0 : 1.0);
    } else if (vMat == 4) {
      // the helmet: cloth over cork, six seams running up to the button, dirt about the brim
      c = lay(vec2(1.6), off, g); g *= 0.008;
      float a = abs(fract(ang * 0.95493 + 0.5) - 0.5) * length(vRest.xz);
      m = 1.0 + (c.a - 0.5) * 0.3 + (c.b - 0.5) * 0.12;
      if (y > 1.755) m *= 1.0 - 0.28 * (1.0 - smoothstep(0.002, 0.008, a)); else m *= mix(0.62, 0.97, smoothstep(-0.2, 0.3, rn.y));
    } else if (vMat == 5) {
      c = lay(vec2(2.6), off, g); g *= 0.03; m = 1.0 + (c.a - 0.5) * 0.6 + (c.b - 0.5) * 0.12; gloss = 0.22; tight = 22.0;
    } else if (vMat == 6) {
      c = lay(vec2(3.0, 1.2), off, g); g *= 0.006; m = 1.0 + (c.a - 0.5) * 0.4 + (c.b - 0.5) * 0.12; metal = vPart == 32 || vPart == 10 ? 0.8 : 0.45; gloss = 1.1 * metal; tight = 46.0;
    } else if (vMat == 7) {
      c = hang(vec2(1.6, 9.0), off, g); g *= 0.06; m = 1.0 + (c.b - 0.5) * 1.1; gloss = 0.08;
    } else if (vMat == 8) {
      c = lay(vec2(6.0), off, g); g *= 0.09; m = 1.0 + (c.b - 0.5) * 0.9 + (c.a - 0.5) * 0.4;
    } else if (vMat == 9) {
      // a horse's coat lies along him and shines; his legs are darker below and dusty
      c = lay(vec2(0.9), off, g); g *= 0.02; m = 1.0 + (c.b - 0.5) * 0.06 + (c.a - 0.5) * 0.4; gloss = 0.3; tight = 12.0;
      if (vPart == 1 || vPart == 2) {
        m *= 0.68 + 0.32 * smoothstep(0.35, 0.8, y);
        if (vCol.r > vCol.b * 1.75 && fract(vOwn * 37.3) < 0.75) col = mix(col, vec3(0.07, 0.055, 0.05), 1.0 - smoothstep(0.42, 0.74, y)); // a bay's black points
        float w = fract(vOwn * 71.9 + (vRest.x > 0.0 ? 0.37 : 0.0) + (vRest.z > 0.0 ? 0.21 : 0.0)); // a white sock here and there
        if (w < 0.2) col = mix(col, vec3(0.8, 0.77, 0.7), 1.0 - smoothstep(0.2 + w, 0.24 + w, y));
      } else if (vPart == 3) {
        float b = fract(vOwn * 19.1); // a star or a blaze on some; a dark muzzle
        if (b < 0.35 && rn.z > 0.2 && vRest.z > 1.15) col = mix(col, vec3(0.86, 0.83, 0.77), line(vRest.x, 0.0, 0.016 + 0.05 * b) * (b < 0.15 ? smoothstep(1.82, 1.85, y) : 1.0));
        m *= mix(0.5, 1.0, smoothstep(1.5, 1.62, y + step(vRest.z, 1.2)));
      }
    } else if (vMat == 11) {
      c = hang(vec2(1.0, 11.0), off, g); g *= 0.008; m = 1.0 + (c.b - 0.5) * 0.9 + (c.a - 0.5) * 0.3; gloss = 0.24; tight = 26.0;
    } else {
      c = lay(vec2(2.2), off, g); g *= 0.01; m = 1.0 + (c.b - 0.5) * 0.1 + (c.a - 0.5) * 0.36;
    }
    col *= mix(1.0, m, k);
    // dust of the march: thick on the boots, thinning to the thigh, more on some than on others
    bool low = vMat == 9 ? vPart != 0 : vMat != 6 && vMat != 11;
    if (low && y < 0.95 && (vPart < 23 || vPart > 35)) {
      float d = (1.0 - smoothstep(0.02, 0.35 + 0.5 * vOwn, y)) * (0.3 + 0.5 * fract(vOwn * 5.3)) * smoothstep(0.15, 0.7, c.a + 0.15);
      col = mix(col, vec3(0.62, 0.53, 0.39), d * k); gloss *= 1.0 - d;
    }
    // the creases tilt the surface
    vec3 r1 = cross(py, n), r2 = cross(n, px); float det = dot(px, r1);
    vec3 sg = (r1 * dot(g, rx) + r2 * dot(g, ry)) * sign(det) / max(abs(det), 1e-9);
    float sl = length(sg); sg *= min(1.0, 0.9 / max(sl, 1e-4));
    n = normalize(n - sg * k * 1.0);
  }
  gLift = 0.18;
  vec3 lit = light(col * (1.0 - metal * k * 0.45), n, vPos, 1.0);
  if (gloss > 0.0) {
    vec3 h = normalize(uSun + v);
    float f = 0.5 + 0.5 * pow(1.0 - max(dot(n, v), 0.0), 4.0);
    vec3 tint = mix(vec3(1.0), col, metal);
    lit += k * tint * gloss * (uSunCol * pow(max(dot(n, h), 0.0), tight) * gSh * (tight / 24.0) * step(0.0, dot(n, uSun)) + mix(uGndCol, uSkyCol, smoothstep(-0.3, 0.6, reflect(-v, n).y)) * f * (metal > 0.0 ? 0.7 : 0.25));
  }
  // faint warm rim so figures separate from the ground
  float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0) * max(dot(n, uSun) + 0.3, 0.0);
  o = vec4(lit + uSunCol * rim * 0.12, 1.0);
}`;

/** the soft dark patch under a man, horse or gun, laid on the slope: position, turn, half-width, half-length, slope, depth (over 1: a blood stain) */
export const PATCH_VS = /* glsl */`#version 300 es
layout(location=0) in vec2 aPos; layout(location=4) in vec4 iPos; layout(location=5) in vec4 iSize; layout(location=6) in float iDark;
uniform mat4 uVP; out vec2 vAt; out float vDark;
void main() {
  vec2 q = aPos * iSize.xy; float c = cos(iPos.w), s = sin(iPos.w);
  vec2 w = vec2(q.x * c + q.y * s, -q.x * s + q.y * c);
  vAt = aPos; vDark = iDark;
  gl_Position = uVP * vec4(iPos.x + w.x, iPos.y + 0.03 + dot(w, iSize.zw), iPos.z + w.y, 1.0);
}`;
export const PATCH_FS = /* glsl */`#version 300 es
precision mediump float;
in vec2 vAt; in float vDark; out vec4 o;
void main() {
  if (vDark > 1.0) { // blood, soaking in unevenly
    float a = atan(vAt.y, vAt.x), k = length(vAt) * (1.25 + 0.16 * sin(a * 3.0 + vDark * 40.0) + 0.1 * sin(a * 7.0 + vDark * 90.0));
    o = vec4(mix(vec3(0.15, 0.015, 0.012), vec3(0.25, 0.04, 0.03), k), (1.0 - smoothstep(0.72, 1.0, k)) * 0.85); return;
  }
  float k = max(0.0, 1.0 - dot(vAt, vAt)); o = vec4(0.05, 0.04, 0.045, vDark * k * k * (1.6 - 0.6 * k)); }`;

/** depth-only fragment shader for the shadow pass */
export const DEPTH_FS = /* glsl */`#version 300 es
precision mediump float;
out vec4 o;
void main() { o = vec4(1.0); }`;

export const POINT_VS = /* glsl */`#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in float aSize; layout(location=2) in vec4 aCol;
uniform mat4 uVP; uniform float uScale;
${ATMOS}
out vec4 vCol; flat out float vSeed;
void main() {
  gl_Position = uVP * vec4(aPos, 1.0);
  gl_PointSize = clamp(aSize * uScale / max(gl_Position.w, 0.1), 1.0, 640.0);
  vSeed = fract(floor(aCol.r / 4.0) * 0.6180339);
  bool emissive = aCol.a > 1.5;
  vec3 c = vec3(mod(aCol.r, 4.0), aCol.gb);
  if (!emissive) {
    // smoke and dust are lit by the low sun and sit in the same haze as everything else
    c = c * (uSkyCol * 0.55 + uSunCol * 0.6);
    c = atmos(c, aPos);
  }
  vCol = vec4(c, emissive ? aCol.a - 2.0 : aCol.a);
}`;

export const POINT_FS = /* glsl */`#version 300 es
precision mediump float;
in vec4 vCol; flat in float vSeed; out vec4 o;
float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  // billowing edge: radius modulated by noise seeded per particle
  float edge = 0.78 + 0.22 * vn(d * 4.0 + vSeed * 37.0);
  if (r > edge) discard;
  float a = smoothstep(edge, edge * 0.3, r);
  // lighter tops, shaded undersides
  float shade = 1.08 - 0.28 * gl_PointCoord.y;
  o = vec4(vCol.rgb * shade, vCol.a * a);
}`;

export const LINE_VS = /* glsl */`#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec4 aCol;
uniform mat4 uVP; out vec4 vCol;
void main() { vCol = aCol; gl_Position = uVP * vec4(aPos, 1.0); }`;

export const LINE_FS = /* glsl */`#version 300 es
precision mediump float;
in vec4 vCol; out vec4 o;
void main() { o = vCol; }`;

/** final colour grade: gentle filmic contrast, warm highlights / cool shadows, vignette, canvas grain */
export const POST_VS = SKY_VS;
export const POST_FS = /* glsl */`#version 300 es
precision highp float;
in vec2 vNdc; out vec4 o;
uniform sampler2D uTex; uniform vec2 uRes;
void main() {
  vec2 uv = vNdc * 0.5 + 0.5;
  vec3 c = texture(uTex, uv).rgb;
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.32);
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c += mix(vec3(-0.018, -0.004, 0.028), vec3(0.03, 0.012, -0.022), smoothstep(0.15, 0.8, l));
  c = mix(vec3(l), c, 1.0);
  vec2 q = uv - 0.5;
  c *= 1.0 - dot(q * vec2(1.0, 0.8), q * vec2(1.0, 0.8)) * 0.62;
  // canvas weave + grain, very faint
  vec2 fc = gl_FragCoord.xy;
  float weave = (sin(fc.x * 1.9) * sin(fc.y * 1.9)) * 0.006;
  float g = fract(sin(dot(fc, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  c += weave + g * 0.014;
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

// Running water (2026-12-22, owner's photos of the Panjshir and Kabul rivers): blue-green where it is deep, the bed
// showing through where it is shallow, white broken water in the riffles, over bars and along the stones. All the
// ripples are worked out in the stream's own coordinates (s along it, n across) and carried down it with time.
export const WATER_VS = /* glsl */`#version 300 es
layout(location=0) in vec3 aPos; layout(location=1) in vec3 aFlow; layout(location=2) in vec3 aDat;
uniform mat4 uVP;
out vec3 vPos; out vec3 vFlow; out vec3 vDat;
void main() { vPos = aPos; vFlow = aFlow; vDat = aDat; gl_Position = uVP * vec4(aPos, 1.0); }`;

export const WATER_FS = /* glsl */`#version 300 es
precision highp float;
in vec3 vPos; in vec3 vFlow; in vec3 vDat; out vec4 o; // vFlow: s, n, how broken the water is; vDat: depth, bearing, -
uniform float uTime;
${LIGHT}
float h(vec2 p) { p = mod(p, 1024.0); vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
void main() {
  float depth = vDat.x; if (depth < 0.0) discard;
  float s = vFlow.x, n = vFlow.y, d = length(uCam - vPos);
  float near = 1.0 - smoothstep(120.0, 420.0, d), mid = 1.0 - smoothstep(500.0, 1800.0, d);
  float brk = clamp(vFlow.z, 0.0, 1.0);
  // the current: fastest in the middle and in the riffles, wandering a little
  float t = uTime * (1.3 + 0.7 * brk);
  float wan = (vn(vec2(s * 0.03 - uTime * 0.05, n * 0.08)) - 0.5) * 5.0;
  vec2 p = vec2(s - t, n + wan);
  // ripples: long low swells drawn out along the stream, and small chop across it
  float a0 = vn(p * vec2(0.22, 0.55)), ax = vn((p + vec2(0.8, 0.0)) * vec2(0.22, 0.55)), ay = vn((p + vec2(0.0, 0.8)) * vec2(0.22, 0.55));
  vec2 q = p * vec2(1.0, 1.0) + vec2(t * 0.35, 0.0);
  float b0 = vn(q * 1.3), bx = vn((q + vec2(0.3, 0.0)) * 1.3), by = vn((q + vec2(0.0, 0.3)) * 1.3);
  vec2 g = (vec2(ax, ay) - a0) * (0.35 + 0.5 * brk) * mid + (vec2(bx, by) - b0) * (0.3 + 0.7 * brk) * near;
  float c = cos(vDat.y), sn = sin(vDat.y);
  vec3 nr = normalize(vec3(-(g.x * c - g.y * sn), 1.0, -(g.x * sn + g.y * c)));
  // colour by depth: clear over the stones, jade, then a dark blue-green
  float k = 1.0 - exp(-depth * 1.25);
  vec3 base = mix(vec3(0.46, 0.52, 0.42), mix(vec3(0.32, 0.53, 0.46), vec3(0.13, 0.36, 0.34), smoothstep(0.35, 0.95, k)), smoothstep(0.1, 0.55, k));
  base *= 0.88 + 0.24 * vn(vec2(s * 0.035 - uTime * 0.04, n * 0.11));
  vec3 col = light(base, vec3(0.0, 1.0, 0.0), vPos, 1.0);
  // the sky in it, more the lower one looks across it, and the sun's glitter on the ripples
  vec3 v = normalize(uCam - vPos);
  float fres = 0.03 + 0.62 * pow(1.0 - max(dot(v, nr), 0.0), 4.0);
  vec3 sky = mix(uSkyCol * 1.25, fogColour(reflect(-v, nr)), 0.45);
  col = mix(col, sky, fres);
  col += uSunCol * pow(max(dot(reflect(-v, nr), uSun), 0.0), 90.0) * 0.55 * mid;
  // white water: broken crests drawn out down the stream, thick in the riffles, a thread along the shallows' edge
  vec2 w = p + vec2(vn(p * 0.5 + 31.0), vn(p * 0.5 + 57.0)) * vec2(3.0, 1.6);
  float f1 = vn(w * vec2(0.3, 1.5) + 7.0), f2 = vn(w * vec2(0.9, 3.4) + vec2(-t * 0.25, 3.0)), f3 = vn(p * vec2(0.07, 0.17) + 19.0), f4 = vn(w * vec2(3.0, 6.5) + 11.0);
  // (thin ridges of the noise rather than its lumps: threads, not blobs)
  float thr = (1.0 - abs(2.0 * f1 - 1.0)) * 0.5 + (1.0 - abs(2.0 * f2 - 1.0)) * mix(0.18, 0.32, mid);
  float crest = thr + f3 * 0.42 + (f4 - 0.5) * 0.3 * near;
  float th = mix(1.12, 0.74, brk);
  float foam = smoothstep(th, th + 0.24, crest) * (0.3 + 0.6 * brk);
  foam = max(foam, smoothstep(0.22, 0.02, depth) * smoothstep(0.35, 0.65, f1) * 0.45);
  vec3 white = light(vec3(0.86, 0.9, 0.9), normalize(nr + vec3(0.0, 0.4, 0.0)), vPos, 1.0);
  col = mix(col, white, foam * 0.85);
  // clear at the very edge, so it wets the stones rather than stopping at a line
  float al = mix(0.3, 0.97, k) * smoothstep(0.0, 0.12, depth);
  o = vec4(col, max(al, foam * 0.85 * smoothstep(0.0, 0.05, depth)));
}`;
