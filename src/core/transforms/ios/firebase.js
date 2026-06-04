'use strict';

const path = require('path');

/**
 * iOS has no per-flavor "source set", so the correct GoogleService-Info.plist
 * is selected at build time by a Run Script phase keyed on $(CONFIGURATION)
 * (spec §7.5). This module produces:
 *   - the copy plan for each flavor's plist into ios/flavors/firebase/<id>/
 *   - the shell snippet for the Run Script build phase
 */
function planFirebasePlists(config, paths, configRoot) {
  const copies = [];
  for (const id of config.flavorIds) {
    const fb = config.flavors[id].ios.firebase;
    if (fb && fb.config) {
      copies.push({
        from: path.resolve(configRoot, fb.config),
        to: path.join(
          paths.iosRoot,
          'flavors',
          'firebase',
          id,
          'GoogleService-Info.plist'
        ),
        reason: `firebase:ios:${id}`,
      });
    }
  }
  return copies;
}

function renderRunScript(config) {
  const ids = config.flavorIds.filter(
    (id) => config.flavors[id].ios.firebase && config.flavors[id].ios.firebase.config
  );
  if (!ids.length) return null;

  const cases = ids
    .map(
      (id) =>
        `  *-${id} ) cp "\${SRCROOT}/flavors/firebase/${id}/GoogleService-Info.plist" ` +
        `"\${BUILT_PRODUCTS_DIR}/\${PRODUCT_NAME}.app/GoogleService-Info.plist" ;;`
    )
    .join('\n');

  const fallback = ids[0];
  return (
    '# react-native-flavor: copy per-flavor GoogleService-Info.plist\n' +
    'case "${CONFIGURATION}" in\n' +
    `${cases}\n` +
    `  * ) cp "\${SRCROOT}/flavors/firebase/${fallback}/GoogleService-Info.plist" ` +
    `"\${BUILT_PRODUCTS_DIR}/\${PRODUCT_NAME}.app/GoogleService-Info.plist" ;;\n` +
    'esac\n'
  );
}

module.exports = { planFirebasePlists, renderRunScript };
