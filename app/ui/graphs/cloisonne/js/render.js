// render.js — WebGL2 for the window: glass (one pass, exact cell SDF from the polygon), gold seams, brass studs,
// HDR target with a small bloom, tonemapped composite.

import { beginPrograms, withConstants } from '../../programs.js';
import { LAST_YEAR } from '../../years.js';
import { wardrobe, dress, tiesOf, TIES } from '../../composed.js';
const TEXW = 2048;

const GLASS_VS = `#version 300 es
precision highp float;
in vec2 aPos; in float aCell;
uniform vec2 uCenter; uniform float uZoom; uniform vec2 uRes; // uZoom: device px per world unit; uRes: device px
out vec2 vW; flat out int vCell;
void main(){
  vW = aPos; vCell = int(aCell + 0.5);
  vec2 p = (aPos - uCenter) * uZoom / (uRes * 0.5);
  gl_Position = vec4(p, 0.0, 1.0);
}`;

const GLASS_FS = `#version 300 es
precision highp float; precision highp int;
uniform int uOne;   // always 1 (../../programs.js)
in vec2 vW; flat in int vCell;
uniform sampler2D uEdges, uCells, uState, uArr;
uniform float uZoom, uTime, uDecor, uYear, uMeanR, uFocusOn, uLeadScale;
uniform float uBack;   // 1: somebody looks back (../../came.js): h2.w is when each came, and uYear is the moment
// the hour behind the window: day light, its tint, the sun's tint and strength, night (0 day .. 1 night), a lantern
uniform float uDay, uSunK, uNight, uSpotOn; uniform vec3 uSkyTint, uSunTint;
// weather/atmosphere behind the glass: x=cathedral shafts, y=rain streaks, z=overcast/mist softness, w=interior room lamp
uniform vec4 uWeather;
// physical craft medium: x=annealing kiln (hearth fire, molten glaze, forged metal), y=sunlit clerestory (frosted crown quarries, chromatic caustics, silhouetted lead)
uniform vec4 uCraft;
// lantern world center + radius (z > 0 when active); glazier's sweep frontier (x=dist, yz=origin, w=agentId)
uniform vec3 uSpot; uniform vec4 uSweep;
uniform vec2 uSun; uniform vec4 uBounds; uniform vec2 uRes; uniform vec2 uCenter;
#ifdef MADE
MADE_TOOLS
#endif
out vec4 o;

vec4 cellT(int c, int k){ int i = c * 4 + k; return texelFetch(uCells, ivec2(i & ${TEXW - 1}, i >> 11), 0); }
vec4 edgeT(int i){ return texelFetch(uEdges, ivec2(i & ${TEXW - 1}, i >> 11), 0); }
vec4 stateT(int c){ return texelFetch(uState, ivec2(c & ${TEXW - 1}, c >> 11), 0); }
vec4 arrT(int c){ return texelFetch(uArr, ivec2(c & ${TEXW - 1}, c >> 11), 0); }

float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 h22(vec2 p){ float a = h21(p); return vec2(a, h21(p + a + 17.1)); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
float fbm(vec2 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 4 * uOne; i++){ s += a * vnoise(p); p = p * 2.03 + 11.7; a *= 0.5; } return s; }
// cellular: x = F1, y = F2, zw = id of nearest
vec4 cellular(vec2 p){ vec2 i = floor(p), f = fract(p); float d1 = 9.0, d2 = 9.0; vec2 id = vec2(0);
  for (int y = -1; y <= uOne; y++) for (int x = -1; x <= uOne; x++){ vec2 g = vec2(x, y); vec2 r = g + h22(i + g) * 0.85 + 0.075 - f; float d = dot(r, r);
    if (d < d1){ d2 = d1; d1 = d; id = i + g; } else if (d < d2) d2 = d; }
  return vec4(sqrt(d1), sqrt(d2), id); }

// pot glass: rotate a colour about the grey axis (hue moves, lightness kept)
vec3 hueRot(vec3 c, float a){ const vec3 k = vec3(0.57735); float ca = cos(a), sa = sin(a);
  return c * ca + cross(k, c) * sa + k * dot(k, c) * (1.0 - ca); }
// the light behind the window (decoration): a slow sun, pale sky, cathedral shafts, rain, overcast and lantern glow
vec3 sky(vec2 w){
#ifdef HAS_BEHIND
  { vec2 here = (w - 0.5 * (uBounds.xy + uBounds.zw)) / (0.5 * max(uBounds.w - uBounds.y, 1e-3)); vec3 madeColour = vec3(0.9, 0.0, 0.0); float madeLight = 1.0;
    MADE_BEHIND
    return f_light(madeColour) * madeLight; }
#endif
  float span = max(uBounds.z - uBounds.x, 1e-3);
  vec2 q = (w - uSun) / span;
  float sun = exp(-dot(q, q) * 5.0) * 1.1 + exp(-dot(q, q) * 40.0) * 1.15;
  float cloud = fbm(w / span * 5.0 + vec2(uTime * 0.004, 0.0));
  vec3 day = uSkyTint * (0.36 + 0.34 * cloud * cloud) * uDay + uSunTint * sun * uSunK;
  // overcast / mist: soft diffused north or morning sky without harsh glare
  if (uWeather.z > 0.001){
    vec3 ov = uSkyTint * (0.58 + 0.16 * cloud) * max(uDay, 0.62) + uSunTint * exp(-dot(q, q) * 2.2) * 0.22 * uSunK;
    day = mix(day, ov, uWeather.z * 0.78);
  }
  // cool northern storm tint behind rain-washed glass
  if (uWeather.y > 0.001){
    vec3 stormSky = vec3(0.46, 0.62, 0.84) * (0.48 + 0.34 * cloud);
    day = mix(day, stormSky, uWeather.y * 0.72);
  }
  // by night luminous indigo twilight/moonlight comes softly through; the room's lamp reflects off bevels and lead
  vec3 night = vec3(0.125, 0.165, 0.285) * (0.72 + 0.52 * cloud) + vec3(0.46, 0.62, 0.96) * sun * 0.18;
  vec3 col = mix(day, night, uNight);
  // annealing kiln hearth behind the glass: radiant thermal bed glowing brightest near the subject / lower-center kiln heart
  if (uCraft.x > 0.001){
    vec2 hCenter = uSpot.z > 1e-3 ? uSpot.xy : vec2((uBounds.x + uBounds.z) * 0.5, mix(uBounds.y, uBounds.w, 0.42));
    vec2 hd = (w - hCenter) / span;
    float conv = fbm(w / span * 3.6 + vec2(0.0, -uTime * 0.012));
    float kHeat = clamp(exp(-dot(hd, hd) * 2.2) * 0.85 + 0.12 + (conv - 0.5) * 0.24, 0.08, 1.0);
    vec3 emberLow = vec3(0.32, 0.14, 0.12);
    vec3 emberMid = vec3(0.95, 0.44, 0.18);
    vec3 emberHot = vec3(1.48, 1.08, 0.58);
    vec3 kilnSky = kHeat < 0.5 ? mix(emberLow, emberMid, kHeat / 0.5) : mix(emberMid, emberHot, (kHeat - 0.5) / 0.5);
    // preserve spectral bandwidth so cobalt, emerald, ruby and violet stay rich molten jewels rather than muddy orange
    kilnSky = mix(kilnSky, vec3(dot(kilnSky, vec3(0.3, 0.55, 0.15))) * vec3(1.12, 0.94, 0.80), 0.48);
    col = mix(col, kilnSky, uCraft.x);
  }
  // sunlit cathedral clerestory daylight: luminous warm-limestone sky flooding frosted crown-glass quarries
  if (uCraft.y > 0.001){
    float cGrad = clamp(0.80 + 0.28 * ((w.y - uBounds.y) / max(uBounds.w - uBounds.y, 1e-3)) - 0.12 * ((w.x - uBounds.x) / span), 0.68, 1.14);
    vec3 clereSky = vec3(1.18, 1.13, 1.02) * (0.88 + 0.20 * cloud) * cGrad + vec3(1.0, 0.97, 0.88) * sun * 0.22;
    col = mix(col, clereSky, uCraft.y);
  }
  // backlit lantern halo radiating through the stained glass behind the subject
  if (uSpotOn > 0.001 && uSpot.z > 1e-3){
    float sd = length(w - uSpot.xy) / uSpot.z;
    float halo = exp(-sd * sd * 0.55) * 0.65 + exp(-sd * sd * 2.2) * 0.72;
    vec3 lTint = mix(vec3(1.0, 0.96, 0.90), vec3(0.88, 0.96, 1.0), uNight * 0.48);
    lTint = mix(lTint, vec3(1.0, 0.84, 0.56), uCraft.x * 0.65);
    col += lTint * halo * uSpotOn * mix(0.42, 1.15, max(uNight, uCraft.x * 0.55));
  }
  return col;
}

void main(){
  int c = vCell;
  vec4 h0 = cellT(c, 0), h1 = cellT(c, 1), h2 = cellT(c, 2), h3 = cellT(c, 3);
  vec4 st = stateT(c);
  int off = int(h0.x), cnt = int(h0.y);
  vec2 inc = h0.zw; float inR = max(h1.w, 1e-3);
  float inPx = inR * uZoom;
  float mPx = uMeanR * uZoom;
  // half-widths of lead in device px, by class: 0 frame, 1 came, 2 lot, 3 bloom, 4 plain
  float hwCame = clamp(0.052 * mPx, 0.75, 3.6) * uLeadScale;
  float hwLot = clamp(0.098 * mPx, 1.2, 6.2) * uLeadScale;
  float hwBloom = clamp(0.175 * mPx, 1.9, 10.5) * uLeadScale;
  float hwFrame = hwBloom * 1.55;
  float hwPlain = hwCame * 1.2;

  // exact distance to the convex cell's edges, smooth-min for rounded glass corners
  float kS = clamp(inPx * 0.08, 0.5, 5.0);
  float sumW = 0.0; vec2 gradAcc = vec2(0.0);
  float dNear = 1e9, hwNear = 1.0, clsNear = 1.0; vec2 nNear = vec2(0.0);
  vec4 a = edgeT(off); vec4 first = a;
  for (int k = 0; k < 48; k++){
    if (k >= cnt) break;
    vec4 b = (k + 1 < cnt) ? edgeT(off + k + 1) : first;
    vec2 e = b.xy - a.xy; float len = length(e);
    if (len > 1e-6){
      vec2 n = vec2(-e.y, e.x) / len;
      float d = dot(vW - a.xy, n) * uZoom;
      float cls = a.z;
      float hw = cls < 0.5 ? hwFrame : cls < 1.5 ? hwCame : cls < 2.5 ? hwLot : cls < 3.5 ? hwBloom : hwPlain;
      float g = d - hw;
      float w = exp(-clamp(g / kS, -30.0, 30.0));
      sumW += w; gradAcc += w * n;
      if (g < dNear - hwNear){ dNear = d; hwNear = hw; clsNear = cls; nNear = n; }
    }
    a = b;
  }
  float gD = -kS * log(max(sumW, 1e-30));         // smooth distance from glass edge (px), <0 = lead
  vec2 grad = sumW > 0.0 ? normalize(gradAcc + 1e-9) : vec2(0.0, 1.0);
  bool plain = h2.x > 4.5;
  vec3 base = h1.rgb;
  float decor = uDecor;

  // ---- lit by year (data): unlit glass is dull, as if not yet glazed
  float lit = smoothstep(h2.w, h2.w + 0.35, uYear), fresh = 0.0;
  if (plain) lit = 1.0;
  else if (uBack > 0.5){ fresh = lit * (1.0 - smoothstep(1.0, 1.8, uYear - h2.w)); plain = lit <= 0.0; }   // the leads are set, and the glass is not in yet

  // ---- glass
  vec2 uv = (vW - inc) / inR;
  float bevelPx = clamp(inPx * 0.42, 1.2, 46.0);
  float t = clamp(gD / bevelPx, 0.0, 1.0);
  float hgt = 1.0 - (1.0 - t) * (1.0 - t);
#ifdef MADE
  // an agent's composition (../../composed.js): its colour is the colour of the glass, and the rest is what glass does
  vec2 here = (vW - 0.5 * (uBounds.xy + uBounds.zw)) / (0.5 * max(uBounds.w - uBounds.y, 1e-3)); vec3 madeColour = vec3(0.3, 0.0, 0.0); float madeLight = 0.0; int who = c;
  if (plain) MADE_GROUND else MADE_PANE
  base = f_light(madeColour); h3.z = 0.0;
#endif
  float slope = 2.0 * (1.0 - t) / bevelPx * clamp(bevelPx, 0.0, 14.0) * 0.55;
  vec3 N = normalize(vec3(-grad * slope, 1.0));
  // maker's glass (data): 0 book clear, 1 yours rippled/crown, 2 Claude seeded, 3 Codex reeded, 4 Antigravity crackled
  // close-up craft: textures stay fine and optical at maximum zoom (never corrugated washboard moire)
  float prov = h2.x;
  float seed = h3.w;
  float closeK = smoothstep(38.0, 145.0, inPx);
  float patVis = smoothstep(2.0, 5.0, inPx * 0.1);
  float patLine = 0.0;      // flat-mode marks & subtle optical catch
  vec2 bump = vec2(0.0);
  float bubble = 0.0, bubbleRim = 0.0;
  float crackGlint = 0.0;
  if (!plain && prov > 0.5){
    if (prov < 1.5){
      // yours: hand-blown cylinder/muff glass — delicate drawn striae & tiny elongated seeds, never coarse corrugations
      float ang = (seed - 0.5) * 0.45;
      mat2 rot = mat2(cos(ang), -sin(ang), sin(ang), cos(ang));
      vec2 ruv = rot * uv;
      float sFreq = mix(2.2, 4.8, closeK);
      vec2 q = ruv * sFreq + seed * 7.0;
      float w = q.y * 1.45 + 0.24 * sin(q.x * 1.05 + seed * 5.0) + 0.34 * fbm(q * 0.55);
      float f = abs(fract(w) - 0.5);
      float fw = max(fwidth(w), 1e-4);
      patLine = (1.0 - smoothstep(0.0, 1.15 * fw, f - 0.04 * fw)) * smoothstep(1.0, 2.8, 1.0 / fw) * mix(0.85, 0.52, closeK);
      // gentle optical striae refraction that softens cleanly at close zoom instead of inflating into waves
      bump = rot * vec2(0.0, sin(w * 6.2832)) * mix(0.11, 0.032, closeK) * smoothstep(1.0, 3.0, 1.0 / fw);
      // occasional elongated hand-blown air seeds appear inside the striae close up
      if (closeK > 0.02){
        vec4 cs = cellular(vec2(ruv.x * 7.5, ruv.y * 14.0) + seed * 13.0);
        float sr = 0.045 + 0.065 * h21(cs.zw);
        float son = step(0.82, h21(cs.zw + 4.1));
        float sd = (cs.x - sr) / 14.0;
        float px = 1.0 / max(inPx, 1.0);
        bubble = max(bubble, (1.0 - smoothstep(-px, px, sd)) * son * closeK * 0.45);
        bubbleRim = max(bubbleRim, (1.0 - smoothstep(0.0, 1.2 * px, abs(sd))) * son * closeK * 0.38);
      }
    } else if (prov < 2.5){
      // Claude: seeded — suspended kiln bubbles of multiple sizes (pinhead micro-seeds emerge close up)
      vec4 c1 = cellular(uv * 6.0 + seed * 11.0);
      vec4 c2 = cellular(uv * 11.5 + seed * 3.0);
      float r1 = 0.075 + 0.14 * h21(c1.zw), r2 = 0.08 + 0.10 * h21(c2.zw);
      float on1 = step(0.38, h21(c1.zw + 7.0)), on2 = step(0.55, h21(c2.zw + 3.0));
      float d1 = (c1.x - r1) / 6.0, d2 = (c2.x - r2) / 11.5;
      float d = min(on1 > 0.5 ? d1 : 1.0, on2 > 0.5 ? d2 : 1.0);
      float px = 1.0 / max(inPx, 1.0);
      if (closeK > 0.05){
        vec4 c3 = cellular(uv * 22.0 + seed * 19.0);
        float r3 = 0.07 + 0.08 * h21(c3.zw);
        float on3 = step(0.62, h21(c3.zw + 11.0));
        float d3 = (c3.x - r3) / 22.0;
        if (on3 > 0.5) d = min(d, d3);
      }
      bubble = 1.0 - smoothstep(-px, px, d);
      bubbleRim = 1.0 - smoothstep(0.0, 1.4 * px, abs(d));
      patLine = bubbleRim;
      float vis = smoothstep(0.35, 1.2, 0.012 / px);
      bubble *= vis; bubbleRim *= vis; patLine *= vis;
    } else if (prov < 3.5){
      // Codex: reeded — crisp architectural parallel flutes, density refined at close zoom
      float ang = 0.6;
      vec2 rdir = vec2(cos(ang), sin(ang));
      float rFreq = mix(6.0, 11.0, closeK);
      float xr = dot(uv, rdir) * rFreq;
      float f = abs(fract(xr) - 0.5);
      float fw = max(fwidth(xr), 1e-4);
      patLine = (1.0 - smoothstep(0.0, 1.15 * fw, f - 0.04 * fw)) * smoothstep(1.0, 2.6, 1.0 / fw) * mix(0.9, 0.55, closeK);
      bump = rdir * sin(xr * 6.2832) * mix(0.22, 0.075, closeK) * smoothstep(1.0, 3.0, 1.0 / fw);
    } else {
      // Antigravity: fractured — fine ice-glass crackle with subtle refracted edge glint close up
      vec4 cc = cellular(uv * mix(3.4, 4.8, closeK) + seed * 5.0);
      float edge = (cc.y - cc.x) / mix(3.4, 4.8, closeK);
      float px = 1.0 / max(inPx, 1.0);
      patLine = (1.0 - smoothstep(0.0, 1.25 * px, edge)) * smoothstep(0.3, 1.0, 0.028 / px);
      crackGlint = (1.0 - smoothstep(0.8 * px, 2.0 * px, abs(edge - 1.2 * px))) * closeK * 0.16;
    }
    patLine *= patVis; bump *= patVis;
  }
  // antique kiln pinhead seeds in clear/all hand-poured glass when viewed up close
  if (!plain && closeK > 0.05 && prov < 0.5){
    vec4 cs = cellular(uv * 16.0 + seed * 23.0);
    float sr = 0.05 + 0.06 * h21(cs.zw);
    float son = step(0.76, h21(cs.zw + 2.3));
    float sd = (cs.x - sr) / 16.0;
    float px = 1.0 / max(inPx, 1.0);
    bubble = max(bubble, (1.0 - smoothstep(-px, px, sd)) * son * closeK * 0.55);
    bubbleRim = max(bubbleRim, (1.0 - smoothstep(0.0, 1.3 * px, abs(sd))) * son * closeK * 0.7);
  }
  N = normalize(N + vec3(bump * 0.5, 0.0) * decor);

  // focus (data: selection and hover neighbourhood) — st.r: 0.5 neutral, >0.5 in focus, <0.5 receding
  float focus = st.r;
  float recede = mix(1.0, 0.22, clamp((0.5 - focus) * 2.0, 0.0, 1.0));
  float lift = clamp((focus - 0.5) * 2.0, 0.0, 1.0);
  float ink = st.g, under = st.b;   // a name stands in this pane; the name of a book lies over it

  vec3 colFlat, colLit;
  {
    // ----- enamel (decoration off): flat, honest
    vec3 sr = pow(base, vec3(1.0 / 2.2));
    float lum = dot(sr, vec3(0.3, 0.55, 0.15));
    sr = clamp(mix(vec3(lum), sr, 0.8) * 1.0 + 0.015, 0.0, 1.0);   // opaque enamel is a muted medium: no louder than the glass
    vec3 e = pow(sr, vec3(2.2));
    if (h3.z > 1.5) e = mix(e, vec3(0.62, 0.66, 0.72), 0.25);
#ifndef HAS_GROUND
    if (plain) e = vec3(0.012, 0.022, 0.026);
#endif
    e = mix(e, e * 0.35, patLine * 0.7);
    if (bubble > 0.0) e = mix(e, e * 1.35 + 0.02, bubble * 0.25);
    colFlat = e;
  }
  {
    // ----- glass (decoration on): backlight through coloured glass
    vec2 refr = N.xy * inR * mix(0.85, 0.35, closeK);
    vec3 L = sky(vW + refr);
    vec2 wq = vW / uMeanR;
    float pour = fbm(uv * 1.3 + seed * 9.0);
    float hammer = mix(fbm(wq * 2.4 + seed * 4.0), fbm(uv * 5.5 + seed * 7.3) * 0.65 + fbm(uv * 13.0 + seed * 2.1) * 0.35, closeK * 0.72);
    float thick = 0.95 + 0.56 * hgt + 0.5 * (pour - 0.5) + 0.36 * (seed - 0.5);
    // kiln viscous glaze deepens at the sloped meniscus shoulder for rich vitrified jewel depth; clerestory stays crystal-clear
    thick = mix(thick, 1.05 + 0.95 * (1.0 - hgt) + 0.42 * (pour - 0.5), uCraft.x * 0.72);
    thick = mix(thick, thick * 0.82, uCraft.y * 0.75);
    // the colour moves inside the sheet as it did in the pot (streaks, a warmer and a cooler side) and from sheet to sheet
    float streak = fbm(vec2(dot(uv, vec2(0.8, 0.6)) * 1.1, dot(uv, vec2(-0.6, 0.8)) * 3.2) + seed * 17.0);
    float hs = (streak - 0.5) * 0.58 + (pour - 0.5) * 0.28 + (seed - 0.5) * 0.20;
    vec3 potCol = max(hueRot(base, hs * 0.52), vec3(1e-4));
    potCol = mix(potCol, potCol * potCol / max(max(potCol.r, max(potCol.g, potCol.b)), 1e-3), clamp((streak - 0.55) * 0.9, 0.0, 0.3));
    vec3 T = pow(potCol, vec3(thick));
    // opal glass: milky pearl-moonstone with subtle iridescent fire at thin edges — never turns peach in warm light
    float pale = h3.z > 1.5 ? 1.0 : 0.0;
    if (pale > 0.0 && !plain){
      float m = smoothstep(0.18, 1.05, hgt * 0.65 + pour * 0.65 + (seed - 0.5) * 0.4);
      vec3 opal = mix(vec3(0.84, 0.89, 0.96), vec3(0.97, 0.98, 1.00), m);
      // in sunlit clerestory, give opal glass cool moonstone-silver opalescence so it stands cleanly apart from warm-ivory frosted quarries
      if (uCraft.y > 0.001){
        vec3 moonOpal = mix(vec3(0.70, 0.82, 0.98), vec3(0.92, 0.96, 1.04), m);
        opal = mix(opal, moonOpal, uCraft.y * 0.92);
      }
      opal *= mix(vec3(1.0), base / max(max(base.r, max(base.g, base.b)), 1e-3), 0.62) * 1.22;   // a breath of its folder's colour in the milk
      T = mix(T, opal * (0.72 + 0.28 * hgt), 0.94);
      // keep opal glass purely luminous white under every light an agent sets (sunset, dawn mist, nightlamp, kiln)
      float lLum = dot(L, vec3(0.3, 0.55, 0.15));
      vec3 neutralL = vec3(lLum) * mix(vec3(0.985, 1.0, 1.025), vec3(0.95, 0.99, 1.05), max(uNight, uCraft.y * 0.7));
      neutralL = mix(neutralL, vec3(lLum * 0.76) * vec3(1.04, 1.00, 0.93), uCraft.x * 0.85);
      L = neutralL;
    }
    vec3 g = L * T;
    // rough poured surface: mottled light (turns to fine kiln grain up close)
    g *= mix(0.74 + 0.52 * hammer, 0.86 + 0.28 * hammer, closeK);
    // each dome gathers light on the side away from the sun
    vec2 toSun = uSun - vW; toSun /= max(length(toSun), 1e-3);
    vec2 hot = -toSun * 0.28;
    g *= mix(0.54, 0.68, closeK) + mix(1.08, 0.72, closeK) * exp(-dot(uv - hot, uv - hot) * 2.0) * (0.45 + 0.55 * hgt);
    // some panes are denser glass than others
    g *= 0.70 + 0.60 * h21(vec2(seed * 91.0, 3.1));
    // jewel rim: dark putty channel right against the lead, with a thin refracted edge of light on the sun side
    float putty = smoothstep(0.0, 2.0, gD) * (1.0 - smoothstep(1.2, 3.6, gD)) * closeK * 0.42;
    g *= mix(0.24, 1.0, smoothstep(0.0, clamp(bevelPx * 0.40, 2.4, 9.0), gD)) * (1.0 - putty);
    float edgeLight = (1.0 - smoothstep(0.0, max(1.4, bevelPx * 0.2), gD)) * smoothstep(0.0, 1.2, gD) * max(0.0, dot(grad, toSun));
    g += T * L * edgeLight * 1.55 * smoothstep(4.0, 14.0, inPx);
    // ---- craft medium 1 (kiln): molten pooled vitrified glaze, fine thermal crazing, internal rim-fire caustics
    float kilnHeat = 0.0;
    if (uCraft.x > 0.001){
      float sp = max(uBounds.z - uBounds.x, 1e-3);
      vec2 hCenter = uSpot.z > 1e-3 ? uSpot.xy : vec2((uBounds.x + uBounds.z) * 0.5, mix(uBounds.y, uBounds.w, 0.42));
      vec2 hd = (vW - hCenter) / sp;
      float conv = fbm(vW / sp * 3.6 + vec2(0.0, -uTime * 0.012));
      kilnHeat = clamp(exp(-dot(hd, hd) * 2.2) * 0.85 + 0.12 + (conv - 0.5) * 0.22 + (seed - 0.5) * 0.12, 0.08, 1.0);
      if (!plain){
        // internal kiln crazing (fine vitreous glaze crackle emerging cleanly at mid/near zoom, never muddying far panes)
        vec4 kc = cellular(uv * mix(4.2, 6.4, closeK) + seed * 9.3);
        float kEdge = (kc.y - kc.x) / mix(4.2, 6.4, closeK);
        float kPx = 1.0 / max(inPx, 1.0);
        float craze = (1.0 - smoothstep(0.0, 1.7 * kPx, kEdge)) * smoothstep(9.0, 24.0, inPx);
        // glowing molten rim caustic tinted by the pane's own deep jewel colour so hues stay rich, never milky pastel
        float rimFire = smoothstep(0.0, 2.0, gD) * (1.0 - smoothstep(1.6, clamp(bevelPx * 0.34, 3.2, 11.0), gD));
        vec3 ember = mix(vec3(0.95, 0.28, 0.05), vec3(1.45, 0.86, 0.28), kilnHeat);
        ember = mix(ember, vec3(1.06, 1.01, 0.92), pale * 0.85);
        // deep meniscus contrast: hot luminous jewel crown, rich dark vitrified shoulder
        float crownHot = exp(-dot(uv, uv) * 2.6) * (0.28 + 0.72 * kilnHeat);
        vec3 kCol = g * mix(0.58, 1.18, kilnHeat) * mix(0.62, 1.12, hgt);
        kCol += T * ember * crownHot * mix(0.55, 0.22, pale);
        kCol += (T * 0.85 + vec3(0.08, 0.025, 0.006)) * ember * rimFire * (0.28 + 0.62 * kilnHeat) * smoothstep(4.5, 14.0, inPx);
        kCol += (T * 0.55 + vec3(0.18, 0.06, 0.015)) * ember * craze * (0.30 + 0.55 * kilnHeat);
        // crisp glossy molten-enamel specular reflection from furnace arch
        float glazeSpec = pow(max(dot(N, normalize(vec3(0.24, 0.54, 0.80))), 0.0), 18.0) * (1.0 - hgt * 0.35);
        kCol += mix(vec3(1.35, 0.86, 0.42), vec3(1.02, 1.00, 0.98), pale) * glazeSpec * (0.42 + 0.38 * kilnHeat) * smoothstep(3.5, 12.0, inPx);
        g = mix(g, kCol, uCraft.x);
      }
    }
    // ---- craft medium 2 (clerestory): chromatic prism bevel dispersion & spun crown-glass optical fire
    if (uCraft.y > 0.001 && !plain){
      float bevelBand = (1.0 - smoothstep(0.0, max(2.2, bevelPx * 0.38), gD)) * smoothstep(0.0, 1.4, gD);
      float sunAlign = dot(grad, toSun);
      float warmDisp = max(0.0, sunAlign) * bevelBand;
      float coolDisp = max(0.0, -sunAlign) * bevelBand;
      // subtle spun bullseye crown-glass optical ripples inside coloured panes
      float crownRing = 0.5 + 0.5 * sin(length(uv - vec2((seed - 0.5) * 0.3)) * (8.5 + 4.0 * seed) + pour * 2.2);
      vec3 clCol = g * (0.94 + 0.16 * crownRing) * mix(1.18, 1.02, pale);
      // RGB chromatic caustic fringe along glass bevel shoulders
      clCol += vec3(1.15, 0.74, 0.24) * (T + 0.18) * warmDisp * 1.15 * smoothstep(3.5, 12.0, inPx);
      clCol += vec3(0.28, 0.82, 1.18) * (T + 0.18) * coolDisp * 0.92 * smoothstep(3.5, 12.0, inPx);
      // crisp diamond daylight specular on bevel shoulder
      float clSpec = pow(max(dot(N, normalize(vec3(-0.38, 0.58, 0.72))), 0.0), 16.0) * (1.0 - hgt * 0.5);
      clCol += vec3(1.08, 1.06, 1.00) * clSpec * 0.36 * smoothstep(3.5, 12.0, inPx);
      // darken rim slightly on opal panes so every opal pane reads as crisp moonstone against bright quarries
      if (pale > 0.5) clCol *= mix(0.68, 1.0, smoothstep(0.0, max(3.0, bevelPx * 0.45), gD));
      g = mix(g, clCol, uCraft.y);
    }
    // seeded glass & close-up kiln seeds: bubbles catch jewel light at their rims
    g = mix(g, g * 0.72, bubble * 0.55) + bubbleRim * 0.42 * (L + vec3(0.18)) * (base + 0.22);
    // reeds and striae: delicate optical light; fractures: crisp dark edge + refracted glint
    g *= 1.0 + patLine * (prov > 3.5 ? -0.52 : 0.24);
    g += crackGlint * (L + vec3(0.25)) * (base + 0.35);
    // fine enamel tool/brush striae at close zoom
    if (!plain && closeK > 0.05){
      float brush = fbm(vec2(uv.x * 16.0 + seed * 9.0, uv.y * 3.5 + seed * 4.0));
      g *= 1.0 + (brush - 0.5) * 0.09 * closeK;
    }
    // a broad sheen of the room on the bevel (never a point: points are pearls)
    float sheen = pow(max(dot(N, normalize(vec3(-0.45, 0.55, 0.7))), 0.0), 6.0) * (1.0 - hgt);
    g += vec3(1.0, 0.97, 0.92) * sheen * 0.11 * smoothstep(4.0, 14.0, inPx) * (1.0 - uNight);
    // night & interior room lamp: warm speculars off bevels, luminous reflected colour so night panes never crush to black
    // (suppressed under kiln firing so furnace contrast stays deep and jewel-rich rather than milky)
    float nightKeep = uNight * (1.0 - uCraft.x * 0.92);
    float lampK = max(nightKeep, uWeather.w * (1.0 - uCraft.x * 0.85));
    if (lampK > 0.001){
      float lampSpec = pow(max(dot(N, normalize(vec3(0.35, -0.48, 0.80))), 0.0), 9.0) * (1.0 - hgt * 0.65);
      float lampFill = pow(max(dot(N, normalize(vec3(-0.28, 0.42, 0.86))), 0.0), 4.0) * 0.35;
      vec3 specCol = mix(vec3(1.0, 0.76, 0.46), vec3(0.96, 0.98, 1.02), pale);
      vec3 fillCol = mix(vec3(0.95, 0.80, 0.60), vec3(0.95, 0.98, 1.02), pale);
      g += nightKeep * (specCol * lampSpec * (0.62 + 0.28 * uWeather.w) * smoothstep(3.0, 12.0, inPx)
        + fillCol * lampFill * 0.12 * smoothstep(4.0, 14.0, inPx)
        + base * (0.28 + 0.08 * uWeather.w) + vec3(0.011, 0.012, 0.016));
      if (nightKeep < 0.95 && uWeather.w > 0.01){
        vec3 warmSpec = mix(vec3(1.0, 0.82, 0.56), vec3(0.97, 0.99, 1.02), pale);
        g += (1.0 - nightKeep) * uWeather.w * (1.0 - uCraft.x * 0.85) * warmSpec * lampSpec * 0.32 * smoothstep(3.0, 12.0, inPx);
      }
    }
#ifndef HAS_GROUND
    if (plain){
      float s = fbm(vW / uMeanR * 0.6 + seed);
      g = vec3(0.024, 0.052, 0.058) * (L + vec3(0.06) * uNight) * (0.55 + 0.9 * s) * (0.7 + 0.6 * hammer) * mix(0.38, 1.0, smoothstep(0.0, 6.0, gD));
      // kiln: deep volcanic basalt / dark firebrick kiln-bed with warm glowing ember fissures near the hearth core
      if (uCraft.x > 0.001){
        float emberCrevice = (1.0 - smoothstep(0.0, 2.2, gD)) * smoothstep(0.0, 0.8, gD) * pow(kilnHeat, 1.8);
        vec3 basalt = vec3(0.015, 0.007, 0.005) * (0.55 + 0.85 * hammer) * (0.35 + 1.05 * kilnHeat) * mix(0.45, 1.0, smoothstep(0.0, 5.0, gD));
        basalt += vec3(0.42, 0.11, 0.018) * emberCrevice * 0.55;
        basalt += vec3(0.09, 0.022, 0.005) * pow(kilnHeat, 2.8) * (0.4 + 0.6 * s);
        g = mix(g, basalt, uCraft.x);
      }
      // clerestory: translucent sunlit warm-limestone frosted crown-glass quarries with spun bullseye rings & bevel shading
      if (uCraft.y > 0.001){
        vec2 cOff = vec2((seed - 0.5) * 0.35, (h21(vec2(seed * 31.0, 7.2)) - 0.5) * 0.35);
        float rings = 0.5 + 0.5 * sin(length(uv - cOff) * (10.0 + 5.0 * seed) + s * 2.4);
        float paneTone = 0.88 + 0.20 * h21(vec2(seed * 73.0, 5.4));
        float bevelDim = mix(0.68, 1.0, smoothstep(0.0, clamp(bevelPx * 0.38, 2.0, 6.5), gD));
        vec3 quarryTint = mix(vec3(0.66, 0.61, 0.51), vec3(0.80, 0.75, 0.64), 0.55 * rings + 0.45 * hammer);
        float qRim = (1.0 - smoothstep(0.0, 3.0, gD)) * smoothstep(0.0, 1.0, gD);
        vec3 quarry = quarryTint * L * 0.64 * paneTone * bevelDim + vec3(0.30, 0.26, 0.19) * qRim * max(0.0, dot(grad, toSun));
        g = mix(g, quarry, uCraft.y);
      }
    }
#endif
    // subtle glass grain
    g *= 0.96 + 0.08 * h21(floor(gl_FragCoord.xy));
    // keep strong colour off the flat primaries: a soft knee on the brightest channel, hue held
    { float mx = max(g.r, max(g.g, g.b)); const float k0 = 0.5, k1 = 0.95;
      float mn = min(g.r, min(g.g, g.b)); float sat = mx > 1e-4 ? clamp((mx - mn) / mx * 1.4 - 0.2, 0.0, 1.0) : 0.0;
      if (mx > k0){ float nm = k0 + (k1 - k0) * (1.0 - exp(-(mx - k0) / (k1 - k0))); g *= mix(1.0, nm / mx, sat); } }
    colLit = g * 1.45;
#ifdef MADE
    colLit += base * madeLight * (0.45 + 0.75 * hgt) * (0.8 + 0.4 * hammer);
    colLit = f_knee(colLit, 0.45, 0.18, 1.4);
#endif
  }
  vec3 col = mix(colFlat, colLit, decor);
  // unglazed (not yet in the archive at this date): luminous frosted glass preserving dome shading and motif hue
  // so every frame of the year relight (T) reads clearly as a still, while glazed panes glow with full jewel light
  if (uBack > 0.5 && !plain){
    // it goes in, flares, and what came last still glows
    float flare = lit * (1.0 - smoothstep(0.3, 1.0, uYear - h2.w)) * decor;
    col = col * lit * (1.0 + 0.35 * fresh) + (base * 0.6 + vec3(0.3, 0.24, 0.14)) * flare * (0.35 + 0.65 * hgt);
  } else if (!plain && lit < 0.999){
    float uLum = dot(col, vec3(0.3, 0.55, 0.15));
    vec3 frosted = mix(vec3(uLum) * vec3(0.86, 0.92, 1.02), col, 0.46) * 0.46 + vec3(0.058, 0.062, 0.072) + base * 0.18;
    float ignite = smoothstep(0.0, 0.48, lit) * (1.0 - smoothstep(0.52, 1.0, lit)) * decor;
    vec3 litGlow = col * 1.12 + (base + vec3(0.32, 0.28, 0.18)) * ignite * 0.45;
    col = mix(frosted, litGlow, lit);
  } else if (!plain && uYear < ${LAST_YEAR}.8){
    // already-lit panes during a relight sweep shine slightly crisper against frosted future panes
    col *= 1.0 + 0.12 * (1.0 - smoothstep(${LAST_YEAR}.2, ${LAST_YEAR}.8, uYear));
  }
  // ---- the agent's arrangement (presentation only): plating, lantern, and whole-window cathedral/rain light
  vec4 ar = arrT(c);
  int agentId = int(ar.r * 255.0 + 0.5);
  float paleCell = h3.z > 1.5 ? 1.0 : 0.0;
  float spanW = max(uBounds.z - uBounds.x, 1e-3);
  // 1) Claude's cathedral afternoon sun-shafts: dramatic diagonal shafts of warm light with deep quiet cathedral shade between them
  float shaftBeam = 0.0;
  if (uWeather.x > 0.001 && decor > 0.01){
    vec2 anchor = uSpot.z > 1e-3 ? uSpot.xy : (uBounds.xy + uBounds.zw) * 0.5;
    vec2 dW = (vW - anchor) / spanW;
    // diagonal beam axis (~34 deg, slanting from upper-left clerestory down to lower-right)
    float perp = dot(dW, vec2(0.82, 0.57));
    float along = dot(dW, vec2(0.57, -0.82));
    float drift = (fbm(vec2(perp * 2.4 + 1.5, along * 0.6 + uTime * 0.004)) - 0.5) * 0.026;
    float p = perp + drift;
    // two bold architectural shafts with broad velvety shade between and outside them
    float b0 = exp(-pow(p / 0.135, 2.0));                         // primary shaft sweeping across subject & gathered blooms
    float b1 = exp(-pow((p - 0.36) / 0.095, 2.0)) * 0.90;         // secondary clerestory shaft to upper-right
    float gradLen = clamp(0.96 - along * 0.36, 0.58, 1.18);
    shaftBeam = clamp(max(b0, b1) * gradLen, 0.0, 1.0);
    float sK = uWeather.x * decor;
    float lum = dot(col, vec3(0.3, 0.55, 0.15));
    // deep, hushed cathedral-stone shade (~2 stops darker, noticeably calmer saturation)
    vec3 inShade = mix(vec3(lum) * vec3(0.62, 0.66, 0.82), col, 0.44) * 0.21;
    // luminous warm golden-champagne sunbeam (pure neutral pearl on opal glass so it never turns peach)
    vec3 beamTint = mix(vec3(1.26, 1.10, 0.88), vec3(0.98, 1.00, 1.03), paleCell);
    vec3 inBeam = col * beamTint * 1.38;
    // gathered blooms catch the light warmly even at the beam edge; unrelated blooms outside beams stay in deep quiet shade
    float litMix = clamp(max(shaftBeam, ar.b * 0.42 * uSpotOn), 0.0, 1.0);
    // delicate golden dust-beam atmosphere crossing coloured blooms & dark plain glass; pearl-neutral over opal glass
    vec3 rayTint = mix(vec3(0.105, 0.076, 0.032), vec3(0.058, 0.062, 0.068), paleCell);
    vec3 rayAir = rayTint * pow(shaftBeam, 1.35) * (plain ? 0.78 : 0.92);
    col = mix(col, mix(inShade, inBeam, litMix) + rayAir, sK);
  }
  // 2) Codex's rain-washed north skylight: cool storm-silver atmosphere + organic slanted rain rivulets on the glass
  float rainGlint = 0.0;
  if (uWeather.y > 0.001 && decor > 0.01){
    float rK = uWeather.y * decor;
    float lum = dot(col, vec3(0.3, 0.55, 0.15));
    vec3 coolCol = col * vec3(0.84, 0.95, 1.14);
    // calm cool storm-slate grade on lower-ranked glass; crisp studio clarity on subject blooms
    vec3 stormMuted = mix(vec3(lum) * vec3(0.74, 0.86, 1.04), coolCol, 0.40) * 0.44;
    float focusKeep = uSpotOn > 0.01 ? mix(0.0, 1.0, ar.b) : 0.55;
    col = mix(col, mix(stormMuted, coolCol * 1.14, focusKeep), rK * (plain ? 0.68 : 0.92));
    // organic wind-slanted exterior rain rivulets & droplets (jittered columns + varied density, never uniform pinstripes)
    vec2 rw = (vW - uBounds.xy) / spanW;
    vec2 slant = vec2(rw.x + rw.y * 0.16, rw.y);
    float c1 = floor(slant.x * 38.0);
    float j1 = (h21(vec2(c1, 4.3)) - 0.5) * 0.68;
    float x1 = fract(slant.x * 38.0) - 0.5 - j1;
    float on1 = step(0.28, h21(vec2(c1, 6.1)));
    float s1 = 0.042 + 0.036 * h21(vec2(c1, 1.7));
    float y1 = fract(slant.y * (2.6 + 1.8 * h21(vec2(c1, 8.2))) + uTime * s1 + h21(vec2(c1, 9.3)));
    float streak1 = on1 * exp(-x1 * x1 * 110.0) * smoothstep(0.0, 0.05, y1) * exp(-y1 * 3.8);
    float head1 = on1 * exp(-x1 * x1 * 72.0 - pow((y1 - 0.05) * 32.0, 2.0));
    float c2 = floor(slant.x * 78.0 + 13.0);
    float j2 = (h21(vec2(c2, 2.9)) - 0.5) * 0.68;
    float x2 = fract(slant.x * 78.0 + 13.0) - 0.5 - j2;
    float on2 = step(0.42, h21(vec2(c2, 7.4)));
    float s2 = 0.062 + 0.042 * h21(vec2(c2, 3.1));
    float y2 = fract(slant.y * (4.2 + 2.4 * h21(vec2(c2, 1.3))) + uTime * s2 + h21(vec2(c2, 5.7)));
    float streak2 = on2 * exp(-x2 * x2 * 130.0) * smoothstep(0.0, 0.07, y2) * exp(-y2 * 4.4);
    rainGlint = (streak1 * 0.55 + head1 * 0.72 + streak2 * 0.34) * rK;
    col += vec3(0.46, 0.62, 0.80) * rainGlint * (plain ? 0.45 : 0.90);
  }
  if (ar.g > 0.0){
    float lum = dot(col, vec3(0.3, 0.55, 0.15));
    // twilight slate plating: darkens and mutes without crushing to dead black at large sizes
    vec3 plated = vec3(lum) * mix(vec3(0.26, 0.25, 0.24), vec3(0.32, 0.35, 0.42), uNight) + mix(vec3(0.008), vec3(0.014, 0.018, 0.024), uNight);
    col = mix(col, plated, ar.g * 0.88);
  }
  if (uSpotOn > 0.0 && !plain){
    float dimFloor = mix(0.36, 0.40, uNight);
    float liftPeak = mix(1.32, 1.56, uNight);
    float lum = dot(col, vec3(0.3, 0.55, 0.15));
    vec3 dimmed = mix(col, vec3(lum) * mix(vec3(0.86, 0.88, 0.94), vec3(0.80, 0.88, 1.0), uNight), 0.34 * uSpotOn) * dimFloor;
    col = mix(col, mix(dimmed, col * liftPeak, ar.b), uSpotOn * (1.0 - max(uWeather.x, uWeather.y) * 0.55));
  }
  // opal glass stays white under every light an agent sets: keep its luminance & glow responsive
  // while removing warm/coloured cast from the opal glass itself (unless explicitly refired away from white)
  if (paleCell > 0.5 && !plain && decor > 0.01){
    float bMax = max(base.r, max(base.g, base.b)), bMin = min(base.r, min(base.g, base.b));
    float baseSat = bMax > 1e-4 ? (bMax - bMin) / bMax : 0.0;
    if (baseSat < 0.28){
      float wLum = dot(col, vec3(0.3, 0.55, 0.15));
      col = mix(col, vec3(wLum) * vec3(0.975, 0.995, 1.035), 0.92 * decor);
    }
  }
  // white glass takes the sun without burning out: at any hour the lead, the ties and the pearls on it can be seen
  if (paleCell > 0.5 && !plain){
    float wl = dot(col, vec3(0.3, 0.55, 0.15));
    if (wl > 0.35) col *= (0.35 + (wl - 0.35) / (1.0 + (wl - 0.35) * 1.8)) / wl * mix(1.0, 0.66 + 0.34 * smoothstep(0.0, 0.9, hgt), clamp(wl - 0.35, 0.0, 1.0) * decor);
  }
  // focus
  { float k = 1.0 - recede; float lum = dot(col, vec3(0.3, 0.55, 0.15)); col = mix(col, vec3(lum) * vec3(0.9, 0.95, 1.0), k * 0.7) * mix(1.0, paleCell > 0.5 ? 0.10 : 0.3, k); }   // the white glass is so bright that it has further to go
  col *= 1.0 + 0.45 * lift;
  // where a name stands the enamel is fired deeper, in its own colour, but for a light edge along the wire: it is read on the glass itself.
  // However bright the light is, it stays so deep that ivory letters stand 4.5:1 on it. White glass is fired deeper only under the name of a book:
  // the names in it are dark, and however little light there is, it stays so light that they can be read. A colour that is nearly grey is
  // fired longest: deep, it would look black beside the others.
  float deep = paleCell > 0.5 && ink > 0.01 ? 0.0 : max(under, ink), named = dot(col, vec3(0.2126, 0.7152, 0.0722));
  if (deep > 0.01){
    vec3 src = mix(max(col, 0.0), max(base, 0.0), uNight * 0.85);
    vec3 hue = src / max(max(src.r, max(src.g, src.b)), 1e-4);
    hue = pow(hue, vec3(mix(2.6, 1.2, smoothstep(0.25, 0.7, 1.0 - min(hue.r, min(hue.g, hue.b))))));
    float edge = mix(1.0, smoothstep(0.02, 0.13, gD / max(inPx, 1.0)), smoothstep(12.0, 26.0, inPx) * (1.0 - under));
    float namedAt = max(named, 0.026 * uNight * recede);
    col = mix(col, hue * 0.055 * (1.0 - exp(-namedAt / 0.055)) / max(dot(hue, vec3(0.2126, 0.7152, 0.0722)), 1e-3), min(deep * 1.25, 1.0) * edge);
  } else if (ink > 0.01) col += max(0.3 * recede - named, 0.0) * min(ink * 1.25, 1.0);
  // animated glazier's sweep frontier: warm kiln / foil gleam along the wave as panes are restored
  float sweepFront = 0.0;
  vec3 sweepFoil = vec3(0.0);
  if (uSweep.w > 0.5 && decor > 0.01){
    float span = max(uBounds.z - uBounds.x, 1e-3);
    float sd = length(vW - uSweep.yz) / span;
    sweepFront = exp(-pow((sd - uSweep.x) * 18.0, 2.0));
    sweepFoil = uSweep.w < 1.5 ? vec3(0.96, 0.54, 0.28) : uSweep.w < 2.5 ? vec3(0.84, 0.90, 0.96) : vec3(0.42, 0.94, 0.80);
    col += sweepFoil * sweepFront * (0.20 + 0.38 * (1.0 - hgt)) * decor;
  }

  // ---- pearl: a real record (there is a text behind it)
  if (h2.z > 0.5 && !plain){
    float pr = clamp(inPx * 0.10, 1.1, 5.5);
    vec2 pc = inc + vec2(0.0, inR * (ink > 0.01 ? 0.78 : 0.0));
    float pd = length(vW - pc) * uZoom;
    float pa = (1.0 - smoothstep(pr - 0.6, pr + 0.6, pd)) * (1.0 - under);
    if (pa > 0.0){
      float z = sqrt(max(0.0, 1.0 - (pd / pr) * (pd / pr)));
      vec3 pearlLit = vec3(0.92, 0.9, 0.84) * (0.55 + 0.6 * z) + pow(z, 18.0) * 0.6;
      vec3 pearlFlat = vec3(0.86, 0.84, 0.78);
      vec3 pc3 = mix(pearlFlat, pearlLit, decor) * recede * mix(0.1, 1.0, lit);
      float ring = smoothstep(pr - 1.4, pr - 0.4, pd) * (1.0 - decor) * 0.6;
      col = mix(col, mix(pc3, vec3(0.05), ring), pa);
    }
  }

  // ---- the restorer's mark: a small etched lozenge low in each pane an agent arranged (seen when panes are big enough)
  if (agentId > 0 && !plain && inPx > 26.0){
    vec2 mp = (vW - (inc + vec2(inR * 0.5, -inR * 0.62))) * uZoom;
    float s = clamp(inPx * 0.06, 3.0, 7.0);
    float dz = abs(abs(mp.x) + abs(mp.y) * 1.6 - s);
    float m = (1.0 - smoothstep(0.35, 1.1, dz));
    vec3 foil = agentId == 1 ? vec3(0.95, 0.55, 0.35) : agentId == 2 ? vec3(0.85, 0.9, 0.95) : vec3(0.45, 0.95, 0.8);
    col = mix(col, foil * mix(0.85, 1.4, decor), m * mix(0.45, 0.85, ar.a) * (1.0 - ar.g * 0.65));
  }

  // ---- lead: rounded H-came with burnished pewter sheen and fine draw/milling tool marks close up
  if (gD < 0.7){
    float u = clamp(dNear / max(hwNear, 0.3), 0.0, 1.0);    // 0 at the came's heart, 1 at its flange
    float z = sqrt(max(0.0, 1.0 - u * u));
    vec3 leadFlat = vec3(0.022, 0.020, 0.020);
    // light from the room: a dull pewter sheen down the rounded came, with fine longitudinal tool marks at close zoom
    vec3 n3 = normalize(vec3(nNear * (u) * 1.15, max(z, 0.18)));
    float sh = pow(max(dot(n3, normalize(vec3(-0.4, 0.5, 0.75))), 0.0), 5.5);
    vec2 tang = vec2(-nNear.y, nNear.x);
    float tool = 0.82 + 0.36 * vnoise(vec2(dot(vW, tang) * uZoom * 0.045, u * 12.0));
    float beadGroove = 1.0 - 0.25 * smoothstep(0.78, 0.98, u) * smoothstep(1.8, 4.0, hwNear);
    vec3 leadLit = (vec3(0.018, 0.017, 0.018) + vec3(0.15, 0.145, 0.14) * sh * mix(1.0, tool, smoothstep(1.8, 4.5, hwNear)) * smoothstep(0.85, 2.4, hwNear)) * beadGroove;
    vec3 lc = mix(leadFlat, leadLit, decor);
#ifdef HAS_LEAD
    { float strong = clsNear < 0.5 || (clsNear > 2.5 && clsNear < 3.5) ? 1.0 : clsNear > 1.5 && clsNear < 2.5 ? 0.5 : 0.0; vec3 madeColour = vec3(0.2, 0.0, 0.0);
      MADE_LEAD
      lc = f_light(madeColour) * (0.30 + 0.75 * z + 1.1 * sh * smoothstep(0.85, 2.4, hwNear)); }
#endif
    // hovered or held cell: its own came turns to pale pewter
    lc = mix(lc, vec3(0.55, 0.56, 0.58), st.a * smoothstep(0.0, 0.6, z) * 0.85);
    lc += max(uNight, uWeather.w * 0.65) * vec3(0.20, 0.14, 0.08) * sh * smoothstep(0.85, 2.4, hwNear) * decor;
    // cathedral shafts & wet rain catch the lead shoulder
    if (shaftBeam > 0.01) lc += vec3(0.16, 0.11, 0.05) * shaftBeam * uWeather.x * (0.35 + 0.65 * z) * decor;
    if (uWeather.y > 0.01) lc += vec3(0.14, 0.19, 0.26) * uWeather.y * (sh * 0.8 + rainGlint * 0.55) * decor;
    // kiln: forged blackbody cloisons — heavy bloom/lot metal walls glow incandescent cherry-copper near the hearth core;
    // plain kiln-bed seams stay deep blackened forge-iron so blooms glow like hot enamel wells on dark volcanic firebrick
    if (uCraft.x > 0.001 && decor > 0.01){
      float spK = max(uBounds.z - uBounds.x, 1e-3);
      vec2 hCenter = uSpot.z > 1e-3 ? uSpot.xy : vec2((uBounds.x + uBounds.z) * 0.5, mix(uBounds.y, uBounds.w, 0.42));
      vec2 hdK = (vW - hCenter) / spK;
      float kH = clamp(exp(-dot(hdK, hdK) * 2.2) * 0.85 + 0.12 + (fbm(vW / spK * 3.6) - 0.5) * 0.20, 0.10, 1.0);
      float forgeGrain = 0.78 + 0.44 * vnoise(vec2(dot(vW, tang) * uZoom * 0.07, u * 8.0));
      float isBloomWall = clsNear > 2.5 && clsNear < 3.5 ? 1.0 : 0.0;
      float isLotWall = clsNear > 1.5 && clsNear < 2.5 ? 1.0 : 0.0;
      float wallBoost = plain ? 0.10 * pow(kH, 1.6) : (isBloomWall > 0.5 ? 1.35 : isLotWall > 0.5 ? 0.92 : mix(0.28, 0.72, smoothstep(5.0, 18.0, inPx)));
      vec3 forgeCol = mix(vec3(0.28, 0.06, 0.015), vec3(0.98, 0.38, 0.08), pow(kH, 1.1));
      forgeCol = mix(forgeCol, vec3(1.42, 0.88, 0.34), smoothstep(0.60, 0.96, kH) * pow(z, 1.8));
      vec3 kilnMetal = vec3(0.014, 0.008, 0.006) + forgeCol * (0.24 + 0.82 * pow(z, 1.2)) * forgeGrain * wallBoost;
      lc = mix(lc, kilnMetal, uCraft.x * decor);
    }
    // clerestory: crisp backlit silhouetted wrought-lead armature on blooms & lots, lighter delicate pewter leading inside frosted quarries
    if (uCraft.y > 0.001 && decor > 0.01){
      float skyGraze = pow(clamp(u, 0.0, 1.0), 3.0) * smoothstep(0.85, 2.2, hwNear);
      vec3 heavyLead = vec3(0.008, 0.009, 0.011) + vec3(0.11, 0.12, 0.14) * skyGraze + vec3(0.035, 0.038, 0.042) * sh;
      vec3 quarryLead = vec3(0.10, 0.098, 0.094) + vec3(0.14, 0.14, 0.13) * z;
      vec3 clereLead = (plain && clsNear > 3.5) ? quarryLead : heavyLead;
      lc = mix(lc, clereLead, uCraft.y * decor);
    }
    // a restorer's work is made distinguishable: glass an agent re-leaded, refired or veiled is set in foil, not lead,
    // and each agent's foil has its own metal (Claude copper, Codex tin, Antigravity verdigris). It survives D.
    // ar.a carries foil strength: 1.0 for focal changes, ~0.28 for whole-window changes (lighter treatment across inner cames).
    if (agentId > 0 && ar.a > 0.01){
      float fw = ar.a;
      vec3 foil = agentId == 1 ? vec3(0.62, 0.26, 0.10) : agentId == 2 ? vec3(0.42, 0.46, 0.51) : vec3(0.18, 0.56, 0.47);
      float bead = 0.78 + 0.22 * sin((vW.x + vW.y) * uZoom * 0.35);
      vec3 fl = foil * (0.38 + 0.72 * z) * mix(1.0, bead, decor) + foil * pow(z, 8.0) * 0.5 * decor;
      float edgeMask = fw < 0.5 ? (clsNear > 2.5 && clsNear < 3.5 ? 1.0 : 0.22) : 1.0;
      // on dense tiny inner cames of white opal glass at far zoom, taper warm foil hairlines so they never optically dye opal peach,
      // while keeping full foil on bloom/lot boundaries and every close-up pane
      if (paleCell > 0.5 && clsNear < 1.5 && agentId == 1) edgeMask *= mix(0.22, 1.0, smoothstep(6.0, 16.0, inPx));
      float mixK = mix(0.24, 0.92, fw) * edgeMask;
      if (ar.g > 0.0) mixK *= mix(1.0, 0.26, ar.g);
      lc = mix(lc, fl, mixK);
    }
    lc *= 1.0 - 0.6 * under;
    if (sweepFront > 0.01) lc += sweepFoil * sweepFront * (0.45 + 0.55 * z) * decor;
    float aa = smoothstep(0.65, -0.55, gD);
    col = mix(col, lc, aa);
  }
  o = vec4(col, 1.0);
}`;

