// Lectura por monedas: una segunda forma de contar tu plata, solo informativa.
// No cambia el Neto de Inicio. Cada moneda va en su propio libro:
//   · Soles (Neto): ingresos − gastos − lo que pasaste a dólares. Los consumos en
//     dólares con tarjeta NO restan aquí (ni su "Diferencia de cambio"): viven en
//     el libro de dólares.
//   · Dólares (Neto): lo que tienes en cuentas en dólares menos lo que debes en
//     dólares en tus tarjetas. Puede quedar negativo.
// El total junta los dos al tipo de cambio de hoy, y el efecto del tipo de
// cambio dice cuánto valen hoy tus dólares y tu deuda frente a lo que costaron.
import {aportesNetosInversion, cuentasApp, esCuentaUSDNoInversion, fueraDePerimetro} from './accounts.js';
import {deudaTarjetaUSD} from './cards/cards.js';
import {CREDIT_CARDS} from './cards/config.js';
import {notaCreditoUSD} from './cards/usd-credit.js';
import {costoPromedioUSD, getCuentaBalanceMoneda} from './currencies.js';
import {ingresoNeto} from './por-cobrar.js';
import {gastoNeto, sameAccount} from './transactions.js';
import {tcMercado, tcUsdPen} from '../services/exchange-rate.js';
import {datos} from '../state.js';
import {fmt, fmtN} from '../utils/formatters.js';

const CLAVE='lectura_monedas';
let visible=false;
try{visible=localStorage.getItem(CLAVE)==='1';}catch(e){}

const r2=n=>Math.round(n*100)/100;

export function lecturaPorMonedas(){
  const txs=datos.transacciones||[];
  const ajustes=new Set((datos.pagosTarjetas||[]).map(p=>String(p[11]||'')).filter(Boolean));
  const consumoUSDTarjeta=t=>t[3]==='Gasto'&&t[9]==='USD'&&CREDIT_CARDS.some(c=>sameAccount(c.cuenta,t[5]||''));
  let ingresos=0,gastos=0;
  txs.forEach(t=>{
    if(fueraDePerimetro(t[5]||''))return;
    if(t[3]==='Ingreso')ingresos+=ingresoNeto(t);
    if(consumoUSDTarjeta(t)||ajustes.has(String(t[6])))return;
    gastos+=gastoNeto(t);
  });
  // Crédito en dólares que pagó una compra en soles (conversión): esos dólares ya
  // salieron de los soles al comprarlos y la compra en soles ya está como gasto.
  // Se repone el costo de esos dólares para que no cuente dos veces.
  const convertidos=(datos.pagosTarjetas||[]).reduce((s,p)=>{const m=notaCreditoUSD(p);return s+(m?.tipo==='conversion'?Number(m.costo)||0:0);},0);
  const soles=ingresos-gastos-aportesNetosInversion(txs)+convertidos;

  const efectivoUSD=cuentasApp().filter(c=>!c[3]&&esCuentaUSDNoInversion(c[0]))
    .reduce((s,c)=>s+getCuentaBalanceMoneda(c[0]).saldo,0);
  let deuda=0,deudaPen=0,favor=0,favorPen=0;
  CREDIT_CARDS.forEach(card=>{const d=deudaTarjetaUSD(card);deuda+=d.usd;deudaPen+=d.pen;favor+=d.saldoFavor;favorPen+=d.costoFavor;});
  const tarjetasUSD=deuda-favor;
  const netoUSD=efectivoUSD-tarjetasUSD;

  const tc=tcMercado>0?tcMercado:(tcUsdPen>0?tcUsdPen:null);
  const costo=costoPromedioUSD();
  let total=null,fx=null;
  if(tc){
    total=r2(soles+netoUSD*tc);
    const dolares=efectivoUSD>0&&costo>0?efectivoUSD*(tc-costo):0;
    const deudaFx=-(deuda*tc-deudaPen);              // si el dólar sube, la deuda cuesta más
    const favorFx=favor*tc-favorPen;
    fx={dolares:r2(dolares),deuda:r2(deudaFx+favorFx),total:r2(dolares+deudaFx+favorFx)};
  }
  return{soles:r2(soles),efectivoUSD:r2(efectivoUSD),tarjetasUSD:r2(tarjetasUSD),netoUSD:r2(netoUSD),tc,total,fx};
}

const signo=n=>(n<0?'−':'+')+fmt(Math.abs(n));
const usd=n=>(n<0?'−':'')+'US$ '+fmtN(Math.abs(n));

export function renderLecturaMonedas(){
  const btn=document.getElementById('btnLectura'),panel=document.getElementById('lecturaMonedas');
  if(btn){btn.setAttribute('aria-pressed',String(visible));btn.setAttribute('aria-expanded',String(visible));btn.classList.toggle('active-pill',visible);}
  if(!panel)return;
  panel.hidden=!visible;
  if(!visible){panel.innerHTML='';return;}
  const l=lecturaPorMonedas();
  const fila=(t,v,sub='',cls='')=>`<div class="lectura-fila"><dt>${t}</dt><dd class="${cls}">${v}</dd>${sub?`<small>${sub}</small>`:''}</div>`;
  const tono=n=>n<0?'neg':n>0?'pos':'';
  panel.innerHTML=`<div class="lectura-cab"><strong>Lectura por monedas</strong><span>Otra forma de contar. No cambia tu Neto.</span></div>
    <dl class="lectura-filas">
      ${fila('Soles (Neto)',fmt(l.soles),'Sin los consumos en dólares de tarjeta')}
      ${fila('Dólares (Neto)',usd(l.netoUSD),usd(l.efectivoUSD)+' en cuentas − '+usd(l.tarjetasUSD)+' en tarjetas',tono(l.netoUSD))}
      ${l.total===null?fila('Total a hoy','—','Falta el tipo de cambio: configúralo en Configuración.')
        :fila('Total a hoy',fmt(l.total),'Soles + dólares netos a S/ '+(Math.round(l.tc*10000)/10000))}
    </dl>
    <div class="lectura-sub">Efecto del tipo de cambio <span>(sin realizar)</span></div>
    ${l.fx===null?'<p class="lectura-nota">Falta el tipo de cambio para calcularlo.</p>':`<dl class="lectura-filas">
      ${fila('Tus dólares',signo(l.fx.dolares),'Lo que valen hoy frente a lo que costaron',tono(l.fx.dolares))}
      ${fila('Tu deuda en dólares',signo(l.fx.deuda),'Lo que costaría pagarla hoy frente a lo estimado',tono(l.fx.deuda))}
      ${fila('Total',signo(l.fx.total),'',tono(l.fx.total))}
    </dl>`}`;
}

export function toggleLecturaMonedas(){
  visible=!visible;
  try{localStorage.setItem(CLAVE,visible?'1':'0');}catch(e){}
  renderLecturaMonedas();
}
