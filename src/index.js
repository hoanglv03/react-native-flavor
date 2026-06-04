'use strict';

/**
 * Public entry point for react-native-flavor.
 *
 *   const { loadFlavorConfig, generate } = require('react-native-flavor');
 *   const core = require('react-native-flavor/core');     // pure transforms
 *   // app.config.js:  plugins: [['react-native-flavor', {}]]
 */

const core = require('./core');
const { run } = require('./cli/runner');
const { createLogger } = require('./core/utils/logger');
const path = require('path');

/**
 * Programmatic generate (bare mode). Mirrors the CLI.
 * @param {object} [options]
 * @param {string} [options.root]   project root (default cwd)
 * @param {string} [options.config] explicit config path
 * @param {boolean} [options.dryRun]
 * @param {boolean} [options.force]
 * @param {string[]} [options.platforms]
 * @param {string[]} [options.processors]
 * @param {object} [options.logger]
 * @returns {Promise<Array>} list of file changes
 */
async function generate(options = {}) {
  const root = options.root || process.cwd();
  const logger = options.logger || createLogger({ verbose: !!options.verbose });
  const config = core.loadFlavorConfig({ root, config: options.config });
  const configRoot = path.dirname(config.__source);
  return run({
    config,
    root,
    configRoot,
    logger,
    dryRun: options.dryRun,
    force: options.force,
    platforms: options.platforms,
    processors: options.processors,
  });
}

module.exports = {
  ...core,
  generate,
  // Expo config plugin (also reachable as 'react-native-flavor/plugin').
  default: require('./plugin'),
};
