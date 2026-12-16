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

import {editarTx, eliminarDesdeFicha, gastoNeto, getTxRow, reembolsosDe} from './transactions.js';
import {deudasDeGasto, devueltoCentimos, entregaDeIngresoCentimos, entregasDeIngreso, esPagoDeEntrega, ingresoDePagoEntrega, ingresoNeto, pendienteDeuda, porCobrarDeGasto} from './por-cobrar.js';
import {datos} from '../state.js';
import {fmtDateLong, fmtDateShort, pf} from '../utils/dates.js';
import {cleanName, escHtml, fmt, fmtMoneda, getEmoji} from '../utils/formatters.js';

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

export async function eliminarDesdeFichaTx(){
  if(!abierta)return;
  await eliminarDesdeFicha(abierta);
  repintarFichaTx();
}

// ── Pintado ────────────────────────────────────────────────────────────────

function pintar(t,animar=true){
  const tipo=t[3]||'Gasto';
  const pagoEntrega=tipo==='Gasto'&&esPagoDeEntrega(t[6]);
  document.getElementById('fichaTxTitle').textContent=pagoEntrega?'Entrega':TITULO[tipo]||'Movimiento';
  const caja=document.getElementById('fichaTxContent');
  let i=0;const paso=()=>i++;
  const bloques=[hero(t,pagoEntrega,paso)];
  const cuentas=desglose(t,pagoEntrega);
  if(cuentas)bloques.push(seccion('',cuentas,paso));
  for(const [titulo,html] of relacionados(t,pagoEntrega))bloques.push(seccion(titulo,html,paso));
  bloques.push(seccion('Detalle',detalle(t),paso));
  bloques.push(acciones(t,paso));
  caja.classList.toggle('fx-quieta',!animar);
  caja.innerHTML=`<div class="fx">${bloques.join('')}</div>`;
}

function hero(t,pagoEntrega,paso){
  const tipo=t[3];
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

function detalle(t){
  const transfer=t[3]==='Transferencia';
  const filas=[];
  // En una transferencia las cuentas ya están en la tarjeta (De → A).
  if(transfer){
    const llego=Number(t[14])||0;
    if(llego>0){
      filas.push(filaToque({lbl:'Llegó',val:fmtMoneda(llego,t[13]||'USD')}));
      if((t[13]||'USD')==='USD'&&t[9]!=='USD')filas.push(filaToque({lbl:'Tipo de cambio',val:((Number(t[4])||0)/llego).toFixed(4)}));
    }
  }else filas.push(filaToque({lbl:t[3]==='Gasto'?'Pagado con':'Recibido en',val:t[5]||'Sin cuenta'}));
  filas.push(filaToque({lbl:'Fecha',val:fmtDateLong(pf(t[0]))}));
  if(t[9]==='USD'&&Number(t[10])>0){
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
