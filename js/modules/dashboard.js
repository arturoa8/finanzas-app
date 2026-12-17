// Inicio: resumen estable y detalle desplegable del historial.
// Extraido de v2/propuesta.html sin cambiar su comportamiento.

import {animarEntrada} from '../ui/entrada.js';
import {aportesNetosInversion, costoDolaresUsados, dolaresApartados, esCuentaInversion, esCuentaUSDNoInversion, fueraDePerimetro, pagosDesdeDolares} from './accounts.js';
import {renderAnalisis} from './analytics.js';
import {renderCardsPage} from './cards/cards-ui.js';
import {favorTarjetaEnSoles, getCardOutstandingTotal, modeloCreditoTarjetaUSD} from './cards/cards.js';
import {CREDIT_CARDS} from './cards/config.js';
import {pagoEnSoles, pagoEsUSD} from './cards/payments.js';
import {notaCreditoUSD} from './cards/usd-credit.js';
import {aplicarVistaUSD, monedaCuenta, verUSD} from './currencies.js';
import {renderDeb} from './debts.js';
import {renderHomeSummary} from './home-summary.js';
import {renderLecturaMonedas} from './lectura-monedas.js';
import {renderPresupuestos} from './presupuestos.js';
import {obtenerValorActualPortafolio, pfCierreAnterior} from './portfolio/hero.js';
import {pfHistoricoCache} from './portfolio/portfolio.js';
import {gastoNeto, gastoNetoHasta, getTxRow, llenarSel, reembolsosDe} from './transactions.js';
import {repintarFichaTx} from './ficha-tx.js';
import {deudasDeGasto, deudasSueltasPorPagar, entregaDeIngresoCentimos, entregasDeIngreso, esPagoDeEntrega, ingresoDePagoEntrega, ingresoNeto, porCobrarDeGasto, textoDeudas} from './por-cobrar.js';
import {cargarTcMercado, leerTipoCambio, tcMercado, tcUsdPen} from '../services/exchange-rate.js';
import {sbFetch} from '../services/supabase.js';
import {datos} from '../state.js';
import {abrirMesPicker, getMesActivo, mostrarMovimientosInicio, vista} from '../ui/navigation.js';
import {dayLabel, fmtDateShort, parseDateOnly, pf} from '../utils/dates.js';
import {smoothSetText} from '../utils/dom.js';
import {ICONO_CAMBIO, cleanName, esc, escHtml, fmt, fmtC, fmtMoneda, fmtN, getEmoji, iconoCategoria, meses, norm} from '../utils/formatters.js';

let filtroCategoria=null;

let filtroTipo='todos';

 // 'todos' | 'gastos' | 'ingresos'
let busqueda='';
let filtroCuentaMovimientos=null;

// El detalle comparte el período de Inicio. Sus filtros (tipo, búsqueda, cuenta,
// dólares) se aplican solo a categorías e historial y conservan el balance y los
// KPI del resumen. La categoría elegida sí los cambia: ver movimientosDelResumen().
let movimientosUSD=false;
// true si lo encendió la vista US$ (al tocar Gastos o Ingresos): se apaga solo
// al volver a soles.
let usdPorVista=false;

export function toggleMovimientosUSD(){movimientosUSD=!movimientosUSD;usdPorVista=false;render();}

export function filtrarCuentaMovimientos(cuenta){
  filtroCuentaMovimientos=cuenta===undefined?document.getElementById('txCuenta')?.value||null:cuenta||null;
  render();
}

function movimientosDelPeriodo(){
  let tx=filtrarInicio();
  // Solo mientras se ve en dólares (US$ encendido): al volver a soles, la
  // lista vuelve a ser la de siempre. No lleva etiqueta propia.
  if(usdPorVista&&!verUSD){movimientosUSD=false;usdPorVista=false;}
  if(movimientosUSD)tx=tx.filter(t=>
    (t[9]==='USD'&&Number(t[10])>0)||(t[3]==='Transferencia'&&t[13]==='USD'&&Number(t[14])>0));
  if(filtroCuentaMovimientos)tx=tx.filter(t=>norm(t[5])===norm(filtroCuentaMovimientos)
    ||(t[3]==='Transferencia'&&norm(t[7])===norm(filtroCuentaMovimientos)));
  return tx;
}

// 'periodo' | 'acumulado' | 'neto' | 'patrimonio'. acumuladoMode y netaMode
// se derivan de aquí para no cambiar renderBal ni el resto de consumidores.
let modoBalance='periodo';

// Patrimonio: se carga solo al elegir el modo, sin depender de Análisis.
// estado: idle | loading | ok | sin_datos | sin_tc | error
export let patrimonio={estado:'idle',soles:null,valorBase:null,moneda:null,fechaCorta:'',detalle:'',mensaje:'',enVivo:false};
// Último cierre leído directo de la base, solo mientras el portafolio no
// terminó de precargarse.
let cierreDirecto=null;

// Precios nuevos de Yahoo o una base nueva del portafolio cambian el valor.
globalThis.addEventListener?.('finanzas:portafolio',()=>{
  if(document.querySelector('.page.active')?.id==='p-dash'&&document.getElementById('homeSummary')?.classList.contains('expanded'))render();
  else if(modoBalance==='patrimonio'&&patrimonio.estado!=='idle'&&patrimonio.estado!=='loading')renderBal();
});

let acumuladoMode=false;

let netaMode=false;

