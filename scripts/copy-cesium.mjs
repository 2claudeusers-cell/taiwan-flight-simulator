// Copies Cesium's run-time assets into public/cesium, where the app serves them.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const from = 'node_modules/cesium/Build/Cesium';
const to = 'public/cesium';
const { version } = JSON.parse(readFileSync('node_modules/cesium/package.json', 'utf8'));
const stamp = `${to}/version.txt`;

if (!existsSync(stamp) || readFileSync(stamp, 'utf8') !== version) {
  rmSync(to, { recursive: true, force: true });
  for (const dir of ['Assets', 'ThirdParty', 'Widgets', 'Workers']) {
    cpSync(`${from}/${dir}`, `${to}/${dir}`, { recursive: true });
  }
  writeFileSync(stamp, version);
  console.log(`Copied Cesium ${version} assets`);
}