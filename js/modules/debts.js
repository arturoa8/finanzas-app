// Deudas y abonos.
// Extraido de v2/propuesta.html sin cambiar su comportamiento.

import {cuentasApp} from './accounts.js';
import {CREDIT_CARDS} from './cards/config.js';
import {getCuentaBalanceMoneda, monedaCuenta, valoracionAutomaticaUSD} from './currencies.js';
import {render} from './dashboard.js';
import {archivarFila, cobradoDeuda, cobrosDeGasto, deudasDeGasto, deudasDeGrupo, desarchivarFila, devueltoCentimos, entregaDeIngresoCentimos, esDeudaSueltaPorPagar, filaDeuda, gastoDeDeuda, grupoDeDeuda, ingresoIdDeuda, olvidarPagosDeEntrega, pendienteCobroCentimos, pendienteDeuda, pendienteSueltaCentimos, planCuotas, repartirPago, sumarMeses} from './por-cobrar.js';
import {cargar, cuerpoTx, editarTx, getTxRow, sameAccount} from './transactions.js';
import {sbDelete, sbInsert, sbUpdate} from '../services/supabase.js';
import {abonoPendiente, ejecutarAbono} from '../services/debt-operations.js';
import {guardarReembolsoConExcedente} from '../services/refund-operations.js';
import {datos} from '../state.js';
import {ofrecerDeshacer} from '../ui/deshacer.js';
import {toast} from '../ui/toast.js';
import {guardedOnce} from '../utils/async.js';
import {buildFechaISO, fmtDateShort, pf, toDateInput} from '../utils/dates.js';
import {escAttr, escHtml, fmtC, fmtD, norm} from '../utils/formatters.js';

// Pestana activa de deudas. La escribe setDT(), aqui mismo.
export let dT='me-deben';

let editandoDeuda=null,abonosDeudaId=null,archivarDeudaId=null,deudaTipoModal='me-deben';
// El pago que se registra es de una deuda que sale de un ingreso: siempre mueve
// una cuenta y nunca cuenta como gasto tuyo.
let abonoEntrega=false;

let editandoAbonoId=null;
let solicitudAbonoId=null,solicitudAbonoTxId=null;
// Cobro de un gasto por cobrar que se está corrigiendo (id del Reembolso).
let editandoCobroId=null;
const cent=n=>Math.round((Number(n)||0)*100);
// Instante de un movimiento que nace de un abono. El campo de fecha entrega
// 'AAAA-MM-DD'; enviado tal cual, la base lo guarda a medianoche UTC, que en
// Lima es el día anterior a las 19:00 (un cobro del 1 de noviembre caía en
// octubre). Con la hora de Lima fija el día que elegiste.
function momentoDeAbono(fecha,hora=horaDe(new Date())){const [yy,mm,dd]=fecha.split('-');return buildFechaISO(yy,mm,dd,hora);}
function avisarErrorAbono(e){
  const mensaje=e.message||'No se pudo guardar el abono';toast(mensaje,'error');
  if(e.pending){const aviso=document.getElementById('dataStatus');if(aviso){aviso.hidden=false;aviso.textContent=mensaje;}}
}

// Texto del estado de una deuda según su vencimiento: "Venció hace 3 días",
// "Vence hoy", "Vence en 5 días". `dias` cuenta desde el comienzo de hoy.
function estadoVencimiento(dias){
  const dd=n=>n+' día'+(n===1?'':'s');
  if(dias<0)return {tono:'vencida',texto:'Venció hace '+dd(-dias)};
  if(dias===0)return {tono:'pronto',texto:'Vence hoy'};
  if(dias===1)return {tono:'pronto',texto:'Vence mañana'};
  return {tono:dias<=7?'pronto':'',texto:'Vence en '+dd(dias)};
}

const fechaCorta=iso=>fmtDateShort(pf(iso)).replace(/\.$/,'');

// Tramos de la lista, en el orden en que se muestran: lo urgente arriba.
const TRAMOS=[
  {k:'vencida',titulo:'Vencidas',corto:'Vencido'},
  {k:'pronto',titulo:'Esta semana',corto:'Esta semana'},
  {k:'despues',titulo:'Más adelante',corto:'Más adelante'},
  {k:'sinfecha',titulo:'Sin fecha límite',corto:'Sin fecha'},
  {k:'saldada',titulo:'Saldadas',corto:'Saldado'},
];
// En qué tramo va una deuda o un grupo: por lo que falta y por su próximo vencimiento.
function tramoDe({pendiente,vencida,dias}){
  if(pendiente<0.005)return 'saldada';
  if(vencida)return 'vencida';
  if(dias===null||dias===undefined)return 'sinfecha';
  return dias<=7?'pronto':'despues';
}

// Monograma con un anillo de avance alrededor, como los de Contactos y Actividad.
// texto: iniciales; icono: 'personas' para un gasto entre varias personas.
const iniciales=s=>{const p=String(s||'?').trim().split(/\s+/).filter(Boolean);return ((p[0]||'?')[0]+(p.length>1?p[p.length-1][0]:'')).toUpperCase();};
const ICONO_PERSONAS='<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Zm7.5 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM9 12.5c-3.3 0-6 1.7-6 3.9V19h12v-2.6c0-2.2-2.7-3.9-6-3.9Zm7.5.2c-.6 0-1.2.1-1.7.2 1.1.9 1.7 2.1 1.7 3.5V19H21v-2.4c0-2.1-2-3.9-4.5-3.9Z"/></svg>';
function avatarDeuda({nombre,icono,pct=0,cls='in',grande=false,apagado=false}){
  const r=21.5,c=2*Math.PI*r,largo=Math.max(0,Math.min(100,pct))/100*c;
  return `<span class="dav${grande?' dav-xl':''}${apagado?' dav-off':''}" aria-hidden="true">
    <svg class="dav-anillo" viewBox="0 0 48 48"><circle class="dav-pista" cx="24" cy="24" r="${r}"/>${largo>0?`<circle class="dav-avance ${cls}" cx="24" cy="24" r="${r}" stroke-dasharray="${largo.toFixed(2)} ${c.toFixed(2)}"/>`:''}</svg>
    <span class="dav-mono">${icono==='personas'?ICONO_PERSONAS:escHtml(iniciales(nombre))}</span>
  </span>`;
}

// Resumen de la pestaña: cuánto es en total, cuánto ya volvió y, en una barra,
// cómo se reparte lo que falta entre vencido, esta semana, después y sin fecha.
function resumenDeudas(esMeDeben,filas,tarjetas,porTramo){
  const total=filas.reduce((s,f)=>s+f.pendiente,0);
  const programado=filas.reduce((s,f)=>s+Math.min(f.programado||0,f.pendiente),0);
  const original=filas.reduce((s,f)=>s+f.monto,0);
  const devuelto=filas.reduce((s,f)=>s+f.abonado,0);
  const partes=TRAMOS.filter(t=>t.k!=='saldada'&&porTramo[t.k]>0.004);
  const barra=total>0.004?`<div class="dres-barra" role="img" aria-label="${escAttr(partes.map(t=>t.corto+' '+fmtD(porTramo[t.k])).join(', '))}">${partes.map(t=>`<span class="t-${t.k}" style="flex-grow:${porTramo[t.k].toFixed(2)}"></span>`).join('')}</div>
    <div class="dres-leyenda">${partes.map(t=>`<div class="dres-ley t-${t.k}"><i></i><span>${t.corto}</span><b>${fmtD(porTramo[t.k])}</b></div>`).join('')}</div>`:'';
  return `<section class="dres ${esMeDeben?'in':'out'}">
    <div class="dres-lbl">${esMeDeben?'Te deben en total':'Debes en total'}</div>
    <div class="dres-amt">${fmtD(total)}</div>
    <div class="dres-sub">${tarjetas} deuda${tarjetas===1?'':'s'}${devuelto>0.004?` · ${esMeDeben?'ya te devolvieron':'ya pagaste'} <b>${fmtD(devuelto)}</b> de ${fmtD(original)}`:''}${programado>0.004?` · <b>${fmtD(programado)}</b> ${esMeDeben?'por recibir programado':'con pago programado'}`:''}</div>
    ${barra}
  </section>`;
}

export function renderDeb(){
  gruposVigentes=new Map();
  pintarDeb();
  repintarDetalleGrupo();
}

function pintarDeb(){
  const l=document.getElementById('debs');
  if(dT==='archivadas'){renderDebArchivadas(l);return;}
  const esMeDeben=dT==='me-deben';
  const activas=(datos.deudas||[]).filter(d=>(d[7]||'').toString().toLowerCase()===dT);
  if(activas.length===0){
    l.innerHTML=`<div class="empty empty-deudas"><strong>${esMeDeben?'Nadie te debe nada':'No le debes nada a nadie'}</strong><span>${esMeDeben?'Cuando prestes dinero o pagues algo por otra persona, anótalo aquí para no olvidarte de cobrarlo.':'Si alguien te presta dinero o paga algo por ti, anótalo aquí para saber cuánto devolver.'}</span><button type="button" class="btn btn-p" onclick="abrirModalDeuda()">Registrar una deuda</button></div>`;
    return;
  }
  activas.sort((a,b)=>{
    const fa=a[6]?pf(toDateInput(a[6])):null;
    const fb=b[6]?pf(toDateInput(b[6])):null;
    if(!fa&&!fb){
      // ambas sin vencimiento: ordenar por FechaInicio ascendente
      const ia=a[5]?pf(toDateInput(a[5])):null;
      const ib=b[5]?pf(toDateInput(b[5])):null;
      if(!ia&&!ib)return 0;if(!ia)return 1;if(!ib)return -1;return ia-ib;
    }
    if(!fa)return 1;if(!fb)return -1;
    const diff=fa-fb;
    if(diff!==0)return diff;
    // misma FechaVenc: ordenar por FechaInicio ascendente (el más antiguo primero)
    const ia=a[5]?pf(toDateInput(a[5])):null;
    const ib=b[5]?pf(toDateInput(b[5])):null;
    if(!ia&&!ib)return 0;if(!ia)return 1;if(!ib)return -1;return ia-ib;
  });
  const ahora=new Date();
  const hoy=new Date(ahora.getFullYear(),ahora.getMonth(),ahora.getDate());
  const filas=activas.map(d=>{
    const id=String(d[0]);
    const monto=parseFloat(d[3])||0;
    // Un pago programado (fecha futura) todavía no salió: se sigue debiendo
    // hasta ese día. Se cuenta aparte para mostrarlo como "programado".
    let abonado=0,programado=0;
    if(d[8])abonado=cobradoDeuda(d);
    else for(const ab of datos.deudasAbonos||[]){
      if(_abDeudaId(ab)!==id)continue;
      if(esPagoFuturo(ab,hoy))programado+=_abMonto(ab);else abonado+=_abMonto(ab);
    }
    const pendiente=Math.max(0,monto-abonado);
    const fvVal=toDateInput(d[6]);
    const fvDate=fvVal?pf(fvVal):null;
    const dias=fvDate?Math.round((fvDate-hoy)/86400000):null;
    return {d,id,monto,abonado,programado,pendiente,fiVal:toDateInput(d[5]),fvVal,dias,
      vencida:dias!==null&&dias<0&&pendiente>0,warnVenc:dias!==null&&dias>=0&&dias<=7&&pendiente>0};
  });
  // Solo se juntan en una fila los gastos divididos entre varias personas (la
  // cena entre tres). Lo demás va por separado, cuotas incluidas: así cada una
  // cae en su tramo según su propia fecha.
  // Un reembolso agrupado (varios gastos que te devuelve una persona) también
  // va en una sola fila, aunque tenga un solo gasto pendiente.
  const porGasto=new Map();
  const claveDe=f=>{const g=grupoDeDeuda(f.d);return g?'r'+g:f.d[8]?'g'+f.d[8]:null;};
  for(const f of filas){const k=claveDe(f);if(k)(porGasto.get(k)||porGasto.set(k,[]).get(k)).push(f);}
  const entrePersonas=m=>m&&m.length>1&&new Set(m.map(x=>norm(x.d[1]))).size>1;
  const items=[],usados=new Set();
  for(const f of filas){
    const k=claveDe(f),miembros=k?porGasto.get(k):null;
    if(k&&k[0]==='r'){if(!usados.has(k)){usados.add(k);items.push({tipo:'grupo',k,miembros});}}
    else if(!entrePersonas(miembros))items.push({tipo:'sola',f});
    else if(!usados.has(k)){usados.add(k);items.push({tipo:'grupo',k,miembros});}
  }
  // Cada fila va a su tramo (Vencidas, Esta semana…): listas agrupadas como en
  // Ajustes de iOS, con su título y lo que suma cada una.
  const secciones=new Map(TRAMOS.map(t=>[t.k,{html:[],suma:0}]));
  for(const it of items){
    let html,tramo,pendiente;
    if(it.tipo==='sola'){
      gruposVigentes.set('s'+it.f.id,{miembros:[it.f],esMeDeben,sola:true});
      html=itemDeudaSola(it.f,esMeDeben);pendiente=it.f.pendiente;tramo=tramoDe(it.f);
    }else{
      gruposVigentes.set(it.k,{miembros:it.miembros,esMeDeben});
      const i=infoGrupo(it.k,it.miembros,esMeDeben);
      html=itemDeudaGrupo(i);pendiente=i.pendiente;
      tramo=tramoDe({pendiente:i.pendiente,vencida:i.vencidas.length>0,dias:i.siguiente?i.siguiente.dias:null});
    }
    const s=secciones.get(tramo);s.html.push(html);s.suma+=pendiente;
  }
  const porTramo=Object.fromEntries([...secciones].map(([k,s])=>[k,s.suma]));
  l.innerHTML=resumenDeudas(esMeDeben,filas,items.length,porTramo)
    +TRAMOS.filter(t=>secciones.get(t.k).html.length).map(t=>{
      const s=secciones.get(t.k);
      return `<section class="dsec t-${t.k}" aria-label="${escAttr(t.titulo)}">
        <header class="dsec-head"><h3 class="dsec-titulo">${t.titulo}<span class="dsec-n">${s.html.length}</span></h3>${t.k==='saldada'?'':`<span class="dsec-tot">${fmtD(s.suma)}</span>`}</header>
        <div class="dlista">${s.html.join('')}</div>
      </section>`;
    }).join('')
    +`<p class="dlista-ayuda dlista-pie">${esMeDeben?'Dinero que prestaste o pagaste por otros y todavía no te devuelven. Toca una deuda para cobrarla, ver sus pagos o cambiar su fecha.':'Dinero que tú le debes a otras personas. Toca una deuda para registrar un pago, ver lo que ya pagaste o cambiar su fecha.'}</p>`;
}

const reCuota=/^(.*) · Cuota (\d+)\/(\d+)$/;