export function filtrarInicio(){
  let tx=datos.transacciones;
  if(vista==='mes'){
    const ma=getMesActivo();
    const m=ma.getMonth(),y=ma.getFullYear();
    tx=tx.filter(t=>{const f=pf(t[0]);return f.getMonth()===m&&f.getFullYear()===y;});
  }
  return tx;
}

// Movimientos del período que alimentan los KPI y el balance de Período. Al
// elegir una categoría muestran solo lo de esa categoría.
function movimientosDelResumen(){
  const tx=filtrarInicio();
  return filtroCategoria?tx.filter(t=>norm(t[2])===norm(filtroCategoria)):tx;
}

export function filtrar(){
  let tx=movimientosDelPeriodo();
  if(filtroCategoria){tx=tx.filter(t=>norm(t[2])===norm(filtroCategoria));}
  if(filtroTipo==='gastos')tx=tx.filter(t=>gastoNeto(t)!==0);
  else if(filtroTipo==='ingresos')tx=tx.filter(t=>t[3]==='Ingreso');
  else if(filtroTipo==='transferencias')tx=tx.filter(t=>t[3]==='Transferencia');
  if(busqueda)tx=tx.filter(t=>norm([t[1],t[2],t[3],t[5],t[7],t[4]].join(' ')).includes(norm(busqueda)));
  return tx;
}

// Cuerpo original de render(). El envoltorio de mas abajo lo llama y le
// anade el resumen y las etiquetas del hero; en el monolito eso se hacia
// reasignando window.render al final del script.
export function renderBase(){
  actualizarChips();
  renderBal();
  renderHomeSummary();
  renderCat();
  renderTx();
  // Las otras páginas se pintan al abrirlas. Sus cálculos recorren el
  // historial completo y no deben retrasar el primer resumen de Inicio.
  const pagina=document.querySelector('.page.active')?.id;
  if(pagina==='p-card')renderCardsPage();
  if(pagina==='p-deb')renderDeb();
  llenarSel();
  renderFilterPill();
  if(pagina==='p-bud')renderAnalisis();
  if(pagina==='p-pres')renderPresupuestos();
}

function renderFilterPill(){
  const c=document.getElementById('filterPill');
  if(!c)return;
  const etiquetas=[];
  // La categoría elegida ya se ve resaltada en su tarjeta: no lleva chip.
  // Gastos e Ingresos se marcan en su propio ticket, no aquí.
  if(filtroTipo==='transferencias')etiquetas.push('Transferencias');
  if(filtroCuentaMovimientos)etiquetas.push(filtroCuentaMovimientos);
  c.innerHTML=etiquetas.length?`<button type="button" class="chip active-cat" style="margin-bottom:14px" onclick="quitarFiltro()" aria-label="Quitar filtros: ${esc(etiquetas.join(', '))}">${escHtml(etiquetas.join(' · '))} <span aria-hidden="true" style="font-weight:700;margin-left:4px">✕</span></button>`:'';
}

export function quitarFiltro(){filtroCategoria=null;filtroTipo='todos';filtroCuentaMovimientos=null;movimientosUSD=false;usdPorVista=false;render();animarEntrada(document.getElementById('txs'));}

function actualizarChips(){
  if(vista==='mes'){
    const ma=getMesActivo();
    const ahora=new Date();
    let lbl;
    if(ma.getFullYear()===ahora.getFullYear()&&ma.getMonth()===ahora.getMonth())lbl='Este mes';
    else lbl=meses[ma.getMonth()]+' '+ma.getFullYear();
    document.getElementById('chipPeriodoLbl').textContent=lbl;
  }else{
    document.getElementById('chipPeriodoLbl').textContent='Todo el tiempo';
  }
  // Selector segmentado: un solo modo activo a la vez
  [['periodo','segPeriodo'],['acumulado','segAcumulado'],['neto','segNeto'],['patrimonio','segPatrimonio']].forEach(([modo,id])=>{
    const b=document.getElementById(id); if(!b)return;
    b.classList.toggle('active',modoBalance===modo);
    b.setAttribute('aria-selected',String(modoBalance===modo));
  });
  // No conservar nombres que desaparecieron tras renombrar una cuenta.
  // Las cuentas archivadas siguen presentes en sus movimientos históricos.
  if(filtroCuentaMovimientos&&!datos.transacciones.some(t=>norm(t[5])===norm(filtroCuentaMovimientos)
    ||(t[3]==='Transferencia'&&norm(t[7])===norm(filtroCuentaMovimientos))))filtroCuentaMovimientos=null;
  // El ticket del filtro activo queda sombreado; tocarlo otra vez lo quita.
  const out=document.getElementById('kpiOut'),inn=document.getElementById('kpiIn');
  out?.classList.toggle('active-pill',filtroTipo==='gastos');
  inn?.classList.toggle('active-pill',filtroTipo==='ingresos');
  out?.setAttribute('aria-pressed',String(filtroTipo==='gastos'));
  inn?.setAttribute('aria-pressed',String(filtroTipo==='ingresos'));
}

// === KPI PILLS COMO FILTROS ===
export function togglePillTipo(t,desdeResumen=false){
  if(desdeResumen&&filtroTipo!==t){
    movimientosUSD=verUSD&&modoBalance!=='neto';usdPorVista=movimientosUSD;filtroCategoria=null;busqueda='';filtroCuentaMovimientos=null;
    const buscador=document.getElementById('searchInp');if(buscador)buscador.value='';
    filtroTipo=t;
  }else filtroTipo=filtroTipo===t?'todos':t;
  mostrarMovimientosInicio();
  render();
  animarEntrada(document.getElementById('cats'));
  animarEntrada(document.getElementById('txs'));
}

