import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const pluginDirArg = process.argv[2] || '';
const archonCheckoutArg = process.argv[3] || '';
if (!pluginDirArg || !archonCheckoutArg) {
  console.error('Usage: install-plugin.ts <pluginsDir> <archonCheckoutDir>');
  process.exit(1);
}

const pluginsDir = resolve(pluginDirArg);
const archonDir = resolve(archonCheckoutArg);
const sourceDir = import.meta.dirname;
const receiptDir = join(pluginsDir, 'installed/exofactory/provider-opencode');
const receiptPath = join(receiptDir, 'receipt.json');

// If this Archon checkout ships built-in opencode (v0.18.x or earlier), remove community receipt to avoid duplicate registration.
if (existsSync(join(archonDir, 'packages/providers/src/community/opencode'))) {
  if (existsSync(receiptDir)) {
    rmSync(receiptDir, { recursive: true, force: true });
  }
  console.log('Built-in opencode provider detected in Archon checkout; skipping community plugin receipt.');
  process.exit(0);
}

const archonNodeModules = join(archonDir, 'node_modules');
if (!existsSync(archonNodeModules)) {
  console.error(`Archon node_modules missing at ${archonNodeModules}`);
  process.exit(1);
}

mkdirSync(pluginsDir, { recursive: true });
mkdirSync(receiptDir, { recursive: true });

const linkTarget = join(pluginsDir, 'node_modules');
try {
  unlinkSync(linkTarget);
} catch {
  // ignore if missing
}
symlinkSync(archonNodeModules, linkTarget, 'dir');

const execDest = join(pluginsDir, 'archon-provider-opencode');
const entryDest = join(pluginsDir, 'opencode-provider.ts');
copyFileSync(join(sourceDir, 'archon-provider-opencode'), execDest);
copyFileSync(join(sourceDir, 'opencode-provider.ts'), entryDest);
chmodSync(execDest, 0o755);

const { descriptor } = await import(entryDest);
const execSha256 = createHash('sha256').update(readFileSync(execDest)).digest('hex');

const receipt = {
  schemaVersion: 1,
  id: 'exofactory/provider-opencode',
  manifest: {
    schemaVersion: 1,
    name: 'opencode',
    description: 'OpenCode community provider plugin for Archon',
    kind: 'provider',
    executable: 'archon-provider-opencode',
  },
  tag: 'v1.0.0',
  commit: '0000000000000000000000000000000000000000',
  installedAt: new Date().toISOString(),
  files: [
    {
      path: 'archon-provider-opencode',
      sha256: execSha256,
    },
  ],
  descriptor,
};

mkdirSync(dirname(receiptPath), { recursive: true });
writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, 'utf-8');
console.log(`Installed Archon OpenCode provider plugin receipt at ${receiptPath}`);