// Grupos de la lista pintada y el que está abierto en la hoja de detalle: así la
// hoja se repinta sola al cobrar, editar o archivar.
let gruposVigentes=new Map(),grupoDetalle=null;
export function abrirDetalleGrupo(clave){
  if(!gruposVigentes.has(clave))return;
  grupoDetalle=clave;repintarDetalleGrupo();
  document.getElementById('modalGrupoDeuda').classList.add('active');
}
export function cerrarDetalleGrupo(){
  grupoDetalle=null;document.getElementById('modalGrupoDeuda').classList.remove('active');
}
function repintarDetalleGrupo(){
  if(!grupoDetalle)return;
  const g=gruposVigentes.get(grupoDetalle);
  if(!g){cerrarDetalleGrupo();return;}
  document.getElementById('grupoDeudaTitle').textContent=g.sola?'Detalle de la deuda':grupoDetalle[0]==='r'?'Reembolso agrupado':'Detalle de deudas';
  document.getElementById('grupoDeudaContent').innerHTML=g.sola?detalleDeudaSola(g.miembros[0],g.esMeDeben):detalleGrupo(infoGrupo(grupoDetalle,g.miembros,g.esMeDeben));
}

const verbos=esMeDeben=>esMeDeben
  ?{falta:'Falta cobrar',ya:'Ya te pagaron ',ya2:'Ya te devolvieron ',accion:'Cobrar',cls:'in'}
  :{falta:'Falta pagar',ya:'Ya pagaste ',ya2:'Ya pagaste ',accion:'Registrar pago',cls:'out'};

// Fecha límite tocable: el input va transparente encima del texto.
function campoFechaVence({id,fvVal,dias,pendiente}){
  const estado=dias!==null&&pendiente>0?estadoVencimiento(dias):null;
  return `<label class="dcard-fecha${estado?' '+estado.tono:''}">
    <span class="dcard-fecha-txt"><b>${estado?(estado.tono==='vencida'?'⚠ ':'')+estado.texto:(fvVal?'Vence':'Sin fecha límite')}</b>${fvVal?' · '+fechaCorta(fvVal):''}</span>
    ${fvVal?'':'<span class="dcard-fecha-add">Poner fecha</span>'}
    <input type="date" value="${fvVal}" aria-label="Fecha límite" onclick="try{this.showPicker()}catch(e){}" onchange="editarFechaDeuda('${id}','venc',this.value)">
  </label>`;
}

// Una deuda suelta, completa: es el contenido de su hoja de detalle. En la lista
// solo va la fila compacta (itemDeuda).
function detalleDeudaSola(f,esMeDeben){
  const {d,id,monto,abonado,pendiente,fiVal,fvVal,dias,vencida}=f;
  const v=verbos(esMeDeben);
  // Un gasto por cobrar se salda con reembolsos del gasto, no con abonos.
  const gasto=d[8]?gastoDeDeuda(d):null;
  const ingresoOrigen=ingresoIdDeuda(d)?(datos.transacciones||[]).find(t=>t[3]==='Ingreso'&&String(t[6])===String(ingresoIdDeuda(d))):null;
  const pct=monto>0?Math.min(100,Math.round(abonado/monto*100)):0;
  const e=estadoDeuda(f);
  const ya=(d[8]?v.ya2:v.ya).trim();
  // "Les debo" que no sale de un ingreso: hoy cuenta como gasto tuyo. Si la
  // cubrirá un ingreso que aún no llega, se vincula cuando llegue.
  const suelta=esDeudaSueltaPorPagar(d);
  const textoSuelta=pendienteSueltaCentimos(d)>0
    ?'No sale de ningún ingreso: mientras no la pagues, tu Neto la cuenta como gasto tuyo.'
    :'No sale de ningún ingreso: lo que pagaste cuenta como gasto tuyo.';
  return `<div class="dsola dhoja">
    <div class="dh-hero">
      ${avatarDeuda({nombre:d[1],pct,cls:v.cls,grande:true})}
      <div class="dh-nombre">${escHtml(d[1]||'?')}</div>
      ${d[2]?`<div class="dh-desc">${escHtml(d[2])}</div>`:''}
      <div class="dh-amt-lbl">${pendiente<0.005?(esMeDeben?'Ya te pagó todo':'Ya pagaste todo'):v.falta}</div>
      <div class="dh-amt ${v.cls}">${fmtD(pendiente)}</div>
      ${e.texto?`<span class="dh-estado ${e.tono||''}">${escHtml(e.texto)}</span>`:''}
    </div>
    ${gasto||ingresoOrigen||suelta?`<div class="dh-origen">
      ${gasto?`<p>Pagaste ${fmtD(gasto[4])} con ${escHtml(gasto[5]||'—')} · ${fmtDateShort(pf(gasto[0]))}</p>`:''}
      ${ingresoOrigen?`<p>Sale de «${escHtml(ingresoOrigen[1]||'tu ingreso')}» (${fmtD(ingresoOrigen[4])} · ${fmtDateShort(pf(ingresoOrigen[0]))}). No cuenta como ingreso ni como gasto tuyo.</p>`:''}
      ${suelta?`<p>${textoSuelta} Si la cubre un ingreso (aunque llegue después), vincúlalo y deja de contar como gasto tuyo.</p>
      <button type="button" class="dcard-link" onclick="abrirModalDeudaEdit('${id}')">Vincular a un ingreso</button>`:''}
    </div>`:''}
    <div class="dh-stats">
      <div><span>Total</span><b>${fmtD(monto)}</b></div>
      <div><span>${ya.charAt(0).toUpperCase()+ya.slice(1)}</span><b class="${abonado>0?v.cls:''}">${fmtD(abonado)}</b></div>
      <div><span>Avance</span><b>${pct}%</b></div>
    </div>
    <div class="dh-grupo">
      ${filaFechaVence(f)}
      <label class="dh-fila">
        <span class="dh-fila-lbl">Desde</span>
        <span class="dh-fila-val">${fiVal?fechaCorta(fiVal):'—'}</span>
        <input type="date" value="${fiVal}" aria-label="Fecha de inicio" onclick="try{this.showPicker()}catch(e){}" onchange="editarFechaDeuda('${id}','inicio',this.value)">
      </label>
    </div>
    ${listaPagos(d,esMeDeben)}
    <button type="button" class="dh-primario" onclick="abrirModalAbono('${id}')">${v.accion}</button>
    <div class="dh-enlaces">${enlacesDeuda(id,gasto)}</div>
  </div>`;
}

// Fecha límite como fila de ajustes: etiqueta a la izquierda, fecha a la
// derecha; toda la fila abre el calendario.
function filaFechaVence({id,fvVal,dias,pendiente}){
  const e=dias!==null&&pendiente>0?estadoVencimiento(dias):null;
  return `<label class="dh-fila">
    <span class="dh-fila-lbl">Fecha límite</span>
    <span class="dh-fila-val${e?' '+e.tono:''}${fvVal?'':' vacio'}">${fvVal?fechaCorta(fvVal):'Poner fecha'}</span>
    <input type="date" value="${fvVal}" aria-label="Fecha límite" onclick="try{this.showPicker()}catch(e){}" onchange="editarFechaDeuda('${id}','venc',this.value)">
  </label>`;
}

// Fila compacta de la lista: quién, qué y cuánto, y una línea de estado. Se toca
// para abrir la hoja de detalle con los botones (Cobrar, Editar, Archivar) y sus pagos.
function itemDeuda({clave,titulo,etiqueta,sub,estado,tono,monto,cls,pct,vencida,avatar}){
  return `<div class="ditem${vencida?' vencida':''}" role="button" tabindex="0" aria-label="${escAttr('Ver detalle de '+titulo)}" data-k="${escAttr(clave)}" onclick="abrirDetalleGrupo(this.dataset.k)" onkeydown="if(event.target===this&amp;&amp;(event.key==='Enter'||event.key===' ')){event.preventDefault();abrirDetalleGrupo(this.dataset.k)}">
    ${avatarDeuda({...avatar,pct,cls})}
    <div class="ditem-main">
      <div class="ditem-title">${escHtml(titulo)}${etiqueta?`<span class="dgrupo-tag">${escHtml(etiqueta)}</span>`:''}</div>
      ${sub?`<div class="ditem-sub">${escHtml(sub)}</div>`:''}
      ${estado?`<div class="ditem-estado ${tono||''}">${escHtml(estado)}</div>`:''}
    </div>
    <div class="ditem-right"><span class="ditem-amt">${fmtD(monto)}</span>${pct>0?`<span class="ditem-pct">${pct}% ${cls==='in'?'cobrado':'pagado'}</span>`:''}</div>
    <span class="ditem-flecha" aria-hidden="true"><svg viewBox="0 0 8 14"><path d="M1 1l6 6-6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
  </div>`;
}

// Una deuda ya saldada en los números cuyo pago tiene fecha futura (la parte de
// la universidad que sale de tu cuenta el 1 de enero): el dinero sale ese día,
// no antes. Devuelve esa fecha (AAAA-MM-DD) o null.
// El dinero de un abono sale el día de su movimiento (o del abono): si ese día
// es posterior a hoy, el pago está programado y aún no cuenta como hecho.
const hoyInicio=()=>{const a=new Date();return new Date(a.getFullYear(),a.getMonth(),a.getDate());};
function esPagoFuturo(ab,hoy){
  const tx=espejoDeAbono(ab),dia=toDateInput(tx?tx[0]:_abFecha(ab));
  return !!dia&&pf(dia)>hoy;
}
function pagoProgramado(d){
  const id=String(d[0]),ahora=new Date(),hoy=new Date(ahora.getFullYear(),ahora.getMonth(),ahora.getDate());
  let mayor=null;
  for(const ab of datos.deudasAbonos||[]){
    if(_abDeudaId(ab)!==id)continue;
    const tx=espejoDeAbono(ab),dia=toDateInput(tx?tx[0]:_abFecha(ab));
    if(dia&&pf(dia)>hoy&&(!mayor||dia>mayor))mayor=dia;
  }
  return mayor;
}

// Línea de estado de una deuda suelta: "Venció hace 3 días · 3 oct".
function estadoDeuda(f){
  if(f.pendiente<0.005){
    const prog=pagoProgramado(f.d);
    return prog?{texto:'Se paga el '+fechaCorta(prog),tono:'pronto'}:{texto:'Pagada',tono:'ok'};
  }
  if(f.programado>0.004){
    const prog=pagoProgramado(f.d);
    if(prog)return {texto:'Se paga el '+fechaCorta(prog),tono:'pronto'};
  }
  if(f.dias===null)return {texto:'',tono:''};
  const e=estadoVencimiento(f.dias);
  return {texto:(e.tono==='vencida'?'⚠ ':'')+e.texto+' · '+fechaCorta(f.fvVal),tono:e.tono};
}
function itemDeudaSola(f,esMeDeben){
  const {d}=f,v=verbos(esMeDeben),e=estadoDeuda(f);
  // "Universidad 3/5 · sale de Pago 2": de dónde sale lo que entregas.
  const ingreso=ingresoIdDeuda(d)?(datos.transacciones||[]).find(t=>t[3]==='Ingreso'&&String(t[6])===String(ingresoIdDeuda(d))):null;
  const sub=[d[2]||'',ingreso?'sale de '+(ingreso[1]||'tu ingreso'):''].filter(Boolean).join(' · ');
  return itemDeuda({clave:'s'+f.id,titulo:d[1]||'?',sub,estado:e.texto,tono:e.tono,monto:f.pendiente,cls:v.cls,
    pct:f.monto>0?Math.min(100,Math.round(f.abonado/f.monto*100)):0,vencida:f.vencida,avatar:{nombre:d[1]}});
}
function itemDeudaGrupo(i){
  const v=verbos(i.esMeDeben);
  let texto='',tono='';
  if(i.clase==='reembolso'&&i.vencidas.length){const e=estadoVencimiento(i.vencidas[0].dias);texto='⚠ '+e.texto+' · '+fechaCorta(i.vencidas[0].fvVal);tono='vencida';}
  else if(i.vencidas.length){texto='⚠ '+i.vencidas.length+' vencida'+(i.vencidas.length===1?'':'s');tono='vencida';}
  else if(i.siguiente&&i.siguiente.dias!==null){
    const e=estadoVencimiento(i.siguiente.dias);
    texto=(i.clase==='cuotas'?'Próxima: '+e.texto.charAt(0).toLowerCase()+e.texto.slice(1):e.texto)+' · '+fechaCorta(i.siguiente.fvVal);tono=e.tono;
  }
  return itemDeuda({clave:i.clave,titulo:i.titulo,etiqueta:i.etiqueta,sub:i.subtitulo,estado:texto,tono,monto:i.pendiente,cls:v.cls,pct:i.pct,vencida:i.vencidas.length>0,avatar:avatarGrupo(i)});
}
const avatarGrupo=i=>i.clase==='personas'?{icono:'personas'}:{nombre:i.persona};

const enlacesDeuda=(id,gasto)=>`<button class="dcard-link" onclick="${gasto?`editarGastoDeDeuda('${id}')`:`abrirModalDeudaEdit('${id}')`}">Editar</button>
      <button class="dcard-link" onclick="abrirModalArchivar('${id}')">Archivar</button>`;

const numCuota=m=>{const c=reCuota.exec(m.d[2]||'');return c?'Cuota '+c[2]+'/'+c[3]:'Cuota';};

// Resumen de un grupo de deudas: lo comparten la tarjeta y la hoja de detalle.
// clase: 'personas' (un gasto entre varias), 'cuotas' (una persona, en cuotas) o
// 'deudas' (varias deudas distintas de la misma persona).
function infoGrupo(clave,miembros,esMeDeben){
  if(clave[0]==='r')return infoReembolso(clave,miembros,esMeDeben);
  const n=miembros.length;
  const clase=clave[0]==='p'?'deudas':new Set(miembros.map(m=>norm(m.d[1]))).size>1?'personas':'cuotas';
  const persona=miembros[0].d[1]||'?';
  const total=miembros.reduce((s,m)=>s+m.monto,0);
  const abonado=miembros.reduce((s,m)=>s+m.abonado,0);
  const vencidas=miembros.filter(m=>m.vencida);
  const siguiente=miembros.find(m=>m.pendiente>=0.005);
  const baseDesc=(reCuota.exec(miembros[0].d[2]||'')||[])[1]||miembros[0].d[2]||'';
  // Una línea de estado: lo urgente primero, si no, lo que viene.
  let estado='';
  if(vencidas.length)estado=`<span class="dcard-fecha vencida"><span class="dcard-fecha-txt"><b>⚠ ${vencidas.length} vencida${vencidas.length===1?'':'s'}</b></span></span>`;
  else if(siguiente&&siguiente.dias!==null){
    const e=estadoVencimiento(siguiente.dias);
    estado=`<span class="dcard-fecha ${e.tono}"><span class="dcard-fecha-txt"><b>${clase==='cuotas'?'Próxima: '+e.texto.charAt(0).toLowerCase()+e.texto.slice(1):e.texto}</b> · ${fechaCorta(siguiente.fvVal)}</span></span>`;
  }
  return {clave,miembros,esMeDeben,clase,n,persona,total,abonado,vencidas,siguiente,estado,
    pendiente:miembros.reduce((s,m)=>s+m.pendiente,0),
    pct:total>0?Math.min(100,Math.round(abonado/total*100)):0,
    pagan:miembros.filter(m=>m.pendiente<0.005).length,
    titulo:clase==='deudas'?persona:baseDesc,
    etiqueta:n+(clase==='personas'?' personas':clase==='cuotas'?' cuotas':' deudas'),
    subtitulo:clase==='personas'?'Dividido entre '+n+' personas':clase==='cuotas'?n+' cuotas de '+persona:(()=>{const p=miembros.filter(m=>m.pendiente>=0.005).length;return p===n?n+' deudas pendientes':p+' pendiente'+(p===1?'':'s')+' de '+n+' deudas';})(),
    gasto:clase==='deudas'?null:(miembros[0].d[8]?gastoDeDeuda(miembros[0].d):null),
    verDetalle:clase==='personas'?'Ver quién falta':clase==='cuotas'?'Ver las cuotas':'Ver las deudas'};
}

