import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = name => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };
const toolDir = arg('--tools') || process.env.MDL3_MODDER_TOOLS;
if (!toolDir) throw Error('Pass --tools <MDL3 For Modder directory> (gui_assets.py, dev.67 or compatible).');
const packer = path.resolve(toolDir, 'gui_assets.py');
if (!fs.existsSync(packer)) throw Error('MDL3 gui_assets.py is missing.');
const python = arg('--python') || 'python';
const output = path.resolve(arg('--out') || path.join(root, 'artifacts', 'mdl3'));
const version = '1.1.2';
const build = path.join(output, 'HD2TriggerHUD-' + version);
const pngDir = path.join(output, 'icons');
fs.mkdirSync(build, { recursive: true });
fs.mkdirSync(pngDir, { recursive: true });

const html = fs.readFileSync(path.join(root, 'ui', 'index.html'), 'utf8');
const start = html.indexOf('const defaultStratagemDB = [');
const end = html.indexOf('let stratagemDB', start);
if (start < 0 || end < start) throw Error('Bundled catalog not found.');
const catalog = vm.runInNewContext(html.slice(start, end) + '\ndefaultStratagemDB;', {}, {timeout:1000});
const icons = new Map(catalog.map(item => [item.id.toLowerCase(), item.icon]));
const context = {window:{}};
vm.runInNewContext(fs.readFileSync(path.join(root, 'ui', 'mdl3-loadout.js'), 'utf8'), context);
for (const item of context.window.hd2Mdl3.missionCatalog) {
    const key = item.hudIcon || item.id;
    if (icons.has(key) && icons.get(key) !== item.icon) throw Error('Conflicting HUD texture: ' + key);
    icons.set(key, item.icon);
}
icons.set('unknown', 'Locations_Icon.svg');
const overrides = path.join(root, 'mods', 'HD2TriggerHUD', 'icons');
for (const file of fs.readdirSync(overrides)) {
    if (!/^[a-z0-9_]{1,64}\.(svg|png)$/.test(file)) throw Error('Invalid icon override');
    icons.set(path.parse(file).name, 'icons/' + file);
}
const require = createRequire(path.join(root, 'server', 'stratagem-admin', 'package.json'));
const sharp = require('sharp');
const paths = [], records = [];
for (const [id, filename] of [...icons].sort(([a],[b]) => a.localeCompare(b))) {
    if (!/^[a-z0-9_]{1,64}$/.test(id) || !/^(icons\/)?[A-Za-z0-9_.-]+\.(svg|png)$/.test(filename)) throw Error('Invalid icon resource');
    const input = fs.readFileSync(path.join(root, filename.startsWith('icons/') ? 'mods/HD2TriggerHUD' : 'ui', filename));
    const dest = path.join(pngDir, id + '.png');
    // Preserve original art and alpha. No border, background, trim or inset.
    await sharp(input, {density:192}).resize(128, 128, {fit:'contain', background:{r:0,g:0,b:0,alpha:0}})
        .ensureAlpha().png().toFile(dest);
    paths.push(dest);
    records.push({id, source:filename, sha256:crypto.createHash('sha256').update(input).digest('hex')});
}
let lua = fs.readFileSync(path.join(root, 'mods', 'HD2TriggerHUD', 'mod.lua'), 'utf8');
lua = lua.replace('local ICONS = {unknown = true}', 'local ICONS = {' + [...icons.keys()].sort().map(id => id + '=true').join(',') + '}');
const adapter = fs.readFileSync(path.join(root, 'mods', 'HD2TriggerHUD', 'deployed.lua'), 'utf8');
lua = lua.replace(/return mod\s*$/, adapter);
const luaPath = path.join(output, 'hud.lua');
fs.writeFileSync(luaPath, lua);
const result = spawnSync(python, [packer, '--mod', 'mods/hd2trigger/hud', ...paths, '--lua', luaPath, '--out', build], {stdio:'inherit'});
if (result.status !== 0) throw Error('MDL3 asset conversion failed: ' + result.error);
const manifest = {Name:'战备触发器 HUD / HD2 Trigger HUD ' + version, Guid:'c334e77f-7cf1-41eb-bc9b-40eb5d2390fa', Version:1,
    Description:'纯图标战备 HUD，布局在 MDL3 内设置。需要 MDL3 + Data Hub 和 2.0.12 或更新的战备触发器。',
    Options:[{Name:'战备触发器 HUD', Description:'Icons, animation and in-game layout settings', Include:['data']}]};
fs.writeFileSync(path.join(build, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.copyFileSync(path.join(root, 'mods', 'HD2TriggerHUD', 'README.md'), path.join(build, 'README.md'));
fs.writeFileSync(path.join(build, 'icons.json'), JSON.stringify({version, icons:records}, null, 2) + '\n');
const zip = path.join(output, 'HD2TriggerHUD-' + version + '.zip');
const z = spawnSync(python, ['-c',
    'import sys,zipfile;from pathlib import Path;r=Path(sys.argv[1]);z=zipfile.ZipFile(sys.argv[2],"w",zipfile.ZIP_DEFLATED);[(z.writestr(zipfile.ZipInfo(p.relative_to(r).as_posix(),(2026,1,1,0,0,0)),p.read_bytes(),compress_type=zipfile.ZIP_DEFLATED)) for p in sorted(r.rglob("*")) if p.is_file()];z.close()', build, zip], {stdio:'inherit'});
if (z.status !== 0) throw Error('MOD ZIP creation failed');
const digest = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex');
fs.writeFileSync(zip + '.sha256', digest + '  ' + path.basename(zip) + '\n');
console.log(`${icons.size} icon textures, one deployed addon: ${zip}\nSHA256 ${digest}`);
