#!/usr/bin/env node
// UI test: a formula drawn by the graphics card comes to what the same formula comes to as arithmetic, for every
// function. The checks (contrast, what a name is written on) rest on that. One shader holds all of them, a row each.
import { startRealServer, launchBrowser, authenticateContext, createRunner } from './ui-harness.mjs';

const FORMULAS = [
  ...'1 + 2 * age - ties / 4|age % 0.3|-age ^ 2|age > ties ? age : 0.25|age <= 0.5 and not (ties > 0.4)|age < 0.2 or ties != 0.5'.split(
    '|',
  ),
  ...'sin(age * 9)|cos(age * 9)|wave(age * 2.2)|abs(age - 0.6)|floor(age * 5)|fract(age * 5)|sqrt(age - 0.3)|exp(age * 2 - 1)'.split('|'),
  ...'(age - 0.4) ^ 1.5|min(age, ties, 0.4)|max(age, ties, 0.4)|clamp(age * 3 - 1)|clamp(age, 0.3, 0.6)|step(0.5, age)'.split('|'),
  ...'smoothstep(0.2, 0.8, age)|smoothstep(0.8, 0.2, age)|hump(age, 0.5, 0.2)|dist(age, ties)|angle(age - 0.5, ties - 0.5)'.split('|'),
  ...'noise(age * 7, ties * 5, 1.3)|noise(age * 40 - 20, 3)|clouds(age * 3, ties * 3, 0.2)|random(age)|1 / (age - 0.5)|1 % 0|line(age * 3, 1)|line(ties * 2, age * 8)|10 ^ (age * 60)|(age - 1) ^ -3'.split(
    '|',
  ),
  ...'lightness(light(red, age))|age == ties|mix(2, 5, age)'.split('|'),
  ...'red|mix(red, blue, age)|ramp(age, red, #ffffff, blue, #000000)|pick(age * 9, red, #ffffff, blue)|lch(age, 0.2, ties)'.split('|'),
  'age' + ' + ties * 0.1'.repeat(58), // as deep as it may be
  `ramp(age${', red, blue'.repeat(8)})`,
  `pick(age * 40${', red, #ffffff, blue, #808080'.repeat(4)})`,
  ...'light(red, age)|colourful(blue, age * 2)|red * age|blue / (0.5 + age)|red * 0.4 + blue * 0.4|age > 0.5 ? red : blue'.split('|'),
];
const runner = createRunner();
let srv = null,
  browser = null;
try {
  srv = await startRealServer();
  browser = await launchBrowser();
  const context = await browser.newContext({ viewport: { width: 200, height: 200 } });
  await authenticateContext(context, srv);
  const page = await context.newPage();
  await page.goto(`${srv.baseUrl}/ui/graphs/planet/index.html?fresh`, { waitUntil: 'domcontentloaded' });
  await runner.check('the card and the arithmetic come to the same for every formula', async () => {
    const apart = await page.evaluate(async formulas => {
      const { read, check, glsl, value, toLight, ofHex, GLSL } = await import('/ui/graphs/formula.js');
      const kinds = { age: 'number', ties: 'number', red: 'colour', blue: 'colour' },
        RED = '#c93420',
        BLUE = '#1f4f8a',
        WIDE = 9,
        at = x => ({ age: (x + 0.25) / WIDE, ties: ((x * 5) % 7) / 7, red: ofHex(RED), blue: ofHex(BLUE) });
      const places = { age: 'age', ties: 'ties', red: glsl(['colour', RED], {}, {}), blue: glsl(['colour', BLUE], {}, {}) };
      const all = formulas.map(text => {
        const tree = read(text),
          { kind } = check(tree, kinds);
        return { text, tree, kind, code: glsl(tree, places, kinds) };
      });
      const canvas = document.createElement('canvas'),
        gl = canvas.getContext('webgl2');
      if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('no float pictures here');
      const shader = (type, source) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, source);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
        return s;
      };
      const p = gl.createProgram();
      gl.attachShader(
        p,
        shader(
          gl.VERTEX_SHADER,
          '#version 300 es\nvoid main(){ gl_Position = vec4(gl_VertexID == 1 ? 3 : -1, gl_VertexID == 2 ? 3 : -1, 0, 1); }',
        ),
      );
      const rows = all
        .map((f, i) => `if (row == ${i}) o = vec4(${f.kind === 'colour' ? `f_light(${f.code})` : `vec3(${f.code})`}, 1);`)
        .join('\n');
      gl.attachShader(
        p,
        shader(
          gl.FRAGMENT_SHADER,
          `#version 300 es\nprecision highp float; out vec4 o;\n${GLSL}\nvoid main(){ int x = int(gl_FragCoord.x), row = int(gl_FragCoord.y);
            float age = (float(x) + 0.25) / ${WIDE}.0, ties = float((x * 5) % 7) / 7.0; o = vec4(0);\n${rows} }`,
        ),
      );
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, WIDE, all.length);
      gl.bindFramebuffer(gl.FRAMEBUFFER, gl.createFramebuffer());
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
      gl.viewport(0, 0, WIDE, all.length);
      gl.useProgram(p);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      const drawn = new Float32Array(WIDE * all.length * 4);
      gl.readPixels(0, 0, WIDE, all.length, gl.RGBA, gl.FLOAT, drawn);
      const wrong = [];
      all.forEach((f, row) => {
        for (let x = 0; x < WIDE; x++) {
          const v = value(f.tree, at(x)),
            want = f.kind === 'colour' ? toLight(v) : [v, v, v],
            got = [...drawn.subarray((row * WIDE + x) * 4, (row * WIDE + x) * 4 + 3)];
          const near = /noise|clouds|random/.test(f.text) ? 0.04 : 0.002; // the card counts in fewer digits
          if (want.some((w, i) => !(Math.abs(w - got[i]) <= near * Math.max(1, Math.abs(w)))))
            wrong.push(`${f.text} at ${x}: ${got.map(n => n.toFixed(4))} is not ${want.map(n => n.toFixed(4))}`);
        }
      });
      return wrong;
    }, FORMULAS);
    if (apart.length) throw new Error(`${apart.length} apart: ${apart.slice(0, 6).join(' | ')}`);
  });
} finally {
  if (browser) await browser.close();
  if (srv) await srv.stop();
}
process.exit(runner.finish() ? 1 : 0);