// Reembolso agrupado: los gastos van del más antiguo al más nuevo, que es el
// orden en que se cubren con cada pago.
const fechaGastoDe=m=>{const g=gastoDeDeuda(m.d);return g?pf(g[0]).getTime():Infinity;};
function infoReembolso(clave,miembros,esMeDeben){
  const ordenados=[...miembros].sort((a,b)=>fechaGastoDe(a)-fechaGastoDe(b));
  const n=ordenados.length,persona=ordenados[0].d[1]||'?';
  const total=ordenados.reduce((s,m)=>s+m.monto,0),abonado=ordenados.reduce((s,m)=>s+m.abonado,0);
  const pendiente=ordenados.reduce((s,m)=>s+m.pendiente,0);
  const vencidas=ordenados.filter(m=>m.vencida);
  // La fecha límite es del reembolso entero: la más próxima de lo que falta.
  const siguiente=ordenados.filter(m=>m.pendiente>=0.005&&m.dias!==null).sort((a,b)=>a.dias-b.dias)[0]||null;
  return {clave,grupo:clave.slice(1),miembros:ordenados,esMeDeben,clase:'reembolso',n,persona,total,abonado,pendiente,vencidas,siguiente,estado:'',
    pct:total>0?Math.min(100,Math.round(abonado/total*100)):0,
    pagan:ordenados.filter(m=>m.pendiente<0.005).length,
    titulo:ordenados[0].d[2]||'Reembolso de '+persona,
    etiqueta:n+' gasto'+(n===1?'':'s'),
    subtitulo:'Reembolso de '+persona+' · '+n+' gasto'+(n===1?'':'s'),
    gasto:null,verDetalle:'Ver los gastos'};
}

// Cabecera de la hoja de un grupo: monograma con anillo, lo que falta y, en tres
// cifras, cuántas van saldadas, cuánto volvió y el total.
function cabeceraGrupo(i,v){
  let estado=null;
  if(i.vencidas.length)estado={texto:'⚠ '+i.vencidas.length+' vencida'+(i.vencidas.length===1?'':'s'),tono:'vencida'};
  else if(i.siguiente&&i.siguiente.dias!==null){
    const e=estadoVencimiento(i.siguiente.dias);
    estado={texto:(i.clase==='cuotas'?'Próxima: '+e.texto.charAt(0).toLowerCase()+e.texto.slice(1):e.texto)+' · '+fechaCorta(i.siguiente.fvVal),tono:e.tono};
  }else if(i.pendiente<0.005)estado={texto:'Todo saldado',tono:'ok'};
  const ya=v.ya.trim();
  return `<div class="dh-hero">
      ${avatarDeuda({...avatarGrupo(i),pct:i.pct,cls:v.cls,grande:true})}
      <div class="dh-nombre">${escHtml(i.titulo)}<span class="dgrupo-tag">${escHtml(i.etiqueta)}</span></div>
      <div class="dh-desc">${escHtml(i.subtitulo)}</div>
      <div class="dh-amt-lbl">${v.falta}</div>
      <div class="dh-amt ${v.cls}">${fmtD(i.pendiente)}</div>
      ${estado?`<span class="dh-estado ${estado.tono}">${escHtml(estado.texto)}</span>`:''}
    </div>
    ${i.gasto?`<div class="dh-origen"><p>Pagaste ${fmtD(i.gasto[4])} con ${escHtml(i.gasto[5]||'—')} · ${fmtDateShort(pf(i.gasto[0]))}</p></div>`:''}
    <div class="dh-stats">
      <div><span>${i.clase==='cuotas'?'Cuotas pagadas':i.clase==='personas'?'Ya pagaron':i.clase==='reembolso'?'Gastos cubiertos':'Saldadas'}</span><b>${i.pagan} de ${i.n}</b></div>
      <div><span>${ya.charAt(0).toUpperCase()+ya.slice(1)}</span><b class="${i.abonado>0?v.cls:''}">${fmtD(i.abonado)}</b></div>
      <div><span>Total</span><b>${fmtD(i.total)}</b></div>
    </div>`;
}

// Una fila del detalle: la persona, la cuota o la deuda, con su botón de cobro y
// un menú ⋯ con la fecha límite, sus pagos, editar y archivar.
function filaGrupo(i,m,v){
  const paga=m.pendiente<0.005,prog=paga||m.programado>0.004?pagoProgramado(m.d):null;
  const e=!paga&&!prog&&m.dias!==null?estadoVencimiento(m.dias):null;
  const parcial=!paga&&m.abonado>0?'Ya pagó '+fmtD(m.abonado)+' de '+fmtD(m.monto):'';
  const sub=paga?'Pagado':[e?(e.tono==='vencida'?'⚠ ':'')+e.texto+(m.fvVal?' · '+fechaCorta(m.fvVal):''):'',parcial].filter(Boolean).join(' · ')||'Sin fecha límite';
  if(i.clase==='reembolso')return filaGastoReembolso(i,m,v);
  const nombre=i.clase==='personas'?(m.d[1]||'?'):i.clase==='cuotas'?numCuota(m):(m.d[2]||'Sin descripción');
  // El estado va en su propia línea bajo el nombre y el importe, a lo ancho de
  // ambos: así "Venció hace 10 días · Ya pagó…" no se parte en tres líneas.
  return `<div class="drow${paga?' pagada':''}${m.vencida?' vencida':''}">
      <div class="drow-name">${escHtml(nombre)}</div>
      <div class="drow-amt ${paga?'ok':v.cls}">${paga?'✓ Pagado':fmtD(m.pendiente)}</div>
      <div class="drow-sub${prog?' pronto':e?' '+e.tono:''}">${escHtml(prog?'Se paga el '+fechaCorta(prog):paga?(m.fvVal?'Vencía '+fechaCorta(m.fvVal):''):sub)}</div>
      <div class="drow-acciones">
        ${paga||(prog&&m.programado>=m.pendiente-0.005)?'':`<button class="drow-btn" onclick="abrirModalAbono('${m.id}')">${i.esMeDeben?'Cobrar':'Pagar'}</button>`}
        <button class="drow-mas" aria-label="Más opciones" onclick="this.closest('.drow').classList.toggle('mas')">⋯</button>
      </div>
      <div class="drow-opciones">
        ${campoFechaVence(m)}
        ${listaPagos(m.d,i.esMeDeben)}
        <div class="drow-enlaces">${enlacesDeuda(m.id,m.d[8]?gastoDeDeuda(m.d):null)}</div>
      </div>
    </div>`;
}

// Un gasto dentro de un reembolso agrupado: qué fue, cuándo y cuánto falta. Se
// cobra desde el botón del reembolso (el pago se reparte solo); el ⋯ deja ver
// lo que ya cubrió y abrir el gasto.
function filaGastoReembolso(i,m,v){
  const g=gastoDeDeuda(m.d),paga=m.pendiente<0.005;
  const nombre=g?(g[1]||'Gasto'):'Gasto';
  const sub=[g?fmtDateShort(pf(g[0])):'',g?escHtml(g[5]||''):'',!paga&&m.abonado>0?'cubierto '+fmtD(m.abonado)+' de '+fmtD(m.monto):paga?'':'de '+fmtD(m.monto)].filter(Boolean).join(' · ');
  return `<div class="drow${paga?' pagada':''}">
      <div class="drow-name">${escHtml(nombre)}</div>
      <div class="drow-amt ${paga?'ok':v.cls}">${paga?'✓ Cubierto':fmtD(m.pendiente)}</div>
      <div class="drow-sub">${sub}</div>
      <div class="drow-acciones">
        <button class="drow-mas" aria-label="Más opciones" onclick="this.closest('.drow').classList.toggle('mas')">⋯</button>
      </div>
      <div class="drow-opciones">
        ${listaPagos(m.d,true)}
        <div class="drow-enlaces"><button class="dcard-link" onclick="editarGastoDeDeuda('${m.id}')">Ver el gasto</button></div>
      </div>
    </div>`;
}

// Hoja de un reembolso agrupado: un solo botón de cobro para todo, la fecha
// límite del conjunto y los gastos que cubre.
function detalleReembolso(i){
  const v=verbos(true),g=escAttr(i.grupo);
  const fv=i.siguiente?i.siguiente.fvVal:(i.miembros.find(m=>m.fvVal)?.fvVal||'');
  return `<div class="dhoja">${cabeceraGrupo(i,v)}
    <div class="dh-grupo">
      <label class="dh-fila">
        <span class="dh-fila-lbl">Fecha límite</span>
        <span class="dh-fila-val${fv?'':' vacio'}">${fv?fechaCorta(fv):'Poner fecha'}</span>
        <input type="date" value="${fv}" aria-label="Fecha límite" onclick="try{this.showPicker()}catch(e){}" onchange="editarFechaGrupo('${g}',this.value)">
      </label>
    </div>
    <div class="dh-seccion">Gastos</div>
    <div class="dgrupo-lista grupo-scroll">${i.miembros.map(m=>filaGastoReembolso(i,m,v)).join('')}</div>
    <p class="dlista-ayuda">Cada pago se reparte entre los gastos, del más antiguo al más nuevo. Si te paga más del total, lo que sobra queda como excedente (ingreso tuyo).</p>
    ${i.pendiente>=0.005?`<button type="button" class="dh-primario" onclick="abrirCobroGrupo('${g}')">Registrar reembolso</button>`:''}
    <div class="dh-enlaces"><button class="dcard-link" onclick="abrirModalArchivar('grupo:${g}')">Archivar</button></div>
  </div>`;
}

// Contenido de la hoja grande: el mismo resumen y todas las filas.
function detalleGrupo(i){
  if(i.clase==='reembolso')return detalleReembolso(i);
  const v=verbos(i.esMeDeben);
  // Entre personas o deudas, primero lo que falta; las cuotas van por fecha.
  const ordenados=i.clase==='cuotas'?i.miembros:[...i.miembros].sort((a,b)=>(a.pendiente<0.005)-(b.pendiente<0.005));
  return `<div class="dhoja">${cabeceraGrupo(i,v)}
    <div class="dh-seccion">${i.clase==='cuotas'?'Cuotas':i.clase==='personas'?'Personas':'Deudas'}</div>
    <div class="dgrupo-lista grupo-scroll">${ordenados.map(m=>filaGrupo(i,m,v)).join('')}</div>
    <div class="dh-enlaces"><button class="dcard-link" onclick="abrirModalArchivar('ids:${i.miembros.map(m=>m.id).join(',')}')">Archivar todo</button></div></div>`;
}

function renderDebArchivadas(l){
  const arch=datos.deudasArchivadas||[];
  if(arch.length===0){l.innerHTML='<div class="empty empty-deudas"><strong>Nada archivado</strong><span>Cuando una deuda se salde o la des por perdida, archívala y quedará aquí.</span></div>';return;}
  // Una fila por deuda: quién, qué y cómo terminó. Restaurar va como enlace,
  // no como botón grande: es lo menos frecuente.
  // Dos listas: las que se saldaron y las que se cerraron sin pagar.
  // Un reembolso agrupado va en una sola fila con todos sus gastos.
  const vistos=new Set(),filasArch=[];
  for(const d of [...arch].reverse()){
    const motivo=(d[8]||'').toString().toLowerCase(),pagada=motivo.includes('pagado')||motivo.includes('saldada');
    const g=grupoDeDeuda(d);
    if(g){if(vistos.has(g))continue;vistos.add(g);filasArch.push({d,pagada,grupo:g,miembros:arch.filter(x=>grupoDeDeuda(x)===g)});}
    else filasArch.push({d,pagada});
  }
  const seccionArch=(titulo,lista)=>lista.length?`<section class="dsec"><header class="dsec-head"><h3 class="dsec-titulo">${titulo}<span class="dsec-n">${lista.length}</span></h3></header><div class="dlista">${lista.map(x=>x.grupo?filaArchivadaGrupo(x):filaArchivada(x.d)).join('')}</div></section>`:'';
  l.innerHTML=seccionArch('Saldadas',filasArch.filter(x=>x.pagada))+seccionArch('Cerradas sin pagar',filasArch.filter(x=>!x.pagada))
    +'<p class="dlista-ayuda dlista-pie">Deudas que ya cerraste. Restaura una si la archivaste por error.</p>';
}
function filaArchivadaGrupo({d,pagada,grupo,miembros}){
  const total=miembros.reduce((s,x)=>s+(parseFloat(x[3])||0),0),cobrado=miembros.reduce((s,x)=>s+cobradoDeuda(x),0);
  const n=miembros.length,fa=d[9]?fechaCorta(d[9]):'';
  const estado=(pagada?'Saldado':'No pagó')+(cobrado>0&&cobrado<total-0.005?' · pagó '+fmtD(cobrado):'')+(fa?' · '+fa:'');
  return `<div class="ditem darch">
      ${avatarDeuda({nombre:d[1],apagado:true})}
      <div class="ditem-main">
        <div class="ditem-title">${escHtml(d[1]||'?')}<span class="dgrupo-tag">${n} gasto${n===1?'':'s'}</span></div>
        <div class="ditem-sub">${escHtml(['Reembolso',d[2]||''].filter(Boolean).join(' · '))}</div>
        <div class="ditem-estado ${pagada?'ok':'vencida'}">${escHtml(estado)}</div>
      </div>
      <div class="ditem-right darch-right">
        <span class="ditem-amt">${fmtD(total)}</span>
        <button type="button" class="dcard-link darch-restaurar" onclick="confirmarDesarchivar('grupo:${escAttr(grupo)}')">Restaurar</button>
      </div>
    </div>`;
}
function filaArchivada(d){
    const esMeDeben=(d[7]||'').toString().toLowerCase()==='me-deben';
    const monto=parseFloat(d[3])||0;
    const logAb=d[10]?cobradoDeuda(d):calcAbonadoFromLog(d[0]);
    const abonado=logAb>0?logAb:(parseFloat(d[4])||0);
    const motivo=(d[8]||'').toString().toLowerCase();
    const isPagado=motivo.includes('pagado')||motivo.includes('saldada');
    const faDisp=d[9]?fechaCorta(d[9]):'';
    const estado=(isPagado?'Saldada':esMeDeben?'No pagó':'No se pagó')+(abonado>0&&abonado<monto?' · pagó '+fmtD(abonado):'')+(faDisp?' · '+faDisp:'');
    return `<div class="ditem darch">
      ${avatarDeuda({nombre:d[1],apagado:true})}
      <div class="ditem-main">
        <div class="ditem-title">${escHtml(d[1]||'?')}</div>
        <div class="ditem-sub">${escHtml([esMeDeben?'Te debía':'Le debías',d[2]||''].filter(Boolean).join(' · '))}</div>
        <div class="ditem-estado ${isPagado?'ok':'vencida'}">${escHtml(estado)}</div>
      </div>
      <div class="ditem-right darch-right">
        <span class="ditem-amt">${fmtD(monto)}</span>
        <button type="button" class="dcard-link darch-restaurar" onclick="confirmarDesarchivar('${escAttr(String(d[0]))}')">Restaurar</button>
      </div>
    </div>`;
}

