// Importar capturas: de las palabras que devuelve el OCR a gastos listos para revisar.
//
// Todo aquí es puro (sin DOM, sin red): recibe palabras con su posición y
// devuelve datos, para poder probarlo con capturas ficticias. El OCR en sí
// vive en services/ocr.js y la pantalla en captura-ui.js.
//
// Diseño pensado para la lista "Movimientos" de Yape: cada fila tiene el nombre
// a la izquierda, el importe a la derecha y debajo la fecha con hora. El OCR
// acierta casi siempre en nombres, fechas y montos, pero el signo "-" y el
// "S/" se leen mal a veces; por eso el tipo (gasto o ingreso) sale del COLOR
// del importe (rojo = gasto) y el signo queda de respaldo.
import {fechaLima} from './presupuestos-calculo.js';
import {norm} from '../utils/formatters.js';

const MESES_CORTOS={ene:1,feb:2,mar:3,abr:4,may:5,jun:6,jul:7,ago:8,set:9,sep:9,oct:10,nov:11,dic:12};
const DIAS_RELATIVOS={hoy:0,ayer:-1,anteayer:-2};

const dosDigitos=n=>String(n).padStart(2,'0');

export function sumarDiasISO(iso,dias){
  const [y,m,d]=String(iso).split('-').map(Number);
  return new Date(Date.UTC(y,m-1,d+dias)).toISOString().slice(0,10);
}

// "S/ 1,250.00" → 1250. Solo acepta importes con dos decimales (Yape siempre
// los muestra): un "5" suelto o un "S.00" mal leído da null y la fila se marca
// para revisar en vez de inventar un monto.
export function importeDeTexto(texto){
  // Una "O" dentro de una cifra es un cero mal leído ("1O.00").
  const limpio=String(texto||'').replace(/[\dOo.,]{3,}/g,t=>/\d/.test(t)?t.replace(/[Oo]/g,'0'):t);
  const coincidencias=limpio.match(/\d{1,3}(?:[.,]\d{3})+[.,]\d{2}(?!\d)|\d+[.,]\d{2}(?!\d)/g);
  if(!coincidencias)return null;
  const centimos=parseInt(coincidencias[coincidencias.length-1].replace(/[.,]/g,''),10);
  return Number.isFinite(centimos)&&centimos>0?centimos/100:null;
}

// "7:11 pm" → {h24,min,etiqueta}. La etiqueta es la que entiende buildFechaISO.
function leerHora(h12,min,ampm){
  let h=parseInt(h12,10);
  const m=parseInt(min,10);
  const pm=/^p/i.test(ampm);
  if(!(h>=1&&h<=12)||!(m>=0&&m<=59))return null;
  const etiqueta=`${h}:${dosDigitos(m)} ${pm?'p. m.':'a. m.'}`;
  if(pm&&h!==12)h+=12;
  if(!pm&&h===12)h=0;
  return {h24:h,min:m,etiqueta};
}

function leerFecha(texto,hoy){
  const rel=/\b(hoy|ayer|anteayer)\b/i.exec(texto);
  if(rel)return {iso:sumarDiasISO(hoy,DIAS_RELATIVOS[rel[1].toLowerCase()]),relativa:true,texto:rel[1][0].toUpperCase()+rel[1].slice(1).toLowerCase()};
  const abs=/(\d{1,2})\s*([A-Za-zñÑ]{3,4})\.?\s*(\d{4})/.exec(texto);
  if(abs){
    const mes=MESES_CORTOS[abs[2].toLowerCase().slice(0,3)];
    const dia=parseInt(abs[1],10),anio=parseInt(abs[3],10);
    if(mes&&dia>=1&&dia<=31&&anio>=2000&&anio<=2100)return {iso:`${anio}-${dosDigitos(mes)}-${dosDigitos(dia)}`,relativa:false,texto:abs[0].trim()};
  }
  return null;
}

