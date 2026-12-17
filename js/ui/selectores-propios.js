// Menú de moneda y calendario propios, en lugar de los selectores del sistema
// (la rueda del iPhone para S/ · US$ y su calendario).
//
// El <select> y el <input type="date"> originales SIGUEN en la página y son la
// fuente de verdad: la app los lee y los escribe como siempre (.value,
// .disabled, hidden, onchange). Aquí solo se tapan con un botón que muestra
// su valor y abre el menú o el calendario. Al elegir se escribe el valor en
// el control original y se lanzan 'input' y 'change', así que sus onchange
// corren igual que con el selector del sistema. Para que el botón se entere
// cuando el código cambia el valor (abrir la hoja, editar un movimiento),
// se envuelve el `value` de ESE elemento, sin tocar el del prototipo.

const SP_MESES=['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
const SP_MESES_CORTOS=['ene.','feb.','mar.','abr.','may.','jun.','jul.','ago.','sept.','oct.','nov.','dic.'];
const SP_DIAS=['L','M','M','J','V','S','D'];
const SP_NOMBRES_MONEDA={PEN:'Soles',USD:'Dólares'};
// Fechas que la app siempre necesita: su calendario no ofrece "Borrar".
const SP_FECHAS_OBLIGATORIAS=new Set(['iFec','abonoFecha','editAbonoFecha','payEditDate','capHoy','dFechaInicio']);

const SP_FLECHA='<svg class="sp-flecha" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const SP_MARCA='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
const SP_ANTERIOR='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>';
const SP_SIGUIENTE='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg>';

const spEsc=t=>String(t).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const spDos=n=>String(n).padStart(2,'0');
const spIso=d=>`${d.getFullYear()}-${spDos(d.getMonth()+1)}-${spDos(d.getDate())}`;
function spLeerIso(t){
  const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(t||'');
  return m?new Date(Number(m[1]),Number(m[2])-1,Number(m[3])):null;
}
const spFechaCorta=d=>`${d.getDate()} ${SP_MESES_CORTOS[d.getMonth()]} ${d.getFullYear()}`;

// Avisar al botón cuando el código escribe el valor del control original.
function spVigilarValor(el,proto,props,pintar){
  for(const p of props){
    const d=Object.getOwnPropertyDescriptor(proto,p);
    if(!d?.set)continue;
    Object.defineProperty(el,p,{configurable:true,enumerable:true,
      get(){return d.get.call(this);},
      set(v){d.set.call(this,v);pintar();}});
  }
  new MutationObserver(pintar).observe(el,{attributes:true,attributeFilter:['hidden','disabled','min','max'],childList:true,subtree:true});
  el.addEventListener('change',pintar);
}
function spEmitir(el){
  el.dispatchEvent(new Event('input',{bubbles:true}));
  el.dispatchEvent(new Event('change',{bubbles:true}));
}
function spOcultarNativo(el){
  el.classList.add('sp-nativo');
  el.tabIndex=-1;
  el.setAttribute('aria-hidden','true');
}

// ── Ventanita flotante (la comparten el menú y el calendario) ───────────────
let spAbierta=null;

function spAbrir(ancla,contenido,clase){
  spCerrar(false);
  const capa=document.createElement('div');
  capa.className='sp-capa';
  const pop=document.createElement('div');
  pop.className='sp-pop '+clase;
  pop.setAttribute('role','dialog');
  pop.append(contenido);
  capa.append(pop);
  document.body.append(capa);
  spColocar(ancla,pop);
  ancla.setAttribute('aria-expanded','true');
  // Tocar fuera cierra, sin que el toque llegue a lo de abajo.
  capa.addEventListener('pointerdown',e=>{if(e.target===capa){e.preventDefault();spCerrar();}});
  capa.addEventListener('click',e=>{if(e.target===capa)e.stopPropagation();});
  // Escape cierra solo esto, no la hoja de debajo (dom.js escucha Escape).
  const tecla=e=>{if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();spCerrar();}};
  document.addEventListener('keydown',tecla,true);
  addEventListener('resize',spCerrarSinFoco);
  spAbierta={capa,ancla,tecla};
  requestAnimationFrame(()=>requestAnimationFrame(()=>capa.classList.add('abierta')));
  (pop.querySelector('[aria-selected="true"]')||pop.querySelector('button'))?.focus({preventScroll:true});
  return pop;
}
function spCerrarSinFoco(){spCerrar(false);}
function spCerrar(devolverFoco=true){
  if(!spAbierta)return;
  const {capa,ancla,tecla}=spAbierta;
  spAbierta=null;
  document.removeEventListener('keydown',tecla,true);
  removeEventListener('resize',spCerrarSinFoco);
  ancla.setAttribute('aria-expanded','false');
  capa.classList.remove('abierta');
  capa.classList.add('cerrando');
  setTimeout(()=>capa.remove(),200);
  if(devolverFoco)ancla.focus({preventScroll:true});
}
// Debajo del botón si cabe; si no, encima. Crece desde el botón.
function spColocar(ancla,pop){
  const r=ancla.getBoundingClientRect(),vw=innerWidth,vh=innerHeight,m=12;
  const w=pop.offsetWidth,h=pop.offsetHeight;
  const left=Math.min(Math.max(m,r.left),vw-w-m);
  let top=r.bottom+8,arriba=false;
  if(top+h>vh-m&&r.top-8-h>=m){top=r.top-8-h;arriba=true;}
  top=Math.max(m,Math.min(top,vh-h-m));
  pop.style.left=left+'px';
  pop.style.top=top+'px';
  pop.style.transformOrigin=`${Math.round(r.left+r.width/2-left)}px ${arriba?h:0}px`;
}