// El fondo del control segmentado se desliza hasta la pestaña elegida (--i).
export function setDT(t,b){
  dT=t;
  const tabs=[...document.querySelectorAll('.dtabs .detail-tab')];
  tabs.forEach(x=>{x.classList.remove('active');x.setAttribute?.('aria-selected','false');});
  b.classList.add('active');b.setAttribute?.('aria-selected','true');
  b.closest?.('.dtabs')?.style?.setProperty('--i',String(Math.max(0,tabs.indexOf(b))));
  renderDeb();
}

// ── Modal deuda ──────────────────────────────────────────────────────────────
export function abrirModalDeuda(){
  editandoDeuda=null;
  document.getElementById('deudaModalTitle').textContent='Nueva deuda';
  document.getElementById('dPersona').value='';
  document.getElementById('dDesc').value='';
  document.getElementById('dMonto').value='';
  document.getElementById('dFechaInicio').value=toDateInput(new Date());
  document.getElementById('dFechaVenc').value='';
  setDeudaTipo(dT==='les-debo'?'les-debo':'me-deben');
  document.getElementById('dIngreso').value='';
  prepararCuotasDeuda(true);
  prepararGastosDeuda();
  document.getElementById('deudaModalBtns').innerHTML='<button class="btn btn-s" onclick="cerrarModalDeuda()">Cancelar</button><button class="btn btn-p" onclick="guardarDeuda()">Guardar</button>';
  document.getElementById('modalDeuda').classList.add('active');
}

export function abrirModalDeudaEdit(id){
  const d=(datos.deudas||[]).find(x=>String(x[0])===String(id));
  if(!d)return;
  editandoDeuda=id;
  document.getElementById('deudaModalTitle').textContent='Editar deuda';
  document.getElementById('dPersona').value=d[1]||'';
  document.getElementById('dDesc').value=d[2]||'';
  document.getElementById('dMonto').value=d[3]||'';
  document.getElementById('dFechaInicio').value=toDateInput(d[5]);
  document.getElementById('dFechaVenc').value=toDateInput(d[6]);
  setDeudaTipo(d[7]||'me-deben');
  document.getElementById('dIngreso').value=ingresoIdDeuda(d)||'';
  prepararCuotasDeuda(false);
  prepararGastosDeuda();
  document.getElementById('deudaModalBtns').innerHTML='<button class="btn btn-s" onclick="cerrarModalDeuda()">Cancelar</button><button class="btn btn-p" onclick="guardarDeuda()">Guardar</button>';
  document.getElementById('modalDeuda').classList.add('active');
}

// "En cuotas" solo al crear: una deuda ya guardada se edita sola.
function prepararCuotasDeuda(nueva){
  document.getElementById('dCuotasBox').hidden=!nueva;
  document.getElementById('dCuotas').checked=false;
  document.getElementById('dCuotasN').value='2';
  toggleCuotasDeuda();
}

export function toggleCuotasDeuda(){
  document.getElementById('dCuotasDetalle').hidden=!document.getElementById('dCuotas').checked;
  resumirCuotasDeuda();
}

// La primera cuota vence en la fecha de Vence; sin ella, un mes después de Desde.
function primeraCuota(){
  const venc=document.getElementById('dFechaVenc').value,inicio=document.getElementById('dFechaInicio').value;
  return venc||(inicio?sumarMeses(inicio,1):'');
}

export function resumirCuotasDeuda(){
  const nota=document.getElementById('dCuotasResumen');
  const total=Math.round(Number(String(document.getElementById('dMonto').value).replace(/[^0-9.]/g,''))*100);
  const n=Number(document.getElementById('dCuotasN').value),primera=primeraCuota();
  if(!document.getElementById('dCuotas').checked||!(total>=n)||!Number.isInteger(n)||n<2||!primera){nota.textContent='';return;}
  const plan=planCuotas(total,n,primera),cada=plan[0].monto,ultima=plan[n-1].monto;
  nota.textContent=n+' cuotas de '+fmtD(cada)+(ultima!==cada?' (la última, '+fmtD(ultima)+')':'')+'. La primera vence el '+fmtDateShort(pf(primera)).replace(/\.$/,'')+'; las demás, cada mes.';
}

export function cerrarModalDeuda(){document.getElementById('modalDeuda').classList.remove('active');editandoDeuda=null;}

export function setDeudaTipo(t){
  deudaTipoModal=t;
  document.getElementById('dTipoMeDeben').classList.toggle('active',t==='me-deben');
  document.getElementById('dTipoLesDebo').classList.toggle('active',t==='les-debo');
  llenarIngresosDeuda();
  // "Reembolso de varios gastos" es solo de "Me deben".
  if(document.getElementById('dGastosBox')&&(t!=='me-deben'||!document.getElementById('dGastos').checked))prepararGastosDeuda();
}

// "Sale del ingreso": solo en "Les debo". Lista los ingresos recientes en soles
// con algo todavía sin repartir, más el que ya tiene esta deuda. Pasar una parte
// de un ingreso a otra persona (la cuota de la universidad que viene en el
// sueldo de tu papá) lo deja neto: esa parte no es ingreso tuyo, y pagarla
// tampoco es gasto tuyo.
function llenarIngresosDeuda(){
  const fila=document.getElementById('dIngresoRow'),nota=document.getElementById('dIngresoNota'),sel=document.getElementById('dIngreso');
  const visible=deudaTipoModal==='les-debo';
  fila.hidden=!visible;nota.hidden=!visible;
  if(!visible){sel.innerHTML='';return;}
  const previo=sel.value;
  const actual=editandoDeuda?(datos.deudas||[]).find(x=>String(x[0])===String(editandoDeuda)):null;
  const actualId=actual?ingresoIdDeuda(actual):null;
  const desde=Date.now()-150*86400000;
  const opciones=(datos.transacciones||[]).filter(t=>t[3]==='Ingreso'&&t[9]!=='USD'&&(String(t[6])===String(actualId)||pf(t[0]).getTime()>=desde))
    .map(t=>{
      // Lo que esta misma deuda ya tiene reservado se libera para poder editarla.
      const propio=actual&&String(t[6])===String(actualId)?cent(actual[3]):0;
      return {t,libre:(Math.round(Number(t[4])*100)-entregaDeIngresoCentimos(t)+propio)/100};
    })
    .filter(x=>x.libre>0.005||String(x.t[6])===String(actualId))
    .sort((a,b)=>pf(b.t[0])-pf(a.t[0]));
  sel.innerHTML='<option value="">Ninguno, es una deuda normal</option>'+opciones.map(({t,libre})=>
    `<option value="${escAttr(String(t[6]))}">${escHtml((t[1]||'Ingreso')+' · '+fmtD(Number(t[4]))+' · '+fechaCorta(t[0])+(libre<Number(t[4])?' · libres '+fmtD(libre):''))}</option>`).join('');
  sel.value=opciones.some(x=>String(x.t[6])===String(previo))?previo:'';
}

async function guardarDeuda__base(){
  const persona=document.getElementById('dPersona').value.trim();
  const desc=document.getElementById('dDesc').value.trim();
  const monto=String(document.getElementById('dMonto').value).replace(/[^0-9.]/g,'').trim();
  if(!persona){toast('Escribe el nombre de la persona o entidad','error');return;}
  if(!monto||parseFloat(monto)<=0){toast('Ingresa un monto válido','error');return;}
  const fechaInicio=document.getElementById('dFechaInicio').value;
  const fechaVenc=document.getElementById('dFechaVenc').value;
  const body={persona,descripcion:desc,monto:parseFloat(monto),fecha_inicio:fechaInicio,fecha_venc:fechaVenc||null,tipo:deudaTipoModal};
  // Solo ingreso_id cuando hay uno (o se quita): antes de su migración la
  // columna no existe y mandarla, aunque sea vacía, fallaría.
  const ingresoId=deudaTipoModal==='les-debo'?document.getElementById('dIngreso').value||null:null;
  const antesD=editandoDeuda?datos.deudas.find(x=>String(x[0])===String(editandoDeuda)):null;
  if(ingresoId||(antesD&&ingresoIdDeuda(antesD)))body.ingreso_id=ingresoId;
  if(ingresoId){
    const ingreso=datos.transacciones.find(t=>t[3]==='Ingreso'&&String(t[6])===String(ingresoId));
    const propio=antesD&&String(ingresoIdDeuda(antesD))===String(ingresoId)?cent(antesD[3]):0;
    const libre=ingreso?Math.round(Number(ingreso[4])*100)-entregaDeIngresoCentimos(ingreso)+propio:0;
    if(!ingreso){toast('Elige un ingreso válido','error');return;}
    if(Math.round(body.monto*100)>libre){toast('Del ingreso '+(ingreso[1]||'')+' solo quedan '+fmtD(libre/100)+' por repartir','error');return;}
  }
  if(!editandoDeuda&&document.getElementById('dGastos')?.checked)return guardarReembolsoAgrupado(body);
  if(!editandoDeuda&&document.getElementById('dCuotas').checked)return guardarDeudaEnCuotas(body);
  try{
    if(editandoDeuda){
      const id=editandoDeuda;
      const d=datos.deudas.find(x=>String(x[0])===String(id));
      const antes=d?{persona:d[1],descripcion:d[2],monto:Number(d[3]),fecha_inicio:d[5],fecha_venc:d[6]||null,tipo:d[7],...('ingreso_id' in body?{ingreso_id:ingresoIdDeuda(d)}:{})}:null;
      await sbUpdate('deudas',id,body);
      if(d){d[1]=persona;d[2]=desc;d[3]=parseFloat(monto);d[5]=fechaInicio;d[6]=fechaVenc||null;d[7]=deudaTipoModal;d[9]=ingresoId;}
      // Vincular o quitar el ingreso cambia qué pagos son entrega (no gasto tuyo).
      olvidarPagosDeEntrega();
      cerrarModalDeuda();render();
      if(antes)ofrecerDeshacer('Deuda actualizada',()=>sbUpdate('deudas',id,antes));else toast('Deuda actualizada','success');
    } else {
      const row=await sbInsert('deudas',body);
      datos.deudas.push(filaDeuda(row));
      cerrarModalDeuda();render();
      ofrecerDeshacer('Deuda registrada',()=>sbDelete('deudas',row.id));
    }
  }catch(e){toast('Error al guardar','error');}
}
// Se envuelve en el punto de definicion, no al exponerla, para que las
// llamadas internas queden igual de protegidas que en el monolito.
export const guardarDeuda=guardedOnce(guardarDeuda__base);

// Una deuda por cuota, "Descripción · Cuota 1/6", con vencimientos mensuales.
// Cada cuota se cobra y se archiva por separado, como ya hacías a mano.
async function guardarDeudaEnCuotas(body){
  const n=Number(document.getElementById('dCuotasN').value),primera=primeraCuota();
  if(!Number.isInteger(n)||n<2||n>60){toast('Elige entre 2 y 60 cuotas','error');return;}
  if(!body.fecha_inicio&&!primera){toast('Elige la fecha de la primera cuota','error');return;}
  const total=Math.round(body.monto*100);
  if(total<n){toast('Cada cuota debe ser de al menos S/ 0.01','error');return;}
  const filas=planCuotas(total,n,primera).map((c,i)=>({...body,monto:c.monto,fecha_venc:c.venc,
    descripcion:(body.descripcion?body.descripcion+' · ':'')+'Cuota '+(i+1)+'/'+n}));
  try{
    const rows=await sbInsert('deudas',filas);
    for(const row of rows)datos.deudas.push(filaDeuda(row));
    cerrarModalDeuda();render();
    ofrecerDeshacer(n+' cuotas registradas',async()=>{for(const row of rows)await sbDelete('deudas',row.id);});
  }catch(e){toast('Error al guardar','error');}
}

// ── Modal abono ──────────────────────────────────────────────────────────────
// Calcula abonado siempre desde DeudasAbonos (fuente de verdad), nunca desde d[4]
function calcAbonadoFromLog(deudaId){
  return (datos.deudasAbonos||[])
    .filter(ab=>_abDeudaId(ab)===String(deudaId))
    .reduce((s,ab)=>s+_abMonto(ab),0);
}

