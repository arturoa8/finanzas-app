// Una pieza de fondo que se desliza a la opción elegida en vez de saltar.
// Empezó en el selector de Inicio (Este mes · Acumulado · Neto · Patrimonio)
// y ahora está en todos los grupos de opciones de la app: la barra inferior,
// las pestañas y periodos (Portafolio, Estadísticas) y los tipos de
// movimiento, presupuesto y deuda.
//
// No toca la lógica de ningún selector: cada uno sigue marcando .active como
// siempre y aquí solo se observa ese cambio. Una sola pieza (.seg-thumb)
// cubre todo el grupo y clip-path la recorta a la opción activa, con el mismo
// radio que el botón; el CSS anima el recorte. Sin este módulo, el fondo de la
// opción activa se ve como antes.

const GRUPOS=[
  ['.mode-seg','.seg-btn.active'],
  ['.nav','.nt.active'],
  ['.an-tabs','.antb.active'],
  ['.tt','.ttb.active'],
  ['.detail-tabs','.detail-tab.active'],
];

function enganchar(grupo,activo){
  if(grupo.querySelector(':scope>.seg-thumb'))return;
  const pieza=document.createElement('span');
  pieza.className='seg-thumb';
  pieza.setAttribute('aria-hidden','true');
  grupo.prepend(pieza);
  grupo.classList.add('con-thumb');
  let colocada=false;

  const colocar=()=>{
    const b=grupo.querySelector(activo);
    // Oculto (otra pestaña o ventana cerrada): la próxima vez se coloca sin animar.
    if(!b||!grupo.offsetWidth){colocada=false;return;}
    // Los periodos de Portafolio se desplazan de lado: la pieza mide todo el
    // contenido, no solo la parte visible, para alcanzar a la opción del final.
    const ancho=Math.max(grupo.scrollWidth,grupo.clientWidth);
    if(pieza.offsetWidth!==ancho)pieza.style.width=ancho+'px';
    const arriba=b.offsetTop-pieza.offsetTop,izq=b.offsetLeft-pieza.offsetLeft;
    const der=pieza.offsetWidth-izq-b.offsetWidth,abajo=pieza.offsetHeight-arriba-b.offsetHeight;
    const radio=getComputedStyle(b).borderTopLeftRadius||'11px';
    const recorte=`inset(${arriba}px ${der}px ${abajo}px ${izq}px round ${radio})`;
    if(colocada){pieza.style.clipPath=recorte;return;}
    pieza.style.transition='none';
    pieza.style.clipPath=recorte;
    void pieza.offsetWidth;
    pieza.style.transition='';
    colocada=true;
  };

  new MutationObserver(colocar).observe(grupo,{subtree:true,attributes:true,attributeFilter:['class']});
  // Mostrar el grupo de nuevo o girar el teléfono cambia medidas: recolocar sin animar.
  new ResizeObserver(()=>{colocada=false;colocar();}).observe(grupo);
  colocar();
}

export function initializeSegmentedThumb(){
  for(const [grupo,activo] of GRUPOS)document.querySelectorAll(grupo).forEach(g=>enganchar(g,activo));
}