// ── Menú de moneda ──────────────────────────────────────────────────────────
function spMejorarSelect(sel){
  const btn=document.createElement('button');
  btn.type='button';
  btn.className='sp-moneda';
  btn.setAttribute('aria-haspopup','listbox');
  btn.setAttribute('aria-expanded','false');
  sel.after(btn);
  spOcultarNativo(sel);
  const pintar=()=>{
    const o=sel.options[sel.selectedIndex];
    btn.innerHTML=`<span>${spEsc(o?.text||'')}</span>`+(sel.disabled?'':SP_FLECHA);
    btn.disabled=sel.disabled;
    btn.hidden=sel.hidden;
    btn.setAttribute('aria-label',`${sel.getAttribute('aria-label')||'Opción'}: ${SP_NOMBRES_MONEDA[o?.value]||o?.text||''}`);
  };
  spVigilarValor(sel,HTMLSelectElement.prototype,['value','selectedIndex'],pintar);
  btn.addEventListener('click',()=>{
    if(sel.disabled)return;
    const lista=document.createElement('div');
    lista.className='sp-lista';
    lista.setAttribute('role','listbox');
    lista.setAttribute('aria-label',sel.getAttribute('aria-label')||'Opciones');
    for(const o of sel.options){
      const b=document.createElement('button');
      b.type='button';
      b.className='sp-opcion';
      b.setAttribute('role','option');
      b.setAttribute('aria-selected',String(o.selected));
      b.innerHTML=`<strong>${spEsc(o.text)}</strong><span>${spEsc(SP_NOMBRES_MONEDA[o.value]||'')}</span>${SP_MARCA}`;
      b.addEventListener('click',()=>{
        const cambia=sel.value!==o.value;
        sel.value=o.value;
        spCerrar();
        if(cambia)spEmitir(sel);
      });
      lista.append(b);
    }
    spAbrir(btn,lista,'sp-pop-menu');
  });
  pintar();
}

// ── Calendario ──────────────────────────────────────────────────────────────
function spMejorarFecha(inp){
  const btn=document.createElement('button');
  btn.type='button';
  btn.className='sp-fecha'+(inp.classList.contains('sel')?' sel':'');
  btn.setAttribute('aria-haspopup','dialog');
  btn.setAttribute('aria-expanded','false');
  inp.after(btn);
  spOcultarNativo(inp);
  const nombre=()=>inp.getAttribute('aria-label')||[...(inp.labels||[])].map(l=>l.textContent.trim()).filter(Boolean)[0]||'Fecha';
  const pintar=()=>{
    const d=spLeerIso(inp.value);
    btn.textContent=d?spFechaCorta(d):'Elegir fecha';
    btn.classList.toggle('vacia',!d);
    btn.disabled=inp.disabled;
    btn.hidden=inp.hidden;
    btn.setAttribute('aria-label',`${nombre()}: ${d?d.toLocaleDateString('es-PE',{dateStyle:'long'}):'sin elegir'}`);
  };
  spVigilarValor(inp,HTMLInputElement.prototype,['value','valueAsDate','valueAsNumber'],pintar);
  // Tocar la etiqueta (o el resto de la píldora) abre el calendario propio,
  // no el del sistema.
  for(const l of inp.labels||[])l.addEventListener('click',e=>{
    if(btn.contains(e.target))return;
    e.preventDefault();
    if(!btn.disabled)btn.click();
  });
  btn.addEventListener('click',e=>{
    e.preventDefault();
    if(inp.disabled)return;
    spAbrirCalendario(btn,inp);
  });
  pintar();
}