// === MODO DEL SALDO: período / acumulado / neto / patrimonio ===
export function setModoBalance(modo){
  // Tocar "Este mes" estando ya en ese modo abre el selector de período.
  if(modo==='periodo'&&modoBalance==='periodo'){abrirMesPicker();return;}
  modoBalance=modo;
  acumuladoMode=modo==='acumulado';
  netaMode=modo==='neto'||modo==='patrimonio';
  if(modo==='patrimonio')cargarPatrimonio();
  render();
}

function toggleAcumulado(){setModoBalance(modoBalance==='acumulado'?'periodo':'acumulado');}

function toggleNeta(){setModoBalance(modoBalance==='neto'?'periodo':'neto');}

// Un período con solo transferencias no es ingreso ni gasto: muestra lo que
// se movió sin sumarlo a nada. Los filtros del historial no intervienen.
function seleccionSoloTransferencias(){
  if(modoBalance!=='periodo')return false;
  const rows=movimientosDelResumen();
  return rows.length>0&&rows.every(t=>t[3]==='Transferencia');
}

// Neto en soles con todos sus decimales (sin redondear), tal como lo calcula
// renderBal en modo Neto. Lo usa la lectura por monedas para comparar con tu
// Neto sin sumar redondeos intermedios.
export function netoSolesCrudo(){
  const txs=datos.transacciones||[];
  let i=0,g=0;
  txs.forEach(t=>{
    if(fueraDePerimetro(t[5]||''))return;
    if(t[3]==='Ingreso')i+=ingresoNeto(t);
    g+=gastoNeto(t);
  });
  const ids=new Set(txs.map(t=>String(t[6])));
  for(const card of CREDIT_CARDS){
    for(const ajuste of modeloCreditoTarjetaUSD(card).cambios){
      if(ids.has(ajuste.id)){if(ajuste.monto>0)i+=ajuste.monto;else g-=ajuste.monto;}
    }
  }
  const apartados=dolaresApartados(txs,datos.pagosTarjetas);
  // Lo que debes sin un ingreso que lo cubra cuenta como gasto tuyo (por-cobrar.js).
  const sueltas=deudasSueltasPorPagar().soles;
  return{balance:i-g-aportesNetosInversion(txs)+costoDolaresUsados(datos.pagosTarjetas)+apartados.soles-sueltas,apartados};
}