// ¿De qué app es la captura? Yape se reconoce por su texto ("Buscar en Yape",
// "Yapear"). La lista "Movimientos" no lo dice, así que ahí se supone Yape
// por la forma de la lista (seguro:false). Si se ve el nombre de otra app y
// no el de Yape, se avisa en vez de importar.
export function detectarAppCaptura(palabras){
  const texto=norm((palabras||[]).filter(p=>p.c==null||p.c>=50).map(p=>p.t).join(' '));
  if(/\byape\b|\byapear\b|\byapeo\b/.test(texto))return {app:'yape',seguro:true};
  const otra=/\b(plin|bbva|interbank|scotiabank|ibk)\b/.exec(texto);
  if(otra)return {app:'otra',seguro:true,nombre:otra[1]==='ibk'?'Interbank':otra[1][0].toUpperCase()+otra[1].slice(1)};
  return {app:'yape',seguro:false};
}

// Agrupa palabras en líneas por su altura y las devuelve de arriba abajo.
function agruparLineas(palabras,tolerancia){
  const lineas=[];
  for(const p of [...palabras].sort((a,b)=>a.yc-b.yc||a.x0-b.x0)){
    const l=lineas.find(x=>Math.abs(x.yc-p.yc)<=tolerancia);
    if(l){l.palabras.push(p);l.yc=l.palabras.reduce((s,q)=>s+q.yc,0)/l.palabras.length;}
    else lineas.push({yc:p.yc,palabras:[p]});
  }
  return lineas.map(l=>l.palabras.sort((a,b)=>a.x0-b.x0));
}

const ES_TEXTO=/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9*]/;

// palabras: [{t,c,x0,y0,x1,y1}] (c = confianza 0-100 del OCR).
// hoy: 'AAAA-MM-DD' del día de la captura, para "Hoy"/"Ayer".
// esRojo(bbox): true si el importe está en rojo, false si es negro, null si no se sabe.
// Devuelve {filas, ingresos, ingresosClaves, ilegibles}. Las filas son solo
// GASTOS; los ingresos (importe negro) se cuentan y se dejan fuera. Las claves
// permiten no contar dos veces un ingreso que sale en dos capturas.
export function leerMovimientosYape(palabras,{ancho,hoy,esRojo}={}){
  const W=ancho||Math.max(1,...palabras.map(p=>p.x1));
  const lista=(palabras||[]).map(p=>({...p,t:String(p.t??'').trim(),yc:(p.y0+p.y1)/2,h:p.y1-p.y0,w:p.x1-p.x0})).filter(p=>p.t);
  const fiable=p=>(p.c==null||p.c>=60)&&p.w>=6;

  // Anclas: la hora con am/pm de cada fila (la segunda línea de cada movimiento).
  const anclas=[];
  for(const p of lista){
    if(p.x0>W*0.7)continue;
    let hora=null,fin=p;
    let m=/^(\d{1,2}):(\d{2})\s*([ap])\.?\s*m\.?$/i.exec(p.t);
    if(m)hora=leerHora(m[1],m[2],m[3]);
    else if((m=/^(\d{1,2}):(\d{2})$/.exec(p.t))){
      const sufijo=lista.find(q=>q!==p&&Math.abs(q.yc-p.yc)<=0.7*Math.max(p.h,q.h)&&q.x0>=p.x1-2&&q.x0-p.x1<Math.max(40,p.h*2)&&/^[ap]\.?\s*m\.?$/i.test(q.t));
      if(sufijo){hora=leerHora(m[1],m[2],sufijo.t[0]);fin=sufijo;}
    }
    if(hora)anclas.push({yc:p.yc,h:Math.max(20,p.h),x1:fin.x1,hora});
  }
  anclas.sort((a,b)=>a.yc-b.yc);

  const filas=[];
  const ingresosClaves=[];
  let ilegibles=0;
  anclas.forEach((a,i)=>{
    const h=a.h,previa=anclas[i-1];
    // Fecha: lo que comparte línea con la hora.
    const lineaFecha=lista.filter(p=>fiable(p)&&p.x0<W*0.75&&p.x0<=a.x1+1&&Math.abs(p.yc-a.yc)<=0.9*h).sort((x,y)=>x.x0-y.x0).map(p=>p.t).join(' ');
    const lecturaFecha=leerFecha(lineaFecha,hoy);
    if(!lecturaFecha){ilegibles++;return;}
    const fecha=lecturaFecha.iso;

    // Importe: a la derecha, entre el nombre y la fecha.
    const derecha=lista.filter(p=>p.x0>W*0.45&&p.yc>a.yc-2.0*h&&p.yc<a.yc+0.3*h&&(!previa||p.yc>previa.yc+0.5*h)).sort((x,y)=>x.x0-y.x0);
    const textoImporte=derecha.map(p=>p.t).join(' ');
    const monto=importeDeTexto(textoImporte);
    const numeros=derecha.filter(p=>/\d/.test(p.t));
    let caja=null;
    for(const p of numeros)caja=caja?{x0:Math.min(caja.x0,p.x0),y0:Math.min(caja.y0,p.y0),x1:Math.max(caja.x1,p.x1),y1:Math.max(caja.y1,p.y1)}:{x0:p.x0,y0:p.y0,x1:p.x1,y1:p.y1};
    const rojo=caja&&esRojo?esRojo(caja):null;
    const conMenos=derecha.some(p=>/^[-–—−]+$/.test(p.t))||/^\s*[-–—−]/.test(textoImporte);
    const esGasto=rojo===null||rojo===undefined?conMenos:rojo;
    if(!esGasto){ingresosClaves.push(`${fecha}|${a.hora.h24*60+a.hora.min}|${monto===null?'?':Math.round(monto*100)}`);return;}

    // Nombre: a la izquierda, por encima de la fecha. Lo de baja confianza es
    // ruido del OCR (avatares, separadores) y se descarta.
    const piso=Math.max(previa?previa.yc+1.0*h:-Infinity,a.yc-4.2*h),techo=a.yc-1.6*h;
    const izquierda=lista.filter(p=>p.x0<W*0.6&&p.yc>piso&&p.yc<techo&&ES_TEXTO.test(p.t));
    let nombre=agruparLineas(izquierda.filter(fiable),0.6*h).slice(-1).map(l=>l.map(p=>p.t).join(' '))[0]||'';
    // Un número tapado ("*** *** 796") sale casi ilegible; si no hay otra cosa,
    // se rescata el final del número.
    if(!nombre){
      const sucias=agruparLineas(izquierda.filter(p=>(p.c==null||p.c>=20)&&p.w>=5),0.6*h).slice(-1)[0];
      const digitos=sucias&&/(\d{3})\s*$/.exec(sucias.map(p=>p.t).join(' '));
      if(digitos)nombre='*** *** '+digitos[1];
    }
    nombre=nombre.replace(/\s+/g,' ').trim();
    // Solo se leyó el final de un número tapado.
    if(/^\d{3}$/.test(nombre))nombre='*** *** '+nombre;

    const dudas=[];
    if(!nombre)dudas.push('nombre');
    if(monto===null)dudas.push('monto');
    filas.push({tipo:'Gasto',fecha,relativa:lecturaFecha.relativa,fechaTexto:lecturaFecha.texto,hora:a.hora.etiqueta,minutos:a.hora.h24*60+a.hora.min,nombre,monto,dudas});
  });
  return {filas,ingresos:ingresosClaves.length,ingresosClaves,ilegibles};
}

