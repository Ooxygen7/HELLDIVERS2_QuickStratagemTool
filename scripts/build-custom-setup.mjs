import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const src = path.join(root, 'src-tauri', 'windows', 'setup');
const {positionals, values} = parseArgs({
  allowPositionals: true,
  options: {config: {type: 'string'}, engine: {type: 'string'}, out: {type: 'string'}},
});
const [action] = positionals;
if (process.platform !== 'win32' || !['prepare', 'wrap'].includes(action)) {
  throw new Error('On Windows, use prepare [--out DIR] or wrap --engine EXE --out EXE.');
}
const readJson = f => JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const config = readJson(path.join(root, 'src-tauri', 'tauri.conf.json'));
const pkg = readJson(path.join(root, 'package.json'));
const product = {
  productName: config.productName, identifier: config.identifier, version: config.version,
  manufacturer: config.bundle.publisher ?? config.identifier.split('.')[1], mainBinaryName: pkg.name,
  ...(values.config ? readJson(values.config) : {}),
};
const fields = {Name: product.productName, Manufacturer: product.manufacturer, Binary: product.mainBinaryName,
  Identifier: product.identifier, Version: product.version};
if (Object.values(fields).some(v => typeof v !== 'string' || !v || /[\\/\r\n\x00-\x1f]/.test(v))) {
  throw new Error('Invalid installer product metadata.');
}
if (!/^\d+\.\d+\.\d+$/.test(product.version)) throw new Error('Invalid installer version.');
const uninstall = action === 'prepare';
if (!uninstall && (!values.engine || !values.out)) throw new Error('wrap needs --engine and --out.');
const output = uninstall
  ? path.join(path.resolve(values.out ?? path.join(root,'src-tauri','target','installer-theme')), 'uninstall.exe')
  : path.resolve(values.out);
const framework = path.join(process.env.SystemRoot, 'Microsoft.NET', 'Framework64', 'v4.0.30319');
const compiler = path.join(framework, 'csc.exe');
if (!existsSync(compiler)) throw new Error('Windows .NET Framework 4.x (64-bit) is required.');
mkdirSync(path.dirname(output), {recursive:true});
const staging = mkdtempSync(path.join(path.dirname(output), '.hd2-setup-'));
try {
  const metadata = path.join(staging, 'Product.cs');
  const cs = value => '@"' + value.replaceAll('"', '""') + '"';
  writeFileSync(metadata, [
    'using System.Reflection;',
    '[assembly: AssemblyProduct(' + cs(product.productName) + ')]',
    '[assembly: AssemblyCompany(' + cs(product.manufacturer) + ')]',
    '[assembly: AssemblyTitle(' + cs(product.productName + (uninstall ? ' Uninstaller' : ' Setup')) + ')]',
    '[assembly: AssemblyVersion(' + cs(product.version + '.0') + ')]',
    '[assembly: AssemblyInformationalVersion(' + cs(product.version) + ')]',
    'namespace Hd2.Setup { internal static class Product {',
    ...Object.entries(fields).map(([key, value]) => 'public const string ' + key + ' = ' + cs(value) + ';'),
    '} }',
  ].join('\n'), 'utf8');
  const icon = path.join(root, 'src-tauri', 'icons', 'icon.ico');
  const exe = path.join(staging, path.basename(output));
  const packageFiles = [product.mainBinaryName+'.exe','uninstall.exe','hd2-uninstall-engine.exe'];
  for (const [source, target] of Object.entries(config.bundle.resources)) {
    if (source.endsWith('/')) {
      const dir = path.resolve(root,'src-tauri',source);
      for (const entry of readdirSync(dir,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()))
        packageFiles.push(path.join(target,path.relative(dir,path.join(entry.parentPath,entry.name))));
    } else packageFiles.push(target);
  }
  const inventory=path.join(staging,'InstalledFiles.txt');
  writeFileSync(inventory,packageFiles.join('\n'));
  const references = ['WindowsBase','PresentationCore','PresentationFramework','UIAutomationTypes',
    'UIAutomationProvider'].map(name => path.join(framework, 'WPF', name + '.dll'));
  execFileSync(compiler, [
    '/nologo','/noconfig','/target:winexe','/platform:x64','/optimize+','/codepage:65001','/warnaserror',
    '/out:' + exe, '/win32icon:' + icon, '/win32manifest:' + path.join(src, 'app.manifest'),
    ...['System','System.Core','System.Xaml','System.Xml','System.Windows.Forms','System.Drawing','System.Security']
      .map(name => '/reference:' + path.join(framework, name + '.dll')),
    ...references.map(file => '/reference:' + file),
    '/resource:' + path.join(src, 'Shell.xaml') + ',Shell.xaml', '/resource:' + icon + ',App.ico',
    '/resource:' + path.join(src, 'StratagemWall.png') + ',StratagemWall.png',
    '/resource:' + inventory + ',InstalledFiles.txt',
    uninstall ? '/define:UNINSTALLER' : '/resource:' + path.resolve(values.engine) + ',InstallEngine.exe',
    metadata, ...['Program.cs','Shell.cs','DriftWall.cs','Relocation.cs','RemovalCleanup.cs'].map(name => path.join(src,name)),
  ], {stdio:'inherit'});
  renameSync(exe, output);
  console.log('Built custom Windows ' + (uninstall ? 'uninstaller' : 'setup') + ': ' + output);
} finally {
  rmSync(staging, {recursive:true,force:true});
}
