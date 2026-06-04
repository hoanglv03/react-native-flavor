'use strict';

const path = require('path');

/**
 * Plan the per-flavor Android source set files (spec §6.4 / §6.6).
 * Returns a list of file operations the caller (CLI or plugin) executes; the
 * transform itself stays pure / filesystem-free.
 *
 * @param {object} config       normalized config
 * @param {object} paths        resolved project paths (needs androidSrc)
 * @param {string} configRoot   dir that flavor relative paths resolve against
 * @returns {{ writes: Array<{path:string,contents:string}>,
 *             copies: Array<{from:string,to:string,reason:string}>,
 *             warnings: string[] }}
 */
function planSourceSets(config, paths, configRoot) {
  const writes = [];
  const copies = [];
  const warnings = [];

  for (const id of config.flavorIds) {
    const flavor = config.flavors[id];
    const flavorDir = path.join(paths.androidSrc, id);

    // Firebase: copy google-services.json into src/<flavor>/ (spec §6.6).
    if (flavor.android.firebase && flavor.android.firebase.config) {
      copies.push({
        from: path.resolve(configRoot, flavor.android.firebase.config),
        to: path.join(flavorDir, 'google-services.json'),
        reason: `firebase:android:${id}`,
      });
    }
  }

  return { writes, copies, warnings };
}

module.exports = { planSourceSets };
