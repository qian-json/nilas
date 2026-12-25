// What the eye sees on the flight from the ice to the globe (climbAt in ice/camera.ts): one picture without a cut.
// It starts with the very ice, shore and sky of the first screen (ICE_PARTS). Higher up there are the lake it stood
// on, the forest and more lakes, then clouds, then the earth of draw.ts. What is too small to see turns into what is
// larger, as it does from a window seat.
import { HASH, ICE_PARTS } from '../ice/shader';
import { EARTH_LOOK, SHARED } from './look';

export const CLIMB = `#version 300 es
precision highp float;
uniform vec3 uE, uN, uU;
uniform float uRatio;
uniform vec3 uCam;        // inches; y is the height over the ice
uniform vec4 uLens;       // cos pitch, sin pitch, half height at distance 1, shift
uniform float uPan, uHigh; // the height again, in radii of the earth
uniform float uSnow, uDeep;
uniform float uLake;      // how large the lake under the eye is
uniform float uCut;       // z of the wall that the letters are on; far away once it is out of sight
uniform vec2 uSun;
uniform vec3 cReed;
uniform sampler2D uTex;
out vec4 o;
${HASH}
${SHARED}
${EARTH_LOOK}
${ICE_PARTS}
// The pattern repeats. Two of it, turned and of different sizes, do not.
const mat2 TURN = mat2(0.809, 0.588, -0.588, 0.809);
float two(float a, float b) { return clamp(0.5 + (a + b - 1.0) * 0.72, 0.0, 1.0); }
float soft(vec2 p) { return two(texture(uTex, p).b, texture(uTex, TURN * p * 0.618 + 0.31).b); }
float grain(vec2 p) { return two(texture(uTex, p).a, texture(uTex, TURN * p * 0.618 + 0.31).a); }
float log01(float x, float a, float b) { return smoothstep(log(a), log(b), log(max(x, 1e-6))); }

// Noise whose pieces grow with the height, so that they are always about as large on the screen: from any height
// there is something to see, and it never shows its repeats. size: metres, seen from up to low metres.
float wide(vec2 m, float size, float high, float low) {
  float l = max(0.0, log2(max(high, 1.0) / low)), i = floor(l), f = smoothstep(0.0, 1.0, l - i), a = size * exp2(i);
  return mix(soft(m / a + i * 0.37), soft(m / (a * 2.0) + (i + 1.0) * 0.37), f);
}

// The land around the lake, white and dark with forest, and the lakes in it. m: metres from the start.
vec3 country(vec2 m, float high) {
  float n1 = wide(m, 3000.0, high, 2500.0), n2 = wide(m + 900.0, 1100.0, high, 2500.0), n3 = soft(m / 1300.0 + 0.7);
  float bend = (soft(m / 5200.0 + 0.11) - 0.5) * 760.0 + (n3 - 0.5) * 420.0 + (soft(m / 310.0) - 0.5) * 70.0;
  float own = 520.0 * uLake + bend - length((m - vec2(40.0, -130.0)) * vec2(0.72, 1.0));
  float others = smoothstep(0.0, 0.012, n1 * 0.5 + n2 * 0.5 - 0.6);
  float lake = max(smoothstep(-5.0, 5.0, own), others * smoothstep(-260.0, -520.0, own));
  // Forest nearly everywhere, with clearings, so that a frozen lake is a pale shape in it. From high up the snow between the trees wins.
  float wood = smoothstep(0.33, 0.52, wide(m + 300.0, 1500.0, high, 900.0) * 0.6 + wide(m, 420.0, high, 900.0) * 0.4);
  wood = mix(0.25, 1.0, wood) * mix(0.98, 0.34, log01(high, 1800.0, 40000.0));
  float tree = smoothstep(0.30, 0.66, grain(m / 95.0));
  vec3 snow = mix(cFrost, cPage, 0.45);
  vec3 ground = mix(snow, mix(mix(cWater, cIce, 0.42), mix(cInk, cWater, 0.62), tree), wood);
  float drift = smoothstep(0.42, 0.64, soft(m / 190.0 + 0.5) * 0.62 + soft(m / 41.0) * 0.28 + grain(m / 22.0) * 0.1);
  drift = mix(drift, 0.35, log01(high, 700.0, 4000.0));
  vec3 ice = mix(mix(cWater, cIce, 0.66), snow, 0.12 + drift * 0.72);
  ice = mix(ice, mix(cInk, cWater, 0.8), log01(high, 5000.0, 30000.0) * 0.85);
  return mix(ground, ice, lake);
}

void main() {
  vec2 s = vec2(gl_FragCoord.x / uRatio, uRes.y - gl_FragCoord.y / uRatio);
  vec2 q = vec2(s.x - uAt.x, uAt.y - s.y) / uR;
  vec2 v = vec2(s.x * 2.0 - uRes.x, uRes.y - s.y * 2.0) / uRes.y;
  vec3 l = vec3(v.x * uLens.z - uPan, v.y * uLens.z + uLens.w, -1.0);
  vec3 rd = normalize(vec3(l.x, l.y * uLens.x + l.z * uLens.y, -l.y * uLens.y + l.z * uLens.x));
  float high = uCam.y / 39.37; // metres

  // The look and the ball of the earth. Written so that it holds from an inch over the ice to the moon.
  float b = rd.y * (1.0 + uHigh), k = uHigh * (2.0 + uHigh), disc = b * b - k;
  float over = rd.y < 0.0 ? -disc / (1.0 + sqrt(max(0.0, 1.0 - disc))) : uHigh; // how far over the ground it passes
  float edge = rd.y < 0.0 ? clamp(-over / max(fwidth(over), 1e-12) + 0.5, 0.0, 1.0) : 0.0;

  float out_ = log01(high, 9000.0, 160000.0);
  vec3 air = sky(rd);
  vec3 c = mix(air, space(s, q, max(0.0, over)), out_);

  if (edge > 0.0) {
    float t = k / (-b + sqrt(max(0.0, disc)));
    float away = t * 6.371e6;
    vec3 e = vec3(0.0);
    float globe = log01(high, 350000.0, 2600000.0);
    if (globe < 1.0) {
      vec3 p = vec3(uCam.x + rd.x * away * 39.37, 0.0, uCam.z + rd.z * away * 39.37);
      vec2 m = rd.xz * away;
      float near = (1.0 - log01(high, 3.0, 26.0)) * (1.0 - smoothstep(9.0, 40.0, away));
      if (near < 1.0) e = country(m, high);
      if (near > 0.0) e = mix(e, iceTop(p, rd, 10.0, 0.0), near);
      // The air between.
      float scale = pow(max(1.0, high / 1.5), 1.25);
      float haze = smoothstep(120.0, 1500.0, -p.z / scale) * mix(0.8, 0.5, log01(high, 3.0, 300.0));
      e = mix(e, sky(vec3(rd.x, 0.02, rd.z)), haze * (1.0 - log01(high, 20000.0, 200000.0)));
    }
    if (globe > 0.0) {
      vec3 n = vec3(rd.x * t, 1.0 + uHigh + rd.y * t, rd.z * t);
      vec3 w = normalize(n.x * uE + n.y * uU - n.z * uN);
      float land;
      float zoomed = 2.0 * PI * sqrt(max(0.02, 1.0 - w.z * w.z)) / float(textureSize(uLand, 0).x) * uRes.y * 0.5 / uLens.z / t * uRatio;
      e = mix(e, earth(w, zoomed, land), globe);
    }
    e = rim(e * mix(1.0, light(q), out_), q * out_);
    c = mix(c, e, edge);
  }

  // The wall of water that the letters are on, right and left of them.
  float wall = (uCut - uCam.z) / rd.z;
  if (rd.z < 0.0 && wall > 0.0 && uCam.y + rd.y * wall < 0.0) c = water(uCam.x + rd.x * wall, uCam.y + rd.y * wall);

  // The far shore, until the eye is over it.
  float low = 1.0 - log01(high, 5.0, 26.0);
  if (low > 0.0) {
    vec3 r = vec3(rd.x, rd.y + high / 400.0, rd.z);
    vec4 t = shore(r);
    c = mix(c, t.rgb, t.a * step(0.0, r.y) * low);
  }

  // Clouds, and the way through them.
  float base = 2600.0, gap = high - base;
  if (rd.y * gap < 0.0) {
    vec2 at = rd.xz / abs(rd.y) * abs(gap);
    float d = wide(at, 60000.0, high, 15000.0) * 0.36 + wide(at, 24000.0, high, 15000.0) * 0.38 + wide(at, 7300.0, high, 15000.0) * 0.26;
    float thick = smoothstep(0.545, 0.64, d) * exp(-length(at) / (60000.0 + high * 4.0));
    thick *= log01(high, 30.0, 700.0) * (1.0 - log01(high, 300000.0, 5000000.0));
    c = mix(c, mix(cFrost, cPage, 0.4 + 0.6 * soft(at / 3000.0)), thick * 0.9);
  }
  o = vec4(c + (h21(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}`;
