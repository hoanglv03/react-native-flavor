'use strict';

const path = require('path');
const fs = require('../core/utils/fs');

/**
 * A thin write layer that records every change and honors --dry-run. Processors
 * describe changes through this object so the runner can print a unified report
 * and so dry-run never touches disk (spec §5 / §11.5).
 */
function createIO({ root, dryRun, logger }) {
  const changes = [];

  function record(action, filePath, changed, note) {
    const rel = path.relative(root, filePath) || filePath;
    changes.push({ action, path: rel, changed, note });
    if (logger.verbose || changed) {
      const tag = changed ? action : `${action} (no-op)`;
      logger.detail(`${tag}: ${rel}${note ? ` — ${note}` : ''}`);
    }
    return changed;
  }

  return {
    changes,
    root,
    dryRun,

    /** Write text; returns true if it changed. */
    writeText(filePath, contents) {
      const prev = fs.readIfExists(filePath);
      const changed = prev !== contents;
      if (changed && !dryRun) fs.write(filePath, contents);
      return record(prev == null ? 'create' : 'update', filePath, changed);
    },

    /** Write raw bytes (e.g. a generated PNG); returns true if it changed. */
    writeBinary(filePath, buffer, note) {
      const prev = fs.readBufferIfExists(filePath);
      const changed = !prev || Buffer.compare(prev, buffer) !== 0;
      if (changed && !dryRun) fs.writeBuffer(filePath, buffer);
      return record(prev == null ? 'create' : 'update', filePath, changed, note);
    },

    /** Read text or null. */
    read(filePath) {
      return fs.readIfExists(filePath);
    },

    exists(filePath) {
      return fs.exists(filePath);
    },

    /** Copy a source file to dest; warns (not throws) if source is missing. */
    copy(from, to, note) {
      if (!fs.exists(from)) {
        logger.warn(`Source not found, skipped copy: ${from}`);
        return false;
      }
      const prev = fs.readIfExists(to);
      const next = fs.read(from);
      const changed = prev !== next;
      if (changed && !dryRun) fs.copy(from, to);
      return record(prev == null ? 'create' : 'update', to, changed, note);
    },

    /** Note an external/opaque modification (e.g. pbxproj) for the report. */
    note(action, filePath, note) {
      return record(action, filePath, true, note);
    },
  };
}

module.exports = { createIO };
