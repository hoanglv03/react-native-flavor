'use strict';

/**
 * Idempotent marker-block injection for text files (build.gradle, Podfile, ...).
 *
 * A block is delimited by:
 *   <open> react-native-flavor:start
 *   ...generated content...
 *   <close> react-native-flavor:end
 *
 * Re-running replaces the content between the markers; first run appends (or
 * inserts at a given anchor). This gives the "regenerate without duplicating"
 * guarantee (spec §11.1).
 */

const START = 'react-native-flavor:start';
const END = 'react-native-flavor:end';

/**
 * Build the wrapped block, including marker lines.
 * @param {string} body
 * @param {{ comment?: string, note?: string }} [opts] comment token, e.g. '//' or '#'
 */
function wrap(body, opts = {}) {
  const comment = opts.comment || '//';
  const note = opts.note || ' (AUTO-GENERATED — do not edit by hand)';
  const head = `${comment} ${START}${note}`;
  const tail = `${comment} ${END}`;
  return `${head}\n${body.replace(/\s+$/, '')}\n${tail}`;
}

function blockRegex(comment) {
  // Escape the comment token for regex use.
  const c = comment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Match from the start marker line through the end marker line (incl. them).
  return new RegExp(
    `[ \\t]*${c}[ \\t]*${START}[\\s\\S]*?${c}[ \\t]*${END}[ \\t]*\\n?`,
    'm'
  );
}

/**
 * Whether the source already contains a managed block.
 */
function hasBlock(source, comment = '//') {
  return blockRegex(comment).test(source);
}

/**
 * Insert or replace a managed block.
 *
 * @param {string} source            current file contents
 * @param {string} body              content to put inside the block (without markers)
 * @param {object} [options]
 * @param {string} [options.comment] comment token ('//' | '#')
 * @param {string} [options.note]    note appended to the start marker
 * @param {(src:string, block:string)=>string} [options.insert]
 *        how to insert when no block exists yet (default: append at EOF)
 * @returns {string} new contents
 */
function upsertBlock(source, body, options = {}) {
  const comment = options.comment || '//';
  const indent = options.indent || '';
  let block = wrap(body, { comment, note: options.note });
  if (indent) {
    block = block
      .split('\n')
      .map((l) => (l.length ? indent + l : l))
      .join('\n');
  }
  const re = blockRegex(comment);

  if (re.test(source)) {
    // Replace in place; the regex consumes the start line's leading
    // whitespace so the re-indented block stays consistent (idempotent).
    return source.replace(re, block + '\n');
  }

  if (typeof options.insert === 'function') {
    return options.insert(source, block);
  }

  const sep = source.endsWith('\n') ? '\n' : '\n\n';
  return `${source}${sep}${block}\n`;
}

/**
 * Remove a managed block if present (used by orphan cleanup / --force resets).
 */
function removeBlock(source, comment = '//') {
  return source.replace(blockRegex(comment), '');
}

module.exports = { START, END, wrap, hasBlock, upsertBlock, removeBlock, blockRegex };
