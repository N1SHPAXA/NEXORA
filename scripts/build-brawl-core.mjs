import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = process.cwd();
const ENTRY = path.join(ROOT, 'shared/brawlCore.ts');

const WINDOWS_CJS = path.join(ROOT, 'platforms/windows/NexusBrawlDesktop/core/sharedCore.cjs');
const ANDROID_ASSETS_DIR = path.join(ROOT, 'platforms/android/nexus-brawl/app/src/main/assets/brawl');
const ANDROID_IIFE = path.join(ANDROID_ASSETS_DIR, 'sharedCore.js');
const IOS_EXT_DIR = path.join(ROOT, 'platforms/ios/NexusBrawl/SafariWebExtension');
const IOS_IIFE = path.join(IOS_EXT_DIR, 'sharedCore.js');
const EXT_DIR = path.join(ROOT, 'extension/nexus-brawl');

fs.mkdirSync(path.dirname(WINDOWS_CJS), { recursive: true });
fs.mkdirSync(ANDROID_ASSETS_DIR, { recursive: true });
fs.mkdirSync(IOS_EXT_DIR, { recursive: true });

await build({
  entryPoints: [ENTRY],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  outfile: WINDOWS_CJS,
});

await build({
  entryPoints: [ENTRY],
  bundle: true,
  platform: 'browser',
  format: 'iife',
  globalName: 'NexusBrawlSharedCore',
  outfile: ANDROID_IIFE,
});

fs.copyFileSync(ANDROID_IIFE, IOS_IIFE);
fs.copyFileSync(ANDROID_IIFE, path.join(EXT_DIR, 'sharedCore.js'));

const require = createRequire(import.meta.url);
const core = require(WINDOWS_CJS);
const botsPayload = JSON.stringify(
  {
    version: '2.4.0',
    count: core.OFFICIAL_NEXUS_BOT_SPECS.length,
    bots: core.OFFICIAL_NEXUS_BOT_SPECS,
  },
  null,
  2
);

fs.writeFileSync(path.join(ANDROID_ASSETS_DIR, 'bots.json'), botsPayload, 'utf8');
fs.writeFileSync(path.join(IOS_EXT_DIR, 'bots.json'), botsPayload, 'utf8');
fs.writeFileSync(path.join(EXT_DIR, 'bots.json'), botsPayload, 'utf8');

console.log(
  `[build-brawl-core] Built sharedCore (CJS + Android/iOS IIFE) & exported ${core.OFFICIAL_NEXUS_BOT_SPECS.length} bots.`
);