export function renderBal(){
  const hoy = new Date(); hoy.setHours(23,59,59,999);
  let txBalance;
  if(netaMode){
    txBalance = datos.transacciones; // pasado + futuro sin filtro
  } else if(acumuladoMode){
    txBalance = datos.transacciones.filter(t=>{ try{return pf(t[0])<=hoy;}catch(e){return true;} });
  } else {
    txBalance = movimientosDelResumen();
  }
  const txPeriodo = movimientosDelResumen();
  const pagosDesdeUSD=acumuladoMode?pagosDesdeDolares(datos.pagosTarjetas,hoy):[];
  const ajustesDePagosUSD=new Set(pagosDesdeUSD.map(p=>String(p[11]||'')).filter(Boolean));

  let iBal = 0, gBal = 0;
  txBalance.forEach(t=>{
    // La diferencia de cambio de un pago desde dólares propios tampoco
    // salió de una cuenta en soles; sí permanece en Neto.
    if(acumuladoMode&&ajustesDePagosUSD.has(String(t[6])))return;
    // Un Ingreso o Gasto ya registrado directo en IBKR o en una cuenta USD
    // que no es de inversión vive fuera del perímetro en soles: contarlo acá
    // duplicaría el ajuste que aportesNetosInversion hace para transferencias.
    if(fueraDePerimetro(t[5]||''))return;
    const m = parseFloat(t[4]) || 0;
    // Efectivo hasta hoy es dinero real: el ingreso entra entero. Lo demás
    // descuenta la parte que debes entregar.
    if(t[3] === 'Ingreso') iBal += acumuladoMode?m:ingresoNeto(t);
    gBal += acumuladoMode?gastoNetoHasta(t,hoy):gastoNeto(t);
  });

  let iPeriodo = 0, gPeriodo = 0;
  txPeriodo.forEach(t=>{
    if(fueraDePerimetro(t[5]||''))return;
    const m = parseFloat(t[4]) || 0;
    if(t[3] === 'Ingreso') iPeriodo += ingresoNeto(t);
    gPeriodo += gastoNeto(t);
  });

  // Al usar crédito USD comprado antes, reconocer su costo histórico. La
  // diferencia frente al gasto estimado pertenece a la fecha de consumo.
  const idsBalance=new Set(txBalance.map(t=>String(t[6]))),idsPeriodo=new Set(txPeriodo.map(t=>String(t[6])));
  const modelosUSD=new Map(CREDIT_CARDS.map(card=>[norm(card.cuenta),modeloCreditoTarjetaUSD(card)]));
  for(const card of CREDIT_CARDS){
    for(const ajuste of modelosUSD.get(norm(card.cuenta)).cambios){
      if(idsBalance.has(ajuste.id)){if(ajuste.monto>0)iBal+=ajuste.monto;else gBal-=ajuste.monto;}
      if(idsPeriodo.has(ajuste.id)){if(ajuste.monto>0)iPeriodo+=ajuste.monto;else gPeriodo-=ajuste.monto;}
    }
  }

  let balance = iBal - gBal;

  // Las transferencias a IBKR o a cuentas USD sacan soles del perímetro.
  if(acumuladoMode||netaMode)balance-=aportesNetosInversion(txBalance);
  // Neto cuenta todos los registros: el consumo con tarjeta ya restó lo que se
  // pagó con dólares propios, así que no se resta además su compra.
  if(netaMode)balance+=costoDolaresUsados(datos.pagosTarjetas);
  // Y la deuda que cubren los dólares que apartaste: queda al costo de esos
  // dólares (su compra ya restó), así que su consumo estimado deja de restar.
  const apartados=netaMode?dolaresApartados(datos.transacciones,datos.pagosTarjetas):{usd:0,costo:0,soles:0};
  if(netaMode)balance+=apartados.soles;
  // Deudas "Les debo" que no salen de un ingreso: mientras no se paguen, cuentan
  // como gasto tuyo. Cuando las vinculas a un ingreso, dejan de restar aquí.
  const sueltas=netaMode?deudasSueltasPorPagar().soles:0;
  balance-=sueltas;

  if(acumuladoMode){
    // Cancela el gasto devengado en tarjeta hasta que se pague en soles.
    balance+=CREDIT_CARDS.reduce((sum,card)=>sum+getCardOutstandingTotal(card,hoy),0);
    // Si se pagó desde dólares ya comprados, no hubo otra salida de soles.
    // El pago redujo la deuda anterior; se repone solo su equivalente
    // reconocido. Su ajuste de cambio se excluyó arriba por la misma razón.
    balance+=pagosDesdeUSD.reduce((sum,p)=>{
      const meta=notaCreditoUSD(p);
      const costoCredito=meta?.tipo==='pago'?Number(meta.costoCredito)||0
        :modelosUSD.get(norm(p[1]))?.porPago.get(String(p[0]))?.costoCreditoPEN||0;
      return sum+pagoEnSoles(p)+costoCredito;
    },0);
    // El crédito a favor pertenece a la tarjeta; aún no es efectivo en banco.
    balance-=CREDIT_CARDS.reduce((sum,card)=>sum+favorTarjetaEnSoles(card,hoy),0);
  }

  // Patrimonio = Neto + valor del portafolio en soles. El valor_total de
  // IBKR ya incluye su efectivo, así que no se suma nada aparte.
  let textoAlterno=null;
  const nota=document.getElementById('balNota');
  if(modoBalance==='patrimonio'){
    if(patrimonio.estado!=='idle'&&patrimonio.estado!=='loading'&&patrimonio.estado!=='error')patrimonio=calcularPatrimonio();
    if(patrimonio.estado==='ok')balance+=patrimonio.soles;
    else textoAlterno='—';
  }
  if(nota){
    // Inicio solo muestra el estado cuando aún no hay un importe fiable.
    // Su espacio queda reservado en el hero para no mover la pantalla.
    // La composición del saldo y sus fuentes se explican en Estadísticas.
    const estados={idle:'Cargando patrimonio…',loading:'Cargando patrimonio…',sin_datos:'Sin datos de portafolio',sin_tc:'Falta tipo de cambio',error:'No se pudo cargar'};
    nota.setAttribute('role','status');
    nota.setAttribute('aria-live','polite');
    // El saldo va limpio: sin notas debajo. Lo que lo compone (dólares
    // apartados, deudas por pagar sin ingreso) se ve en Deudas y Tarjetas.
    nota.hidden=!textoAlterno;
    nota.textContent=textoAlterno?(estados[patrimonio.estado]||'Patrimonio no disponible'):'';
  }

  // La vista US$ del Neto suma sus dólares al saldo sin redondear antes: un
  // solo redondeo, al final.
  const balanceCrudo=balance;
  balance=Math.round(balance*100)/100;
  const soloTransf=seleccionSoloTransferencias();
  if(soloTransf)balance=txPeriodo.reduce((s,t)=>s+(parseFloat(t[4])||0),0);
  const kpiRow=document.getElementById('kpiRow');
  if(kpiRow)kpiRow.style.display=soloTransf?'none':'';

  smoothSetText(document.getElementById('balAmt'), textoAlterno||fmtN(Math.abs(balance)), textoAlterno?null:Math.abs(balance));
  const dot=document.getElementById('balDot');
  dot.textContent = textoAlterno ? '+' : soloTransf ? '↔' : (balance >= 0 ? '+' : '−');
  dot.classList.toggle('neg', !textoAlterno && !soloTransf && balance < 0);
  if(dot.style)dot.style.visibility = textoAlterno ? 'hidden' : '';

  document.getElementById('balLbl').textContent = soloTransf ? 'Transferido'
    : modoBalance==='patrimonio'
    ? 'Patrimonio'
    : netaMode ? 'Total neto'
    : acumuladoMode ? 'Efectivo hasta hoy' : 'Total';

  smoothSetText(document.getElementById('kpiOut'), '− ' + fmt(gPeriodo), gPeriodo);
  smoothSetText(document.getElementById('kpiIn'), '+ ' + fmt(iPeriodo), iPeriodo);
  aplicarVistaUSD(modoBalance==='neto'?balanceCrudo:null,apartados.usd);
  renderLecturaMonedas();
}

