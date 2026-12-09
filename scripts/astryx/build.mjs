import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {parse, parseFragment, serialize} from 'parse5';
import {build} from 'esbuild';
import {fragment,renderIcon,slot,iconNames} from './fragments.mjs';

const root=fileURLToPath(new URL('../../',import.meta.url));
const source=path.join(root,'ui'),dest=path.join(root,'dist-ui');
const htmlNode=html=>parseFragment(html).childNodes.find(n=>n.tagName);
function walk(node,fn) { fn(node); for(const child of [...(node.childNodes||[])]) walk(child,fn); }
function attr(n,k){return n.attrs?.find(a=>a.name===k)?.value;}
function set(n,k,v){const found=n.attrs.find(a=>a.name===k);if(found) found.value=v;else n.attrs.push({name:k,value:v});}
function classes(n){return (attr(n,'class')||'').split(/\s+/);}
function text(n){return n.value??(n.childNodes||[]).map(text).join('');}
function search(n,p){if(p(n))return n;for(const child of n.childNodes||[]){const result=search(child,p);if(result)return result;}}
function replace(n,r){const parent=n.parentNode; parent.childNodes.splice(parent.childNodes.indexOf(n),1,r);r.parentNode=parent;}
function adopt(original,output){
  for(const {name,value} of original.attrs) {
    if(name==='class')set(output,name,(attr(output,name)||'')+' '+value);
    else if(name==='style')set(output,name,(attr(output,name)||'')+';'+value);
    else set(output,name,value);
  }
}
function fieldLabel(n) {
  for(let p=n.parentNode;p;p=p.parentNode){
    if(classes(p).includes('set-row')) {
      const label=search(p,x=>classes(x).includes('set-label'));
      if(label)return text(label.childNodes.find(x=>x.tagName)||label).trim();
    }
  }
  return attr(n,'aria-label')||attr(n,'placeholder')||attr(n,'id');
}
function labelId(n) {
  for(let p=n.parentNode;p;p=p.parentNode){
    if(!classes(p).includes('set-row'))continue;
    const field=search(p,x=>classes(x).includes('set-label'));
    if(field)return attr(field.childNodes.find(x=>x.tagName)||field,'id');
  }
}
function kind(n){
  const cls=classes(n),has=x=>cls.includes(x),id=attr(n,'id');
  if(attr(n,'data-ax'))return attr(n,'data-ax');
  if(n.tagName==='select')return 'Selector';
  if(n.tagName==='input')return ({range:'Slider',number:'NumberInput',file:'FileInput',text:'TextInput',search:'TextInput'})[attr(n,'type')||'text'];
  if(n.tagName==='dialog'||has('confirm-box'))return 'Dialog';
  if(has('workspace-nav'))return 'SideNav';
  if(has('modal-title')||has('set-title')||/^h[1-6]$/.test(n.tagName))return 'Heading';
  if(has('toggle-option'))return 'ToggleButton';
  if(n.tagName==='button')return 'Button';
  if(has('toggle-box')||has('confirm-footer')||has('titlebar-controls'))return 'ButtonGroup';
  if(has('set-group'))return 'Card';
  if(has('slot-count'))return 'Badge';
  if(has('set-row')||id==='library-modal'||id==='settings-modal'||id==='add-strat-modal')return 'Section';
  if(has('set-label')||has('mode-options'))return 'Stack';
  if(n.tagName==='p'||has('set-desc')||has('lib-favorite-hint')||id==='mdl3-status')return 'Text';
  return null;
}
const isSlots=n=>n.nodeName==='#text'&&n.value.toLowerCase()===slot.toLowerCase();
function convert(n) {
  // Controllers use the original fields for value, option IDs and change events.
  // A lazily mounted official React control owns the visible selector/slider.
  const k=kind(n); if(!k)return;
  if(['Selector','Slider','FileInput'].includes(k)){
    const control=k==='FileInput'&&n.parentNode.tagName==='label'?n.parentNode:n;
    const holder=htmlNode('<div class="ax-control-host"></div>');
    set(holder,'data-control',k);set(holder,'data-field',attr(n,'id'));set(holder,'data-label',fieldLabel(n));
    const externalLabel=labelId(n);
    if(externalLabel)set(holder,'data-label-id',externalLabel);
    set(control,'hidden','');set(control,'aria-hidden','true');set(n,'tabindex','-1');
    const at=control.parentNode.childNodes.indexOf(control);
    control.parentNode.childNodes.splice(at+1,0,holder);holder.parentNode=control.parentNode;return;
  }
  const opts={id:attr(n,'id'),label:attr(n,'aria-label')||fieldLabel(n)||'', level:Number(n.tagName.slice(1))||2,
    inline:n.tagName!=='dialog',variant:classes(n).includes('primary')?'primary':classes(n).includes('btn-danger')?'destructive':classes(n).some(c=>['lang-btn','window-btn','nav-item'].includes(c))?'ghost':'secondary',
    pressed:classes(n).includes('active')};
  const out=htmlNode(fragment(k,opts));
  if(!out)throw Error('Component rendered empty: '+k);
  const input=search(out,x=>x.tagName==='input');
  if(k==='TextInput'||k==='NumberInput'){
    adopt(n,input);set(out,'class',attr(out,'class')+' ax-editor');
    const externalLabel=labelId(n);
    if(externalLabel)set(input,'aria-labelledby',externalLabel);
    replace(n,out);return;
  }
  // Preserve native controller entry points and the source layout semantics.
  // Layout work is owned by the app's grid CSS; flatten component-only inner
  // layout boxes so previously adjacent flex/grid children remain siblings.
  const markers=[];walk(out,x=>{if(isSlots(x))markers.push(x)});
  if(!markers.length)throw Error('No Astryx content slot in '+k);
  const marker=markers[0],parent=marker.parentNode;
  const children=[...n.childNodes];
  const icon=attr(n,'data-icon');
  if(icon)children.unshift(htmlNode(renderIcon(icon)));
  parent.childNodes.splice(parent.childNodes.indexOf(marker),1,...children);children.forEach(c=>c.parentNode=parent);
  for(const extra of markers.slice(1)){extra.value='';}
  if(['ToggleButton','Button','Section','Toolbar','Dialog','SideNav','Banner','Badge'].includes(k)){
    for(let wrapper=parent;wrapper!==out;wrapper=wrapper.parentNode){
      set(wrapper,'data-ax-slot','');
    }
  }
  // The native template's button label must follow its live translated text.
  if(k==='Button'||k==='ToggleButton')out.attrs=out.attrs.filter(a=>a.name!=='aria-label'||attr(n,'aria-label'));
  if(k==='Kbd')set(out,'aria-label',text(n).trim());
  if(k==='Badge')out.attrs=out.attrs.filter(a=>a.name!=='title');
  adopt(n,out);set(out,'data-ax-built',k);
  replace(n,out);
}

