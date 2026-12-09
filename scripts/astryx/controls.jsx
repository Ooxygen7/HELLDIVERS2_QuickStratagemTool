import React, {useSyncExternalStore} from 'react';
import {createRoot} from 'react-dom/client';
import {Selector} from '@astryxdesign/core/Selector';
import {Slider} from '@astryxdesign/core/Slider';
import {FileInput} from '@astryxdesign/core/FileInput';
import {InternationalizationProvider} from '@astryxdesign/core/i18n';

const messages={'zh-CN':HD2_MESSAGES};
export function mount(host) {
  const field=document.getElementById(host.dataset.field);
  if(!field||host.hasChildNodes())return;
  const isFile=host.dataset.control==='FileInput';
  const label=document.getElementById(host.dataset.labelId);
  const controlId=field.id+'-control';
  if(label?.htmlFor===field.id)label.htmlFor=controlId;
  let file=null, version=0;
  const listeners=new Set();
  const changed=()=>{version++; for(const notify of listeners)notify();};
  const subscribe=notify=>{listeners.add(notify);return ()=>listeners.delete(notify);};
  // Source controllers assign native properties directly when opening settings
  // or restoring a selection. A setter on these few model fields avoids polling.
  const desc=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),'value');
  Object.defineProperty(field,'value',{configurable:true,get(){return desc.get.call(this);},set(v){
    desc.set.call(this,v); if(isFile&&v==='')file=null;
    changed();
  }});
  const observer=new MutationObserver(changed);
  observer.observe(field,{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['disabled','max','min','selected','value']});
  if(label)observer.observe(label,{childList:true,subtree:true,characterData:true});
  observer.observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
  const labelNode=isFile?document.getElementById('txt-add-upload'):null;
  if(labelNode)observer.observe(labelNode,{childList:true,subtree:true,characterData:true});
  function set(value,event) {
    field.value=value;
    field.dispatchEvent(new Event(event,{bubbles:true}));
  }
  function handleFile(next){
    const transfer=new DataTransfer();
    if(next)transfer.items.add(next);
    field.files=transfer.files;
    file=next;
    field.dispatchEvent(new Event('change',{bubbles:true}));
    changed();
  }
  function Control(){
    useSyncExternalStore(subscribe,()=>version);
    const locale=document.documentElement.lang.startsWith('zh')?'zh-CN':'en';
    const props={id:controlId,label:label?.textContent||host.dataset.label||field.id,isLabelHidden:true,isDisabled:field.disabled};
    let control;
    switch(host.dataset.control){
      case 'Selector':
        control=<Selector {...props} value={field.value} options={[...field.options].map(o=>({value:o.value,label:o.textContent,disabled:o.disabled}))}
          onChange={v=>set(v,'change')} />;
        break;
      case 'Slider':
        control=<Slider {...props} value={Number(field.value)} min={Number(field.min)} max={Number(field.max)}
          step={Number(field.step)||1} valueDisplay="none" onChange={v=>set(String(v),'input')} />;
        break;
      case 'FileInput':
        control=<FileInput {...props} value={file} mode="input" placeholder={labelNode?.textContent} accept={field.accept}
          onChange={handleFile}/>;
        break;
      default: throw Error('Unsupported Astryx control');
    }
    return <InternationalizationProvider locale={locale} messages={messages}>{control}</InternationalizationProvider>;
  }
  createRoot(host).render(<Control/>);
}
