// Run after pnpm install. Ship the small, immutable release alongside its source
// so the offline Python Worker build never installs a JS dependency.
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const cloud = resolve(root, '../../../apps/cloud');
const app = createRequire(resolve(cloud, 'package.json'));
const { build } = createRequire(app.resolve('tsx'))('esbuild');
const postcss = createRequire(app.resolve('next'))('postcss');
const tailwind = app('@tailwindcss/postcss');
const read = name => readFileSync(resolve(root, name));
const sha = buf => createHash('sha256').update(buf).digest('hex');

const out = await build({
  absWorkingDir: root, entryPoints: ['workspace.tsx'], bundle: true, write: false,
  platform: 'browser', target: 'es2020', minify: true, jsx: 'automatic',
  define: { 'process.env.NEXT_PUBLIC_MAP_STYLE_URL': '""', 'process.env.NODE_ENV': '"production"', 'process.env.NEXT_PUBLIC_PLATFORM_DEV_BOOTSTRAP': 'false' }, legalComments: 'eof',
  // Route the normal Next pages through the read-only in-memory data boundary.
  // Include relative imports from hooks used by dynamic object views.
  plugins: [{name: 'offline', setup(ctx) {
    ctx.onResolve({filter: /CustomerHandoffPanel$/}, () => ({path: resolve(root, "disabled.ts")}));
    ctx.onResolve({filter: /\/api-(hooks|fetch)$/}, ({path}) => ({
      path: resolve(root, path.endsWith('hooks') ? 'record-hooks.ts' : 'offline.ts'),
    }));
  }}],
  alias: {
    'next/image': './adapters.ts', 'next/navigation': './navigation.tsx', 'next/link': './navigation.tsx',
    'next/dynamic': './disabled.ts', 'maplibre-gl': './disabled.ts', 'swr': './offline.ts',
    '@': resolve(cloud, 'src')
  },
  nodePaths: [resolve(cloud, 'node_modules')], metafile: true, logOverride: { 'ignored-bare-import': 'silent' }
});
const localSources = Object.keys(out.metafile.inputs).filter(p => !p.includes('node_modules'));
for (const path of localSources) {
  if (path.startsWith('..') && !path.startsWith('../../../apps/cloud/src/') && !path.startsWith('../../../packages/contracts/src/')) throw new Error(path);
}
const from = resolve(cloud, 'public-demo.css');
const sources = localSources.filter(p => p.endsWith('.tsx') || p.endsWith('.ts'))
  .map(p => `@source "${resolve(root, p)}";`).join('\n');
const styles = '../../../apps/cloud/src/app/globals.css';
const shared = read(styles).toString().replace('@import "tailwindcss";', '@import "tailwindcss" source(none);')
  .replace('@import "maplibre-gl/dist/maplibre-gl.css";', '');
const { css } = await postcss([tailwind({ base: cloud, optimize: { minify: true } })])
  .process(`${shared}\n${sources}`, { from });
const manifest = { sources: {}, assets: {} };
for (const file of ['bundle.mjs', 'tsconfig.json', styles, ...localSources.sort()]) {
  manifest.sources[file] = sha(read(file));
}
for (const [file, data] of [['workspace.js', out.outputFiles[0].contents], ['workspace.css', Buffer.from(css)]]) {
  manifest.assets[file] = sha(data);
  writeFileSync(resolve(root, file + '.gz'), gzipSync(data, { level: 9 }));
}
writeFileSync(resolve(root, 'release.json'), JSON.stringify(manifest, null, 2) + '\n');