function compileHtml(sourceHtml) {
  const document=parse(sourceHtml);
  const html=search(document,x=>x.tagName==='html'),head=search(document,x=>x.tagName==='head');
  set(html,'data-astryx-theme','neutral');set(html,'data-astryx-theme-colors','');set(html,'data-theme','dark');
  const original=[];walk(document,n=>{if(n.tagName)original.push(n)});
  for(const n of original.reverse())convert(n);
  const stylesheet=htmlNode('<link rel="stylesheet" href="./ax/core.css">');
  const script=htmlNode('<script src="./ax/parts.js"></script>');
  head.childNodes.unshift(stylesheet,script);stylesheet.parentNode=script.parentNode=head;
  return serialize(document);
}
const staging=await fs.mkdtemp(path.join(root,'dist-ui-build-'));
try{
 const assets=path.join(staging,'ax');await fs.mkdir(assets);
 await fs.cp(source,staging,{recursive:true});
 for(const file of (await fs.readdir(source)).filter(f=>f.endsWith('.html'))){
   await fs.writeFile(path.join(staging,file),compileHtml(await fs.readFile(path.join(source,file),'utf8')));
 }
 const templates={};
 for(const name of ['Button','Card','Text','Heading','Kbd'])templates[name]=fragment(name);
 const icons=Object.fromEntries(iconNames.map(name=>[name,renderIcon(name)]));
 const runtime=await fs.readFile(new URL('./parts.js',import.meta.url),'utf8');
 await build({stdin:{contents:runtime,loader:'js'},define:{HD2_TEMPLATES:JSON.stringify(templates),HD2_ICONS:JSON.stringify(icons)},
    minify:true,outfile:path.join(assets,'parts.js')});
 const allMessages=JSON.parse(await fs.readFile(path.join(root,'node_modules/@astryxdesign/core/locales/zh-CN.json'),'utf8'));
 const messages=Object.fromEntries(Object.entries(allMessages).filter(([key])=>/^@astryx\.(fileInput|selector|slider|field|layer|popover|listbox)\./.test(key)));
 await build({entryPoints:[fileURLToPath(new URL('./controls.jsx',import.meta.url))],bundle:true,minify:true,format:'esm',
   define:{'process.env.NODE_ENV':'"production"',HD2_MESSAGES:JSON.stringify(messages)},outfile:path.join(assets,'controls.js'),legalComments:'eof'});
 const style=await fs.readFile(new URL('./theme.css',import.meta.url),'utf8');
 const officialCSS=await Promise.all(['@astryxdesign/core/astryx.css','@astryxdesign/theme-neutral/theme.css'].map(name=>fs.readFile(fileURLToPath(import.meta.resolve(name)),'utf8')));
 await build({stdin:{contents:[...officialCSS,style].join('\n'),loader:'css'},minify:true,outfile:path.join(assets,'core.css')});
 const licenses=await fs.readFile(new URL('./LICENSE-Astryx.txt',import.meta.url),'utf8');
 const notices=[licenses, 'GitHub mark (Octicons)\n'+await fs.readFile(new URL('./LICENSE-Octicons.txt',import.meta.url),'utf8')];
 for(const name of ['lucide-react','react','react-dom','scheduler','styleq','intl-messageformat','@formatjs/icu-messageformat-parser','@formatjs/icu-skeleton-parser','@formatjs/fast-memoize']){
   const dir=path.join(root,'node_modules',name);
   const files=await fs.readdir(dir).catch(()=>[]);
   const file=files.find(n=>/^license(?:\.md|\.txt)?$/i.test(n));if(file)notices.push(name+'\n'+await fs.readFile(path.join(dir,file),'utf8'));
 }
 await fs.writeFile(path.join(assets,'licenses.txt'),notices.join('\n\n'));
 // A removed source asset must also disappear from the shipped application.
 // Both generated directories are direct children of this project.
 if(path.dirname(dest)!==path.dirname(staging)||path.basename(dest)!=='dist-ui')throw Error('Invalid generated UI path');
 await fs.rm(dest,{recursive:true,force:true});
 await fs.rename(staging,dest);
 console.log('Built offline Astryx pages in dist-ui.');
}finally{await fs.rm(staging,{recursive:true,force:true});}
