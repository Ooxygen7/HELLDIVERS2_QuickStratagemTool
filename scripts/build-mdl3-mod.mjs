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
const version = '1.3.4';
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
    const gray = path.join(pngDir, 'gray_' + id + '.png');
    await sharp(dest).grayscale().toColourspace('srgb').png().toFile(gray);
    paths.push(gray);
    records.push({id, source:filename, sha256:crypto.createHash('sha256').update(input).digest('hex')});
}
let lua = fs.readFileSync(path.join(root, 'mods', 'HD2TriggerHUD', 'mod.lua'), 'utf8');
// Precompute nested alpha masks. Each angle uses one bitmap on the game
// canvas, including when the sweep crosses a corner of the square icon.
const clockSteps = Number(lua.match(/^local CLOCK_STEPS = (\d+)$/m)[1]);
const side = 64, samples = 4;
const ranks = new Uint16Array(side * side * samples * samples);
for (let y = 0; y < side * samples; y++) {
    for (let x = 0; x < side * samples; x++) {
        const mid = side * samples / 2;
        const angle = Math.atan2(x + .5 - mid, mid - y - .5) / (2 * Math.PI);
        ranks[y * side * samples + x] = Math.floor(((angle + 1) % 1) * clockSteps);
    }
}
for (let step = 1; step <= clockSteps; step++) {
    const rgba = Buffer.alloc(side * side * 4, 255);
    for (let y = 0; y < side; y++) {
        for (let x = 0; x < side; x++) {
            let covered = 0;
            for (let sy = 0; sy < samples; sy++) {
                const start = (y * samples + sy) * side * samples + x * samples;
                for (let sx = 0; sx < samples; sx++) {
                    if (ranks[start + sx] >= clockSteps - step) covered++;
                }
            }
            rgba[(y * side + x) * 4 + 3] = Math.round(255 * covered / (samples * samples));
        }
    }
    const dest = path.join(pngDir, 'clock_' + step + '.png');
    await sharp(rgba, {raw:{width:side,height:side,channels:4}}).png().toFile(dest);
    paths.push(dest);
}
const missions = [
    ...catalog.filter(s => s.grp === 'mission' && s.id !== 'mis_sos').map(s => ({...s, codes:[s.seq.join('')]})),
    ...context.window.hd2Mdl3.missionCatalog
];
const quote = value => JSON.stringify(value);
const missionRows = missions.map(s => `{id=${quote(s.id)},zh=${quote(s.name.zh)},en=${quote(s.name.en)},codes={${s.codes.map(quote).join(',')}}}`);
lua = lua.replace('local MISSIONS = {}', () => 'local MISSIONS = {' + missionRows.join(',\n') + '}');
lua = lua.replace('local ICONS = {unknown = true}', 'local ICONS = {' + [...icons.keys()].sort().map(id => id + '=true').join(',') + '}');
const adapter = fs.readFileSync(path.join(root, 'mods', 'HD2TriggerHUD', 'deployed.lua'), 'utf8');
lua = lua.replace(/return mod\s*$/, adapter);
const luaPath = path.join(output, 'hud.lua');
fs.writeFileSync(luaPath, lua);
const result = spawnSync(python, [packer, '--mod', 'mods/hd2trigger/hud', ...paths.map(file => path.basename(file)), '--lua', luaPath, '--out', build], {cwd:pngDir,stdio:'inherit'});
if (result.status !== 0) throw Error('MDL3 asset conversion failed: ' + result.error);
const manifest = {Name:'战备触发器 HUD / HD2 Trigger HUD ' + version, Guid:'c334e77f-7cf1-41eb-bc9b-40eb5d2390fa', Version:1,
    Description:'游戏内战备 HUD，支持列表、按住呼出的轮盘与战备冷却。完整功能需要 MDL3、HD2 Data Hub 和战备触发器 2.1.14 或更新版本。',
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
console.log(`${icons.size} icons with grayscale variants: ${zip}\nSHA256 ${digest}`);
