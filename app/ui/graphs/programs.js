/**
 * The programs of a graph: begun together, before anything else, and finished while the page lays out the graph.
 *
 * Compiling them is most of the wait for a first picture. On Windows the largest program of a graph takes from a third
 * of a second to three seconds, and asking whether one is ready stops the page until it is. So all are begun at once,
 * the driver works on them side by side, and nobody asks before the picture needs them.
 *
 *   const set = beginPrograms(gl, {
 *     glass: [VS, FS, { uCraft: 'vec4(0.0)' }],   // a third part: see below
 *     seam: [VS, FS],
 *   });
 *   const P = await set.ready();                  // P.seam.p is the program, P.seam.u.uTime a uniform's place in it
 *   const glass = set.pick('glass', nothingIsArranged);
 *
 * What an agent can do to a graph (a kiln, rain, an eclipse) is most of the largest program and none of the first
 * picture. The third part names the uniforms that only an arrangement changes, with the value they have without one.
 * With them written in as constants the compiler leaves the rest out: the picture is the same and is there in a quarter
 * of the time. The whole program is begun a moment after the first picture and takes over when it is done, or at
 * once when something is arranged. `pick` says which of the two to draw with.
 *
 * `uOne` is always 1. A loop that ends at `4 * uOne` is compiled as a loop; one that ends at `4` is written out four
 * times, and one inside another sixteen times, which is where the seconds went.
 */

/** The source with some of its uniforms written in as constants. */
export function withConstants(source, values) {
  for (const [name, value] of Object.entries(values)) {
    let found = false;
    source = source.replace(/uniform\s+(?:(?:highp|mediump|lowp)\s+)?(\w+)\s+([^;]+);/g, (all, type, names) => {
      const list = names.split(',').map(s => s.trim());
      if (!list.includes(name)) return all;
      found = true;
      const rest = list.filter(n => n !== name);
      return (rest.length ? `uniform ${type} ${rest.join(', ')}; ` : '') + `const ${type} ${name} = ${value};`;
    });
    if (!found) throw new Error('There is no uniform ' + name);
  }
  return source;
}

export function beginPrograms(gl, sources) {
  const parallel = gl.getExtension('KHR_parallel_shader_compile');
  const begin = (name, vs, fs, like) => {
    const p = gl.createProgram(),
      parts = [
        [gl.VERTEX_SHADER, vs],
        [gl.FRAGMENT_SHADER, fs],
      ].map(([type, source]) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, source);
        gl.compileShader(s);
        gl.attachShader(p, s);
        return s;
      });
    // What was laid out for the first program must fit the second.
    if (like)
      for (let i = gl.getProgramParameter(like, gl.ACTIVE_ATTRIBUTES); i--; ) {
        const { name } = gl.getActiveAttrib(like, i),
          at = gl.getAttribLocation(like, name);
        if (at >= 0) gl.bindAttribLocation(p, at, name);
      }
    gl.linkProgram(p);
    return { name, p, parts, begun: performance.now(), u: null };
  };
  // Without the extension there is no asking without waiting, so what can wait is given time first.
  const done = e => !!e.u || (parallel ? gl.getProgramParameter(e.p, parallel.COMPLETION_STATUS_KHR) : performance.now() - e.begun > 4000);
  const finish = e => {
    if (e.u) return e;
    if (!gl.getProgramParameter(e.p, gl.LINK_STATUS) && !gl.isContextLost()) {
      const log = e.parts.map(s => gl.getShaderInfoLog(s)).join('\n') + gl.getProgramInfoLog(e.p);
      throw new Error(`The program ${e.name} did not compile: ${log}`);
    }
    e.parts.forEach(s => gl.deleteShader(s));
    e.u = {};
    const n = gl.getProgramParameter(e.p, gl.ACTIVE_UNIFORMS) || 0;
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(e.p, i);
      e.u[info.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(e.p, info.name);
    }
    if (e.u.uOne) {
      gl.useProgram(e.p);
      gl.uniform1i(e.u.uOne, 1);
    }
    return e;
  };

  const P = {},
    whole = {},
    later = {};
  for (const [name, [vs, fs, still]] of Object.entries(sources)) P[name] = begin(name, vs, still ? withConstants(fs, still) : fs);

  let started = null;
  return {
    P,
    /** Another program in the place of `name`, laid out like it, once it can be drawn with (composed.js). */
    async another(name, vs, fs) {
      const e = begin(name, vs, fs, P[name].p);
      if (parallel) while (!done(e)) await new Promise(r => setTimeout(r, 8));
      return finish(e);
    },
    /** Resolves with every program, without stopping the page while they are made. */
    ready: () =>
      (started ||= (async () => {
        if (parallel) while (!Object.values(P).every(done)) await new Promise(r => setTimeout(r, 4));
        Object.values(P).forEach(finish);
        return P;
      })()),
    /** The program to draw with. `still` is true while every uniform named for it has its value without an arrangement. */
    pick(name, still) {
      const [vs, fs, constants] = sources[name];
      if (!constants || P[name].whole) return P[name];
      const make = () => (whole[name] ||= begin(name, vs, fs, P[name].p));
      if (still) later[name] ||= setTimeout(make, 600);
      if (still && !(whole[name] && done(whole[name]))) return P[name];
      const w = finish(make());
      w.whole = true;
      const first = P[name];
      P[name] = w;
      gl.deleteProgram(first.p);
      return w;
    },
  };
}
