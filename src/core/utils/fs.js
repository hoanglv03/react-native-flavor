'use strict';

const fs = require('fs');
const path = require('path');

function exists(p) {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

function read(p) {
  return fs.readFileSync(p, 'utf8');
}

function readIfExists(p) {
  return exists(p) ? read(p) : null;
}

/** Read raw bytes, or null if the file is absent. */
function readBufferIfExists(p) {
  return exists(p) ? fs.readFileSync(p) : null;
}

/** Write raw bytes, creating parent dirs. Returns true if content changed. */
function writeBuffer(p, buffer) {
  ensureDir(path.dirname(p));
  const prev = readBufferIfExists(p);
  if (prev && Buffer.compare(prev, buffer) === 0) return false;
  fs.writeFileSync(p, buffer);
  return true;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

/** Write a file, creating parent dirs. Returns true if content changed. */
function write(p, content) {
  ensureDir(path.dirname(p));
  const prev = readIfExists(p);
  if (prev === content) return false;
  fs.writeFileSync(p, content);
  return true;
}

function copy(src, dest) {
  ensureDir(path.dirname(dest));
  fs.copyFileSync(src, dest);
}

/** First existing path from a list, or null. */
function firstExisting(candidates) {
  return candidates.find((c) => exists(c)) || null;
}

/** Single subdirectory matching a suffix (e.g. '.xcodeproj') inside dir. */
function findByExt(dir, ext) {
  if (!exists(dir)) return null;
  const hit = fs.readdirSync(dir).find((name) => name.endsWith(ext));
  return hit ? path.join(dir, hit) : null;
}

module.exports = {
  exists,
  read,
  readIfExists,
  readBufferIfExists,
  writeBuffer,
  ensureDir,
  write,
  copy,
  firstExisting,
  findByExt,
};
