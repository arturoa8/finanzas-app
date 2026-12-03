// Una tarjeta con consumos en soles y en dólares: arriba el total equivalente
// en soles; facturado y pendiente separados por moneda; y el saldo pendiente
// de cada moneda abre el pago ya en esa moneda y con ese monto. Datos
// ficticios, sin red.
const assert=require('node:assert/strict');
const {entornoPrueba,modulo}=require('./helpers/app-root.cjs');
process.env.TZ='America/Lima';
const RealDate=Date;
globalThis.Date=class extends RealDate{constructor(...a){super(...(a.length?a:['2026-10-03T12:00:00-05:00']));}static now(){return new RealDate('2026-10-03T12:00:00-05:00').getTime();}};
entornoPrueba();
const nodos=new Map();
function nodo(id){
  const clases=new Set(),atributos=new Map();let contenido='',valor='';
  return {id,style:{},hidden:false,disabled:false,textContent:'',
    classList:{add:x=>clases.add(x),remove:x=>clases.delete(x),contains:x=>clases.has(x),toggle(x,f){const a=f??!clases.has(x);if(a)clases.add(x);else clases.delete(x);return a;}},
    get value(){return valor;},set value(v){valor=String(v??'');},
    get innerHTML(){return contenido;},set innerHTML(v){
      contenido=String(v);
      for(const m of contenido.matchAll(/<input\b([^>]*\bid="([^"]+)"[^>]*)>/g))el(m[2]).value=/\bvalue="([^"]*)"/.exec(m[1])?.[1]||'';
      for(const m of contenido.matchAll(/<select\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)){
        const opts=[...m[2].matchAll(/<option\b([^>]*)>/g)],o=opts.find(x=>/\bselected\b/.test(x[1]))||opts[0];
        el(m[1]).value=o?/\bvalue="([^"]*)"/.exec(o[1])?.[1]||'':'';
      }
    },
    setAttribute:(k,v)=>atributos.set(k,String(v)),getAttribute:k=>atributos.get(k)??null,removeAttribute:k=>atributos.delete(k),
    querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){},
  };
}
const el=id=>{if(!nodos.has(id))nodos.set(id,nodo(id));return nodos.get(id);};
document.getElementById=el;
document.querySelector=()=>null;
document.querySelectorAll=()=>[];
globalThis.fetch=()=>{throw new Error('Esta prueba no puede conectarse con Supabase');};

(async()=>{
  const [{datos},ui,pagos]=await Promise.all([modulo('state.js'),modulo('modules/cards/cards-ui.js'),modulo('modules/cards/payments.js')]);
  const cuenta='Tarjeta demo';
  const g=(f,m,id,usd,tc)=>usd?[f,'Compra USD','Compras','Gasto',m,cuenta,id,null,null,'USD',usd,tc,'mercado']:[f,'Compra','Compras','Gasto',m,cuenta,id];
  // Ciclo actual (10 set. – 9 oct.): S/ 196.31 en soles y US$ 23.60 (S/ 80.24).
  Object.assign(datos,{configTarjetas:[[cuenta,1000,30,cuenta,'💳',9,5]],cuentas:[['Plin','corriente','PEN',false],['BCP Dólares','corriente','USD',false]],categorias:[],ciclosOverride:[],
    transacciones:[g('2026-09-18',150,'s1'),g('2026-09-21',80.24,'u1',23.6,3.4),g('2026-09-25',46.31,'s2')],
    pagosTarjetas:[],deudas:[],deudasArchivadas:[],deudasAbonos:[],presupuestos:[],recurrentes:[]});

  // Resumen: el monto grande es el total equivalente; las filas, por moneda.
  ui.renderCardsPage();
  const resumen=el('cardsPage').innerHTML;
  assert.match(resumen,/credit-amount">S\/ 276\.55/,'arriba, lo que se debe en soles equivalentes');
  assert.match(resumen,/Total facturado<\/span><span>S\/ 196\.31 · US\$ 23\.60<\/span>/,'facturado separado por moneda');
  assert.match(resumen,/Pendiente<\/span><span style="color:var\(--red\)">S\/ 196\.31 · US\$ 23\.60<\/span>/,'pendiente separado por moneda');
  assert.doesNotMatch(resumen,/incl\./,'ya no se mezclan los dólares dentro de los soles');

  // Detalle: el saldo pendiente de cada moneda es un botón que paga esa moneda.
  ui.abrirCardDetail(cuenta);
  const detalle=el('cardDetailContent').innerHTML;
  assert.match(detalle,/onclick="pagarPendienteTarjeta\('PEN'\)"[^>]*><strong class="red">S\/ 196\.31<\/strong>/);
  assert.match(detalle,/onclick="pagarPendienteTarjeta\('USD'\)"[^>]*><strong class="red">US\$ 23\.60<\/strong>/);

  // Soles: abre el pago en soles con el pendiente en soles.
  pagos.pagarPendienteTarjeta('PEN');
  assert.equal(el('cardPaymentModal').classList.contains('active'),true,'se abre el registro de pago');
  assert.equal(el('cardPayPen').hidden,false);assert.equal(el('cardPayUsd').hidden,true);
  assert.equal(el('cardPayPenTab').getAttribute('aria-pressed'),'true');
  assert.equal(el('cardPayAmount').value,'196.31','el monto ya es el pendiente en soles');
  pagos.cerrarPagoTarjeta();

  // Dólares: abre el pago en dólares con el pendiente en dólares.
  pagos.pagarPendienteTarjeta('USD');
  assert.equal(el('cardPaymentModal').classList.contains('active'),true);
  assert.equal(el('cardPayUsd').hidden,false);assert.equal(el('cardPayPen').hidden,true);
  assert.equal(el('cardPayUsdTab').getAttribute('aria-pressed'),'true');
  assert.equal(el('cardUsdMonto').value,'23.60','el monto ya es el pendiente en dólares');
  pagos.cerrarPagoTarjeta();
  console.log('PASS: total equivalente arriba, facturado y pendiente por moneda, y cada saldo abre su pago.');
})().catch(e=>{console.error(e);process.exitCode=1;});