function renderCat(){
  // El ticket de Gastos o Ingresos también deja solo sus categorías.
  let tx=movimientosDelPeriodo();
  if(filtroTipo==='gastos')tx=tx.filter(t=>t[3]==='Gasto'&&gastoNeto(t)!==0);
  else if(filtroTipo==='ingresos')tx=tx.filter(t=>t[3]==='Ingreso');
  else if(filtroTipo==='transferencias')tx=tx.filter(t=>t[3]==='Transferencia');
  const g=document.getElementById('cats');
  if(!g)return;
  const t={},c={};
  // Los reembolsos no se cuentan aparte: su efecto ya está plegado en el
  // gasto original vía gastoNeto, así que la compra sigue siendo un solo
  // movimiento (no dos) y su categoría refleja el gasto efectivo.
  // El ingreso va neto (sin la parte que debes entregar), igual que el resto de
  // la app; el bruto se ve al elegir la categoría (renderIngresoBruto).
  tx.filter(x=>x[3]!=='Transferencia'&&x[3]!=='Reembolso').forEach(x=>{const k=cleanName(x[2]);const m=x[3]==='Gasto'?-gastoNeto(x):x[3]==='Ingreso'?ingresoNeto(x):(parseFloat(x[4])||0);t[k]=(t[k]||0)+m;c[k]=(c[k]||0)+1;});
  renderIngresoBruto();
  // Transferencias aparte: se muestran para poder filtrarlas, pero no entran
  // en ningún total ni llevan signo o color de ingreso o gasto.
  const tr={},trc={};
  tx.filter(x=>x[3]==='Transferencia').forEach(x=>{const k=cleanName(x[2]);trc[k]=(trc[k]||0)+1;tr[k]=(tr[k]||0)+(parseFloat(x[4])||0);});
  const cs=Object.entries(t).sort((a,b)=>Math.abs(b[1])-Math.abs(a[1]));
  const trs=Object.entries(tr).sort((a,b)=>b[1]-a[1]);
  if(cs.length===0&&trs.length===0){g.innerHTML='<div class="empty" style="grid-column:1/-1">Sin movimientos este período</div>';return;}
  const tarjeta=(k,contenido)=>{
    const em=getEmoji(k);
    const sel=norm(filtroCategoria)===norm(k)?'selected':'';
    return `<div class="ccard ${sel}" data-category="${esc(k)}" onclick="filtrarPorCat(this.dataset.category)" style="--cc-bg:${em.c}"><div class="cemoji" style="background:${em.c}">${iconoCategoria(k)}</div><div class="cinfo"><div class="cname">${esc(k)}</div>${contenido}</div></div>`;
  };
  g.innerHTML=cs.slice(0,8).map(([k,m])=>tarjeta(k,`<div class="camt ${m>=0?'in':'out'}">${m>=0?'+':'-'}${fmtC(Math.abs(m))}</div><div class="ccnt">${c[k]} mov${c[k]>1?'s':''}</div>`))
    .concat(trs.map(([k,m])=>tarjeta(k,`<div class="camt neutral">${fmtC(m)}</div><div class="ccnt">${trc[k]} mov${trc[k]>1?'s':''} · no suma</div>`)))
    .join('');
}

// Con una categoría elegida que tiene un ingreso con parte por entregar (un
// reembolso), dice cuánto entró en tu cuenta, en la línea de "Todos los
// movimientos". El neto ya está en la tarjeta de la categoría. Sin reembolso
// en la categoría no muestra nada.
function renderIngresoBruto(){
  const caja=document.getElementById('catIngresoBruto');
  if(!caja)return;
  const ingresos=filtroCategoria?movimientosDelPeriodo().filter(t=>t[3]==='Ingreso'&&norm(t[2])===norm(filtroCategoria)):[];
  const conReembolso=ingresos.some(t=>entregaDeIngresoCentimos(t)>0);
  if(!conReembolso){caja.innerHTML='';caja.hidden=true;return;}
  const bruto=ingresos.reduce((s,t)=>s+(Number(t[4])||0),0);
  caja.innerHTML=`Ingreso bruto<strong>+ ${fmt(bruto)}</strong>`;
  caja.hidden=false;
}

export function filtrarPorCat(k){filtroCategoria=norm(filtroCategoria)===norm(k)?null:k;render();animarEntrada(document.getElementById('txs'));}

// Una fila de reembolso, anidada debajo de su gasto original. Su click no
// debe abrir el gasto: edita o elimina solo esta devolución. La cuenta
// receptora sí se nombra: "Reembolso a Yape" deja claro adónde llegó el
// dinero sin abrir el gasto (que además puede estar en otra cuenta).
function filaReembolsoAnidada(r){
  const rowId=getTxRow(r);
  return `<div class="tx-refund-line" onclick="event.stopPropagation();abrirFichaTx('${escHtml(String(rowId).replace(/'/g,"\\'"))}')">↳ Reembolso a ${escHtml(r[5]||'—')}: +${fmt(Number(r[4])||0)} <span class="tx-refund-date">· ${fmtDateShort(pf(r[0]))}</span></div>`;
}

