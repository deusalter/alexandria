/* Zwischenraum — boot: materials, scale, fonts, first route. */
(function () {
  'use strict';
  const Z = window.Z;
  function fit() {
    const w = window.innerWidth, h = window.innerHeight - 26;
    /* design size is 1600 x 1000; larger windows are magnified, smaller ones reflow */
    const z = Z.clamp(Math.min(w / 1600, h / 974), 1, 1.6);
    Z.zoom = z; Z.$('#view').style.zoom = z;
  }
  window.addEventListener('resize', fit);
  fit();
  Z.buildMaterials();
  const faces = ['400 20px "Brygada 1918"', 'italic 400 20px "Brygada 1918"', '400 20px "Alegreya"', 'italic 400 20px "Alegreya"', '500 16px "Spectral"', 'italic 500 16px "Spectral"', '400 13px "Commit Mono"', '400 15px "Bricolage Grotesque"',
    '400 30px "Instrument Serif"', 'italic 400 30px "Instrument Serif"', '500 11px "IBM Plex Sans"', '600 11px "IBM Plex Sans"', '400 12px "Special Elite"', '400 24px "Reenie Beanie"', 'italic 400 16px "Xanh Mono"', '500 20px "Bodoni Moda"', '600 14px "Bricolage Grotesque"'];
  Promise.all(faces.map((f) => document.fonts.load(f).catch(() => null))).then(() => {
    window.addEventListener('hashchange', Z.route);
    Z.route();
  });
})();
