/**
 * electron-builder afterPack hook:
 * When building without a paid Apple Developer ID certificate ("identity": null),
 * Electron's prebuilt binary carries a stale linker signature whose sealed resources
 * mismatch our replaced icon/Info.plist/extraResources, causing macOS Gatekeeper to
 * report "app is damaged". Applying a clean deep ad-hoc signature restores bundle
 * signature integrity so `codesign --verify --deep --strict` passes.
 */
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return;
  const appName = context.packager.appInfo.productFilename;
  const appPath = path.join(context.appOutDir, `${appName}.app`);
  if (!fs.existsSync(appPath)) {
    throw new Error(`[adhoc-sign] App bundle not found: ${appPath}`);
  }

  console.log(`[adhoc-sign] Applying clean deep ad-hoc signature to ${appPath}...`);
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' });
  execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], { stdio: 'inherit' });
  console.log('[adhoc-sign] ✓ Signature verification passed (--deep --strict).');
};