const claveFila=f=>`${f.fecha}|${f.minutos}|${f.monto===null?'?':Math.round(f.monto*100)}`;

// Varias capturas suelen solaparse (la misma fila sale en dos fotos): la misma
// fecha, hora y monto es el mismo movimiento. Se conserva la lectura con nombre.
export function unirLecturasYape(listas){
  const vistas=new Map();
  let repetidas=0;
  for(const f of listas.flat()){
    const k=claveFila(f),previa=vistas.get(k);
    if(!previa){vistas.set(k,{...f,dudas:[...f.dudas]});continue;}
    repetidas++;
    if(f.nombre.length>previa.nombre.length){previa.nombre=f.nombre;previa.dudas=previa.dudas.filter(d=>d!=='nombre');}
  }
  const filas=[...vistas.values()].sort((a,b)=>b.fecha.localeCompare(a.fecha)||b.minutos-a.minutos);
  return {filas,repetidas};
}

// Marca los gastos que ya tienes: mismo monto y mismo día (en Lima). No se
// compara la hora: lo que anotaste a mano lleva la hora en que lo escribiste,
// no la del pago.
export function marcarGastosRepetidos(filas,transacciones){
  const porClave=new Map();
  for(const t of transacciones||[]){
    if(t[3]!=='Gasto')continue;
    const k=fechaLima(t[0])+'|'+Math.round(Number(t[4])*100);
    if(!porClave.has(k))porClave.set(k,t);
  }
  for(const f of filas){
    delete f.repetido;
    if(f.monto===null)continue;
    const t=porClave.get(f.fecha+'|'+Math.round(f.monto*100));
    if(t)f.repetido={descripcion:t[1],cuenta:t[5]};
  }
  return filas;
}

