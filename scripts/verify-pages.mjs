import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { JSDOM } from 'jsdom';

const base = '/elsewhere/';
const site = new URL(base, 'https://example.test');
const dist = pathToFileURL(resolve(process.argv[2] ?? 'dist') + sep);

function artifactPath(reference, from = site) {
  const url = new URL(reference, from);
  assert(url.origin === site.origin && url.pathname.startsWith(base),
    `Resource is outside ${base}: ${reference}`);
  const file = new URL(url.pathname.slice(base.length), dist);
  const stat = statSync(file);
  assert(stat.isFile() && stat.size > 0, `Missing or empty resource: ${reference}`);
  return file;
}

const html = readFileSync(artifactPath('index.html'), 'utf8');
const { document } = new JSDOM(html).window;
const entry = document.querySelector('script[type="module"][src]')?.getAttribute('src');
const stylesheet = document.querySelector('link[rel="stylesheet"][href]')?.getAttribute('href');
assert(entry && stylesheet, 'Missing app entry point or stylesheet');

const bundle = readFileSync(artifactPath(entry), 'utf8');
const css = readFileSync(artifactPath(stylesheet), 'utf8');
const cssResources = [...css.matchAll(/url\(\s*["']?(\/[^\s"')]+)["']?\s*\)/g)]
  .map(([, reference]) => reference);
for (const reference of cssResources) artifactPath(reference, new URL(stylesheet, site));

for (const asset of ['fonts/geist/Geist[wght].ttf', 'fonts/geistmono/GeistMono[wght].ttf', 'textures/grain.svg']) {
  assert(cssResources.some(reference => decodeURI(reference) === base + asset),
    `Stylesheet does not reference ${base + asset}`);
}

for (const directory of ['data/', 'flags/']) {
  assert(bundle.includes(base + directory), `App bundle does not reference ${base + directory}`);
}
for (const name of ['cities.json', 'countries.json', 'countries.geojson', 'manifest.json']) {
  artifactPath(`data/${name}`);
}
for (const flag of readdirSync(new URL('../public/flags/', import.meta.url)).filter(name => name.endsWith('.svg'))) {
  artifactPath(`flags/${flag}`);
}

const worker = bundle.match(/['"](\/elsewhere\/assets\/maplibre-gl-worker-[^'"/]+\.js)['"]/)?.[1];
assert(worker, 'Missing MapLibre worker URL');
artifactPath(worker);

console.log(`Verified ${base} entry point, styles, fonts, texture, geodata, flags and MapLibre worker.`);
