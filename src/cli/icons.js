'use strict';

const fsNode = require('../core/utils/fs');

/**
 * Executor for the (pure) icon plan: turns image "jobs" into resized PNGs on
 * disk using jimp-compact (pure-JS, no native binaries). Text "writes"
 * (Contents.json / adaptive XML) go through the normal io layer.
 *
 * jimp-compact is loaded lazily so the rest of the package works without it;
 * if it can't be resolved we warn once and skip icon generation rather than
 * crashing the whole run.
 */

/** Resolve jimp-compact from the package or the user's project. */
function loadJimp(projectRoot) {
  try {
    return require('jimp-compact');
  } catch {
    /* fall through to project resolution */
  }
  try {
    const resolved = require.resolve('jimp-compact', {
      paths: [projectRoot, process.cwd()].filter(Boolean),
    });
    return require(resolved);
  } catch {
    return null;
  }
}

/** '#RRGGBB' (or '#RGB') -> jimp RGBA int (0xRRGGBBAA), opaque. */
function colorToInt(color) {
  let hex = String(color || '#FFFFFF').trim().replace(/^#/, '');
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  const n = parseInt(hex.slice(0, 6), 16);
  if (Number.isNaN(n)) return 0xffffffff;
  // Shift RGB up and add opaque alpha. `>>> 0` keeps it an *unsigned* 32-bit
  // int — without it, colors with the high bit set (red >= 0x80) wrap to a
  // negative number that jimp rejects.
  return ((n << 8) | 0xff) >>> 0;
}

const toBuffer = (img, Jimp) =>
  new Promise((resolve, reject) =>
    img.getBuffer(Jimp.MIME_PNG, (e, buf) => (e ? reject(e) : resolve(buf)))
  );

const newImage = (Jimp, w, h, color) =>
  new Promise((resolve, reject) =>
    new Jimp(w, h, color, (e, img) => (e ? reject(e) : resolve(img)))
  );

/** Run one image job, returning a PNG Buffer (or null if source missing). */
async function renderJob(Jimp, job, warnings) {
  if (job.op === 'solid') {
    const img = await newImage(Jimp, job.size, job.size, colorToInt(job.color));
    return toBuffer(img, Jimp);
  }

  if (!fsNode.exists(job.source)) {
    warnings.push(`Icon source not found, skipped: ${job.source}`);
    return null;
  }
  const src = await Jimp.read(job.source);

  if (job.op === 'cover') {
    src.cover(job.size, job.size);
    return toBuffer(src, Jimp);
  }

  if (job.op === 'contain') {
    // Fit the art inside the safe zone, centered on a transparent canvas.
    src.contain(job.inner, job.inner);
    const canvas = await newImage(Jimp, job.canvas, job.canvas, 0x00000000);
    const offset = Math.round((job.canvas - job.inner) / 2);
    canvas.composite(src, offset, offset);
    return toBuffer(canvas, Jimp);
  }

  throw new Error(`Unknown icon job op: ${job.op}`);
}

/**
 * Apply an icon plan.
 *
 * @param {{jobs:Array, writes:Array, warnings:string[]}} plan
 * @param {object} io      the CLI io layer (writeBinary / writeText)
 * @param {object} logger
 * @param {string} projectRoot
 */
async function applyIcons(plan, io, logger, projectRoot) {
  plan.warnings.forEach((w) => logger.warn(w));

  // Text outputs (Contents.json / adaptive XML) are safe to write regardless.
  for (const w of plan.writes) io.writeText(w.path, w.contents);

  if (!plan.jobs.length) return;

  const Jimp = loadJimp(projectRoot);
  if (!Jimp) {
    logger.warn(
      'Per-flavor icons configured but `jimp-compact` is not installed — ' +
        'skipping image generation. Install it with `npm i -D jimp-compact`.'
    );
    return;
  }

  const warnings = [];
  for (const job of plan.jobs) {
    try {
      const buf = await renderJob(Jimp, job, warnings);
      if (buf) io.writeBinary(job.dest, buf, `icon:${job.flavorId}`);
    } catch (e) {
      logger.warn(`Icon generation failed for ${job.dest}: ${e.message}`);
    }
  }
  warnings.forEach((w) => logger.warn(w));
}

module.exports = { applyIcons, colorToInt, loadJimp };
