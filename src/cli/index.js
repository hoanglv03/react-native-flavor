'use strict';

const path = require('path');
const { parseArgs, HELP } = require('./args');
const { createLogger } = require('../core/utils/logger');
const { loadFlavorConfig } = require('../core/config/load');
const { ConfigError } = require('../core/config/validate');
const { run } = require('./runner');

async function main(argv) {
  const opts = parseArgs(argv);

  if (opts.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (opts.version) {
    const pkg = require('../../package.json');
    process.stdout.write(`${pkg.version}\n`);
    return 0;
  }

  const logger = createLogger({ verbose: opts.verbose });
  const root = process.cwd();

  let config;
  try {
    config = loadFlavorConfig({ root, config: opts.config });
  } catch (e) {
    if (e instanceof ConfigError) {
      logger.error(e.message);
      return 65; // EX_DATAERR
    }
    logger.error(e.stack || e.message);
    return 1;
  }

  const configRoot = path.dirname(config.__source);

  try {
    await run({
      config,
      root,
      configRoot,
      logger,
      dryRun: opts.dryRun,
      force: opts.force,
      platforms: opts.platforms,
      processors: opts.processors,
    });
  } catch (e) {
    logger.error(e.stack || e.message);
    return 1;
  }

  return 0;
}

module.exports = { main };