export function abrirModalAbono(id){
  const d=(datos.deudas||[]).find(x=>String(x[0])===String(id));
  if(!d)return;
  abonosDeudaId=id;editandoCobroId=null;cobroGrupo=null;
  const operacionPendiente=abonoPendiente();
  solicitudAbonoId=operacionPendiente?.tipo==='crear'&&String(operacionPendiente.abono.deuda_id)===String(id)?operacionPendiente.id:crypto.randomUUID();
  solicitudAbonoTxId=(operacionPendiente?.id===solicitudAbonoId?operacionPendiente.tx?.id:null)||crypto.randomUUID();
  const monto=parseFloat(d[3])||0;
  const vinculada=!!d[8];
  const abonado=vinculada?cobradoDeuda(d):calcAbonadoFromLog(id);
  const pendiente=Math.max(0,monto-abonado);
  const esMeDeben=(d[7]||'').toString().toLowerCase()==='me-deben';
  document.getElementById('abonoTitle').textContent=vinculada?'Cobrar a '+(d[1]||''):(esMeDeben?'Cobro recibido':'Pago realizado')+' — '+(d[1]||'');
  document.getElementById('abonoPendienteLbl').textContent=vinculada
    ?'Te debe '+fmtD(pendiente)+' de '+fmtD(monto)+'. Se registra como reembolso del gasto; si te pagó de más, el resto queda como ingreso.'
    :'Pendiente: '+fmtC(pendiente)+' de '+fmtC(monto)+(esMeDeben?'. Si te paga de más, lo que sobra queda como ingreso extra.':'');
  document.getElementById('abonoFecha').value=toDateInput(new Date());
  document.getElementById('abonoMonto').value='';
  document.getElementById('abonoMonto').placeholder=vinculada?'Monto que te devolvió':'Monto a abonar';
  document.getElementById('abonoExcedente').hidden=true;
  document.getElementById('abonoNota').value='';
  document.getElementById('abonoUsd').value='';
  // Gasto por cobrar y "Me deben": dónde llegó el dinero. "Les debo": el pago
  // puede anotarse como gasto (apagado por defecto, porque sueles registrar ese
  // gasto aparte en Movimientos y así no se cuenta dos veces).
  const esLesDebo=!vinculada&&!esMeDeben;
  const ingresoOrigen=esLesDebo&&ingresoIdDeuda(d)?datos.transacciones.find(t=>t[3]==='Ingreso'&&String(t[6])===String(ingresoIdDeuda(d))):null;
  abonoEntrega=!!ingresoOrigen;
  // Lo que entregas de un ingreso siempre sale de una cuenta, así que no hay
  // interruptor: el pago se anota, pero no cuenta como gasto tuyo.
  document.getElementById('abonoGastoBox').hidden=!esLesDebo||abonoEntrega;
  document.getElementById('abonoGasto').checked=false;
  document.getElementById('abonoCuentaLbl').textContent=esLesDebo?'Pagado desde':'Recibido en';
  if(vinculada)llenarCuentaCobro(gastoDeDeuda(d));
  else{llenarCuentaAbono(esMeDeben?'Ingreso':'Gasto');llenarCategoriaAbono();}
  if(ingresoOrigen){
    document.getElementById('abonoPendienteLbl').textContent+='. Sale de «'+(ingresoOrigen[1]||'tu ingreso')+'»: se descuenta de la cuenta, pero no cuenta como gasto tuyo.';
    const cat=Array.from(document.getElementById('abonoCat').options||[]).find(o=>o.value&&norm(o.value)===norm(ingresoOrigen[2]));
    if(cat)document.getElementById('abonoCat').value=cat.value;
  }else if(esLesDebo){
    // Sin ingreso: el pago anotado como gasto cuenta como tuyo. Puede tener fecha
    // futura (queda programado); si luego vinculas el ingreso que la cubre, ese
    // mismo gasto pasa a ser entrega y deja de contar como tuyo.
    document.getElementById('abonoPendienteLbl').textContent+='. Puedes ponerle una fecha futura: queda programado. Si la cubrirá un ingreso que aún no llega, vincúlalo cuando llegue y el pago dejará de contar como gasto tuyo.';
  }
  const pendienteTx=operacionPendiente?.id===solicitudAbonoId?operacionPendiente.tx:null;
  if(pendienteTx){
    if(esLesDebo)document.getElementById('abonoGasto').checked=true;
    document.getElementById('abonoCuenta').value=pendienteTx.cuenta||document.getElementById('abonoCuenta').value;
    if(pendienteTx.moneda_original==='USD')document.getElementById('abonoUsd').value=pendienteTx.monto_original;
    if(esLesDebo)document.getElementById('abonoCat').value=pendienteTx.categoria||'';
  }
  mostrarCamposAbono(vinculada||esMeDeben||abonoEntrega);
  document.getElementById('abonoGuardarBtn').textContent=vinculada?'Cobrar':'Abonar';
  document.getElementById('abonoTodoBtn').textContent=vinculada?'Todo':'Pagar todo';
  document.getElementById('abonoEliminarBtn').hidden=true;
  if(operacionPendiente?.id===solicitudAbonoId){document.getElementById('abonoMonto').value=operacionPendiente.abono.monto;document.getElementById('abonoFecha').value=toDateInput(operacionPendiente.abono.fecha);document.getElementById('abonoNota').value=operacionPendiente.abono.nota||'';}
  document.getElementById('modalAbono').classList.add('active');
}

function mostrarCamposAbono(conCuenta){
  const gasto=abonoEntrega||(!document.getElementById('abonoGastoBox').hidden&&document.getElementById('abonoGasto').checked);
  document.getElementById('abonoCuentaRow').hidden=!(conCuenta||gasto);
  document.getElementById('abonoCatRow').hidden=!gasto;
  // Pagar con dólares: el monto de arriba es lo que cubre de la deuda (en
  // soles) y aquí se escriben los dólares que salen de la cuenta.
  const usd=document.getElementById('abonoUsdRow');
  if(usd)usd.hidden=!(gasto&&monedaCuenta(document.getElementById('abonoCuenta').value)==='USD');
}

export function toggleAbonoGasto(){mostrarCamposAbono(false);}

// Cambiar la cuenta de pago puede pasar de soles a dólares y al revés.
export function cambiarCuentaAbono(){mostrarCamposAbono(false);}

// Cuentas de efectivo para un abono sin gasto vinculado: en soles y, cuando el
// pago sale de tu bolsillo (Gasto), también tus cuentas en dólares que no son
// de inversión. Por defecto, la cuenta del último abono del mismo tipo que
// llevó movimiento.
function llenarCuentaAbono(tipoTx){
  const sel=document.getElementById('abonoCuenta');
  const efectivo=cuentasApp().filter(c=>!c[3]&&c[1]!=='inversion'&&(c[2]==='PEN'||(tipoTx==='Gasto'&&c[2]==='USD'))).map(c=>c[0]);
  sel.innerHTML=efectivo.map(c=>`<option value="${escAttr(c)}">${escHtml(monedaCuenta(c)==='USD'?c+' (dólares)':c)}</option>`).join('');
  const vinculados=new Set((datos.deudasAbonos||[]).map(_abTxId).filter(Boolean).map(String));
  const ultima=(datos.transacciones||[]).filter(t=>t[3]===tipoTx&&vinculados.has(String(t[6]))&&efectivo.some(c=>sameAccount(c,t[5])))
    .sort((a,b)=>pf(b[0])-pf(a[0]))[0];
  sel.value=ultima?efectivo.find(c=>sameAccount(c,ultima[5])):(efectivo[0]||'');
}

// Categorías de gasto para el pago de una deuda que tienes.
function llenarCategoriaAbono(){
  const ingresos=new Set(['salario','beca','otros ingresos','inversiones']);
  const cats=(datos.categorias||[]).map(c=>c[0]).filter(c=>c&&!ingresos.has(String(c).trim().toLowerCase()));
  document.getElementById('abonoCat').innerHTML='<option value="">Elige la categoría…</option>'+cats.map(c=>`<option value="${escAttr(c)}">${escHtml(c)}</option>`).join('');
}

// Lo que te deben ahora mismo en la deuda abierta, en soles.
function pendienteAbono(d){
  const monto=parseFloat(d[3])||0;
  return d[8]?pendienteDeuda(d):Math.max(0,Math.round((monto-calcAbonadoFromLog(d[0]))*100)/100);
}

// Al escribir el monto: si te pagan más de lo que te deben, avisa cuánto
// quedará como ingreso extra. Solo en "Me deben".
export function avisarExcedenteAbono(){
  const aviso=document.getElementById('abonoExcedente');
  const d=(datos.deudas||[]).find(x=>String(x[0])===String(abonosDeudaId));
  const monto=Number(document.getElementById('abonoMonto').value);
  const cobro=editandoCobroId?(datos.transacciones||[]).find(t=>String(t[6])===editandoCobroId):null;
  const limite=cobroGrupo?faltaGrupoDe(cobroGrupo):cobro&&d?debiaAntesDeCobro(d,cobro):d?Math.round(pendienteAbono(d)*100):0;
  const exceso=d&&(d[7]||'').toString().toLowerCase()==='me-deben'&&Number.isFinite(monto)?Math.round(monto*100)-limite:0;
  aviso.hidden=!(exceso>0);
  aviso.textContent=exceso>0?fmtD(exceso/100)+(cobroGrupo?' de más se guardará como excedente (ingreso tuyo).':' de más se guardará como ingreso extra.'):'';
}

export function cerrarModalAbono(){
  document.getElementById('modalAbono').classList.remove('active');abonosDeudaId=null;cobroGrupo=null;
  // Al cerrar, debajo sigue el detalle de la deuda, ya repintado.
  editandoCobroId=null;document.getElementById('abonoEliminarBtn').hidden=true;
}

export function abonarTodo(){
  if(!abonosDeudaId)return;
  if(cobroGrupo){document.getElementById('abonoMonto').value=(faltaGrupoDe(cobroGrupo)/100).toFixed(2);avisarExcedenteAbono();return;}
  const d=(datos.deudas||[]).find(x=>String(x[0])===String(abonosDeudaId));
  if(!d)return;
  const cobro=editandoCobroId?(datos.transacciones||[]).find(t=>String(t[6])===editandoCobroId):null;
  if(cobro){document.getElementById('abonoMonto').value=(debiaAntesDeCobro(d,cobro)/100).toFixed(2);avisarExcedenteAbono();return;}
  const monto=parseFloat(d[3])||0;
  const abonado=d[8]?cobradoDeuda(d):calcAbonadoFromLog(abonosDeudaId);
  document.getElementById('abonoMonto').value=Math.max(0,monto-abonado).toFixed(2);
  avisarExcedenteAbono();
}

// Dónde llegó lo que te devolvieron: tus cuentas en soles (no de inversión).
// Si el gasto fue con tarjeta, también la tarjeta misma, por si te pagaron
// directo a ella; así baja su deuda. Por defecto, la cuenta del gasto si no es
// tarjeta, y si lo es, Yape o Plin, como en el formulario de reembolsos.
function llenarCuentaCobro(gasto){
  const sel=document.getElementById('abonoCuenta');
  const efectivo=cuentasApp().filter(c=>!c[3]&&c[1]!=='inversion'&&c[2]==='PEN').map(c=>c[0]);
  const tarjeta=gasto?CREDIT_CARDS.find(card=>sameAccount(card.cuenta,gasto[5])):null;
  const opciones=[...efectivo];
  if(tarjeta)opciones.push(tarjeta.cuenta);
  else if(gasto?.[5]&&!opciones.some(c=>sameAccount(c,gasto[5]))&&gasto[9]!=='USD')opciones.unshift(gasto[5]);
  sel.innerHTML=opciones.map(c=>`<option value="${escAttr(c)}">${escHtml(tarjeta&&c===tarjeta.cuenta?c+' (directo a la tarjeta)':c)}</option>`).join('');
  const preferida=tarjeta?(efectivo.find(c=>sameAccount(c,sameAccount(tarjeta.cuenta,'Visa iO')?'Yape':'Plin'))||efectivo[0]):opciones.find(c=>sameAccount(c,gasto?.[5]||''));
  sel.value=preferida||opciones[0]||'';
}

export function editarGastoDeDeuda(id){
  const d=(datos.deudas||[]).find(x=>String(x[0])===String(id));
  const gasto=d?gastoDeDeuda(d):null;
  if(!gasto){toast('No encuentro el gasto de esta deuda. Pulsa Actualizar.','error');return;}
  editarTx(getTxRow(gasto));
}

// Nota: replica una regla que antes vivía solo en Apps Script — un abono a una
// deuda 'me-deben' crea también una transacción espejo (Ingreso, Inversiones),
// vinculada vía deudas_abonos.tx_id para poder editarla/borrarla en conjunto.
// Ahora va a la cuenta donde llegó el dinero (antes quedaba sin cuenta). En
// 'les-debo', si se pide, el pago crea un Gasto en la cuenta de donde salió.
async function guardarAbono__base(){
  if(!abonosDeudaId)return;
  const monto=Number(document.getElementById('abonoMonto').value);
  if(!Number.isFinite(monto)||monto<=0){toast('Ingresa un monto válido','error');return;}
  const d=(datos.deudas||[]).find(x=>String(x[0])===String(abonosDeudaId));
  const fecha=document.getElementById('abonoFecha').value;
  if(!fecha){toast('Completa la fecha del abono','error');return;}
  const nota=document.getElementById('abonoNota').value.trim();
  const tipo=(d&&d[7]||'').toString().toLowerCase();
  if(editandoCobroId)return guardarCobroEditado(d,monto,fecha,nota);
  if(cobroGrupo)return cobrarGrupo(monto,fecha,nota);
  if(d?.[8])return cobrarGasto(d,monto,fecha,nota);
  const cuenta=document.getElementById('abonoCuenta').value;
  const momento=momentoDeAbono(fecha);
  let tx=null,abonado=monto,extra=0;
  if(tipo==='me-deben'){
    if(!cuenta){toast('Elige dónde recibiste el dinero','error');return;}
    // Si te pagan de más, el abono es lo que debían y lo demás un ingreso
    // extra en la misma cuenta, igual que en los gastos por cobrar.
    const pendiente=Math.round(pendienteAbono(d)*100);
    if(pendiente<=0){toast('Esta deuda ya está pagada. Archívala como saldada.','error');return;}
    if(Math.round(monto*100)>pendiente){abonado=pendiente/100;extra=(Math.round(monto*100)-pendiente)/100;}
    tx={id:solicitudAbonoTxId,fecha:momento,descripcion:d?d[1]:'',categoria:'Inversiones',tipo:'Ingreso',monto:abonado,cuenta};
  }else if(abonoEntrega||document.getElementById('abonoGasto').checked){
    const categoria=document.getElementById('abonoCat').value;
    if(!cuenta){toast('Elige de qué cuenta salió el pago','error');return;}
    if(!categoria){toast('Elige la categoría del gasto','error');return;}
    tx={id:solicitudAbonoTxId,fecha:momento,descripcion:d?(d[1]||'')+(d[2]?' · '+d[2]:''):'',categoria,tipo:'Gasto',monto,cuenta};
    // Pago con dólares propios: el gasto se guarda en dólares y su valor en
    // soles sale del costo promedio de tus dólares a esa fecha, como cualquier
    // otro gasto en una cuenta en dólares. El abono (lo que baja la deuda)
    // sigue siendo el monto en soles de arriba.
    if(monedaCuenta(cuenta)==='USD'){
      const usd=Math.round(Number(document.getElementById('abonoUsd').value)*100)/100;
      if(!Number.isFinite(usd)||usd<=0){toast('Escribe los dólares que entregas','error');return;}
      if(usd>getCuentaBalanceMoneda(cuenta).saldo+0.005){toast('No tienes tantos dólares en '+cuenta+' (saldo US$ '+getCuentaBalanceMoneda(cuenta).saldo.toFixed(2)+')','error');return;}
      const val=valoracionAutomaticaUSD('Gasto',fecha);
      if(!val.tc){toast(val.mensaje,'error');return;}
      tx={...tx,monto:Math.round(usd*val.tc*100)/100,moneda_original:'USD',monto_original:usd,tc:val.tc,tc_fuente:val.fuente};
    }
  }
  try{
    const id=solicitudAbonoId;
    await ejecutarAbono({tipo:'crear',id,tx,abono:{id,deuda_id:abonosDeudaId,monto:abonado,fecha,nota,tx_id:tx?.id||null}});
    let ingresoExtra=null;
    if(extra>0){
      try{ingresoExtra=await sbInsert('transacciones',{fecha:momento,descripcion:'Excedente de '+(d?.[1]||'pago')+(nota?' · '+nota:''),categoria:'Otros ingresos',tipo:'Ingreso',monto:extra,cuenta});}
      catch(e){toast('Se guardó el pago, pero no los '+fmtD(extra)+' de más. Regístralos como ingreso.','error');}
    }
    cerrarModalAbono();await cargar({silencioso:true});
    ofrecerDeshacer('Pago registrado'+(ingresoExtra?' · '+fmtD(extra)+' de más como ingreso':''),async()=>{
      if(ingresoExtra)await sbDelete('transacciones',ingresoExtra.id);
      await ejecutarAbono({tipo:'eliminar',id,txId:tx?.id||null});
    });
  }catch(e){avisarErrorAbono(e);}
}

