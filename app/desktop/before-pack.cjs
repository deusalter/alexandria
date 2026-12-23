'use strict';

/**
 * Writes the third-party notices just before the app is packed, from what is about to be packed,
 * so the list can never be an old one. A part with no licence stops the build.
 */
exports.default = async function beforePack() {
  const { writeLicences } = await import('../scripts/licences.mjs');
  writeLicences();
};
