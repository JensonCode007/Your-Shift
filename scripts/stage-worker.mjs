// Offline only: inspect a local model, or construct a fresh build context from approved inputs.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, copyFileSync, createReadStream, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import pins from '../worker/pins.json' with { type: 'json' };

const kit = fileURLToPath(new URL('../worker/', import.meta.url));
const manifest = 'manifests/registry.ollama.ai/library/qwen3/4b';
const archive = 'tirion-x86_64-unknown-linux-musl.tar.gz';

async function checked(path, size, digest) {
  const stat = lstatSync(path);
  if (!stat.isFile() || realpathSync.native(path) !== resolve(path) || stat.size !== size) throw new Error('Unexpected file path or size');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (hash.digest('hex') !== digest) throw new Error('Digest mismatch');
}

export function descriptors(data) {
  if (data.schemaVersion !== 2 || !Array.isArray(data.layers) || data.layers.length !== 4) throw new Error('Unsupported model');
  return [data.config, ...data.layers].map(({ digest, size }) => {
    if (!/^sha256:[a-f0-9]{64}$/.test(digest) || !Number.isSafeInteger(size) || size <= 0) throw new Error('Invalid descriptor');
    return { name: `blobs/${digest.replace(':', '-')}`, size, digest: digest.slice(7) };
  });
}

export async function modelFiles(root) {
  const path = join(root, manifest);
  await checked(path, 859, pins.modelDigest);
  const files = descriptors(JSON.parse(readFileSync(path, 'utf8')));
  for (const file of files) await checked(join(root, file.name), file.size, file.digest);
  return [...files, { name: manifest, size: 859, digest: pins.modelDigest }];
}

export function validSignature(status) {
  return !/\[GNUPG:\] (?:REVKEYSIG|EXPKEYSIG|EXPSIG|BADSIG|KEYEXPIRED|KEYREVOKED|ERRSIG)/.test(status) &&
    status.split(/\r?\n/).some(line => line.startsWith('[GNUPG:] VALIDSIG ') && line.split(' ').at(-1) === pins.signer);
}

function signatures(inputs) {
  const home = mkdtempSync(join(tmpdir(), 'shift-gpg-'));
  const command = process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/gpg.exe' : 'gpg';
  try {
    // Git for Windows GPG interprets drive-letter paths as relative to its working directory.
    const keyring = process.platform === 'win32'
      ? execFileSync('C:/Program Files/Git/usr/bin/cygpath.exe', ['-u', home], { encoding: 'utf8', timeout: 10000 }).trim()
      : home;
    if (!keyring.startsWith('/')) throw new Error('Expected absolute GPG home');
    const run = (...args) => execFileSync(command, ['--no-options', '--homedir', keyring, '--batch', '--no-autostart',
      '--no-auto-key-retrieve', '--status-fd', '1', ...args], { cwd: inputs, encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
    run('--import', 'tirion-release-key.pgp');
    for (const name of [archive, 'tirion-release-manifest.json']) {
      if (!validSignature(run('--verify', `${name}.asc`, name))) throw new Error('Release signature refused');
    }
  } finally { rmSync(home, { recursive: true }); }
}

export const requiredAssets = [archive, `${archive}.asc`, 'tirion-release-key.pgp',
  'tirion-release-manifest.json', 'tirion-release-manifest.json.asc'];
export const contextFiles = ['Dockerfile', 'pins.json', 'ipc.mjs', 'adapter.mjs', 'policy.mjs'];

async function stage(inputs) {
  for (const name of requiredAssets) await checked(join(inputs, name), ...pins.assets[name]);
  signatures(inputs);
  const signed = readFileSync(join(inputs, 'tirion-release-manifest.json'), 'utf8');
  if (!signed.includes(archive) || !signed.includes(pins.assets[archive][1])) throw new Error('Check signed manifest format');
  const runs = resolve(kit, '../runs');
  mkdirSync(runs, { recursive: true, mode: 0o700 });
  if (realpathSync.native(runs) !== runs) throw new Error('Unsafe staging parent');
  const context = mkdtempSync(join(runs, 'worker-context-'));
  const copy = (source, name) => {
    const dest = join(context, name);
    copyFileSync(source, dest, constants.COPYFILE_EXCL);
    return dest;
  };
  for (const name of contextFiles) copy(join(kit, name), name);
  await checked(copy(join(inputs, archive), 'tirion.tar.gz'), ...pins.assets[archive]);
  return context;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [action, root, ...extra] = process.argv.slice(2);
  if (!root || extra.length || !['--check-model', '--stage-ipc'].includes(action)) {
    throw new Error('Expected --check-model MODEL_ROOT or --stage-ipc VERIFIED_DOWNLOAD_DIRECTORY');
  }
  if (action === '--check-model') {
    const files = await modelFiles(resolve(root));
    console.log(JSON.stringify({ model: pins.modelDigest, bytes: files.reduce((sum, file) => sum + file.size, 0) }));
  } else {
    console.log(JSON.stringify({ context: await stage(resolve(root)) }));
  }
}