// Cobro de un gasto por cobrar: un Reembolso del gasto en la cuenta donde
// llegó el dinero. Baja la deuda y, si llegó a la tarjeta, también su saldo.
// Si te pagan más de lo que debían (debía 20 y paga 25), lo que sobra se guarda
// como un Ingreso aparte en la misma cuenta, igual que el excedente de un
// reembolso normal: el reembolso nunca supera el gasto.
async function cobrarGasto(d,monto,fecha,nota){
  const gasto=gastoDeDeuda(d);
  if(!gasto){toast('No encuentro el gasto de esta deuda. Pulsa Actualizar.','error');return;}
  // Lo que debe esta persona, sin pasar lo que queda del gasto por devolver.
  const pendiente=Math.min(pendienteDeuda(d),Math.max(0,Math.round(Number(gasto[4])*100)-devueltoCentimos(gasto[6]))/100);
  // Ya no debe nada: todo el pago sería ingreso extra. Igual que en una deuda suelta.
  if(pendiente<0.005){toast((d[1]||'Esta persona')+' ya te devolvió todo. Archívala como saldada.','error');return;}
  const centimos=Math.round(monto*100),devuelto=Math.min(centimos,Math.round(pendiente*100)),exceso=centimos-devuelto;
  const cuenta=document.getElementById('abonoCuenta').value;
  if(!cuenta){toast('Elige dónde recibiste el dinero','error');return;}
  if(exceso>0&&CREDIT_CARDS.some(card=>sameAccount(card.cuenta,cuenta))){toast('Te debe '+fmtD(pendiente)+'. Para lo que te pagó de más, elige la cuenta donde recibiste el dinero: el pago a la tarjeta se registra en Tarjetas.','error');return;}
  if(pf(fecha)<new Date(pf(gasto[0]).getFullYear(),pf(gasto[0]).getMonth(),pf(gasto[0]).getDate())){toast('El cobro no puede ser anterior al gasto','error');return;}
  const ahora=new Date(),hora=`${ahora.getHours()%12||12}:${String(ahora.getMinutes()).padStart(2,'0')} ${ahora.getHours()>=12?'p. m.':'a. m.'}`;
  const [yy,mm,dd]=fecha.split('-');
  const comun={fecha:buildFechaISO(yy,mm,dd,hora),cuenta,cuenta_destino:null,moneda_original:null,monto_original:null,tc:null,tc_fuente:null,moneda_destino:null,monto_destino:null,deuda_id:null};
  const descripcion='Devolución de '+(d[1]||'')+(nota?' · '+nota:'');
  const filas=[];
  // El reembolso dice de quién es: en un gasto dividido, cada persona baja solo su parte.
  if(devuelto>0)filas.push({...comun,descripcion,categoria:gasto[2],tipo:'Reembolso',monto:devuelto/100,transaccion_origen_id:gasto[6],deuda_id:d[0]});
  if(exceso>0)filas.push({...comun,descripcion:'Excedente de '+descripcion,categoria:'Otros ingresos',tipo:'Ingreso',monto:exceso/100,transaccion_origen_id:null});
  try{
    const guardadas=exceso>0?await guardarReembolsoConExcedente(filas):[await sbInsert('transacciones',filas[0])];
    cerrarModalAbono();await cargar({silencioso:true});
    const resta=pendienteDeuda(d),sobra=exceso>0?' · '+fmtD(exceso/100)+' de más como ingreso':'';
    ofrecerDeshacer((resta>0?'Cobro registrado · falta '+fmtD(resta):'Cobrado completo · '+(d[1]||'')+' ya no te debe')+sobra,async()=>{for(const row of guardadas)await sbDelete('transacciones',row.id);});
  }catch(e){toast(e.message||'No se pudo registrar el cobro','error');}
}
// Se envuelve en el punto de definicion, no al exponerla, para que las
// llamadas internas queden igual de protegidas que en el monolito.
export const guardarAbono=guardedOnce(guardarAbono__base);

// ── Modal archivar ───────────────────────────────────────────────────────────
export function abrirModalArchivar(id){archivarDeudaId=id;document.getElementById('modalArchivar').classList.add('active');}

export function cerrarModalArchivar(){document.getElementById('modalArchivar').classList.remove('active');archivarDeudaId=null;}

async function confirmarArchivar__base(motivo){
  if(!archivarDeudaId)return;
  const fechaArchivo=new Date().toISOString();
  // Un reembolso agrupado se archiva entero: todos sus gastos. 'ids:' es el
  // "Archivar todo" de un grupo de personas, cuotas o deudas: esas deudas.
  const clave=String(archivarDeudaId),lote=clave.startsWith('ids:');
  if(clave.startsWith('grupo:')||lote){
    const ids=lote?clave.slice(4).split(',').filter(id=>datos.deudas.some(x=>String(x[0])===id)):deudasDeGrupo(clave.slice(6)).map(d=>String(d[0]));
    try{
      for(const id of ids)await sbUpdate('deudas',id,{archivado:true,motivo_archivo:motivo,fecha_archivo:fechaArchivo});
      for(const id of ids){const idx=datos.deudas.findIndex(x=>String(x[0])===id);if(idx>=0)datos.deudasArchivadas.push(archivarFila(datos.deudas.splice(idx,1)[0],motivo,fechaArchivo));}
      cerrarModalArchivar();cerrarDetalleGrupo();render();
      ofrecerDeshacer(lote?ids.length+' deudas archivadas':'Reembolso archivado',async()=>{for(const id of ids)await sbUpdate('deudas',id,{archivado:false,motivo_archivo:null,fecha_archivo:null});});
    }catch(e){toast('Error al archivar','error');await cargar({silencioso:true});}
    return;
  }
  try{
    const id=archivarDeudaId;
    await sbUpdate('deudas',id,{archivado:true,motivo_archivo:motivo,fecha_archivo:fechaArchivo});
    const idx=datos.deudas.findIndex(x=>String(x[0])===String(id));
    if(idx>=0){
      const d=datos.deudas.splice(idx,1)[0];
      datos.deudasArchivadas.push(archivarFila(d,motivo,fechaArchivo));
    }
    cerrarModalArchivar();render();
    ofrecerDeshacer('Deuda archivada',()=>sbUpdate('deudas',id,{archivado:false,motivo_archivo:null,fecha_archivo:null}));
  }catch(e){toast('Error al archivar','error');}
}
// Se envuelve en el punto de definicion, no al exponerla, para que las
// llamadas internas queden igual de protegidas que en el monolito.
export const confirmarArchivar=guardedOnce(confirmarArchivar__base);

async function confirmarDesarchivar__base(id){
  if(String(id).startsWith('grupo:')){
    const grupo=String(id).slice(6);
    const miembros=(datos.deudasArchivadas||[]).filter(d=>grupoDeDeuda(d)===grupo);
    try{
      for(const d of miembros)await sbUpdate('deudas',d[0],{archivado:false,motivo_archivo:null,fecha_archivo:null});
      for(const d of miembros){const idx=datos.deudasArchivadas.indexOf(d);if(idx>=0)datos.deudas.push(desarchivarFila(datos.deudasArchivadas.splice(idx,1)[0]));}
      render();
      ofrecerDeshacer('Reembolso restaurado',async()=>{for(const d of miembros)await sbUpdate('deudas',d[0],{archivado:true,motivo_archivo:d[8]??null,fecha_archivo:d[9]??null});});
    }catch(e){toast('Error al restaurar','error');await cargar({silencioso:true});}
    return;
  }
  try{
    const antes=datos.deudasArchivadas.find(x=>String(x[0])===String(id));
    await sbUpdate('deudas',id,{archivado:false,motivo_archivo:null,fecha_archivo:null});
    const idx=datos.deudasArchivadas.findIndex(x=>String(x[0])===String(id));
    if(idx>=0){
      const d=datos.deudasArchivadas.splice(idx,1)[0];
      datos.deudas.push(desarchivarFila(d));
    }
    render();
    if(antes)ofrecerDeshacer('Deuda restaurada',()=>sbUpdate('deudas',id,{archivado:true,motivo_archivo:antes[8]??null,fecha_archivo:antes[9]??null}));
    else toast('Deuda restaurada','success');
  }catch(e){toast('Error al restaurar','error');}
}
// Se envuelve en el punto de definicion, no al exponerla, para que las
// llamadas internas queden igual de protegidas que en el monolito.
export const confirmarDesarchivar=guardedOnce(confirmarDesarchivar__base);

// ── Abonos: lectura de filas ─────────────────────────────────────────────────
// Formato nuevo: [AbonoID('A...'), DeudaID('D...'), Monto, Fecha, Nota]
// Formato viejo: [DeudaID('D...'), Monto, Fecha, Nota]
function _abIsNew(ab){return true;}

 // Supabase: todo abono siempre trae id real (uuid)
function _abId(ab){return _abIsNew(ab)?String(ab[0]):null;}

function _abEffectiveId(ab){
  if(_abIsNew(ab))return String(ab[0]);
  return 'L|'+ab[0]+'|'+(ab[1]||'')+'|'+(ab[2]||'');
}

function _abDeudaId(ab){return _abIsNew(ab)?String(ab[1]||''):String(ab[0]||'');}

// Solo cuenta como monto un número finito y > 0. Esto evita que un valor tipo "D1747…"
// (cuando la hoja quedó desalineada) se interprete como monto y rompa el total abonado.
function _abMonto(ab){
  const raw=_abIsNew(ab)?ab[2]:ab[1];
  const n=parseFloat(String(raw||'').replace(/[^0-9.\-]/g,''));
  return Number.isFinite(n)&&n>0?n:0;
}

function _abFecha(ab){return _abIsNew(ab)?(ab[3]||''):(ab[2]||'');}

function _abNota(ab){return _abIsNew(ab)?(ab[4]||''):(ab[3]||'');}

function _abTxId(ab){return ab[5]||null;}

// Otros abonos que usan el mismo movimiento: la cuota 2/5 dividida en dos
// deudas se pagó con un solo gasto, que vale la suma de sus abonos. Editar o
// borrar uno de ellos ajusta ese gasto; nunca lo pisa con un solo abono ni lo borra.
function otrosAbonosDelMovimiento(ab){
  const tx=_abTxId(ab);
  return tx?(datos.deudasAbonos||[]).filter(x=>x!==ab&&String(_abTxId(x))===String(tx)):[];
}
const sumaAbonos=abs=>abs.reduce((s,x)=>s+cent(_abMonto(x)),0);

// ── Pagos de una deuda ───────────────────────────────────────────────────────
// Se ven dentro del detalle de la deuda, sin una ventana aparte: cada pago se
// toca para corregirlo, y desde ahí también se elimina.
//
// Abonos (deudas sueltas) o cobros (gastos por cobrar, que son los reembolsos
// del gasto), del más reciente al más antiguo: {tipo, id, monto, fecha, meta}.
export function pagosDeDeuda(d){
  if(!d)return [];
  if(d[8]){
    // En un gasto dividido, solo los cobros de esta persona y los que no dicen
    // de quién son (esos se marcan).
    const dividido=deudasDeGasto(d[8]).length>1;
    return (datos.transacciones||[]).filter(t=>t[3]==='Reembolso'&&String(t[8])===String(d[8])&&(!t[16]||String(t[16])===String(d[0])))
      .sort((a,b)=>pf(b[0])-pf(a[0]))
      .map(t=>{const x=excedenteDeCobro(t);return {tipo:'cobro',id:String(t[6]),monto:Number(t[4]),fecha:t[0],
        meta:['en '+(t[5]||'—'),dividido&&!t[16]?'sin persona':'',x?'+'+fmtD(x[4])+' de más como ingreso':''].filter(Boolean).join(' · ')};});
  }
  return (datos.deudasAbonos||[]).filter(ab=>_abDeudaId(ab)===String(d[0]))
    .sort((a,b)=>pf(_abFecha(b))-pf(_abFecha(a)))
    .map(ab=>{const tx=espejoDeAbono(ab),x=abonoConExtra(ab)?.extra;return {tipo:'abono',id:_abId(ab),monto:_abMonto(ab),fecha:_abFecha(ab),
      meta:[esPagoFuturo(ab,hoyInicio())?'programado':'',_abNota(ab),tx?'en '+(tx[5]||'—'):'',x?'+'+fmtD(x[4])+' de más como ingreso':''].filter(Boolean).join(' · ')};});
}

function listaPagos(d,esMeDeben){
  const pagos=pagosDeDeuda(d);
  const titulo=esMeDeben?(d[8]?'Lo que te devolvió':'Lo que te pagó'):'Lo que pagaste';
  if(!pagos.length)return `<div class="dpagos"><div class="dpagos-titulo">${titulo}</div><p class="dpagos-vacio">${esMeDeben?'Todavía no te pagó nada.':'Todavía no registraste pagos.'}</p></div>`;
  return `<div class="dpagos"><div class="dpagos-titulo">${titulo}<span>${pagos.length}</span></div>
    <div class="dpagos-lista">${pagos.map(p=>`<button type="button" class="dpago" aria-label="${escAttr('Editar el pago de '+fmtD(p.monto))}" onclick="${p.tipo==='cobro'?`editarCobro('${escAttr(p.id)}','${escAttr(String(d[0]))}')`:`abrirEditAbono('${escAttr(p.id)}')`}">
      <span class="dpago-main"><span class="dpago-amt">${fmtD(p.monto)}</span><span class="dpago-meta">${escHtml([p.fecha?fechaCorta(p.fecha):'—',p.meta].filter(Boolean).join(' · '))}</span></span>
      <span class="dpago-editar" aria-hidden="true">Editar</span>
    </button>`).join('')}</div></div>`;
}

// El ingreso extra que se guardó junto con un cobro: mismo momento, misma
// cuenta y "Excedente de <descripción del cobro>". Ninguna columna los une.
function excedenteDeCobro(t){
  const momento=pf(t[0]).getTime();
  return (datos.transacciones||[]).find(x=>x[3]==='Ingreso'&&x[2]==='Otros ingresos'&&sameAccount(x[5],t[5])
    &&pf(x[0]).getTime()===momento&&x[1]==='Excedente de '+t[1])||null;
}

