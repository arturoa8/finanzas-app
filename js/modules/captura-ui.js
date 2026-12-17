// Importar capturas: elegir fotos de "Movimientos" de Yape, leerlas en el
// dispositivo y guardar como gastos solo lo que revises y confirmes.
//
// Nada se guarda al leer: primero aparece la lista para corregir nombre,
// monto, fecha y categoría. Los gastos que ya tienes (mismo monto y día) salen
// desmarcados.
import {leerCapturaImagen, liberarLector} from '../services/ocr.js';
import {cargar, cerrarM} from './transactions.js';
import {cuentasApp, validarCuentasDisponibles} from './accounts.js';
import {detectarAppCaptura, leerMovimientosYape, marcarGastosRepetidos, sugerirCategoriaCaptura, unirLecturasYape} from './captura-lectura.js';
import {sessionUserId} from '../services/auth.js';
import {sbDelete, sbInsert} from '../services/supabase.js';
import {datos} from '../state.js';
import {ofrecerDeshacer} from '../ui/deshacer.js';
import {toast} from '../ui/toast.js';
import {guardedOnce} from '../utils/async.js';
import {buildFechaISO, hoyISO} from '../utils/dates.js';
import {cleanName, escAttr, escHtml, fmt, norm} from '../utils/formatters.js';

const MAX_ARCHIVOS=6,MAX_BYTES=25*1024*1024;

let lecturas=[];      // una por captura: {palabras,ancho,esRojo}
let filas=[];         // gastos leídos, editables
let resumen=null;     // {ingresos,ilegibles,repetidas}
let procesando=false,guardando=false,diaManual=false;

const el=id=>document.getElementById(id);

function cuentasParaGastos(){
  return cuentasApp().filter(c=>!c[3]&&c[1]!=='inversion'&&c[2]==='PEN').map(c=>c[0]);
}

// El ícono de subir del formulario «Nueva transacción» (+ del inicio).
// El formulario solo se cierra si la importación abrió (si no, no pierdes lo escrito).
export function abrirCapturaDesdeNuevaTx(){
  abrirCaptura();
  if(el('modalCaptura').classList.contains('active'))cerrarM();
}

function abrirCaptura(){
  if(!datos.cargados){toast('Espera a que carguen tus datos','error');return;}
  try{validarCuentasDisponibles();}catch(e){toast(e.message,'error');return;}
  lecturas=[];filas=[];resumen=null;diaManual=false;
  escucharCaptura();
  escucharPegado();
  el('capHoy').value=hoyISO();
  el('capHoyCaja').hidden=true;
  const cuentas=cuentasParaGastos();
  const porDefecto=cuentas.find(c=>norm(c)==='yape')||cuentas[0]||'';
  el('capCuenta').innerHTML=cuentas.map(c=>`<option value="${escAttr(c)}"${c===porDefecto?' selected':''}>${escHtml(c)}</option>`).join('');
  el('capTodas').innerHTML='<option value="">Categoría para los que faltan…</option>'+(datos.categorias||[]).map(c=>`<option value="${escAttr(c[0])}">${escHtml(cleanName(c[0]))}</option>`).join('');
  estado('');
  pintarCaptura();
  el('modalCaptura').classList.add('active');
}

export function cerrarCaptura(){
  if(guardando)return;
  el('modalCaptura').classList.remove('active');
  lecturas=[];filas=[];resumen=null;
  // El lector ocupa memoria: se suelta al cerrar y se vuelve a preparar rápido.
  liberarLector();
}

function estado(texto,error=false){
  const e=el('capEstado');
  e.textContent=texto;e.hidden=!texto;e.classList.toggle('error',error);
}

function progresoTexto(m,n,total){
  if(!m||typeof m.progress!=='number')return null;
  const pct=Math.round(m.progress*100);
  if(/loading tesseract core|loading language/i.test(m.status))return `Preparando el lector (solo la primera vez)… ${pct}%`;
  if(/recogni/i.test(m.status))return `Leyendo captura ${n} de ${total}… ${pct}%`;
  return null;
}

// Se llama al elegir archivos (onchange del input).
export async function leerArchivosCaptura(input){
  const elegidos=[...(input.files||[])];
  input.value='';
  await procesarArchivos(elegidos);
}