// ---- seams: gold wire along the leading (instanced segments)
const SEAM_VS = `#version 300 es
precision highp float;
in vec2 aCorner; in vec4 aSeg; in vec4 aOff; in float aSeam;
uniform vec2 uCenter; uniform float uZoom; uniform vec2 uRes; uniform float uDpr;
uniform sampler2D uSeams;
out vec2 vLocal; out float vLen; out float vS0; out float vS1; flat out int vSeam; out float vHW;
vec4 seamT(int s, int k){ int i = s * 2 + k; return texelFetch(uSeams, ivec2(i & 1023, i >> 10), 0); }
void main(){
  int s = int(aSeam + 0.5); vSeam = s;
  vec4 p0 = seamT(s, 0);
  float hw = p0.z * 0.5 * uDpr + 1.6;
  vec2 a = (aSeg.xy - uCenter) * uZoom + uRes * 0.5;
  vec2 b = (aSeg.zw - uCenter) * uZoom + uRes * 0.5;
  vec2 d = b - a; float l = length(d); vec2 dir = l > 1e-4 ? d / l : vec2(1.0, 0.0); vec2 nrm = vec2(-dir.y, dir.x);
  a += nrm * aOff.x * uDpr; b += nrm * aOff.y * uDpr;
  d = b - a; l = length(d); dir = l > 1e-4 ? d / l : dir; nrm = vec2(-dir.y, dir.x);
  vec2 p = mix(a, b, aCorner.x) + dir * (aCorner.x * 2.0 - 1.0) * hw + nrm * aCorner.y * hw;
  vLocal = vec2(dot(p - a, dir), aCorner.y * hw);
  vLen = l; vS0 = aOff.z; vS1 = aOff.w; vHW = hw;
  gl_Position = vec4(p / uRes * 2.0 - 1.0, 0.0, 1.0);
}`;
const SEAM_FS = `#version 300 es
precision highp float; precision highp int;
in vec2 vLocal; in float vLen; in float vS0; in float vS1; flat in int vSeam; in float vHW;
uniform sampler2D uSeams; uniform float uZoom, uDecor, uTime, uDpr, uSetAlpha, uNight, uGlint;
uniform vec4 uCraft;
uniform int uComposed;   // 1: an agent composed them (tieOf); 0: gold, and broken silver
${TIES}
out vec4 o;

uniform vec4 uNameR[32]; uniform float uNameA[32]; uniform int uNameN;
// wires and glow end softly before a name
float nameMask(vec2 fc){
  float m = 0.0;
  for (int k = 0; k < 32; k++){
    if (k >= uNameN) break;
    vec4 r = uNameR[k];
    vec2 q = abs(fc - r.xy) - r.zw;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    m = max(m, (1.0 - smoothstep(-1.0, 6.0, d)) * uNameA[k]);
  }
  return m;
}
vec4 seamT(int s, int k){ int i = s * 2 + k; return texelFetch(uSeams, ivec2(i & 1023, i >> 10), 0); }
void main(){
  vec4 p0 = seamT(vSeam, 0), p1 = seamT(vSeam, 1);
  float style = p0.x, metal = p0.y, w = p0.z * uDpr, conf = p0.w;
  float reveal = p1.x, alpha = p1.y * uSetAlpha;
  if (alpha <= 0.002) discard;
  float t = clamp(vLocal.x, 0.0, vLen);
  float f = vLen > 1e-4 ? t / vLen : 0.0;
  float sW = mix(vS0, vS1, f);                 // world arc length
  if (sW >= reveal) discard;
  float sPx = sW * uZoom;                       // px arc length
  float across = vLocal.y;
  float r = w * 0.5;
  float dCap = length(vec2(vLocal.x - t, across)); // capsule distance to the segment
  float d = dCap - r;
  float shadeMod = 1.0;
  bool agent = metal > 1.5;
  if (style > 1.5 && style < 2.5){ // beaded wire
    float P = max(w * 2.0, 5.0);
    float m = mod(sPx, P) - P * 0.5;
    float db = length(vec2(m, across)) - r * 1.12;
    float dc = abs(across) - r * 0.45;
    d = min(db, max(dc, dCap - r));
  } else if (style > 2.5 && style < 3.5){ // twisted cable (a bridge)
    shadeMod = 0.72 + 0.28 * sin((sPx + across * 1.3) * 6.2832 / max(w * 1.25, 3.0));
  } else if (style > 3.5){ // stranded cable (an aggregate)
    shadeMod = 0.85 + 0.15 * sin(across / max(r, 0.5) * 9.0);
  }
  if (agent){ // broken: an agent laid it; gaps widen as its confidence falls
    float P = max(w * 3.4, 7.0);
    float duty = mix(0.22, 0.8, clamp(conf, 0.0, 1.0));
    float m = mod(sPx, P);
    float L = duty * P;
    float mm = clamp(m, r, max(r, L - r));
    float dd = length(vec2(m - mm, across)) - r;
    d = max(d, dd);
  }
  float aa = 1.0 - smoothstep(-0.6, 0.6, d);
  float halo = (1.0 - smoothstep(0.4, 2.6, d)) * 0.8;
  // in sunlit clerestory, widen & deepen the dark lead groove so gold and broken white-gold seams stay razor-sharp on bright frosted glass
  if (uCraft.y > 0.001){
    float cHalo = (1.0 - smoothstep(0.5, 3.6, d)) * 0.98;
    halo = mix(halo, max(halo, cHalo), uCraft.y * uDecor);
  }
  vec3 gold = metal < 0.5 ? vec3(1.0, 0.70, 0.18) : metal < 1.5 ? vec3(1.0, 0.50, 0.16) : vec3(0.82, 0.88, 0.86);
  // in clerestory, enrich antique burnished gold and crisp slate-silver for broken agent strands against bright sky
  if (uCraft.y > 0.001){
    vec3 clGold = metal < 0.5 ? vec3(0.96, 0.64, 0.12) : metal < 1.5 ? vec3(0.92, 0.36, 0.10) : vec3(0.92, 0.96, 1.0);
    gold = mix(gold, clGold, uCraft.y * uDecor);
  }
  if (uComposed == 1) { vec4 tie = tieOf(p1.w, agent); gold = tie.rgb; alpha *= tie.a; }
  float n = clamp(across / max(r, 0.5), -1.0, 1.0);
  float z = sqrt(max(0.0, 1.0 - n * n));
  vec3 lit = gold * (0.22 + 1.05 * z) * shadeMod + gold * vec3(1.0, 0.9, 0.7) * pow(z, 10.0) * 0.6 * smoothstep(0.0, 1.0, n + 0.6);
  vec3 flat3 = gold * 0.95;
  // metal catches: a glint runs along the wire as the light moves (decoration), and by night or kiln the gold holds the light
  float gl = pow(max(0.0, sin(sPx * 0.011 + uGlint + float(vSeam) * 1.7)), 60.0) * pow(z, 3.0);
  float litGain = mix(1.05, 1.3, max(uNight, uCraft.x * 0.85));
  vec3 c = mix(flat3, lit * litGain + vec3(1.0, 0.92, 0.75) * gl * (1.6 + 0.7 * uCraft.x), uDecor);
  // the head of a seam being laid glows briefly (part of the laying, which replays a real relation)
  if (reveal < p1.z - 1e-3){ float hd = (reveal - sW) * uZoom; c += vec3(1.0, 0.9, 0.6) * exp(-hd * 0.12) * 1.5; }
  float outA = max(aa, halo);
  vec3 outC = mix(vec3(0.0), c, aa / max(outA, 1e-4));
  o = vec4(outC * outA, outA) * alpha * (1.0 - nameMask(gl_FragCoord.xy));   // cables pass under the names, broken
}`;

