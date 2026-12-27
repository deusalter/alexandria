'use strict';

/**
 * Writes the third-party notices just before the app is packed, from what is about to be packed,
 * so the list can never be an old one. A part with no licence stops the build.
 * For Windows it also draws the installer's pictures, which are not kept in git.
 */
exports.default = async function beforePack(context) {
  const { writeLicences } = await import('../scripts/licences.mjs');
  writeLicences();
  if (context?.electronPlatformName === 'win32') {
    const { writeInstallerArt } = await import('../scripts/installer-art.mjs');
    writeInstallerArt();
  }
};
