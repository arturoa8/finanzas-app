// Ficha de un movimiento: lo que se ve al tocarlo en la lista, antes de editar.
//
// Arriba, siempre lo mismo: icono y nombre de la categoría, qué fue y cuánto.
// La cuenta y la fecha van en Detalle, una sola vez.
// Debajo cambia según el tipo, y cada cosa relacionada es una fila que se toca:
//   · Gasto: cuánto pagaste, lo que te devolvieron, lo que te deben y lo que
//     te costó; cada devolución abre su propia ficha.
//   · Ingreso: lo que recibiste, la parte que no es tuya y la que sí; cada
//     entrega (Mamá · Universidad 5/5) abre su pago.
//   · Transferencia: de qué cuenta a cuál, y lo que llegó si hubo cambio.
//   · Reembolso: de qué gasto es la devolución.
// Editar abre el formulario de siempre; Eliminar usa el mismo borrado (con su
// aviso y su Deshacer). La ficha no guarda nada por su cuenta.

import {abrirReembolsoDe, editarTx, eliminarDesdeFicha, gastoNeto, getTxRow, reembolsosDe, vincularDeudaAIngreso} from './transactions.js';
import {esCuentaInversion} from './accounts.js';
import {monedaCuenta} from './currencies.js';
import {deudasDeGasto, devueltoCentimos, entregaDeIngresoCentimos, entregasDeIngreso, esDeudaSueltaPorPagar, esPagoDeEntrega, ingresoDePagoEntrega, ingresoNeto, pendienteDeuda, porCobrarDeGasto} from './por-cobrar.js';
import {datos} from '../state.js';
import {fmtDateLong, fmtDateShort, pf} from '../utils/dates.js';
import {cleanName, escHtml, fmt, fmtMoneda, getEmoji, norm} from '../utils/formatters.js';

let abierta=null;  // fila (getTxRow) del movimiento en pantalla