// ---- studs: brass bosses where a seam ends in a cell
const STUD_VS = `#version 300 es
precision highp float;
in vec2 aCorner; in vec4 aStud; // x, y, radius px, metal
in float aAlpha;
uniform vec2 uCenter; uniform float uZoom; uniform vec2 uRes; uniform float uDpr;
out vec2 vUv; out float vR; out float vMetal; out float vA;
void main(){
  vec2 c = (aStud.xy - uCenter) * uZoom + uRes * 0.5;
  float r = aStud.z * uDpr + 1.5;
  vUv = (aCorner * 2.0 - 1.0) * r; vR = aStud.z * uDpr; vMetal = aStud.w; vA = aAlpha;
  gl_Position = vec4((c + vUv) / uRes * 2.0 - 1.0, 0.0, 1.0);
}`;
const STUD_FS = `#version 300 es
precision highp float;
in vec2 vUv; in float vR; in float vMetal; in float vA;
uniform float uDecor, uSetAlpha;
uniform vec4 uCraft;
out vec4 o;

uniform vec4 uNameR[32]; uniform float uNameA[32]; uniform int uNameN;
// wires and glow end softly before a name
float nameMask(vec2 fc){
  float m = 0.0;
  for (int k = 0; k < 32; k++){
    if (k >= uNameN) break;
    vec4 r = uNameR[k];
    vec2 q = abs(fc - r.xy) - r.zw;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    m = max(m, (1.0 - smoothstep(-1.0, 6.0, d)) * uNameA[k]);
  }
  return m;
}
void main(){
  float d = length(vUv);
  float a = 1.0 - smoothstep(vR - 0.6, vR + 0.6, d);
  float halo = (1.0 - smoothstep(vR, vR + mix(1.6, 2.8, uCraft.y * uDecor), d)) * mix(0.6, 0.95, uCraft.y * uDecor);
  vec3 gold = vMetal < 0.5 ? vec3(1.0, 0.66, 0.16) : vMetal < 1.5 ? vec3(1.0, 0.42, 0.20) : vec3(0.80, 0.84, 0.80);
  float z = sqrt(max(0.0, 1.0 - (d / max(vR, 0.5)) * (d / max(vR, 0.5))));
  vec2 hl = vUv / max(vR, 0.5) - vec2(-0.35, 0.35);
  vec3 lit = gold * (0.35 + 0.8 * z) + vec3(1.0, 0.96, 0.85) * exp(-dot(hl, hl) * 9.0) * 0.9;
  float rim = smoothstep(vR - 1.2, vR - 0.2, d);
  vec3 flat3 = mix(gold, gold * 0.45, rim);
  vec3 c = mix(flat3, lit * 1.3, uDecor);
  float A = max(a, halo) * vA * uSetAlpha * (1.0 - nameMask(gl_FragCoord.xy));
  o = vec4(mix(vec3(0.0), c, a / max(max(a, halo), 1e-4)) * A, A);
}`;

