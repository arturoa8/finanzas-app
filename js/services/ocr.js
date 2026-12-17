// Lector de texto (OCR) que corre dentro del navegador: Tesseract.js en
// WebAssembly, servido desde vendor/tesseract/ (nada sale a internet, y las
// capturas no se envían a ningún servidor).
//
// Se carga solo al leer una captura: la primera vez baja unos 6 MB (lector +
// idioma español) y el idioma queda guardado en el navegador. El lector corre
// en un Web Worker, así que la pantalla no se congela.
import {esTextoRojo,esFondoClaro,realzarContraste} from '../modules/captura-lectura.js';

const BASE=new URL('../../vendor/tesseract/',import.meta.url);
const ANCHO_MAXIMO=1500;

let lector=null,cargandoLector=null;

// ¿Este navegador ejecuta WebAssembly con SIMD? Si no, se usa el build sin SIMD.
function haySimd(){
  try{
    return typeof WebAssembly==='object'&&WebAssembly.validate(new Uint8Array([0,97,115,109,1,0,0,0,1,5,1,96,0,1,123,3,2,1,0,10,10,1,8,0,65,0,253,15,253,98,11]));
  }catch(e){return false;}
}

export function prepararLector(alProgreso){
  if(lector)return Promise.resolve(lector);
  if(cargandoLector)return cargandoLector;
  cargandoLector=(async()=>{
    const Tesseract=(await import(new URL('tesseract.esm.min.js',BASE).href)).default;
    const w=await Tesseract.createWorker('spa',1,{
      workerPath:new URL('worker.min.js',BASE).href,
      corePath:new URL(haySimd()?'tesseract-core-simd-lstm.wasm.js':'tesseract-core-lstm.wasm.js',BASE).href,
      langPath:BASE.href.replace(/\/$/,''),
      logger:m=>{if(alProgreso)alProgreso(m);}
    });
    lector=w;
    return w;
  })().finally(()=>{cargandoLector=null;});
  return cargandoLector;
}

export async function liberarLector(){
  const w=lector;
  lector=null;
  if(w)try{await w.terminate();}catch(e){/* ya cerrado */}
}

async function cargarImagen(archivo){
  if(typeof createImageBitmap==='function'){
    try{return await createImageBitmap(archivo);}catch(e){/* se prueba con <img> */}
  }
  const url=URL.createObjectURL(archivo);
  try{
    const img=new Image();
    img.src=url;
    await img.decode();
    return img;
  }finally{URL.revokeObjectURL(url);}
}

// Lee una captura. Devuelve las palabras con su posición, el ancho de la
// imagen leída y una función que dice si un importe está en rojo (para
// distinguir gastos de ingresos sin depender de que el OCR lea bien el "-").
export async function leerCapturaImagen(archivo,alProgreso){
  const imagen=await cargarImagen(archivo);
  const origenAncho=imagen.width,origenAlto=imagen.height;
  if(!origenAncho||!origenAlto)throw new Error('No se pudo abrir la imagen');
  const escala=Math.min(1,ANCHO_MAXIMO/origenAncho);
  const ancho=Math.round(origenAncho*escala),alto=Math.round(origenAlto*escala);
  const lienzo=document.createElement('canvas');
  lienzo.width=ancho;lienzo.height=alto;
  const ctx=lienzo.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(imagen,0,0,ancho,alto);
  if(imagen.close)imagen.close();

  // El OCR lee una copia con más contraste (la fecha de Yape es gris claro y
  // se le escapa); el color del importe se sigue midiendo en la original.
  let paraOcr=lienzo;
  try{
    const datosOriginal=ctx.getImageData(0,0,ancho,alto);
    if(esFondoClaro(datosOriginal.data)){
      paraOcr=document.createElement('canvas');
      paraOcr.width=ancho;paraOcr.height=alto;
      realzarContraste(datosOriginal.data);
      paraOcr.getContext('2d').putImageData(datosOriginal,0,0);
    }
  }catch(e){paraOcr=lienzo;}

  const w=await prepararLector(alProgreso);
  const resultado=await w.recognize(paraOcr,{},{blocks:true});
  const palabras=[];
  for(const b of resultado.data.blocks||[])for(const p of b.paragraphs||[])for(const l of p.lines||[])for(const x of l.words||[])
    palabras.push({t:x.text,c:x.confidence,x0:x.bbox.x0,y0:x.bbox.y0,x1:x.bbox.x1,y1:x.bbox.y1});

  const esRojo=caja=>{
    const x=Math.max(0,Math.floor(caja.x0)),y=Math.max(0,Math.floor(caja.y0));
    const w2=Math.min(ancho-x,Math.ceil(caja.x1-caja.x0)),h2=Math.min(alto-y,Math.ceil(caja.y1-caja.y0));
    if(w2<=0||h2<=0)return null;
    try{return esTextoRojo(ctx.getImageData(x,y,w2,h2).data);}catch(e){return null;}
  };
  return {palabras,ancho,esRojo};
}