function filaReembolsosJuntos(gasto,reembolsos){
  const total=reembolsos.reduce((s,r)=>s+(Number(r[4])||0),0);
  const ultima=reembolsos.reduce((u,r)=>pf(r[0])>pf(u[0])?r:u,reembolsos[0]);
  const row=escHtml(String(getTxRow(gasto)).replace(/'/g,"\\'"));
  return `<div class="tx-refund-line" onclick="event.stopPropagation();abrirFichaTx('${row}')">↳ Te devolvieron: +${fmt(total)} <span class="tx-refund-date">· ${reembolsos.length} pagos · ${fmtDateShort(pf(ultima[0]))}</span></div>`;
}

// Un reembolso de un ingreso, debajo de él: "Reembolso a…" (ya salió, en su día)
// o "Debes entregar a…" (pago de fecha futura o sin pago todavía). Flecha roja: es plata
// que sale. Se toca para abrir el pago, si ya tiene uno.
function filaEntregaAnidada(persona,l){
  const dia=l.dia?fmtDateShort(pf(l.dia)):'',quien=escHtml(persona);
  const texto=l.tipo==='entregado'?'↳ Reembolso a '+quien:'↳ Debes entregar a '+quien;
  const fecha=l.dia?'<span class="tx-refund-date">· '+(l.tipo==='pendiente'?'vence ':'')+dia+'</span>':'';
  const clic=l.txId?` onclick="event.stopPropagation();abrirFichaTx('${escHtml(l.txId.replace(/'/g,"\\'"))}')"`:'';
  return `<div class="tx-refund-line tx-entrega-line${l.txId?'':' sin-pago'}"${clic}>${texto}: −${fmt(l.monto/100)} ${fecha}</div>`;
}

const ICONO_CAMBIO_FILA=`<span class="ico-cambio" style="color:#00d68f">${ICONO_CAMBIO(22)}</span>`;

function filaTxPrincipal(t){
  const c=cleanName(t[2]);
  const em=getEmoji(c);
  const reembolso=t[3]==='Reembolso',i=t[3]==='Ingreso'||reembolso,transfer=t[3]==='Transferencia';
  const m=parseFloat(t[4])||0;
  // En divisa el importe que se ve primero es el que pagaste; el
  // equivalente en soles y el tipo de cambio van en la segunda línea.
  const enDivisa=t[9]==='USD'&&Number(t[10])>0;
  // Compra o venta de dólares (no un aporte/retiro de inversión): dos
  // efectos reales de una sola operación, cada uno en su propia moneda. No
  // hay un "tipo de cambio" que enseñar aparte, los dos importes ya son el
  // hecho. Un aporte o retiro de inversión conserva su forma de siempre.
  const dual=transfer&&Number(t[14])>0&&!esCuentaInversion(t[5]||'')&&!esCuentaInversion(t[7]||'')
    &&monedaCuenta(t[5]||'')!==monedaCuenta(t[7]||'');
  // Un cambio de moneda va aparte de las transferencias: su propio icono y
  // nombre (Compra de dólares / de soles), con lo que sale en rojo y lo que
  // llega en verde.
  const filaEm=dual?{e:ICONO_CAMBIO_FILA,c:'rgba(0,214,143,0.14)'}:em;
  const nombreCambio=dual?(monedaCuenta(t[7]||'')==='USD'?'Compra de dólares':'Compra de soles'):'';
  const cambio=!dual&&transfer&&Number(t[14])>0
    ? `${fmt(m)} → ${fmtMoneda(Number(t[14]),t[13]||'USD')}`
    : !dual&&enDivisa?`${fmt(m)} · TC ${Number(t[11]).toFixed(6)}`:'';
  const base=transfer?`${t[5]} → ${t[7]||'Sin destino'}${t[1]?' · '+t[1]:''}`:t[1]||'?';
  const d=cambio?`${base} · ${cambio}`:base;
  // Un gasto con reembolsos vinculados muestra además lo pagado, el gasto
  // efectivo y cada devolución debajo, en vez de aparecer como filas sueltas.
  // Un gasto por cobrar dice quién te lo debe y cuánto falta.
  const reembolsos=t[3]==='Gasto'?reembolsosDe(t[6]):[];
  const deudas=t[3]==='Gasto'?deudasDeGasto(t[6]):[],porCobrar=deudas.length?porCobrarDeGasto(t):0;
  const neto=reembolsos.length>0||porCobrar>0;
  // Un ingreso con una parte por entregar dice cuánto es tuyo; el pago de esa
  // parte, que no cuenta como gasto.
  const entrega=t[3]==='Ingreso'?entregaDeIngresoCentimos(t)/100:0;
  const pagoEntrega=t[3]==='Gasto'&&esPagoDeEntrega(t[6]);
  // Igual que un gasto con reembolsos: lo recibido, lo que aún debes entregar,
  // el ingreso efectivo y debajo cada entrega con su flecha roja.
  const entregas=entrega>0?entregasDeIngreso(t[6]):[];
  const extraEntrega=entrega>0
    ? `<div class="tx-refund-sub">Recibiste ${fmt(m)} en ${escHtml(t[5]||'—')}</div><div class="tx-refund-sub tx-refund-net">Ingreso efectivo: ${fmt(ingresoNeto(t))}</div>`
    : pagoEntrega?'<div class="tx-refund-sub">Reembolso de la parte de un ingreso: no cuenta como gasto tuyo</div>':'';
  const extra=extraEntrega||(neto
    ? `<div class="tx-refund-sub">Pagaste ${fmt(m)} con ${escHtml(t[5]||'—')}</div>${porCobrar>0?`<div class="tx-refund-sub tx-por-cobrar">${escHtml(textoDeudas(deudas,porCobrar))}</div>`:''}${reembolsos.length>0?`<div class="tx-refund-sub tx-refund-net">Gasto efectivo: ${fmt(gastoNeto(t))}</div>`:''}`
    : '');
  const importe=enDivisa?fmtMoneda(Number(t[10]),'USD'):fmt(neto?gastoNeto(t):entrega>0?ingresoNeto(t):m);
  const row=getTxRow(t);
  // Varias devoluciones de un mismo gasto (una cuenta entre amigos) van en una
  // sola línea con el total; cada una se ve al abrir la ficha del gasto.
  const nested=(reembolsos.length>1?filaReembolsosJuntos(t,reembolsos):reembolsos.map(filaReembolsoAnidada).join(''))+entregas.map(e=>e.lineas.map(l=>filaEntregaAnidada(e.persona,l)).join('')).join('');
  const pill=dual
    ? `<div class="tamt-pill transfer dual"><span class="pdot"></span><span class="leg-out">− ${enDivisa?fmtMoneda(Number(t[10]),'USD'):fmt(m)}</span><span class="leg-in">+ ${fmtMoneda(Number(t[14]),t[13]||monedaCuenta(t[7]||''))}</span></div>`
    : `<div class="tamt-pill ${transfer||pagoEntrega?'transfer':i?'in':'out'}"><span class="pdot"></span>${transfer?'↔':i?'+':'−'} ${importe}</div>`;
  return `<div class="tx"${dual?' data-cambio="1"':''} onclick="abrirFichaTx('${escHtml(String(row).replace(/'/g,"\\'"))}')"><div class="ti" style="background:${filaEm.c}">${filaEm.e}</div><div><div class="tcat">${escHtml(dual?nombreCambio:reembolso||pagoEntrega?'Reembolso · '+(c||'—'):c||'—')}</div><div class="tdesc">${escHtml(d)}</div>${extra}</div>${pill}</div>${nested}`;
}

function movimientosVisibles(tx){
  // Una devolución se anida solo si su gasto está entre las filas visibles.
  // Al buscarla o filtrar por su cuenta receptora, sigue siendo una fila
  // editable aunque el gasto original quede fuera de la selección.
  const anidados=new Set(tx.filter(t=>t[3]==='Gasto').flatMap(t=>reembolsosDe(t[6]).map(r=>String(r[6]))));
  // Igual con el pago de la parte que entregas: va debajo de su ingreso, no
  // como fila suelta en otro mes, mientras el ingreso esté a la vista.
  const ingresos=new Set(tx.filter(t=>t[3]==='Ingreso').map(t=>String(t[6])));
  return tx.filter(t=>{
    if(t[3]==='Reembolso')return !anidados.has(String(t[6]));
    if(t[3]==='Gasto'&&esPagoDeEntrega(t[6])){const id=ingresoDePagoEntrega(t[6]);return !(id&&ingresos.has(String(id)));}
    return true;
  });
}

function renderTx(){
  renderListaTx(movimientosVisibles(filtrar()),document.getElementById('txs'));
}

function renderListaTx(tx,l){
  if(!l)return;
  if(tx.length===0){l.innerHTML='<div class="empty">Sin transacciones</div>';return;}
  const o=[...tx].sort((a,b)=>pf(b[0])-pf(a[0]));
  // Agrupar por día
  const groups={};
  const order=[];
  o.forEach(t=>{
    const f=pf(t[0]);
    const key=f.getFullYear()+'-'+f.getMonth()+'-'+f.getDate();
    if(!groups[key]){groups[key]={date:f,items:[],in:0,out:0};order.push(key);}
    const m=parseFloat(t[4])||0;
    if(t[3]==='Ingreso')groups[key].in+=ingresoNeto(t);else if(t[3]==='Reembolso')groups[key].in+=m;
    groups[key].out+=gastoNeto(t);
    groups[key].items.push(t);
  });
  l.innerHTML=order.map(key=>{
    const g=groups[key];
    const net=g.in-g.out;
    const totalCls=net>=0?'in':'out';
    const totalSign=net>=0?'+':'−';
    const items=g.items.map(filaTxPrincipal).join('');
    const total=`<span class="day-total ${totalCls}">${totalSign} ${fmt(Math.abs(net))}</span>`;
    return `<div class="day-group"><div class="day-head"><span class="day-label">${dayLabel(g.date)}</span>${total}</div>${items}</div>`;
  }).join('');
}


function renderRec(){
  const l=document.getElementById('recs');
  if(!datos.recurrentes||datos.recurrentes.length===0){l.innerHTML='<div class="empty">Sin recurrentes<br><span style="font-size:0.7rem">Añádelas en la pestaña Recurrentes del Sheet</span></div>';return;}
  l.innerHTML=datos.recurrentes.filter(r=>r[5]!==false&&r[5]!=='No').map(r=>{
    const i=r[2]==='Ingreso';
    return `<div class="ritem"><div><div class="rdesc">${escHtml(r[0])}</div><div class="rmeta">${escHtml(cleanName(r[1]))} • Día ${r[4]}</div></div><div class="ramt ${i?'in':''}">${i?'+':'−'}${fmtC(r[3])}</div></div>`;
  }).join('');
}

export function ocultarBusquedaInicio(){
  const w=document.getElementById('searchWrap');
  if(w){
    if(w.contains?.(document.activeElement))document.getElementById('searchToggle')?.focus({preventScroll:true});
    w.inert=true;w.setAttribute('aria-hidden','true');w.classList.remove('show');
  }
  const buscador=document.getElementById('searchInp');
  if(buscador)buscador.value='';
  busqueda='';
  document.getElementById('searchToggle')?.setAttribute('aria-expanded','false');
}

export function toggleSearch(){
  mostrarMovimientosInicio();
  const w=document.getElementById('searchWrap');
  if(!w)return;
  const mostrar=!w.classList.contains('show');
  w.inert=!mostrar;w.setAttribute('aria-hidden',String(!mostrar));w.classList.toggle('show',mostrar);
  document.getElementById('searchToggle')?.setAttribute('aria-expanded',String(mostrar));
  const buscador=document.getElementById('searchInp');
  if(mostrar)buscador?.focus({preventScroll:true});
  else{
    ocultarBusquedaInicio();render();
  }
}

export function filtrarBusqueda(){busqueda=document.getElementById('searchInp').value;render();}

// Valor de IBKR en soles para Patrimonio. Con el portafolio ya cargado (se
// precarga al abrir la app) es EXACTAMENTE el valor actual de Portafolio:
// Yahoo cuando cuadra con el cierre IBKR (mismo snapshot, sin operaciones ni
// aportes pendientes) y, si no, el cierre oficial. Se recalcula en cada
// pintado: antes se calculaba una vez y, si Yahoo aún no había respondido,
// Patrimonio se quedaba con el cierre rezagado.
function calcularPatrimonio(){
  let row,valor,enVivo=false;
  if(pfHistoricoCache.length){
    const v=obtenerValorActualPortafolio();
    row=pfCierreAnterior();valor=v.valor;enVivo=v.fuente==='YAHOO';
  }else{row=cierreDirecto;valor=row?Number(row.valor_total):NaN;}
  if(!row||!Number.isFinite(valor))
    return{estado:'sin_datos',soles:null,valorBase:null,moneda:null,fechaCorta:'',detalle:'',enVivo:false,mensaje:'Todavía no hay un cierre de IBKR que sumar.'};
  const f=parseDateOnly(row.fecha_valoracion);
  const fechaCorta=f?String(f.getDate()).padStart(2,'0')+'/'+String(f.getMonth()+1).padStart(2,'0'):'';
  const moneda=row.moneda_base||'USD';
  // Tipo de cambio de mercado de hoy; el de Configuración solo sin red.
  const tc=moneda==='PEN'?1:tcMercado>0?tcMercado:tcUsdPen;
  if(!(tc>0))
    return{estado:'sin_tc',soles:null,valorBase:valor,moneda,fechaCorta,detalle:'',enVivo,mensaje:'Falta el tipo de cambio: configúralo en Configuración.'};
  return{estado:'ok',soles:valor*tc,valorBase:valor,moneda,fechaCorta,detalle:moneda==='PEN'?'':fmtMoneda(valor,moneda)+' × '+tc,enVivo,mensaje:''};
}

// Prepara lo que Patrimonio necesita: el tipo de cambio y, si el portafolio
// todavía no está precargado, el último cierre de IBKR. Si algo falla, el
// modo muestra '—' con el motivo, sin romper la pantalla.
export async function cargarPatrimonio(forzar){
 if(patrimonio.estado==='loading')return;
 if(patrimonio.estado!=='idle'&&patrimonio.estado!=='error'&&!forzar){if(modoBalance==='patrimonio')renderBal();return;}
 patrimonio={...patrimonio,estado:'loading',mensaje:'Cargando el valor de IBKR…'};
 try{
  const cierre=pfHistoricoCache.length?null:sbFetch('portafolio_historial?select=fecha_valoracion,moneda_base,valor_total&order=fecha_valoracion.desc&limit=1');
  await Promise.all([leerTipoCambio(),cargarTcMercado()]);
  if(cierre)cierreDirecto=((await cierre)||[])[0]||null;
  patrimonio=calcularPatrimonio();
 }catch(e){
  patrimonio={estado:'error',soles:null,valorBase:null,moneda:null,fechaCorta:'',detalle:'',enVivo:false,mensaje:'No se pudo cargar el valor de IBKR. Vuelve a intentarlo.'};
 }
 if(modoBalance==='patrimonio')renderBal();
}

export function render(){
  renderBase();
  const rows=filtrarInicio(),income=rows.reduce((s,t)=>s+ingresoNeto(t),0),expense=rows.reduce((s,t)=>s+gastoNeto(t),0);
  const soloTr=seleccionSoloTransferencias();
  const title=soloTr?'Transferencias del período':income>0?'Tu período, de un vistazo':'Movimientos del período';
  const detail=soloTr?'Movimiento entre tus cuentas: no cuenta como ingreso ni como gasto.':income>0
    ?`Gasto neto equivalente al ${Math.round(expense/income*100)}% de los ingresos registrados en este período.`
    :'No hay ingresos en este período. Registra un ingreso para comparar.';
  const insight=document.getElementById('quickInsight');
  if(insight)insight.innerHTML='<span class="symbol" aria-hidden="true">↗</span><div><strong>'+title+'</strong><p>'+detail+'</p></div>';
  const count=document.getElementById('searchCount'),movimientos=movimientosVisibles(filtrar());
  if(count)count.textContent=movimientos.length+' movimiento'+(movimientos.length===1?'':'s')+(busqueda?(movimientos.length===1?' encontrado':' encontrados'):' en este período');
  document.getElementById('balLbl').textContent=verUSD?(modoBalance==='neto'?'Neto con tus dólares':'Dólares en tus cuentas'):soloTr?'Transferido en el período':modoBalance==='patrimonio'?'Patrimonio estimado':netaMode?'Balance de todos los registros':acumuladoMode?'Efectivo hasta hoy':'Balance del período';
  // La ficha de un movimiento abierta se pone al día con los datos nuevos.
  repintarFichaTx();
}
