'use strict';

const path = require('path');
const yaml = require('js-yaml');
const fs = require('../utils/fs');
const { normalizeConfig } = require('./defaults');
const { validateConfig, ConfigError } = require('./validate');

/**
 * Discover the config source by precedence (spec §4):
 *   flavors.yaml → flavors.yml → flavors.json → package.json#reactNativeFlavor
 */
function discoverConfigPath(root) {
  return fs.firstExisting([
    path.join(root, 'flavors.yaml'),
    path.join(root, 'flavors.yml'),
    path.join(root, 'flavors.json'),
  ]);
}

function parseByExt(filePath, contents) {
  if (/\.ya?ml$/.test(filePath)) return yaml.load(contents);
  if (/\.json$/.test(filePath)) return JSON.parse(contents);
  throw new ConfigError(`Unsupported config extension: ${filePath}`);
}

/**
 * Load + normalize + validate the flavor config.
 *
 * @param {object} [options]
 * @param {string} [options.root]   project root (default: cwd)
 * @param {string} [options.config] explicit config path
 * @returns {object} normalized + validated config (with `__source` path)
 */
function loadFlavorConfig(options = {}) {
  const root = options.root || process.cwd();

  let raw;
  let source;

  if (options.config) {
    source = path.resolve(root, options.config);
    if (!fs.exists(source)) {
      throw new ConfigError(`Config file not found: ${source}`);
    }
    raw = parseByExt(source, fs.read(source));
  } else {
    const found = discoverConfigPath(root);
    if (found) {
      source = found;
      raw = parseByExt(found, fs.read(found));
    } else {
      // Fallback: package.json#reactNativeFlavor
      const pkgPath = path.join(root, 'package.json');
      const pkg = fs.exists(pkgPath) ? JSON.parse(fs.read(pkgPath)) : {};
      if (pkg.reactNativeFlavor) {
        source = pkgPath;
        raw = pkg.reactNativeFlavor;
      } else {
        throw new ConfigError(
          'No flavor config found. Create `flavors.yaml`, `flavors.json`, ' +
            'or add an `reactNativeFlavor` block to package.json.'
        );
      }
    }
  }

  if (!raw || typeof raw !== 'object') {
    throw new ConfigError(`Config at ${source} is empty or not an object.`);
  }

  const config = validateConfig(normalizeConfig(raw));
  config.__source = source;
  return config;
}

module.exports = { loadFlavorConfig, discoverConfigPath };