// Palabras que delatan la categoría cuando no hay historial. Solo se usa una
// categoría si existe en tu catálogo.
const PALABRAS_CATEGORIA=[
  [/kfc|mcdonald|burger|bembos|pizza|pollo|polleria|norky|rokys|chifa|cevich|sushi|restaur|starbucks|cafe|coffee|helado|dunkin|popeyes|menu|sandwich|juguer/,['Comer afuera','Comida']],
  [/uber|cabify|indrive|taxi|peaje|grifo|primax|repsol|estacionamiento|parqueo|combustible/,['Auto','Transporte']],
  [/netflix|spotify|disney|youtube|prime video|hbo|icloud|apple\.com/,['Suscripciones']],
  [/cine|cineplanet|cinemark|steam|playstation|xbox|nintendo/,['Ocio']],
  [/tambo|metro|wong|plaza vea|vivanda|oxxo|mass|market|bodega|tottus|inkafarma|mifarma/,['Compras']]
];

export function sugerirCategoriaCaptura(nombre,transacciones,categorias){
  const existentes=(categorias||[]).map(c=>c[0]).filter(Boolean);
  const enCatalogo=nombres=>nombres.map(n=>existentes.find(e=>norm(e)===norm(n))).find(Boolean)||'';
  const n=norm(nombre).replace(/\*/g,'').replace(/\s+/g,' ').trim();
  if(n.length>=4){
    // Historial: la categoría más repetida entre gastos con ese nombre.
    const cuenta=new Map();
    for(const t of transacciones||[]){
      if(t[3]!=='Gasto'||!t[2])continue;
      const d=norm(t[1]).replace(/\*/g,'').replace(/\s+/g,' ').trim();
      if(d.length>=4&&(d.includes(n)||n.includes(d)))cuenta.set(t[2],(cuenta.get(t[2])||0)+1);
    }
    const mejor=[...cuenta.entries()].sort((a,b)=>b[1]-a[1])[0];
    if(mejor&&existentes.some(e=>e===mejor[0]))return mejor[0];
  }
  for(const [patron,nombres] of PALABRAS_CATEGORIA)if(patron.test(n))return enCatalogo(nombres);
  return '';
}

// Cuenta píxeles rojos y oscuros de una región RGBA. El rojo de Yape ronda
// (190,60,85); el negro, (30,30,60). Devuelve null si no hay texto que medir.
export function esTextoRojo(rgba){
  let rojos=0,oscuros=0;
  for(let i=0;i<rgba.length;i+=4){
    const r=rgba[i],g=rgba[i+1],b=rgba[i+2];
    if(r>140&&r-g>70&&r-b>45)rojos++;
    else if(r<110&&g<110&&b<130)oscuros++;
  }
  if(rojos+oscuros<4)return null;
  return rojos>oscuros;
}

// Yape escribe la fecha y la hora ("Hoy 7:48 pm") en gris claro sobre blanco y
// el OCR suele ignorar esa línea, sin la cual no hay filas. Para ayudarlo se
// lee una copia en grises con el contraste estirado: lo más oscuro que ~120
// queda negro y lo más claro que ~235 queda blanco. Solo si el fondo es claro;
// con fondo oscuro estirar así borraría el texto.
const LUZ_NEGRO=120,LUZ_BLANCO=235;
const luz=(r,g,b)=>0.299*r+0.587*g+0.114*b;

export function esFondoClaro(rgba){
  let suma=0,n=0;
  for(let i=0;i<rgba.length;i+=64){suma+=luz(rgba[i],rgba[i+1],rgba[i+2]);n++;}
  return n>0&&suma/n>=150;
}

// Modifica el arreglo RGBA en su lugar.
export function realzarContraste(rgba){
  for(let i=0;i<rgba.length;i+=4){
    const v=Math.max(0,Math.min(255,(luz(rgba[i],rgba[i+1],rgba[i+2])-LUZ_NEGRO)*255/(LUZ_BLANCO-LUZ_NEGRO)));
    rgba[i]=rgba[i+1]=rgba[i+2]=v;
  }
  return rgba;
}