// ---- post
const QUAD_VS = `#version 300 es
precision highp float; out vec2 vUv;
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); vUv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
const BRIGHT_FS = `#version 300 es
precision highp float; in vec2 vUv; uniform sampler2D uTex; uniform vec2 uTexel; out vec4 o;
void main(){ vec3 s = vec3(0.0);
  for (int y = -1; y <= 1; y += 2) for (int x = -1; x <= 1; x += 2) s += texture(uTex, vUv + vec2(x, y) * uTexel).rgb;
  s *= 0.25; float l = max(s.r, max(s.g, s.b)); o = vec4(s * smoothstep(0.85, 2.2, l), 1.0); }`;
const BLUR_FS = `#version 300 es
precision highp float; in vec2 vUv; uniform sampler2D uTex; uniform vec2 uDir; out vec4 o;
void main(){ vec3 s = texture(uTex, vUv).rgb * 0.227;
  s += (texture(uTex, vUv + uDir * 1.385).rgb + texture(uTex, vUv - uDir * 1.385).rgb) * 0.316;
  s += (texture(uTex, vUv + uDir * 3.231).rgb + texture(uTex, vUv - uDir * 3.231).rgb) * 0.070;
  o = vec4(s, 1.0); }`;
const COMP_FS = `#version 300 es
precision highp float; in vec2 vUv; uniform sampler2D uScene, uBloom1, uBloom2; uniform float uBloomK, uExposure, uDecor; uniform vec4 uCraft; out vec4 o;
uniform vec4 uNameR[32]; uniform float uNameA[32]; uniform int uNameN;
// wires and glow end softly before a name
float nameMask(vec2 fc){
  float m = 0.0;
  for (int k = 0; k < 32; k++){
    if (k >= uNameN) break;
    vec4 r = uNameR[k];
    vec2 q = abs(fc - r.xy) - r.zw;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    m = max(m, (1.0 - smoothstep(-1.0, 6.0, d)) * uNameA[k]);
  }
  return m;
}
float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main(){
  vec3 c = texture(uScene, vUv).rgb;
  vec3 b = texture(uBloom1, vUv).rgb * 0.6 + texture(uBloom2, vUv).rgb * 0.8;
  c += b * uBloomK * (1.0 + 0.30 * uCraft.x - 0.25 * uCraft.y) * (1.0 - nameMask(gl_FragCoord.xy));
  vec3 m = mix(c * 1.0, aces(c * uExposure), uDecor);
  vec2 q = vUv - 0.5; m *= mix(1.0, 1.0 - dot(q, q) * mix(0.55, 0.22, uCraft.y), uDecor);
  m = pow(m, vec3(1.0 / 2.2));
  m += (h(gl_FragCoord.xy) - 0.5) / 255.0;
  o = vec4(m, 1.0);
}`;

// The programs are begun as soon as the canvas is there, while the archive is still on its way (index.html).
const NO_CRAFT = { uCraft: 'vec4(0.0)', uWeather: 'vec4(0.0)', uSpotOn: '0.0' };   // what only an arrangement changes
const none = (v) => !v || v.every((x) => x === 0);
const early = (() => {
  const canvas = document.getElementById('gl');
  const gl = canvas && canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const hasFloatRT = !!gl.getExtension('EXT_color_buffer_float');
  gl.getExtension('OES_texture_float_linear');
  return { canvas, gl, hasFloatRT, programs: beginPrograms(gl, {
    glass: [GLASS_VS, GLASS_FS, NO_CRAFT],
    seam: [SEAM_VS, SEAM_FS],
    stud: [STUD_VS, STUD_FS],
    bright: [QUAD_VS, BRIGHT_FS],
    blur: [QUAD_VS, BLUR_FS],
    comp: [QUAD_VS, COMP_FS],
  }) };
})();
function dataTex(gl, w, h, internal, format, type, data, filter) {
  const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter || gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter || gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
  return t;
}

export async function createRenderer() {
  if (!early) return null;
  const { canvas, gl, hasFloatRT, programs } = early;
  const timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2');
  const P = await programs.ready();
  const emptyVao = gl.createVertexArray();
  const R = { gl, P, hasFloatRT, timerExt, sets: {}, gpuMs: 0, queries: [] };

  // ---------------------------------------------------------------- upload the window
  function packWindowBuffers(W) {
    if (W.gpu) return W.gpu;
    const S = W.S;
    let EC = 0; for (let i = 0; i < S; i++) EC += W.polys[i].length / 3;
    const eRows = Math.ceil(EC / TEXW) + 1;
    const eData = new Float32Array(TEXW * eRows * 4);
    const cRows = Math.ceil(S * 4 / TEXW) + 1;
    const cData = new Float32Array(TEXW * cRows * 4);
    let triCount = 0; for (let i = 0; i < S; i++) { const m = W.polys[i].length / 3; if (m >= 3) triCount += m; }
    const vb = new Float32Array(triCount * 3 * 3);
    let eo = 0, vo = 0;
    for (let i = 0; i < S; i++) {
      const p = W.polys[i]; const m = p.length / 3;
      const isRec = i < W.N;
      for (let k = 0; k < m; k++) {
        const q = (eo + k) * 4;
        eData[q] = p[k * 3]; eData[q + 1] = p[k * 3 + 1]; eData[q + 2] = W.leadClass(i, p[k * 3 + 2]); eData[q + 3] = p[k * 3 + 2];
      }
      const c = i * 16;
      cData[c] = eo; cData[c + 1] = m; cData[c + 2] = W.incX[i]; cData[c + 3] = W.incY[i];
      cData[c + 4] = W.col[i * 3]; cData[c + 5] = W.col[i * 3 + 1]; cData[c + 6] = W.col[i * 3 + 2]; cData[c + 7] = W.incR[i];
      cData[c + 8] = isRec ? W.prov[i] : 5; cData[c + 9] = isRec ? W.type[i] : -1; cData[c + 10] = isRec ? W.real[i] : 0; cData[c + 11] = isRec ? W.yearF[i] : 0;
      cData[c + 12] = isRec ? W.cl[i] : -1; cData[c + 13] = isRec ? W.lot[i] : -1; cData[c + 14] = isRec ? (W.isHead[i] ? 1 : 0) + (W.opal && W.opal[W.cl[i]] ? 2 : 0) : 0; cData[c + 15] = ((i * 2654435761) >>> 0) / 4294967296;
      if (m >= 3) {
        const ix = W.incX[i], iy = W.incY[i];
        for (let k = 0; k < m; k++) {
          const k2 = (k + 1) % m;
          vb[vo++] = ix; vb[vo++] = iy; vb[vo++] = i;
          vb[vo++] = p[k * 3]; vb[vo++] = p[k * 3 + 1]; vb[vo++] = i;
          vb[vo++] = p[k2 * 3]; vb[vo++] = p[k2 * 3 + 1]; vb[vo++] = i;
        }
      }
      eo += m;
    }
    return { eData, eRows, cData, cRows, vb, triCount };
  }
  const makeGlassVao = (vb) => {
    const vao = gl.createVertexArray(); gl.bindVertexArray(vao);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, vb, gl.STATIC_DRAW);
    const lp = gl.getAttribLocation(P.glass.p, 'aPos'), lc = gl.getAttribLocation(P.glass.p, 'aCell');
    gl.enableVertexAttribArray(lp); gl.vertexAttribPointer(lp, 2, gl.FLOAT, false, 12, 0);
    gl.enableVertexAttribArray(lc); gl.vertexAttribPointer(lc, 1, gl.FLOAT, false, 12, 8);
    gl.bindVertexArray(null);
    return { vao, buf };
  };
  R.upload = (W, staged = null) => {
    // a re-leaded window replaces the old glass: free what the old one held
    for (const t of ['edgeTex', 'cellTex', 'stateTex', 'arrTex']) if (R[t]) { gl.deleteTexture(R[t]); R[t] = null; }
    if (R.glassVao) { gl.deleteVertexArray(R.glassVao); gl.deleteBuffer(R.glassBuf); }
    const S = W.S;
    const G = staged ? staged.G : packWindowBuffers(W);
    R.edgeTex = staged ? staged.edgeTex : dataTex(gl, TEXW, G.eRows, gl.RGBA32F, gl.RGBA, gl.FLOAT, G.eData);
    R.cellTex = staged ? staged.cellTex : dataTex(gl, TEXW, G.cRows, gl.RGBA32F, gl.RGBA, gl.FLOAT, G.cData);
    R.stateRows = Math.ceil(S / TEXW) + 1;
    R.stateData = new Uint8Array(TEXW * R.stateRows * 4);
    for (let i = 0; i < S; i++) { R.stateData[i * 4] = 128; }
    R.stateTex = staged ? staged.stateTex : dataTex(gl, TEXW, R.stateRows, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, R.stateData);
    R.arrData = new Uint8Array(TEXW * R.stateRows * 4);
    R.arrTex = staged ? staged.arrTex : dataTex(gl, TEXW, R.stateRows, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, R.arrData);
    R.cData = G.cData; R.cRows = G.cRows; R.recRows = Math.min(G.cRows, Math.ceil(W.N * 4 / TEXW) + 1);
    const gv = staged ? staged.gv : makeGlassVao(G.vb);
    R.glassVao = gv.vao; R.glassBuf = gv.buf;
    R.glassCount = G.triCount * 3;
    if (!R.seamTex) {
      // seam param texture: 1024 wide, 2 texels per seam, 4096 seams
      R.seamData = new Float32Array(1024 * 8 * 4);
      R.seamTex = dataTex(gl, 1024, 8, gl.RGBA32F, gl.RGBA, gl.FLOAT, R.seamData);
    }
    if (R.corner) return;                                     // the seam quads are shared by every window
    R.corner = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, R.corner);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, -1, 1, -1, 0, 1, 1, 1]), gl.STATIC_DRAW);
    R.cornerQ = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, R.cornerQ);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  };
  // spread a re-leaded window's GPU texture & VBO uploads across 3 frames so the animation loop never hitches
  R.stageUpload = async (W, isCancelled) => {
    const raf = () => new Promise((res) => requestAnimationFrame(res));
    const G = packWindowBuffers(W);
    const S = W.S;
    const stateRows = Math.ceil(S / TEXW) + 1;
    const edgeTex = dataTex(gl, TEXW, G.eRows, gl.RGBA32F, gl.RGBA, gl.FLOAT, G.eData);
    await raf();
    if (isCancelled && isCancelled()) { gl.deleteTexture(edgeTex); return null; }
    const cellTex = dataTex(gl, TEXW, G.cRows, gl.RGBA32F, gl.RGBA, gl.FLOAT, G.cData);
    await raf();
    if (isCancelled && isCancelled()) { gl.deleteTexture(edgeTex); gl.deleteTexture(cellTex); return null; }
    const gv = makeGlassVao(G.vb);
    const stInit = new Uint8Array(TEXW * stateRows * 4);
    for (let i = 0; i < S; i++) stInit[i * 4] = 128;
    const stateTex = dataTex(gl, TEXW, stateRows, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, stInit);
    const arrTex = dataTex(gl, TEXW, stateRows, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(TEXW * stateRows * 4));
    return { G, edgeTex, cellTex, gv, stateTex, arrTex };
  };
  R.discardStaged = (st) => {
    if (!st) return;
    gl.deleteTexture(st.edgeTex); gl.deleteTexture(st.cellTex); gl.deleteTexture(st.stateTex); gl.deleteTexture(st.arrTex);
    gl.deleteVertexArray(st.gv.vao); gl.deleteBuffer(st.gv.buf);
  };
  R.uploadState = () => {
    gl.bindTexture(gl.TEXTURE_2D, R.stateTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEXW, R.stateRows, gl.RGBA, gl.UNSIGNED_BYTE, R.stateData);
  };
  R.uploadArr = () => {
    gl.bindTexture(gl.TEXTURE_2D, R.arrTex); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEXW, R.stateRows, gl.RGBA, gl.UNSIGNED_BYTE, R.arrData);
  };
  // refiring: new enamel colours for the panes (linear rgb per site), the rest of the cell record untouched
  R.uploadColours = (col) => {
    const d = R.cData; const S = col.length / 3;
    for (let i = 0; i < S; i++) { d[i * 16 + 4] = col[i * 3]; d[i * 16 + 5] = col[i * 3 + 1]; d[i * 16 + 6] = col[i * 3 + 2]; }
    const rows = R.recRows || R.cRows;
    gl.bindTexture(gl.TEXTURE_2D, R.cellTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEXW, rows, gl.RGBA, gl.FLOAT, d);
  };
  /** When each came: years, or days for somebody who looks back. */
  R.uploadCame = (when) => {
    const d = R.cData, n = when.length;
    for (let i = 0; i < n; i++) d[i * 16 + 11] = when[i];
    gl.bindTexture(gl.TEXTURE_2D, R.cellTex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, TEXW, R.recRows || R.cRows, gl.RGBA, gl.FLOAT, d);
  };
  R.uploadSeams = () => {
    gl.bindTexture(gl.TEXTURE_2D, R.seamTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, 8, gl.RGBA, gl.FLOAT, R.seamData);
  };

  // a seam set: segments (instanced) and studs (instanced)
  R.setSeams = (name, segs, studs) => {
    let s = R.sets[name];
    if (!s) {
      s = R.sets[name] = { vao: gl.createVertexArray(), buf: gl.createBuffer(), svao: gl.createVertexArray(), sbuf: gl.createBuffer(), n: 0, ns: 0, alpha: 1 };
      gl.bindVertexArray(s.vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, R.corner);
      let l = gl.getAttribLocation(P.seam.p, 'aCorner'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, s.buf);
      l = gl.getAttribLocation(P.seam.p, 'aSeg'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 36, 0); gl.vertexAttribDivisor(l, 1);
      l = gl.getAttribLocation(P.seam.p, 'aOff'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 36, 16); gl.vertexAttribDivisor(l, 1);
      l = gl.getAttribLocation(P.seam.p, 'aSeam'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 1, gl.FLOAT, false, 36, 32); gl.vertexAttribDivisor(l, 1);
      gl.bindVertexArray(s.svao);
      gl.bindBuffer(gl.ARRAY_BUFFER, R.cornerQ);
      l = gl.getAttribLocation(P.stud.p, 'aCorner'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 2, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, s.sbuf);
      l = gl.getAttribLocation(P.stud.p, 'aStud'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 20, 0); gl.vertexAttribDivisor(l, 1);
      l = gl.getAttribLocation(P.stud.p, 'aAlpha'); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 1, gl.FLOAT, false, 20, 16); gl.vertexAttribDivisor(l, 1);
      gl.bindVertexArray(null);
    }
    if (segs) { gl.bindBuffer(gl.ARRAY_BUFFER, s.buf); gl.bufferData(gl.ARRAY_BUFFER, segs, gl.DYNAMIC_DRAW); s.n = segs.length / 9; }
    gl.bindBuffer(gl.ARRAY_BUFFER, s.sbuf); gl.bufferData(gl.ARRAY_BUFFER, studs, gl.DYNAMIC_DRAW); s.ns = studs.length / 5;
    return s;
  };

  // ---------------------------------------------------------------- targets
  let rt = null;
  const makeRT = (w, h, hdr) => {
    const tex = dataTex(gl, w, h, hdr ? gl.RGBA16F : gl.RGBA8, gl.RGBA, hdr ? gl.HALF_FLOAT : gl.UNSIGNED_BYTE, null, gl.LINEAR);
    const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return { tex, fb, w, h };
  };
  R.resize = (w, h) => {
    canvas.width = w; canvas.height = h;
    if (rt) for (const k of Object.keys(rt)) { gl.deleteTexture(rt[k].tex); gl.deleteFramebuffer(rt[k].fb); }
    const hw = Math.max(1, w >> 1), hh = Math.max(1, h >> 1), qw = Math.max(1, w >> 2), qh = Math.max(1, h >> 2);
    rt = { scene: makeRT(w, h, hasFloatRT), b1: makeRT(hw, hh, hasFloatRT), b1t: makeRT(hw, hh, hasFloatRT), b2: makeRT(qw, qh, hasFloatRT), b2t: makeRT(qw, qh, hasFloatRT) };
  };

  const nameR = new Float32Array(32 * 4), nameA = new Float32Array(32);
  const setNames = (prog, v) => {
    if (!prog.u.uNameN) return;
    const list = v.names || [], dpr = v.dpr, h = canvas.height; const n = Math.min(32, list.length);
    for (let k = 0; k < n; k++) { const [x0, y0, x1, y1, a] = list[k];
      nameR[k * 4] = (x0 + x1) / 2 * dpr; nameR[k * 4 + 1] = h - (y0 + y1) / 2 * dpr; nameR[k * 4 + 2] = (x1 - x0) / 2 * dpr; nameR[k * 4 + 3] = (y1 - y0) / 2 * dpr; nameA[k] = a; }
    gl.uniform4fv(prog.u.uNameR, nameR); gl.uniform1fv(prog.u.uNameA, nameA); gl.uniform1i(prog.u.uNameN, n);
  };
  // ---------------------------------------------------------------- draw
  /* What an agent composed (../../composed.js), worn instead of the pot colours; null: as it was. */
  R.made = null;
  const change = wardrobe(gl, programs, { glass: [GLASS_VS, withConstants(GLASS_FS, { ...NO_CRAFT, uNight: '0.0' })] });
  R.wear = async (composed, truths) => {
    const ties = composed?.parts.ties && tiesOf(composed, [1, 0.6, 0.16], 1);
    const next = await change(composed, truths); if (next === undefined) return false;
    R.made = next && { ...next, ties }; return true;
  };
  R.draw = (v) => {
    const { cx, cy, zoom, dpr, W: cw, H: ch } = v;
    const w = canvas.width, h = canvas.height;
    let q = null;
    if (timerExt && R.timing) { q = gl.createQuery(); gl.beginQuery(timerExt.TIME_ELAPSED_EXT, q); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, rt.scene.fb); gl.viewport(0, 0, w, h);
    gl.clearColor(0.0022, 0.0021, 0.0023, 1); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.BLEND);
    const zp = zoom * dpr;
    // glass
    const G = R.made ? R.made.glass : programs.pick('glass', none(v.craft) && none(v.weather) && !v.spotOn); gl.useProgram(G.p);
    if (R.made) dress(gl, R.made, G, v.time, v.reduced);
    gl.uniform2f(G.u.uCenter, cx, cy); gl.uniform1f(G.u.uZoom, zp); gl.uniform2f(G.u.uRes, w, h);
    gl.uniform1f(G.u.uTime, v.time); gl.uniform1f(G.u.uDecor, v.decor); gl.uniform1f(G.u.uYear, v.year); gl.uniform1f(G.u.uBack, v.back ? 1 : 0);
    gl.uniform1f(G.u.uMeanR, v.meanR); gl.uniform2f(G.u.uSun, v.sun[0], v.sun[1]); gl.uniform4f(G.u.uBounds, ...v.bounds);
    gl.uniform1f(G.u.uLeadScale, v.leadScale || 1); setNames(G, v);
    const Lh = v.light || { day: 1, sunK: 1, night: 0, sky: [1, 0.95, 0.88], sunTint: [1, 0.82, 0.55] };
    gl.uniform1f(G.u.uDay, Lh.day); gl.uniform1f(G.u.uSunK, Lh.sunK); gl.uniform1f(G.u.uNight, Lh.night); gl.uniform3f(G.u.uSkyTint, ...Lh.sky); gl.uniform3f(G.u.uSunTint, ...Lh.sunTint);
    const Wth = v.weather || [0, 0, 0, 0];
    gl.uniform4f(G.u.uWeather, Wth[0], Wth[1], Wth[2], Wth[3]);
    const Cr = v.craft || [0, 0, 0, 0];
    gl.uniform4f(G.u.uCraft, Cr[0], Cr[1], Cr[2], Cr[3]);
    const Sp = v.spot || [0, 0, 0];
    gl.uniform3f(G.u.uSpot, Sp[0], Sp[1], Sp[2]);
    const Sw = v.sweep || [-1, 0, 0, 0];
    gl.uniform4f(G.u.uSweep, Sw[0], Sw[1], Sw[2], Sw[3]);
    gl.uniform1f(G.u.uSpotOn, v.spotOn || 0);
    gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, R.arrTex); gl.uniform1i(G.u.uArr, 3);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.edgeTex); gl.uniform1i(G.u.uEdges, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, R.cellTex); gl.uniform1i(G.u.uCells, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, R.stateTex); gl.uniform1i(G.u.uState, 2);
    gl.bindVertexArray(R.glassVao); gl.drawArrays(gl.TRIANGLES, 0, R.glassCount);
    // seams and studs
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const S = P.seam; gl.useProgram(S.p);
    gl.uniform2f(S.u.uCenter, cx, cy); gl.uniform1f(S.u.uZoom, zp); gl.uniform2f(S.u.uRes, w, h); gl.uniform1f(S.u.uDpr, dpr);
    gl.uniform1f(S.u.uDecor, v.decor); gl.uniform1f(S.u.uTime, v.time); setNames(S, v);
    gl.uniform4f(S.u.uCraft, Cr[0], Cr[1], Cr[2], Cr[3]); gl.uniform1i(S.u.uComposed, R.made?.ties ? 1 : 0); if (R.made?.ties) gl.uniform4fv(S.u.uTies, R.made.ties);
    gl.uniform1f(S.u.uNight, (v.light && v.light.night) || 0); gl.uniform1f(S.u.uGlint, v.glint || 0);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, R.seamTex); gl.uniform1i(S.u.uSeams, 0);
    for (const name of v.order) { const s = R.sets[name]; if (!s || !s.n || s.alpha <= 0.003) continue; gl.uniform1f(S.u.uSetAlpha, s.alpha); gl.bindVertexArray(s.vao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, s.n); }
    const T = P.stud; gl.useProgram(T.p);
    gl.uniform2f(T.u.uCenter, cx, cy); gl.uniform1f(T.u.uZoom, zp); gl.uniform2f(T.u.uRes, w, h); gl.uniform1f(T.u.uDpr, dpr); gl.uniform1f(T.u.uDecor, v.decor); gl.uniform4f(T.u.uCraft, Cr[0], Cr[1], Cr[2], Cr[3]); setNames(T, v);
    for (const name of v.order) { const s = R.sets[name]; if (!s || !s.ns || s.alpha <= 0.003) continue; gl.uniform1f(T.u.uSetAlpha, s.alpha); gl.bindVertexArray(s.svao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, s.ns); }
    gl.disable(gl.BLEND);
    gl.bindVertexArray(emptyVao);
    // bloom (decoration)
    const bloomK = 0.55 * v.decor;
    if (bloomK > 0.001) {
      const B = P.bright; gl.useProgram(B.p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, rt.b1.fb); gl.viewport(0, 0, rt.b1.w, rt.b1.h);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, rt.scene.tex); gl.uniform1i(B.u.uTex, 0); gl.uniform2f(B.u.uTexel, 0.5 / w, 0.5 / h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const U = P.blur; gl.useProgram(U.p); gl.uniform1i(U.u.uTex, 0);
      const blur = (a, b, tw, th) => {
        gl.bindFramebuffer(gl.FRAMEBUFFER, b.fb); gl.viewport(0, 0, b.w, b.h); gl.bindTexture(gl.TEXTURE_2D, a.tex); gl.uniform2f(U.u.uDir, 1 / tw, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.bindFramebuffer(gl.FRAMEBUFFER, a.fb); gl.viewport(0, 0, a.w, a.h); gl.bindTexture(gl.TEXTURE_2D, b.tex); gl.uniform2f(U.u.uDir, 0, 1 / th); gl.drawArrays(gl.TRIANGLES, 0, 3);
      };
      blur(rt.b1, rt.b1t, rt.b1.w, rt.b1.h);
      // quarter
      gl.bindFramebuffer(gl.FRAMEBUFFER, rt.b2.fb); gl.viewport(0, 0, rt.b2.w, rt.b2.h); gl.bindTexture(gl.TEXTURE_2D, rt.b1.tex); gl.uniform2f(U.u.uDir, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
      blur(rt.b2, rt.b2t, rt.b2.w, rt.b2.h); blur(rt.b2, rt.b2t, rt.b2.w, rt.b2.h);
    }
    // composite
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h);
    const Cp = P.comp; gl.useProgram(Cp.p);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, rt.scene.tex); gl.uniform1i(Cp.u.uScene, 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, rt.b1.tex); gl.uniform1i(Cp.u.uBloom1, 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, rt.b2.tex); gl.uniform1i(Cp.u.uBloom2, 2);
    setNames(Cp, v); gl.uniform1f(Cp.u.uBloomK, bloomK); gl.uniform1f(Cp.u.uExposure, v.exposure || 1.0); gl.uniform1f(Cp.u.uDecor, v.decor); gl.uniform4f(Cp.u.uCraft, Cr[0], Cr[1], Cr[2], Cr[3]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
    if (q) { gl.endQuery(timerExt.TIME_ELAPSED_EXT); R.queries.push(q); }
    // collect finished timer queries
    while (R.queries.length) {
      const q0 = R.queries[0];
      if (!gl.getQueryParameter(q0, gl.QUERY_RESULT_AVAILABLE)) break;
      const disjoint = gl.getParameter(timerExt.GPU_DISJOINT_EXT);
      const ns = gl.getQueryParameter(q0, gl.QUERY_RESULT);
      if (!disjoint) R.gpuMs = R.gpuMs * 0.9 + (ns / 1e6) * 0.1;
      gl.deleteQuery(q0); R.queries.shift();
    }
  };
  return R;
}
