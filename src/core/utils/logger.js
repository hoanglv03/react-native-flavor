'use strict';

/* Minimal, dependency-free logger with optional ANSI colors. */

const supportsColor =
  process.stdout && process.stdout.isTTY && process.env.NO_COLOR == null;

const paint = (code) => (s) =>
  supportsColor ? `[${code}m${s}[0m` : String(s);

const c = {
  dim: paint(2),
  red: paint(31),
  green: paint(32),
  yellow: paint(33),
  blue: paint(34),
  cyan: paint(36),
  bold: paint(1),
};

function createLogger({ verbose = false } = {}) {
  return {
    verbose,
    colors: c,
    info: (msg) => console.log(msg),
    detail: (msg) => {
      if (verbose) console.log(c.dim(`  ${msg}`));
    },
    step: (id, msg) => console.log(`${c.cyan('▸')} ${c.bold(id)} ${msg || ''}`),
    success: (msg) => console.log(`${c.green('✓')} ${msg}`),
    warn: (msg) => console.warn(`${c.yellow('⚠')} ${msg}`),
    error: (msg) => console.error(`${c.red('✗')} ${msg}`),
  };
}

module.exports = { createLogger, colors: c };