// Botón «Pegar imagen»: lee la imagen copiada. En iPhone, iOS pide tocar
// «Pegar» cada vez; sin eso el navegador no deja leer el portapapeles.
export async function pegarImagenCaptura(){
  if(procesando)return;
  if(!navigator.clipboard||typeof navigator.clipboard.read!=='function'){
    estado('Este navegador no deja pegar con el botón. Usa «Elegir capturas».',true);return;
  }
  let items;
  try{items=await navigator.clipboard.read();}
  catch(e){estado('No se pudo leer lo copiado. Permite «Pegar» cuando lo pregunte, o usa «Elegir capturas».',true);return;}
  const archivos=[];
  for(const item of items){
    const tipo=item.types.find(t=>/^image\//.test(t));
    if(!tipo)continue;
    const blob=await item.getType(tipo);
    archivos.push(new File([blob],'pegada.'+(tipo.split('/')[1]||'png'),{type:tipo}));
  }
  if(!archivos.length){estado('No hay ninguna imagen copiada. Copia la captura y vuelve a pulsar «Pegar imagen».',true);return;}
  await procesarArchivos(archivos,{pegadas:true});
}

// Ctrl/Cmd+V con la pantalla abierta. Solo toma lo pegado si trae una imagen:
// si pegas texto en un campo, no se toca.
let oyentePegado=false;
function escucharPegado(){
  if(oyentePegado)return;
  oyentePegado=true;
  document.addEventListener('paste',e=>{
    if(!el('modalCaptura')?.classList.contains('active'))return;
    const dt=e.clipboardData;
    if(!dt)return;
    const archivos=[...(dt.files||[])];
    for(const it of dt.items||[])if(it.kind==='file'){const a=it.getAsFile();if(a&&!archivos.includes(a))archivos.push(a);}
    const imagenes=archivos.filter(a=>/^image\//.test(a.type));
    if(!imagenes.length)return;
    e.preventDefault();
    procesarArchivos(imagenes,{pegadas:true});
  });
}

async function procesarArchivos(elegidos,{pegadas=false}={}){
  if(!elegidos.length||procesando)return;
  const imagenes=elegidos.filter(a=>/^image\//.test(a.type));
  if(!imagenes.length){estado('Elige una imagen (captura de pantalla).',true);return;}
  if(imagenes.length>MAX_ARCHIVOS){estado(`Elige hasta ${MAX_ARCHIVOS} capturas a la vez.`,true);return;}
  if(imagenes.some(a=>a.size>MAX_BYTES)){estado('Una de las imágenes pesa demasiado (máximo 25 MB).',true);return;}
  procesando=true;
  el('capArchivo').disabled=true;
  el('capArchivo').labels[0]?.classList.add('ocupado');
  el('capPegar').disabled=true;
  const nuevas=[];
  try{
    for(const [i,archivo] of imagenes.entries()){
      estado(`Leyendo captura ${i+1} de ${imagenes.length}…`);
      const lectura=await leerCapturaImagen(archivo,m=>{const t=progresoTexto(m,i+1,imagenes.length);if(t)estado(t);});
      nuevas.push({...lectura,app:detectarAppCaptura(lectura.palabras),modificada:pegadas?0:archivo.lastModified||0});
    }
    lecturas=[...lecturas,...nuevas];
    estado('');
    sugerirDiaDeCaptura();
    interpretar();
    const otra=lecturas.find(l=>l.app.app==='otra');
    if(!filas.length&&!resumen?.ingresos)estado(otra?`Esta captura parece de ${otra.app.nombre}, no de Yape. Por ahora solo leo capturas de Yape.`:'No encontré movimientos de Yape en la imagen. Prueba con una captura de la lista "Movimientos".',true);
  }catch(e){
    console.error(e);
    estado('No se pudo leer la captura: '+(e.message||'error'),true);
  }finally{
    procesando=false;
    el('capArchivo').disabled=false;
    el('capArchivo').labels[0]?.classList.remove('ocupado');
    el('capPegar').disabled=false;
  }
}

// Convierte lo que leyó el OCR en gastos. Se repite al cambiar el día de la
// captura (el "Ayer" de Yape depende de cuándo se tomó) sin volver a leer.
function interpretar(){
  const hoy=el('capHoy').value||hoyISO();
  const vacio={filas:[],ingresos:0,ingresosClaves:[],ilegibles:0};
  const resultados=lecturas.map(l=>l.app.app==='otra'?vacio:leerMovimientosYape(l.palabras,{ancho:l.ancho,hoy,esRojo:l.esRojo}));
  const unidas=unirLecturasYape(resultados.map(r=>r.filas));
  marcarGastosRepetidos(unidas.filas,datos.transacciones);
  const ediciones=new Map(filas.map(f=>[f.clave,f]));
  filas=unidas.filas.map((f,i)=>{
    const clave=`${f.fecha}|${f.minutos}|${f.monto}|${f.nombre}`;
    const previa=ediciones.get(clave);
    return previa&&previa.fecha===f.fecha?previa:{
      ...f,clave,id:i,
      marcada:!f.repetido&&f.monto!==null,
      categoria:sugerirCategoriaCaptura(f.nombre,datos.transacciones,datos.categorias),
      descripcion:descripcionDe(f.nombre)
    };
  }).map((f,i)=>({...f,id:i}));
  resumen={
    ingresos:new Set(resultados.flatMap(r=>r.ingresosClaves)).size,
    ilegibles:resultados.reduce((s,r)=>s+r.ilegibles,0),
    repetidas:unidas.repetidas,
    detectado:lecturas.map((l,i)=>l.app.app==='otra'?`captura ${i+1}: ${l.app.nombre} (no se importa)`:`captura ${i+1}: Yape${l.app.seguro?'':' (por la forma de la lista)'}`)
  };
  // Si se reconoció Yape, el gasto va a la cuenta Yape.
  if(lecturas.some(l=>l.app.app==='yape')){
    const yape=[...el('capCuenta').options].find(o=>norm(o.value)==='yape');
    if(yape)el('capCuenta').value=yape.value;
  }
  // El día de la captura solo hace falta si hay "Hoy"/"Ayer".
  el('capHoyCaja').hidden=!filas.some(f=>f.relativa)&&!diaManual;
  pintarCaptura();
}

// "Ayer" depende del día en que se tomó la captura. Si el teléfono entrega la
// fecha del archivo y es verosímil (de hoy a 14 días atrás), se usa; si no, hoy.
function sugerirDiaDeCaptura(){
  if(diaManual)return;
  const hoy=hoyISO();
  const dias=lecturas.map(l=>l.modificada).filter(Boolean).map(ms=>{const d=new Date(ms);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');});
  const limite=new Date();limite.setDate(limite.getDate()-14);
  const minimo=limite.getFullYear()+'-'+String(limite.getMonth()+1).padStart(2,'0')+'-'+String(limite.getDate()).padStart(2,'0');
  const plausibles=dias.filter(d=>d<=hoy&&d>=minimo).sort();
  el('capHoy').value=plausibles.length?plausibles[plausibles.length-1]:hoy;
}

// Se llama al cambiar el día de la captura.
export function cambiarHoyCaptura(){diaManual=true;if(lecturas.length)interpretar();}

// "Alvaro Piz*" → "Alvaro Piz"; un número tapado queda como "Yape *** *** 796".
function descripcionDe(nombre){
  if(!nombre)return 'Yape';
  if(nombre.startsWith('*'))return 'Yape '+nombre;
  return nombre.replace(/[\s*]+$/,'')||'Yape';
}

function opcionesCategoria(actual){
  const nombres=(datos.categorias||[]).map(c=>c[0]).filter(Boolean);
  if(actual&&!nombres.includes(actual))nombres.unshift(actual);
  return `<option value=""${actual?'':' selected'}>Categoría</option>`+nombres.map(n=>`<option value="${escAttr(n)}"${n===actual?' selected':''}>${escHtml(cleanName(n))}</option>`).join('');
}

function fechaDeCaptura(iso){
  const [y,m,d]=iso.split('-').map(Number);
  return new Date(y,m-1,d).toLocaleDateString('es-PE',{weekday:'short',day:'numeric',month:'short',year:'numeric'}).replace(/\./g,'').replace(/,/g,'');
}

function pintarCaptura(){
  const lista=el('capLista'),pie=el('capPie'),aviso=el('capResumen');
  if(!filas.length){
    lista.innerHTML='';
    pie.hidden=true;
    aviso.hidden=true;
    el('capTodasCaja').hidden=true;
    return;
  }
  lista.innerHTML=filas.map(f=>{
    const avisos=[];
    if(f.repetido)avisos.push(`<span class="cap-aviso dup">Ya tienes «${escHtml(f.repetido.descripcion)}» de ${escHtml(fmt(f.monto))} ese día (${escHtml(f.repetido.cuenta)}). Por eso está sin marcar.</span>`);
    if(f.dudas.includes('nombre'))avisos.push('<span class="cap-aviso">No se leyó el nombre: escríbelo.</span>');
    if(f.dudas.includes('monto'))avisos.push('<span class="cap-aviso err">No se leyó el monto: escríbelo.</span>');
    return `<div class="cap-fila${f.repetido?' repetida':''}${f.marcada?'':' sin-marcar'}" data-i="${f.id}">
      <label class="cap-check" aria-label="Importar este gasto"><input type="checkbox" data-c="marcada"${f.marcada?' checked':''}></label>
      <div class="cap-datos">
        <div class="cap-linea cap-l1">
          <input class="sel" type="text" data-c="descripcion" value="${escAttr(f.descripcion)}" aria-label="Descripción" maxlength="80" autocomplete="off">
          <input class="sel" type="number" step="0.01" min="0" inputmode="decimal" data-c="monto" value="${f.monto===null?'':escAttr(String(f.monto))}" aria-label="Monto en soles" placeholder="S/">
        </div>
        <div class="cap-linea cap-l2">
          <select class="sel${f.categoria?'':' falta'}" data-c="categoria" aria-label="Categoría">${opcionesCategoria(f.categoria)}</select>
          <input class="sel" type="date" data-c="fecha" value="${escAttr(f.fecha)}" aria-label="Fecha">
        </div>
        <small class="cap-hora">${f.relativa?`Yape dice «${escHtml(f.fechaTexto)}» → `:''}${escHtml(fechaDeCaptura(f.fecha))} · ${escHtml(f.hora)}</small>
        ${avisos.join('')}
      </div>
    </div>`;
  }).join('');
  const partes=[];
  if(resumen.detectado.length)partes.push('Detectado → '+resumen.detectado.join(', '));
  if(resumen.ingresos)partes.push(`${resumen.ingresos} ingreso${resumen.ingresos===1?'':'s'} (importe negro) no se ${resumen.ingresos===1?'importa':'importan'}`);
  if(resumen.repetidas)partes.push(`${resumen.repetidas} fila${resumen.repetidas===1?'':'s'} repetida${resumen.repetidas===1?'':'s'} entre capturas ${resumen.repetidas===1?'se unió':'se unieron'}`);
  if(resumen.ilegibles)partes.push(`${resumen.ilegibles} fila${resumen.ilegibles===1?'':'s'} sin fecha legible ${resumen.ilegibles===1?'se omitió':'se omitieron'}`);
  aviso.textContent=partes.join(' · ');
  aviso.hidden=!partes.length;
  pie.hidden=false;
  el('capTodasCaja').hidden=false;
  actualizarPie();
}

function actualizarPie(){
  const marcadas=filas.filter(f=>f.marcada);
  const total=marcadas.reduce((s,f)=>s+Math.round((Number(f.monto)||0)*100),0)/100;
  const sinCategoria=marcadas.filter(f=>!f.categoria).length;
  el('capTotal').textContent=marcadas.length?`${marcadas.length} gasto${marcadas.length===1?'':'s'} · ${fmt(total)}`:'Ningún gasto marcado';
  const boton=el('capGuardar');
  boton.textContent=marcadas.length?`Guardar ${marcadas.length} gasto${marcadas.length===1?'':'s'}`:'Guardar';
  boton.disabled=!marcadas.length||guardando;
  el('capFalta').textContent=sinCategoria?`${sinCategoria} sin categoría`:'';
  el('capFalta').hidden=!sinCategoria;
}

// Edición de la lista: un solo oyente para todas las filas.
function escucharCaptura(){
  const lista=el('capLista');
  if(!lista||lista.dataset.listo)return;
  lista.dataset.listo='1';
  lista.addEventListener('input',manejarCambio);
  lista.addEventListener('change',manejarCambio);
}

function manejarCambio(e){
  const campo=e.target.dataset?.c;
  if(!campo)return;
  const fila=e.target.closest('.cap-fila');
  const f=filas[Number(fila?.dataset.i)];
  if(!f)return;
  if(campo==='marcada'){f.marcada=e.target.checked;fila.classList.toggle('sin-marcar',!f.marcada);}
  else if(campo==='monto'){f.monto=e.target.value===''?null:Number(e.target.value);}
  else if(campo==='categoria'){f.categoria=e.target.value;e.target.classList.toggle('falta',!f.categoria);}
  else if(campo==='fecha'){f.fecha=e.target.value;}
  else f.descripcion=e.target.value;
  actualizarPie();
}

// Pone una categoría a todos los gastos marcados que aún no tienen.
export function categoriaParaFaltantes(sel){
  const c=sel.value;
  if(!c)return;
  for(const f of filas)if(f.marcada&&!f.categoria)f.categoria=c;
  sel.value='';
  pintarCaptura();
}

function validarFilas(marcadas){
  const hoy=hoyISO(),limite=String(Number(hoy.slice(0,4))+1);
  for(const f of marcadas){
    if(!(Number(f.monto)>0))return 'Hay un gasto sin monto válido.';
    if(!f.descripcion.trim())return 'Hay un gasto sin descripción.';
    if(!f.categoria)return 'Elige la categoría de todos los gastos marcados.';
    if(!/^\d{4}-\d{2}-\d{2}$/.test(f.fecha)||f.fecha<'2000-01-01'||f.fecha.slice(0,4)>limite)return 'Revisa la fecha de «'+f.descripcion.trim()+'».';
  }
  return null;
}

async function guardarCaptura__base(){
  if(guardando||procesando)return;
  try{validarCuentasDisponibles();}catch(e){toast(e.message,'error');return;}
  const marcadas=filas.filter(f=>f.marcada);
  if(!marcadas.length){toast('Marca al menos un gasto','error');return;}
  const problema=validarFilas(marcadas);
  if(problema){toast(problema,'error');return;}
  const cuenta=el('capCuenta').value;
  if(!cuenta){toast('Elige la cuenta','error');return;}
  const cuerpos=marcadas.map(f=>{
    const [yy,mm,dd]=f.fecha.split('-');
    return {fecha:buildFechaISO(yy,mm,dd,f.hora),descripcion:f.descripcion.trim(),categoria:f.categoria,tipo:'Gasto',monto:Math.round(Number(f.monto)*100)/100,cuenta,
      moneda_original:null,monto_original:null,tc:null,tc_fuente:null,moneda_destino:null,monto_destino:null};
  });
  guardando=true;
  el('capGuardar').disabled=true;
  el('capGuardar').textContent='Guardando…';
  const usuario=sessionUserId();
  try{
    // Una sola petición: o entran todos o no entra ninguno.
    const creadas=await sbInsert('transacciones',cuerpos);
    if(sessionUserId()!==usuario)throw new Error('La sesión cambió durante el guardado.');
    const ids=creadas.map(r=>r.id);
    guardando=false;
    cerrarCaptura();
    ofrecerDeshacer(`${ids.length} gasto${ids.length===1?'':'s'} importado${ids.length===1?'':'s'}`,async()=>{for(const id of ids)await sbDelete('transacciones',id);});
    // Ya está guardado: si falla la recarga no es un error del guardado.
    try{await cargar({silencioso:true});}
    catch(e){toast('Se guardaron los gastos, pero no se pudo actualizar la lista. Pulsa Actualizar.','error');}
  }catch(e){
    toast(e.message||'No se pudo guardar','error');
  }finally{
    guardando=false;
    if(el('modalCaptura').classList.contains('active'))actualizarPie();
  }
}
export const guardarCaptura=guardedOnce(guardarCaptura__base);
