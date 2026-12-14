import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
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

const providerContractDir = join(archonDir, 'packages/provider-contract');
if (!existsSync(join(providerContractDir, 'package.json'))) {
  console.error(`@archon/provider-contract missing at ${providerContractDir}`);
  process.exit(1);
}

function resolveZodDir(): string | null {
  try {
    const req = createRequire(join(providerContractDir, 'package.json'));
    const pkgPath = req.resolve('zod/package.json');
    if (existsSync(pkgPath)) return dirname(pkgPath);
  } catch {
    // fall through to filesystem candidates
  }
  const directCandidates = [
    join(providerContractDir, 'node_modules/zod'),
    join(archonDir, 'node_modules/zod'),
    join(archonDir, 'packages/core/node_modules/zod'),
    join(archonDir, 'packages/providers/node_modules/zod'),
  ];
  for (const dir of directCandidates) {
    if (existsSync(join(dir, 'package.json'))) return dir;
  }
  const bunStoreDir = join(archonDir, 'node_modules/.bun');
  if (existsSync(bunStoreDir)) {
    for (const entry of readdirSync(bunStoreDir)) {
      if (!entry.startsWith('zod@')) continue;
      const candidate = join(bunStoreDir, entry, 'node_modules/zod');
      if (existsSync(join(candidate, 'package.json'))) return candidate;
    }
  }
  return null;
}

const zodDir = resolveZodDir();
if (!zodDir) {
  console.error(`Could not locate zod package inside ${archonDir}`);
  process.exit(1);
}

mkdirSync(pluginsDir, { recursive: true });
mkdirSync(receiptDir, { recursive: true });

const pluginsNodeModules = join(pluginsDir, 'node_modules');
rmSync(pluginsNodeModules, { recursive: true, force: true });
mkdirSync(join(pluginsNodeModules, '@archon'), { recursive: true });
symlinkSync(zodDir, join(pluginsNodeModules, 'zod'), 'dir');
symlinkSync(providerContractDir, join(pluginsNodeModules, '@archon/provider-contract'), 'dir');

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
