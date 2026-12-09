/* The templates are official Astryx React output generated once at build time.
 * Adopt the controller-owned elements instead of replacing DOM event targets. */
(() => {
  const cache = new Map();
  function template(key, markup) {
    if (!cache.has(key)) {
      const template = document.createElement('template');
      template.innerHTML = markup;
      cache.set(key, template.content.firstElementChild);
    }
    return cache.get(key).cloneNode(true);
  }
  function componentFor(node) {
    if (node.dataset.ax) return node.dataset.ax;
    if (node.matches('button,.empty-click-area,.drag-handle')) return 'Button';
    if (node.matches('.lib-card,.list-row,.stratagem-item')) return 'Card';
    if (node.matches('.hotkey-icon,kbd')) return 'Kbd';
    if (node.matches('h1,h2,h3,h4,.lib-cat-header')) return 'Heading';
    if (node.matches('.lib-name,.hotkey-text,p,small')) return 'Text';
  }
  function decorate(root) {
    const nodes=[root,...root.querySelectorAll('[data-ax],button,.lib-card,.lib-check,.lib-favorite-star,.empty-click-area,.drag-handle,.list-row,.stratagem-item,.hotkey-icon,.hotkey-text,.lib-name,.lib-cat-header,kbd,h1,h2,h3,h4,p,small')];
    for(const el of nodes.reverse()){
      if(el.matches('.lib-check,.lib-favorite-star')){
        const icon=el.classList.contains('lib-check')?'check':'star';
        el.replaceChildren(template('icon-'+icon,HD2_ICONS[icon]));
        continue;
      }
      const kind=componentFor(el);
      if(!HD2_TEMPLATES[kind]||el.dataset.axBuilt)continue;
      const part=template(kind,HD2_TEMPLATES[kind]);
      const walker=document.createTreeWalker(part,NodeFilter.SHOW_TEXT);
      let marker; while(walker.nextNode()){if(walker.currentNode.data.toLowerCase()==='hd2astryxcontent'){marker=walker.currentNode;break;}}
      if(!marker)continue;
      const contents=Array.from(el.childNodes);
      const iconName=el.dataset.icon||(el.matches('.btn-remove,.lib-delete')?'x':
        el.matches('.btn-lock')?(el.classList.contains('locked')?'lock':'unlock'):el.matches('.drag-handle')?'drag':el.matches('.empty-click-area')?'plus':null);
      if(iconName&&HD2_ICONS[iconName]){
        if(el.matches('.btn-remove,.btn-lock,.lib-delete,.drag-handle'))contents.length=0;
        contents.unshift(template('icon-'+iconName,HD2_ICONS[iconName]));
      }
      if(kind==='Kbd')el.setAttribute('aria-label',el.textContent);
      if(kind==='Button') {
        for(let w=marker.parentElement;w&&w!==part;w=w.parentElement)w.dataset.axSlot='';
      }
      marker.replaceWith(...contents);
      for(const {name,value} of part.attributes) {
        if(name==='class') el.classList.add(...part.classList);
        else if(!el.hasAttribute(name)&&!(name==='aria-label'&&!value))el.setAttribute(name,value);
      }
      el.replaceChildren(...part.childNodes);
      el.dataset.axBuilt=kind;
    }
  }
  window.hd2UI=Object.freeze({decorate});
  document.addEventListener('DOMContentLoaded',()=>{
    const hosts=[...document.querySelectorAll('.ax-control-host')];
    if(!hosts.length)return;
    // Only visible form controls need React. The primary HUD and OCR windows
    // remain static and never download or evaluate this local bundle.
    let module;
    const observer=new IntersectionObserver(entries=>{
      for(const {target,isIntersecting} of entries)if(isIntersecting){
        observer.unobserve(target);
        module??=import('./controls.js');
        module.then(({mount})=>mount(target));
      }
    });
    hosts.forEach(host=>observer.observe(host));
  },{once:true});
})();