function spAbrirCalendario(btn,inp){
  const hoy=new Date();hoy.setHours(0,0,0,0);
  const elegida=spLeerIso(inp.value);
  const min=spLeerIso(inp.min),max=spLeerIso(inp.max);
  const fuera=d=>(min&&d<min)||(max&&d>max);
  let vista=new Date((elegida||hoy).getFullYear(),(elegida||hoy).getMonth(),1);

  const raiz=document.createElement('div');
  raiz.className='sp-cal';
  raiz.innerHTML=`
    <div class="sp-cal-cab">
      <button type="button" class="sp-cal-nav" data-paso="-1" aria-label="Mes anterior">${SP_ANTERIOR}</button>
      <strong class="sp-cal-titulo" aria-live="polite"></strong>
      <button type="button" class="sp-cal-nav" data-paso="1" aria-label="Mes siguiente">${SP_SIGUIENTE}</button>
    </div>
    <div class="sp-cal-dias" aria-hidden="true">${SP_DIAS.map(d=>`<span>${d}</span>`).join('')}</div>
    <div class="sp-cal-rejilla" role="grid"></div>
    <div class="sp-cal-pie">
      ${SP_FECHAS_OBLIGATORIAS.has(inp.id)?'':'<button type="button" class="sp-cal-borrar">Borrar</button>'}
      <button type="button" class="sp-cal-hoy"${fuera(hoy)?' disabled':''}>Hoy</button>
    </div>`;
  const titulo=raiz.querySelector('.sp-cal-titulo'),rejilla=raiz.querySelector('.sp-cal-rejilla');

  const elegir=d=>{
    inp.value=spIso(d);
    // Se ve el día marcado un instante antes de cerrar.
    rejilla.querySelector(`[data-dia="${spIso(d)}"]`)?.setAttribute('aria-selected','true');
    setTimeout(()=>{spCerrar();spEmitir(inp);},140);
  };
  const pintarMes=direccion=>{
    titulo.textContent=`${SP_MESES[vista.getMonth()]} ${vista.getFullYear()}`;
    // La semana empieza el lunes, como en Perú.
    const inicio=new Date(vista);
    inicio.setDate(1-((vista.getDay()+6)%7));
    let html='';
    for(let i=0;i<42;i++){
      const d=new Date(inicio.getFullYear(),inicio.getMonth(),inicio.getDate()+i);
      const clases=['sp-dia'];
      if(d.getMonth()!==vista.getMonth())clases.push('otro-mes');
      const esHoy=d.getTime()===hoy.getTime(),esElegida=elegida&&d.getTime()===elegida.getTime();
      html+=`<button type="button" class="${clases.join(' ')}" data-dia="${spIso(d)}"${esHoy?' aria-current="date"':''} aria-selected="${Boolean(esElegida)}"${fuera(d)?' disabled':''} aria-label="${d.toLocaleDateString('es-PE',{dateStyle:'full'})}">${d.getDate()}</button>`;
    }
    rejilla.innerHTML=html;
    if(direccion){
      rejilla.classList.remove('va-izq','va-der');
      void rejilla.offsetWidth;
      rejilla.classList.add(direccion>0?'va-der':'va-izq');
    }
  };
  raiz.addEventListener('click',e=>{
    const nav=e.target.closest('.sp-cal-nav');
    if(nav){const paso=Number(nav.dataset.paso);vista=new Date(vista.getFullYear(),vista.getMonth()+paso,1);pintarMes(paso);return;}
    const dia=e.target.closest('.sp-dia');
    if(dia&&!dia.disabled){elegir(spLeerIso(dia.dataset.dia));return;}
    if(e.target.closest('.sp-cal-hoy')){elegir(hoy);return;}
    if(e.target.closest('.sp-cal-borrar')){inp.value='';spCerrar();spEmitir(inp);}
  });
  // Deslizar de lado cambia de mes.
  let x0=null;
  rejilla.addEventListener('touchstart',e=>{x0=e.touches.length===1?e.touches[0].clientX:null;},{passive:true});
  rejilla.addEventListener('touchend',e=>{
    if(x0===null)return;
    const dx=e.changedTouches[0].clientX-x0;x0=null;
    if(Math.abs(dx)<40)return;
    const paso=dx<0?1:-1;
    vista=new Date(vista.getFullYear(),vista.getMonth()+paso,1);pintarMes(paso);
  });
  pintarMes(0);
  spAbrir(btn,raiz,'sp-pop-cal');
}

export function initializeSelectoresPropios(){
  document.querySelectorAll('select.moneda-sel').forEach(spMejorarSelect);
  document.querySelectorAll('input[type="date"]').forEach(spMejorarFecha);
}
