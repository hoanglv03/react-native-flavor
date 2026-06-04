'use strict';

const { RESERVED_FLAVOR_IDS } = require('./defaults');

class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfigError';
  }
}

const FLAVOR_ID_RE = /^[a-z][a-z0-9]*$/;

/**
 * Validate a normalized config against the rules in spec §4.
 * Throws ConfigError on the first violation; returns the config otherwise.
 */
function validateConfig(config) {
  const ids = config.flavorIds;

  // §4.1 — at least one flavor.
  if (!ids.length) {
    throw new ConfigError('No flavors defined. Add at least one entry under `flavors:`.');
  }

  const appIds = new Map();
  const bundleIds = new Map();

  for (const id of ids) {
    const f = config.flavors[id];

    // §4.1 — id format.
    if (!FLAVOR_ID_RE.test(id)) {
      throw new ConfigError(
        `Invalid flavor id "${id}": must match [a-z][a-z0-9]* (lowercase, no spaces).`
      );
    }

    // §12 — reserved names colliding with Android buildTypes / source sets.
    if (RESERVED_FLAVOR_IDS.includes(id)) {
      throw new ConfigError(
        `Flavor id "${id}" is reserved (collides with an Android buildType/sourceSet). ` +
          `Reserved: ${RESERVED_FLAVOR_IDS.join(', ')}.`
      );
    }

    // §4.4 — app.name required.
    if (!f.app.name) {
      throw new ConfigError(`Flavor "${id}" is missing required field \`app.name\`.`);
    }

    // §4.2 — applicationId or applicationIdSuffix.
    if (!f.android.applicationId && !f.android.applicationIdSuffix) {
      throw new ConfigError(
        `Flavor "${id}" must define either \`android.applicationId\` or \`android.applicationIdSuffix\`.`
      );
    }
    if (f.android.applicationId && f.android.applicationIdSuffix) {
      throw new ConfigError(
        `Flavor "${id}" defines both \`android.applicationId\` and \`android.applicationIdSuffix\`; pick one.`
      );
    }

    // §4.3 — ios.bundleId.
    if (!f.ios.bundleId) {
      throw new ConfigError(`Flavor "${id}" is missing required field \`ios.bundleId\`.`);
    }

    // §4.6 — uniqueness (only enforce for explicit applicationId).
    if (f.android.applicationId) {
      if (appIds.has(f.android.applicationId)) {
        throw new ConfigError(
          `Duplicate android.applicationId "${f.android.applicationId}" ` +
            `between flavors "${appIds.get(f.android.applicationId)}" and "${id}".`
        );
      }
      appIds.set(f.android.applicationId, id);
    }
    if (bundleIds.has(f.ios.bundleId)) {
      throw new ConfigError(
        `Duplicate ios.bundleId "${f.ios.bundleId}" ` +
          `between flavors "${bundleIds.get(f.ios.bundleId)}" and "${id}".`
      );
    }
    bundleIds.set(f.ios.bundleId, id);
  }

  return config;
}

module.exports = { validateConfig, ConfigError, FLAVOR_ID_RE };