// Lo que la persona debía antes de este cobro, en céntimos: su deuda menos lo
// demás que ya pagó, sin pasar lo que queda del gasto por devolver.
function debiaAntesDeCobro(d,t){
  const gasto=gastoDeDeuda(d);
  if(!gasto)return 0;
  const otros=Math.min(cent(d[3]),cobrosDeGasto(d[8],t[6]).get(String(d[0]))||0);
  const restoGasto=cent(gasto[4])-(devueltoCentimos(gasto[6])-cent(t[4]));
  return Math.max(0,Math.min(cent(d[3])-otros,restoGasto));
}

// "9:05 p. m.", la hora de un movimiento, para conservarla al cambiar la fecha.
function horaDe(f){const d=pf(f);return `${d.getHours()%12||12}:${String(d.getMinutes()).padStart(2,'0')} ${d.getHours()>=12?'p. m.':'a. m.'}`;}

// Corregir un cobro: la misma ventana de Cobrar, con lo que se registró. Se
// escribe lo que la persona pagó en total; si pasa lo que debía, lo demás
// queda como ingreso extra, igual que al cobrar.
// `deudaId`: la deuda desde cuyo detalle se abrió, para los cobros que no dicen de quién son.
export function editarCobro(txId,deudaId=null){
  const t=(datos.transacciones||[]).find(x=>String(x[6])===String(txId));
  const d=t?(datos.deudas||[]).find(x=>String(x[0])===String(t[16]||deudaId)):null;
  if(!t||!d||!d[8]){cerrarDetalleGrupo();editarTx(txId);return;}
  const extra=excedenteDeCobro(t),base='Devolución de '+(d[1]||'');
  abonosDeudaId=String(d[0]);editandoCobroId=String(txId);
  document.getElementById('abonoTitle').textContent='Corregir cobro — '+(d[1]||'');
  document.getElementById('abonoPendienteLbl').textContent='Debía '+fmtD(debiaAntesDeCobro(d,t)/100)+'. Escribe lo que te pagó en total; si es más, lo que sobra queda como ingreso extra.';
  document.getElementById('abonoFecha').value=toDateInput(t[0]);
  document.getElementById('abonoMonto').value=((cent(t[4])+(extra?cent(extra[4]):0))/100).toFixed(2);
  document.getElementById('abonoNota').value=String(t[1]).startsWith(base+' · ')?String(t[1]).slice(base.length+3):'';
  document.getElementById('abonoGastoBox').hidden=true;
  document.getElementById('abonoGasto').checked=false;
  document.getElementById('abonoUsdRow').hidden=true;
  document.getElementById('abonoCuentaLbl').textContent='Recibido en';
  llenarCuentaCobro(gastoDeDeuda(d));
  const sel=document.getElementById('abonoCuenta');
  if(![...(sel.options||[])].some(o=>sameAccount(o.value,t[5]))&&sel.options)sel.insertAdjacentHTML?.('afterbegin',`<option value="${escAttr(t[5])}">${escHtml(t[5])}</option>`);
  sel.value=t[5];
  mostrarCamposAbono(true);
  document.getElementById('abonoGuardarBtn').textContent='Guardar';
  document.getElementById('abonoTodoBtn').textContent='Lo que debía';
  document.getElementById('abonoEliminarBtn').hidden=false;
  avisarExcedenteAbono();
  document.getElementById('modalAbono').classList.add('active');
}

async function guardarCobroEditado(d,monto,fecha,nota){
  const t=(datos.transacciones||[]).find(x=>String(x[6])===editandoCobroId);
  const gasto=d?gastoDeDeuda(d):null;
  if(!t||!gasto){toast('No encuentro este cobro. Pulsa Actualizar.','error');return;}
  const cuenta=document.getElementById('abonoCuenta').value;
  if(!cuenta){toast('Elige dónde recibiste el dinero','error');return;}
  const debia=debiaAntesDeCobro(d,t),centimos=Math.round(monto*100),devuelto=Math.min(centimos,debia),exceso=centimos-devuelto;
  if(devuelto<=0){toast((d[1]||'Esta persona')+' ya no debía nada sin este cobro. Si sobra, elimínalo.','error');return;}
  if(exceso>0&&CREDIT_CARDS.some(card=>sameAccount(card.cuenta,cuenta))){toast('Debía '+fmtD(debia/100)+'. Para lo que te pagó de más, elige la cuenta donde recibiste el dinero.','error');return;}
  if(pf(fecha)<new Date(pf(gasto[0]).getFullYear(),pf(gasto[0]).getMonth(),pf(gasto[0]).getDate())){toast('El cobro no puede ser anterior al gasto','error');return;}
  const [yy,mm,dd]=fecha.split('-');
  const momento=toDateInput(t[0])===fecha?t[0]:buildFechaISO(yy,mm,dd,horaDe(t[0]));
  const descripcion='Devolución de '+(d[1]||'')+(nota?' · '+nota:'');
  const antes={fecha:t[0],cuenta:t[5],descripcion:t[1],monto:Number(t[4])};
  const extraAntes=excedenteDeCobro(t),copiaExtra=extraAntes?[...extraAntes]:null;
  const extraNuevo=exceso>0?{fecha:momento,cuenta,descripcion:'Excedente de '+descripcion,monto:exceso/100}:null;
  let extraCreado=null;
  try{
    await sbUpdate('transacciones',t[6],{fecha:momento,cuenta,descripcion,monto:devuelto/100});
    if(extraAntes&&extraNuevo)await sbUpdate('transacciones',extraAntes[6],extraNuevo);
    else if(extraAntes)await sbDelete('transacciones',extraAntes[6]);
    else if(extraNuevo)extraCreado=await sbInsert('transacciones',{...extraNuevo,categoria:'Otros ingresos',tipo:'Ingreso',cuenta_destino:null,transaccion_origen_id:null,deuda_id:null});
    editandoCobroId=null;cerrarModalAbono();
    await cargar({silencioso:true});
    ofrecerDeshacer('Cobro corregido'+(exceso>0?' · '+fmtD(exceso/100)+' de más como ingreso':''),async()=>{
      if(extraCreado)await sbDelete('transacciones',extraCreado.id);
      await sbUpdate('transacciones',t[6],antes);
      if(copiaExtra&&extraNuevo)await sbUpdate('transacciones',copiaExtra[6],{fecha:copiaExtra[0],cuenta:copiaExtra[5],descripcion:copiaExtra[1],monto:Number(copiaExtra[4])});
      else if(copiaExtra)await sbInsert('transacciones',cuerpoTx(copiaExtra));
    });
  }catch(e){toast(e.message||'No se pudo corregir el cobro','error');cargar({silencioso:true});}
}

async function eliminarCobro__base(txId){
  const t=(datos.transacciones||[]).find(x=>String(x[6])===String(txId));
  if(!t)return;
  // Su ingreso extra, si lo tuvo, se va con él y vuelve con él.
  const copia=[...t],extra=excedenteDeCobro(t),copiaExtra=extra?[...extra]:null;
  try{
    if(extra)await sbDelete('transacciones',extra[6]);
    await sbDelete('transacciones',txId);
    await cargar({silencioso:true});
    render();
    ofrecerDeshacer('Cobro eliminado',async()=>{await sbInsert('transacciones',cuerpoTx(copia));if(copiaExtra)await sbInsert('transacciones',cuerpoTx(copiaExtra));});
  }catch(e){toast(e.message||'No se pudo eliminar el cobro','error');}
}
export const eliminarCobro=guardedOnce(eliminarCobro__base);

// "Eliminar" en la hoja de corregir un cobro: se puede deshacer.
export async function eliminarCobroEditando(){
  const id=editandoCobroId;if(!id)return;
  cerrarModalAbono();await eliminarCobro(id);
}

// Abono de una deuda "Me deben" con su ingreso espejo: lo que pedía la deuda
// antes de este abono, en céntimos, y el ingreso extra que se guardó con él
// (misma cuenta y fecha que el espejo, "Excedente de …").
function deudaDeAbono(ab){return (datos.deudas||[]).find(d=>String(d[0])===_abDeudaId(ab))||null;}
function espejoDeAbono(ab){const id=_abTxId(ab);return id?(datos.transacciones||[]).find(t=>String(t[6])===String(id))||null:null;}
function debiaAntesDeAbono(d,ab){return Math.max(0,cent(d[3])-(cent(calcAbonadoFromLog(d[0]))-cent(_abMonto(ab))));}
function excedenteDeAbono(tx){
  const momento=pf(tx[0]).getTime();
  return (datos.transacciones||[]).find(x=>x[3]==='Ingreso'&&x[2]==='Otros ingresos'&&String(x[6])!==String(tx[6])&&sameAccount(x[5],tx[5])
    &&pf(x[0]).getTime()===momento&&String(x[1]).startsWith('Excedente de '))||null;
}
function abonoConExtra(ab){
  const d=deudaDeAbono(ab),tx=espejoDeAbono(ab);
  return d&&tx&&String(d[7]).toLowerCase()==='me-deben'?{d,tx,extra:excedenteDeAbono(tx)}:null;
}

export function avisarExcedenteEditAbono(){
  const aviso=document.getElementById('editAbonoExcedente');
  const ab=(datos.deudasAbonos||[]).find(x=>_abId(x)===String(editandoAbonoId));
  const info=ab?abonoConExtra(ab):null,monto=Number(document.getElementById('editAbonoMonto').value);
  const exceso=info&&Number.isFinite(monto)?Math.round(monto*100)-debiaAntesDeAbono(info.d,ab):0;
  aviso.hidden=!(exceso>0);
  aviso.textContent=exceso>0?fmtD(exceso/100)+' de más se guardará como ingreso extra.':'';
}

export function abrirEditAbono(abonoId){
  const ab=(datos.deudasAbonos||[]).find(x=>_abId(x)===String(abonoId));
  if(!ab)return;
  editandoAbonoId=abonoId;
  // De qué deuda es el pago: "Luis Paredes · Préstamo para la laptop".
  const deuda=deudaDeAbono(ab);
  document.getElementById('editAbonoContexto').textContent=deuda?[deuda[1],deuda[2]].filter(Boolean).join(' · '):'';
  // Se muestra lo que te pagó en total: el abono más su ingreso extra.
  const info=abonoConExtra(ab);
  document.getElementById('editAbonoMonto').value=info?.extra?((cent(_abMonto(ab))+cent(info.extra[4]))/100).toFixed(2):_abMonto(ab);
  document.getElementById('editAbonoFecha').value=toDateInput(_abFecha(ab));
  document.getElementById('editAbonoNota').value=_abNota(ab);
  avisarExcedenteEditAbono();
  document.getElementById('modalEditAbono').classList.add('active');
}

export function cerrarEditAbono(){
  document.getElementById('modalEditAbono').classList.remove('active');
  editandoAbonoId=null;
}

async function guardarEditAbono__base(){
  if(!editandoAbonoId)return;
  const monto=Number(document.getElementById('editAbonoMonto').value);
  if(!Number.isFinite(monto)||monto<=0){toast('Monto inválido','error');return;}
  const fecha=document.getElementById('editAbonoFecha').value;
  if(!fecha){toast('Completa la fecha del abono','error');return;}
  const nota=document.getElementById('editAbonoNota').value.trim();
  try{
    const id=editandoAbonoId;
    const ab=datos.deudasAbonos.find(x=>_abId(x)===String(id));
    const txId=ab?_abTxId(ab):null;
    const antes=ab?{monto:_abMonto(ab),fecha:_abFecha(ab),nota:_abNota(ab)}:null;
    // "Me deben": si pasa lo que debía, el abono es lo que debía y lo demás
    // queda como ingreso extra en la cuenta de su ingreso espejo.
    const info=ab?abonoConExtra(ab):null;
    let abonado=monto,exceso=0;
    if(info){
      const debia=debiaAntesDeAbono(info.d,ab);
      if(Math.round(monto*100)>debia){
        if(debia<=0){toast('Esta deuda ya estaba pagada sin este abono.','error');return;}
        abonado=debia/100;exceso=Math.round(monto*100)-debia;
      }
    }
    const copiaExtra=info?.extra?[...info.extra]:null;
    // El movimiento vinculado conserva su hora si el día no cambió; si cambió,
    // se arma con la hora de Lima (ver momentoDeAbono).
    const espejo=ab&&txId?espejoDeAbono(ab):null;
    // Compartido con otros abonos: el gasto pasa a valer la nueva suma y
    // conserva su fecha, que es la de todos.
    const otros=ab?otrosAbonosDelMovimiento(ab):[],compartido=!!espejo&&otros.length>0;
    const txMonto=compartido?(sumaAbonos(otros)+Math.round(abonado*100))/100:undefined;
    const txFecha=espejo?(compartido||toDateInput(espejo[0])===fecha?espejo[0]:momentoDeAbono(fecha,horaDe(espejo[0]))):undefined;
    await ejecutarAbono({tipo:'editar',id,txId,txFecha,txMonto,patch:{monto:abonado,fecha,nota}});
    let extraCreado=null;
    if(info){
      const extraNuevo=exceso>0?{fecha:txFecha||fecha,cuenta:info.tx[5],descripcion:'Excedente de '+(info.d[1]||'pago')+(nota?' · '+nota:''),monto:exceso/100}:null;
      try{
        if(copiaExtra&&extraNuevo)await sbUpdate('transacciones',copiaExtra[6],extraNuevo);
        else if(copiaExtra)await sbDelete('transacciones',copiaExtra[6]);
        else if(extraNuevo)extraCreado=await sbInsert('transacciones',{...extraNuevo,categoria:'Otros ingresos',tipo:'Ingreso'});
      }catch(e){toast('Se guardó el abono, pero no el ingreso extra. Revísalo en Movimientos.','error');}
    }
    await cargar({silencioso:true});
    cerrarEditAbono();
    render();
    if(antes)ofrecerDeshacer('Abono actualizado'+(exceso>0?' · '+fmtD(exceso/100)+' de más como ingreso':'')+(compartido&&txMonto!==Number(espejo[4])?' · el gasto queda en '+fmtD(txMonto):''),async()=>{
      if(extraCreado)await sbDelete('transacciones',extraCreado.id);
      await ejecutarAbono({tipo:'editar',id,txId,txFecha:espejo?espejo[0]:undefined,txMonto:compartido?Number(espejo[4]):undefined,patch:antes});
      if(copiaExtra&&exceso>0)await sbUpdate('transacciones',copiaExtra[6],{fecha:copiaExtra[0],cuenta:copiaExtra[5],descripcion:copiaExtra[1],monto:Number(copiaExtra[4])});
      else if(copiaExtra)await sbInsert('transacciones',cuerpoTx(copiaExtra));
    });
    else toast('Abono actualizado','success');
  }catch(e){avisarErrorAbono(e);}
}
// Se envuelve en el punto de definicion, no al exponerla, para que las
// llamadas internas queden igual de protegidas que en el monolito.
export const guardarEditAbono=guardedOnce(guardarEditAbono__base);

