'use strict';

const { upsertBlock } = require('../../utils/marker');
const { buildConfigName, resolveIosConfigs } = require('../../utils/naming');

/**
 * Teach CocoaPods about the new build configurations (spec §7.8). Without this
 * mapping Pods only knows Debug/Release and `pod install` fails for the new
 * configs. Injected as an idempotent `#`-comment marker block.
 */
function renderProjectMapping(config, projectName) {
  const entries = [];
  const modes = resolveIosConfigs(config.app.ios.buildConfigurations);
  for (const id of config.flavorIds) {
    for (const mode of modes) {
      const name = buildConfigName(mode.name, id);
      entries.push(`  '${name}' => :${mode.podMode},`);
    }
  }
  return `project '${projectName}', {\n${entries.join('\n')}\n}`;
}

function injectPodfileConfigs(contents, config, projectName) {
  const body = renderProjectMapping(config, projectName);
  return upsertBlock(contents, body, {
    comment: '#',
    insert(src, block) {
      // Place before the first `target '...' do` line.
      const re = /^\s*target\s+['"][^'"]+['"]\s+do/m;
      if (re.test(src)) {
        return src.replace(re, `${block}\n\n$&`);
      }
      return `${src}\n${block}\n`;
    },
  });
}

module.exports = { injectPodfileConfigs, renderProjectMapping };
