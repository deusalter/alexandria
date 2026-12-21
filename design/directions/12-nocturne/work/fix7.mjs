import fs from 'fs';
const f = 'js/ground.js'; let s = fs.readFileSync(f, 'utf8');
const a = `  vec3 wellN = mix(toLinear(vec3(0.050, 0.055, 0.115)), toLinear(vec3(0.0824, 0.0706, 0.0549)), smoothstep(0.02, 0.35, lampSum));`;
const b = `  // Round two: the well is not a hole. The light carries on behind the words in its own hue, held down to a
  // ceiling luminance (Y <= 0.020, so body text keeps >= 7:1 and labels >= 4.5:1), like a lamp seen through a hand.
  vec3 wellBase = mix(toLinear(vec3(0.050, 0.055, 0.115)), toLinear(vec3(0.0824, 0.0706, 0.0549)), smoothstep(0.02, 0.35, lampSum));
  float Yn = dot(night, vec3(0.2126, 0.7152, 0.0722));
  vec3 held = night * min(1.0, 0.020 / max(Yn, 1e-5));
  vec3 wellN = max(wellBase * 0.8, held * 0.92);
  wellN *= min(1.0, 0.020 / max(dot(wellN, vec3(0.2126, 0.7152, 0.0722)), 1e-5));`;
if (!s.includes(a)) throw 'a'; s = s.split(a).join(b); fs.writeFileSync(f, s);