async function eliminarAbono__base(abonoId){
  try{
    const ab=datos.deudasAbonos.find(x=>_abId(x)===String(abonoId));
    const txId=ab?_abTxId(ab):null;
    // El abono y su ingreso espejo se reponen con sus mismos ids.
    const tx=txId?datos.transacciones.find(t=>String(t[6])===String(txId)):null;
    const copia=ab?{tipo:'crear',id:String(abonoId),tx:tx?cuerpoTx(tx):null,abono:{id:String(abonoId),deuda_id:_abDeudaId(ab),monto:_abMonto(ab),fecha:_abFecha(ab),nota:_abNota(ab),tx_id:tx?txId:null}}:null;
    // Su ingreso extra, si lo tuvo, se va con él y vuelve con él.
    const extra=ab?abonoConExtra(ab)?.extra:null,copiaExtra=extra?[...extra]:null;
    // Si otro abono usa el mismo gasto, el gasto queda con lo que suman los demás.
    const otros=ab&&txId?otrosAbonosDelMovimiento(ab):[],txMonto=otros.length?sumaAbonos(otros)/100:null;
    await ejecutarAbono({tipo:'eliminar',id:abonoId,txId,...(txMonto!=null?{txMonto}:{})});
    if(extra)await sbDelete('transacciones',extra[6]).catch(()=>toast('Se eliminó el abono, pero no su ingreso extra. Bórralo en Movimientos.','error'));
    await cargar({silencioso:true});
    render();
    // Al deshacer, el gasto compartido vuelve a su monto antes de reponer el abono.
    if(copia)ofrecerDeshacer('Abono eliminado'+(txMonto!=null?' · el gasto queda en '+fmtD(txMonto):''),async()=>{
      if(txMonto!=null&&tx)await sbUpdate('transacciones',txId,{monto:Number(tx[4])});
      await ejecutarAbono(copia);if(copiaExtra)await sbInsert('transacciones',cuerpoTx(copiaExtra));
    });
    else toast('Abono eliminado','success');
  }catch(e){avisarErrorAbono(e);}
}
// Se envuelve en el punto de definicion, no al exponerla, para que las
// llamadas internas queden igual de protegidas que en el monolito.
export const eliminarAbono=guardedOnce(eliminarAbono__base);

// "Eliminar" en la hoja de editar un abono: se puede deshacer.
export async function eliminarAbonoEditando(){
  const id=editandoAbonoId;if(!id)return;
  cerrarEditAbono();await eliminarAbono(id);
}

// ── Edición inline de fechas ─────────────────────────────────────────────────
async function editarFechaDeuda__base(id,campo,valor){
  const d=(datos.deudas||[]).find(x=>String(x[0])===String(id));
  if(!d)return;
  // Borrar "Vence" la deja sin fecha límite; "Desde" es obligatoria y el
  // campo vuelve a mostrar la que tenía.
  if(campo==='inicio'&&!valor){toast('La deuda necesita una fecha de inicio','error');render();return;}
  const patch=campo==='inicio'?{fecha_inicio:valor}:{fecha_venc:valor||null};
  const antes=campo==='inicio'?{fecha_inicio:d[5]}:{fecha_venc:d[6]||null};
  try{
    await sbUpdate('deudas',id,patch);
    if(campo==='inicio') d[5]=valor; else d[6]=valor||null;
    // El estado ("Vence en 3 días") y el orden de la lista dependen de la fecha.
    render();
    ofrecerDeshacer(campo==='inicio'?'Fecha guardada':valor?'Fecha límite guardada':'Fecha límite quitada',()=>sbUpdate('deudas',id,antes));
  }catch(e){toast('Error al guardar fecha','error');render();}
}
// Se envuelve en el punto de definicion, no al exponerla, para que las
// llamadas internas queden igual de protegidas que en el monolito.
export const editarFechaDeuda=guardedOnce(editarFechaDeuda__base);

// ── Reembolso agrupado ───────────────────────────────────────────────────────
// Varios gastos que una persona te devuelve juntos. Cada gasto tiene su deuda
// "me-deben"; comparten `grupo`. Un pago se reparte entre los gastos, del más
// antiguo al más nuevo, como un Reembolso de cada uno; lo que pase del total es
// un excedente, un ingreso tuyo (como los intereses).

// La fecha límite es del reembolso entero: se guarda en todos sus gastos.
async function editarFechaGrupo__base(grupo,valor){
  const miembros=deudasDeGrupo(grupo);
  if(!miembros.length)return;
  const antes=miembros.map(d=>[d[0],d[6]||null]);
  try{
    for(const d of miembros){await sbUpdate('deudas',d[0],{fecha_venc:valor||null});d[6]=valor||null;}
    render();
    ofrecerDeshacer(valor?'Fecha límite guardada':'Fecha límite quitada',async()=>{for(const [id,f] of antes)await sbUpdate('deudas',id,{fecha_venc:f});});
  }catch(e){toast('Error al guardar fecha','error');await cargar({silencioso:true});}
}
export const editarFechaGrupo=guardedOnce(editarFechaGrupo__base);

// Lo que falta del reembolso, gasto por gasto, en el orden en que se cubre.
function pendientesGrupo(grupo){
  return deudasDeGrupo(grupo).map(d=>({d,gasto:gastoDeDeuda(d),centimos:pendienteCobroCentimos(d)})).filter(p=>p.gasto);
}
const faltaGrupoDe=grupo=>pendientesGrupo(grupo).reduce((s,p)=>s+p.centimos,0);

// Grupo que se está cobrando con la ventana de Cobrar (null: deuda suelta).
let cobroGrupo=null;
export function abrirCobroGrupo(grupo){
  const pend=pendientesGrupo(grupo);
  if(!pend.length)return;
  const d=pend[0].d,falta=pend.reduce((s,p)=>s+p.centimos,0),total=deudasDeGrupo(grupo).reduce((s,x)=>s+cent(x[3]),0);
  abonosDeudaId=d[0];editandoCobroId=null;cobroGrupo=String(grupo);abonoEntrega=false;
  document.getElementById('abonoTitle').textContent='Reembolso de '+(d[1]||'');
  document.getElementById('abonoPendienteLbl').textContent='Te debe '+fmtD(falta/100)+' de '+fmtD(total/100)+'. Se reparte entre los gastos, del más antiguo al más nuevo; si te paga de más, lo que sobra queda como excedente (ingreso tuyo).';
  document.getElementById('abonoFecha').value=toDateInput(new Date());
  document.getElementById('abonoMonto').value='';
  document.getElementById('abonoMonto').placeholder='Monto que te pagó';
  document.getElementById('abonoExcedente').hidden=true;
  document.getElementById('abonoNota').value='';
  document.getElementById('abonoUsd').value='';
  document.getElementById('abonoGastoBox').hidden=true;
  document.getElementById('abonoGasto').checked=false;
  document.getElementById('abonoCuentaLbl').textContent='Recibido en';
  llenarCuentaCobro(null);
  mostrarCamposAbono(true);
  document.getElementById('abonoGuardarBtn').textContent='Cobrar';
  document.getElementById('abonoTodoBtn').textContent='Todo';
  document.getElementById('abonoEliminarBtn').hidden=true;
  document.getElementById('modalAbono').classList.add('active');
}

// Un pago del reembolso: un Reembolso por cada gasto que alcanza a cubrir (con
// la categoría del gasto y su deuda), más el excedente si sobra.
async function cobrarGrupo(monto,fecha,nota){
  const grupo=cobroGrupo,pend=pendientesGrupo(grupo);
  if(!pend.length){toast('Este reembolso ya está cubierto. Archívalo como saldado.','error');return;}
  const persona=pend[0].d[1]||'',titulo=pend[0].d[2]||'';
  const cuenta=document.getElementById('abonoCuenta').value;
  if(!cuenta){toast('Elige dónde recibiste el dinero','error');return;}
  const {partes,exceso}=repartirPago(pend,Math.round(monto*100));
  for(const p of partes){
    const dia=pf(p.gasto[0]);
    if(pf(fecha)<new Date(dia.getFullYear(),dia.getMonth(),dia.getDate())){toast('El pago no puede ser anterior al gasto «'+(p.gasto[1]||'')+'»','error');return;}
  }
  const comun={fecha:momentoDeAbono(fecha),cuenta,cuenta_destino:null,moneda_original:null,monto_original:null,tc:null,tc_fuente:null,moneda_destino:null,monto_destino:null};
  const descripcion='Devolución de '+persona+(titulo?' · '+titulo:'')+(nota?' · '+nota:'');
  const filas=partes.map(p=>({...comun,descripcion,categoria:p.gasto[2],tipo:'Reembolso',monto:p.centimos/100,transaccion_origen_id:p.gasto[6],deuda_id:p.d[0]}));
  // Descripción propia: así no se confunde con el excedente de un cobro suelto.
  if(exceso>0)filas.push({...comun,descripcion:'Excedente del reembolso de '+persona+(titulo?' · '+titulo:''),categoria:'Otros ingresos',tipo:'Ingreso',monto:exceso/100,transaccion_origen_id:null,deuda_id:null});
  try{
    const guardadas=await guardarReembolsoConExcedente(filas);
    cerrarModalAbono();await cargar({silencioso:true});
    const resta=faltaGrupoDe(grupo)/100,sobra=exceso>0?' · '+fmtD(exceso/100)+' de excedente':'';
    ofrecerDeshacer((resta>0?'Reembolso registrado · falta '+fmtD(resta):'Reembolso completo · '+persona+' ya no te debe')+sobra,async()=>{for(const row of guardadas)await sbDelete('transacciones',row.id);});
  }catch(e){toast(e.message||'No se pudo registrar el reembolso','error');}
}

// Lo que de un gasto todavía no está devuelto ni por cobrar, en céntimos.
function libreDeGasto(g){
  const deudas=cent(deudasDeGasto(g[6]).reduce((s,d)=>s+(Number(d[3])||0),0));
  return Math.max(0,cent(g[4])-Math.max(devueltoCentimos(g[6]),deudas));
}

// Crear un reembolso agrupado: una deuda por gasto elegido, por lo que aún
// falta cubrir de cada uno, todas con el mismo grupo.
async function guardarReembolsoAgrupado(body){
  const grupo=crypto.randomUUID();
  const filas=(datos.transacciones||[]).filter(t=>t[3]==='Gasto'&&gastosElegidos.has(String(t[6])))
    .map(g=>({...body,monto:libreDeGasto(g)/100,transaccion_id:g[6],grupo})).filter(f=>f.monto>0);
  if(!filas.length){toast('Elige al menos un gasto','error');return;}
  if(body.tipo!=='me-deben'){toast('Un reembolso agrupado es de alguien que te debe','error');return;}
  try{
    const rows=await sbInsert('deudas',filas);
    for(const row of rows){datos.deudas.push(filaDeuda(row));datos.gruposDeuda?.set(String(row.id),String(row.grupo||grupo));}
    cerrarModalDeuda();render();
    ofrecerDeshacer('Reembolso de '+filas.length+' gasto'+(filas.length===1?'':'s')+' registrado',async()=>{for(const row of rows)await sbDelete('deudas',row.id);});
  }catch(e){toast(e.message||'Error al guardar','error');}
}

// Gastos que se pueden agregar al reembolso: en soles, con algo libre, de los
// últimos 18 meses, filtrados por lo que se escribe en el buscador. Los
// elegidos van primero y no se esconden al buscar.
let gastosElegidos=new Set();
export function llenarGastosDeuda(){
  const lista=document.getElementById('dGastosLista');if(!lista)return;
  const q=norm(document.getElementById('dGastosBuscar').value||'');
  const desde=Date.now()-548*86400000;
  const gastos=(datos.transacciones||[]).filter(t=>t[3]==='Gasto'&&t[9]!=='USD'&&pf(t[0]).getTime()>=desde&&libreDeGasto(t)>0)
    .filter(t=>!q||gastosElegidos.has(String(t[6]))||norm([t[1],t[2],t[5],String(t[4])].join(' ')).includes(q))
    .sort((a,b)=>(gastosElegidos.has(String(b[6]))-gastosElegidos.has(String(a[6])))||pf(b[0])-pf(a[0])).slice(0,60);
  lista.innerHTML=gastos.length?gastos.map(t=>{const id=String(t[6]);return `<label class="dgasto">
      <input type="checkbox" value="${escAttr(id)}" ${gastosElegidos.has(id)?'checked':''} onchange="elegirGastoDeuda(this.value,this.checked)">
      <span class="dgasto-main"><span class="dgasto-desc">${escHtml(t[1]||'Gasto')}</span><span class="dgasto-meta">${escHtml([fechaCorta(t[0]),t[2],t[5]].filter(Boolean).join(' · '))}</span></span>
      <span class="dgasto-amt">${fmtD(libreDeGasto(t)/100)}</span>
    </label>`;}).join(''):'<p class="dpagos-vacio">No hay gastos que coincidan.</p>';
  resumirGastosDeuda();
}
export function elegirGastoDeuda(id,si){if(si)gastosElegidos.add(String(id));else gastosElegidos.delete(String(id));resumirGastosDeuda();}
function resumirGastosDeuda(){
  const sel=(datos.transacciones||[]).filter(t=>t[3]==='Gasto'&&gastosElegidos.has(String(t[6])));
  const total=sel.reduce((s,t)=>s+libreDeGasto(t),0);
  document.getElementById('dMonto').value=sel.length?(total/100).toFixed(2):'';
  document.getElementById('dGastosResumen').textContent=sel.length?sel.length+' gasto'+(sel.length===1?'':'s')+' · '+fmtD(total/100)+'. Si te paga más, lo que sobra queda como excedente (ingreso tuyo).':'Elige los gastos que te va a devolver.';
}
export function toggleGastosDeuda(){
  const on=document.getElementById('dGastos').checked;
  document.getElementById('dGastosDetalle').hidden=!on;
  document.getElementById('dMonto').readOnly=on;
  // El reembolso agrupado se paga en partes libres: sin plan de cuotas.
  document.getElementById('dCuotasBox').hidden=on||!!editandoDeuda;
  if(on){document.getElementById('dCuotas').checked=false;toggleCuotasDeuda();llenarGastosDeuda();}
  else{gastosElegidos=new Set();document.getElementById('dMonto').value='';}
}
// Solo al crear una deuda "Me deben".
function prepararGastosDeuda(){
  const box=document.getElementById('dGastosBox');if(!box)return;
  box.hidden=!!editandoDeuda||deudaTipoModal!=='me-deben';
  gastosElegidos=new Set();
  document.getElementById('dGastos').checked=false;
  document.getElementById('dGastosBuscar').value='';
  document.getElementById('dGastosDetalle').hidden=true;
  document.getElementById('dMonto').readOnly=false;
}