const buscar=row=>(datos.transacciones||[]).find(t=>String(getTxRow(t))===String(row))||null;
const porId=id=>id==null?null:(datos.transacciones||[]).find(t=>String(t[6])===String(id))||null;
// Para un onclick="abrirFichaTx('…')": igual que la lista de Inicio.
const fila=t=>escHtml(String(getTxRow(t)).replace(/\\/g,'\\\\').replace(/'/g,"\\'"));

const TITULO={Gasto:'Gasto',Ingreso:'Ingreso',Transferencia:'Transferencia',Reembolso:'Reembolso'};

export function abrirFichaTx(row){
  const t=buscar(row);
  if(!t)return;
  abierta=String(row);
  pintar(t);
  const m=document.getElementById('modalFichaTx');
  m.querySelector('.mc').scrollTop=0;
  m.classList.add('active');
}

export function cerrarFichaTx(){
  abierta=null;
  document.getElementById('modalFichaTx')?.classList.remove('active');
}

// Tras guardar, cobrar o borrar algo, la ficha abierta se pone al día sola; si
// su movimiento ya no existe, se cierra.
export function repintarFichaTx(){
  if(!abierta)return;
  const t=buscar(abierta);
  if(!t){cerrarFichaTx();return;}
  pintar(t,false);
}

export function editarDesdeFicha(){
  const row=abierta;
  if(!row)return;
  cerrarFichaTx();
  editarTx(row);
}

// Opciones de la ficha: abren el formulario de reembolso ya preparado.
export function reembolsoDesdeFicha(meDeben=false){
  const t=abierta?buscar(abierta):null;
  if(!t)return;
  cerrarFichaTx();
  abrirReembolsoDe(t[6],{meDeben});
}

// Conecta una deuda "Les debo" sin ingreso a este ingreso. La ficha se pone al
// día sola (render → repintarFichaTx) y queda la barra de Deshacer.
export function vincularDesdeFicha(deudaId){
  const t=abierta?buscar(abierta):null;
  if(t)vincularDeudaAIngreso(deudaId,t[6]);
}

export async function eliminarDesdeFichaTx(){
  if(!abierta)return;
  await eliminarDesdeFicha(abierta);
  repintarFichaTx();
}

// ── Pintado ────────────────────────────────────────────────────────────────

function pintar(t,animar=true){
  const tipo=t[3]||'Gasto';
  const pagoEntrega=tipo==='Gasto'&&esPagoDeEntrega(t[6]);
  document.getElementById('fichaTxTitle').textContent=pagoEntrega?'Entrega':cambioDe(t)?'Cambio de moneda':TITULO[tipo]||'Movimiento';
  const caja=document.getElementById('fichaTxContent');
  let i=0;const paso=()=>i++;
  const bloques=[hero(t,pagoEntrega,paso)];
  const cuentas=desglose(t,pagoEntrega);
  if(cuentas)bloques.push(seccion('',cuentas,paso));
  for(const [titulo,html] of relacionados(t,pagoEntrega))bloques.push(seccion(titulo,html,paso));
  const extra=opciones(t,pagoEntrega);
  if(extra)bloques.push(seccion('Opciones',extra,paso));
  bloques.push(seccion('Detalle',detalle(t),paso));
  bloques.push(acciones(t,paso));
  caja.classList.toggle('fx-quieta',!animar);
  caja.innerHTML=`<div class="fx">${bloques.join('')}</div>`;
}

// Cambio de moneda: una transferencia entre una cuenta en soles y otra en
// dólares (no un aporte o retiro de inversión), igual que en la lista de Inicio.
// Lo que sale va en rojo y lo que llega en verde, cada uno en su moneda.
export function cambioDe(t){
  if(t[3]!=='Transferencia'||!(Number(t[14])>0))return null;
  if(esCuentaInversion(t[5]||'')||esCuentaInversion(t[7]||''))return null;
  if(monedaCuenta(t[5]||'')===monedaCuenta(t[7]||''))return null;
  const sale=t[9]==='USD'&&Number(t[10])>0?{monto:Number(t[10]),moneda:'USD'}:{monto:Number(t[4])||0,moneda:'PEN'};
  const llega={monto:Number(t[14]),moneda:t[13]||monedaCuenta(t[7]||'')};
  const usd=sale.moneda==='USD'?sale.monto:llega.moneda==='USD'?llega.monto:0;
  const pen=sale.moneda==='PEN'?sale.monto:llega.moneda==='PEN'?llega.monto:0;
  return {sale,llega,compraDolares:llega.moneda==='USD',tc:usd>0&&pen>0?pen/usd:0};
}

const ICONO_CAMBIO=`<svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 10h14l-4-4"/><path d="M22 18H8l4 4"/></svg>`;

function heroCambio(t,c,paso){
  const etiqueta=c.compraDolares?'Compra de dólares':'Compra de soles';
  const titulo=t[1]&&norm(t[1])!==norm(etiqueta)?t[1]:'';
  return `<div class="fx-marco fx-in" style="--i:${paso()}">
    <div class="fx-nucleo fx-nucleo-cambio" style="--fx-tinte:${c.compraDolares?'#00d68f':'#7aa2ff'}">
      <div class="fx-icono fx-icono-cambio">${ICONO_CAMBIO}</div>
      <span class="fx-etiqueta">${etiqueta}</span>
      ${titulo?`<h3 class="fx-titulo">${escHtml(titulo)}</h3>`:''}
      <div class="fx-cambio">
        <div class="fx-cambio-monto out">− ${fmtMoneda(c.sale.monto,c.sale.moneda)}</div>
        <div class="fx-cambio-giro" aria-hidden="true"><svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3v10M4.5 9.5 8 13l3.5-3.5"/></svg></div>
        <div class="fx-cambio-monto in">+ ${fmtMoneda(c.llega.monto,c.llega.moneda)}</div>
      </div>
      ${c.tc?`<span class="fx-tc">1 US$ = S/ ${c.tc.toFixed(4)}</span>`:''}
      ${ruta(t)}
    </div>
  </div>`;
}

function hero(t,pagoEntrega,paso){
  const tipo=t[3];
  const cambio=cambioDe(t);
  if(cambio)return heroCambio(t,cambio,paso);
  const transfer=tipo==='Transferencia';
  const cat=cleanName(t[2]);
  const em=getEmoji(transfer?'Transferencia':cat);
  const m=Number(t[4])||0;
  const enDivisa=t[9]==='USD'&&Number(t[10])>0;
  let signo='',tono='neutro',importe=fmt(m);
  if(tipo==='Gasto'){
    signo=pagoEntrega?'':'− ';tono=pagoEntrega?'neutro':'out';
    const efectivo=reembolsosDe(t[6]).length||porCobrarDeGasto(t)>0;
    importe=enDivisa&&!efectivo?fmtMoneda(Number(t[10]),'USD'):fmt(efectivo?gastoNeto(t):m);
  }else if(tipo==='Ingreso'||tipo==='Reembolso'){
    signo='+ ';tono='in';
    importe=entregaDeIngresoCentimos(t)>0?fmt(ingresoNeto(t)):enDivisa?fmtMoneda(Number(t[10]),'USD'):fmt(m);
  }
  const titulo=transfer?(t[1]||'Entre tus cuentas'):(t[1]||cat||'Movimiento');
  const etiqueta=transfer?'Transferencia':pagoEntrega?'No es gasto tuyo':cat||TITULO[tipo];
  return `<div class="fx-marco fx-in" style="--i:${paso()}">
    <div class="fx-nucleo" style="--fx-tinte:${em.h||'#7aa2ff'}">
      <div class="fx-icono" style="background:${em.c}">${em.e}</div>
      <span class="fx-etiqueta">${escHtml(etiqueta)}</span>
      <h3 class="fx-titulo">${escHtml(titulo)}</h3>
      <div class="fx-monto ${tono}">${signo}${importe}</div>
      ${transfer?ruta(t):''}
    </div>
  </div>`;
}

// De → A, como dos pastillas con una flecha entre ellas.
function ruta(t){
  return `<div class="fx-ruta">
    <span class="fx-cuenta">${escHtml(t[5]||'—')}</span>
    <span class="fx-flecha" aria-label="hacia">→</span>
    <span class="fx-cuenta">${escHtml(t[7]||'Sin destino')}</span>
  </div>`;
}

// Cómo se llega a la cifra grande, como en un recibo. Solo cuando hay algo que
// restar: un gasto sin devoluciones no necesita cuentas.
function desglose(t,pagoEntrega){
  const m=Number(t[4])||0;
  if(t[3]==='Gasto'&&!pagoEntrega){
    const devuelto=devueltoCentimos(t[6])/100,porCobrar=porCobrarDeGasto(t);
    if(devuelto<0.005&&porCobrar<0.005)return '';
    return `<div class="fx-recibo">
      ${linea('Pagaste',fmt(m))}
      ${devuelto>=0.005?linea('Te devolvieron','− '+fmt(devuelto),'in'):''}
      ${porCobrar>=0.005?linea('Te deben','− '+fmt(porCobrar),'pend'):''}
      ${linea('Te costó',fmt(gastoNeto(t)),'total')}
    </div>`;
  }
  if(t[3]==='Ingreso'){
    const entrega=entregaDeIngresoCentimos(t)/100;
    if(entrega<0.005)return '';
    return `<div class="fx-recibo">
      ${linea('Recibiste',fmt(m))}
      ${linea('No es tuyo','− '+fmt(entrega),'pend')}
      ${linea('Tuyo',fmt(ingresoNeto(t)),'total')}
    </div>`;
  }
  return '';
}
const linea=(lbl,val,cls='')=>`<div class="fx-linea ${cls}"><span>${lbl}</span><b>${val}</b></div>`;

// Lo que cuelga de este movimiento, en filas que se tocan.
function relacionados(t,pagoEntrega){
  const out=[];
  if(t[3]==='Gasto'&&!pagoEntrega){
    const devs=reembolsosDe(t[6]).slice().sort((a,b)=>pf(a[0])-pf(b[0]));
    if(devs.length)out.push(['Devoluciones',grupo(devs.map(r=>filaToque({
      lbl:r[1]||'Devolución',sub:fmtDateShort(pf(r[0]))+' · '+(r[5]||'—'),val:'+ '+fmt(Number(r[4])||0),tono:'in',
      onclick:`abrirFichaTx('${fila(r)}')`})))]);
    // Solo lo que falta: lo ya pagado está arriba, en Devoluciones.
    const deudas=deudasDeGasto(t[6]).filter(d=>pendienteDeuda(d)>=0.005);
    if(deudas.length)out.push(['Te deben',grupo(deudas.map(d=>filaToque({lbl:d[1]||'Alguien',sub:d[2]||'',val:fmt(pendienteDeuda(d)),tono:'pend'})))]);
  }
  if(t[3]==='Ingreso'){
    const entregas=entregasDeIngreso(t[6]);
    if(entregas.length)out.push(['Parte que no es tuya',grupo(entregas.flatMap(e=>e.lineas.map(l=>{
      const estado=l.tipo==='entregado'?'Entregado':l.tipo==='futuro'?'Programado':'Pendiente';
      const pago=l.txId?porId(l.txId):null;
      return filaToque({lbl:e.persona,sub:[e.d[2],estado+(l.dia?' · '+fmtDateShort(pf(l.dia)):'')].filter(Boolean).join(' · '),
        val:fmt(l.monto/100),tono:l.tipo==='entregado'?'in':'pend',onclick:pago?`abrirFichaTx('${fila(pago)}')`:''});
    })))]);
  }
  if(pagoEntrega){
    const ingreso=porId(ingresoDePagoEntrega(t[6]));
    if(ingreso)out.push(['Sale de',grupo(filaToque({lbl:ingreso[1]||'Ingreso',sub:fmtDateShort(pf(ingreso[0]))+' · '+(ingreso[5]||'—'),
      val:fmt(Number(ingreso[4])||0),onclick:`abrirFichaTx('${fila(ingreso)}')`}))]);
  }
  if(t[3]==='Reembolso'){
    const gasto=porId(t[8]);
    if(gasto)out.push(['Devolución de',grupo(filaToque({lbl:gasto[1]||'Gasto',sub:fmtDateShort(pf(gasto[0]))+' · '+(gasto[5]||'—'),
      val:fmt(Number(gasto[4])||0),onclick:`abrirFichaTx('${fila(gasto)}')`}))]);
  }
  return out;
}

// Lo que se puede hacer desde la ficha, sin buscar en el formulario.
function opciones(t,pagoEntrega){
  const filas=[];
  const m=Number(t[4])||0;
  if(t[3]==='Gasto'&&!pagoEntrega){
    const devuelto=reembolsosDe(t[6]).reduce((s,r)=>s+(Number(r[4])||0),0);
    if(m-devuelto>=0.005){
      filas.push(filaOpcion({ico:'↩',lbl:'Me devolvieron',sub:'Anota lo que te pagaron de este gasto',onclick:'reembolsoDesdeFicha()'}));
      if(!deudasDeGasto(t[6]).length)filas.push(filaOpcion({ico:'⏳',lbl:'Me lo deben',sub:'Alguien te lo devolverá más adelante',onclick:'reembolsoDesdeFicha(true)'}));
    }
  }
  if(t[3]==='Ingreso'){
    const libre=Math.round(m*100)-entregaDeIngresoCentimos(t);
    if(libre>0){
      // Deudas "Les debo" ya anotadas que caben en lo que queda de este ingreso.
      for(const d of (datos.deudas||[]).filter(d=>esDeudaSueltaPorPagar(d)&&Math.round(Number(d[3])*100)<=libre))
        filas.push(filaOpcion({ico:'🔗',lbl:'Sale de aquí: '+(d[2]||'Deuda'),sub:(d[1]||'—')+' · '+fmt(Number(d[3])),onclick:`vincularDesdeFicha('${escHtml(String(d[0]).replace(/'/g,"\\'"))}')`}));
      filas.push(filaOpcion({ico:'✂︎',lbl:'Parte no es mía',sub:'Separa lo que debes entregar a alguien',onclick:'reembolsoDesdeFicha()'}));
    }
  }
  return filas.length?grupo(filas):'';
}

function detalle(t){
  const transfer=t[3]==='Transferencia';
  const filas=[];
  // En una transferencia las cuentas ya están en la tarjeta (De → A); en un
  // cambio de moneda, también lo que salió, lo que llegó y el tipo de cambio.
  if(transfer){
    const llego=Number(t[14])||0;
    if(llego>0&&!cambioDe(t)){
      filas.push(filaToque({lbl:'Llegó',val:fmtMoneda(llego,t[13]||'USD')}));
      if((t[13]||'USD')==='USD'&&t[9]!=='USD')filas.push(filaToque({lbl:'Tipo de cambio',val:((Number(t[4])||0)/llego).toFixed(4)}));
    }
  }else filas.push(filaToque({lbl:t[3]==='Gasto'?'Pagado con':'Recibido en',val:t[5]||'Sin cuenta'}));
  filas.push(filaToque({lbl:'Fecha',val:fmtDateLong(pf(t[0]))}));
  if(t[9]==='USD'&&Number(t[10])>0&&!cambioDe(t)){
    filas.push(filaToque({lbl:'En dólares',val:fmtMoneda(Number(t[10]),'USD')}));
    if(Number(t[11])>0)filas.push(filaToque({lbl:'Tipo de cambio',val:Number(t[11]).toFixed(4)}));
  }
  return grupo(filas.join(''));
}

function acciones(t,paso){
  // La diferencia de cambio de un pago en dólares la crea la app: se quita
  // desde ese pago, en Tarjetas.
  if(t[2]==='Diferencia de cambio'&&!String(t[5]||'').trim())return '';
  return `<div class="fx-acciones fx-in" style="--i:${paso()}">
    <button type="button" class="fx-editar" onclick="editarDesdeFicha()">
      <span>Editar</span>
      <span class="fx-editar-ico" aria-hidden="true"><svg viewBox="0 0 16 16" width="14" height="14"><path d="M3 13h2.2L12.4 5.8a1.5 1.5 0 0 0-2.2-2.2L3 10.8V13Z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg></span>
    </button>
    <button type="button" class="fx-eliminar" onclick="eliminarDesdeFichaTx()">Eliminar</button>
  </div>`;
}

// ── Piezas ─────────────────────────────────────────────────────────────────

function seccion(titulo,html,paso){
  return `<section class="fx-seccion fx-in" style="--i:${paso()}">${titulo?`<h4 class="fx-seccion-titulo">${titulo}</h4>`:''}${html}</section>`;
}
const grupo=html=>`<div class="dh-grupo fx-grupo">${Array.isArray(html)?html.join(''):html}</div>`;

// Una fila: etiqueta (y una línea gris debajo, si hay) a la izquierda, valor a
// la derecha. Con onclick es un botón con su chevron.
function filaToque({lbl,sub='',val='',tono='',onclick=''}){
  const v=escHtml(val);
  const cuerpo=`<span class="fx-fila-txt"><span class="dh-fila-lbl">${escHtml(lbl)}</span>${sub?`<span class="fx-fila-sub">${escHtml(sub)}</span>`:''}</span>
    <span class="dh-fila-val fx-val ${tono}">${v}${onclick?'<span class="fx-chev" aria-hidden="true">›</span>':''}</span>`;
  return onclick
    ?`<button type="button" class="dh-fila dh-fila-btn fx-fila" onclick="${onclick}">${cuerpo}</button>`
    :`<div class="dh-fila fx-fila fx-fila-fija">${cuerpo}</div>`;
}

// Una opción: icono en un círculo, qué hace y una línea que lo explica.
function filaOpcion({ico,lbl,sub,onclick}){
  return `<button type="button" class="dh-fila dh-fila-btn fx-fila fx-opcion" onclick="${onclick}">
    <span class="fx-opcion-ico" aria-hidden="true">${ico}</span>
    <span class="fx-fila-txt"><span class="dh-fila-lbl">${escHtml(lbl)}</span><span class="fx-fila-sub">${escHtml(sub)}</span></span>
    <span class="fx-chev" aria-hidden="true">›</span>
  </button>`;
}
