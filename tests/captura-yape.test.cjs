// Importar capturas: lectura de las palabras del OCR, unión de capturas,
// gastos repetidos y categoría sugerida. Datos ficticios, sin red ni navegador.
// La zona horaria del proceso es Tokio a propósito: los días se cuentan en Lima.
process.env.TZ='Asia/Tokyo';
const assert=require('node:assert/strict');
const {entornoPrueba,modulo}=require('./helpers/app-root.cjs');
entornoPrueba();

const ANCHO=1186;

// Palabra del OCR con su caja.
const pal=(t,x0,y0,x1,y1,c=92)=>({t,c,x0,y0,x1,y1});

// Una fila de la lista de Yape, con la geometría de una captura de iPhone:
// nombre arriba a la izquierda, importe a la derecha, fecha debajo.
// base = y del nombre. Cada fila ocupa ~190 px.
function fila(base,{nombre,importe,fecha,menos=true,ruido=false}){
  const out=[];
  if(nombre){
    let x=45;
    for(const w of nombre.split(' ')){out.push(pal(w,x,base,x+w.length*16,base+33));x+=w.length*16+14;}
  }
  if(importe!==undefined){
    if(menos)out.push(pal('-',943,base+51,957,base+55,88));
    if(typeof importe==='string')out.push(pal(importe,983,base+33,1139,base+73,55));
    else{out.push(pal('S/',973,base+33,1011,base+73,84));out.push(pal(importe.toFixed(2),1023,base+34,1139,base+66,96));}
  }
  // Fecha y hora, como las lee el OCR: una palabra por trozo.
  const [dia,hora,ap]=fecha;
  let x=45;
  for(const w of dia.split(' ')){out.push(pal(w,x,base+70,x+w.length*14,base+105,96));x+=w.length*14+14;}
  out.push(pal(hora,x,base+70,x+80,base+98,96));x+=94;
  out.push(pal(ap,x,base+77,x+40,base+105,96));
  if(ruido){
    // Basura típica: baja confianza, o una raya de 2 px de ancho.
    out.push(pal('os',124,base+68,127,base+72,44));
    out.push(pal('“19',224,base+35,245,base+66,49));
    out.push(pal('|',130,base+100,132,base+104,89));
  }
  return out;
}
const encabezado=[pal('1:41',149,71,232,105,95),pal('ma',249,72,299,105,41),pal('Movimientos',160,194,410,227,87),pal('Diciembre',47,282,279,321,96),pal('2026',294,285,413,321,97)];

// Rojo (gasto) o negro (ingreso) según el importe: la prueba decide por monto.
const rojoSi=montos=>caja=>{
  // Cada fila usa un importe distinto: se busca por su altura.
  for(const [y,rojo] of montos)if(caja.y0<=y&&y<=caja.y1)return rojo;
  return null;
};

(async()=>{
  const [L,{datos}]=await Promise.all([modulo('modules/captura-lectura.js'),modulo('state.js')]);
  const casos=[
    ['Importe: acepta miles y decimales, rechaza lo que no es un importe',()=>{
      assert.equal(L.importeDeTexto('- S/ 44.40'),44.4);
      assert.equal(L.importeDeTexto('S/10.00'),10);
      assert.equal(L.importeDeTexto('S/ 1,250.00'),1250);
      assert.equal(L.importeDeTexto('S/ 1.250,50'),1250.5);
      assert.equal(L.importeDeTexto('S/ 1O.00'),10,'una O dentro de la cifra es un cero');
      assert.equal(L.importeDeTexto('S/ S.00'),null,'un 5 leído como S no se inventa');
      assert.equal(L.importeDeTexto('S/ 5'),null,'sin decimales no es un importe de Yape');
      assert.equal(L.importeDeTexto(''),null);
      assert.equal(L.importeDeTexto('S/ 0.00'),null);
    }],
    ['sumarDiasISO cruza meses y años',()=>{
      assert.equal(L.sumarDiasISO('2026-03-01',-1),'2026-02-28');
      assert.equal(L.sumarDiasISO('2027-01-01',-1),'2026-12-31');
      assert.equal(L.sumarDiasISO('2026-12-13',-2),'2026-12-11');
    }],
    ['Lee fechas relativas y absolutas, y separa gastos de ingresos por el color',()=>{
      const p=[...encabezado,
        ...fila(420,{nombre:'Cafe Prueba',importe:44.4,fecha:['Ayer','10:31','pm']}),
        ...fila(610,{nombre:'Maria Lop*',importe:13.2,fecha:['Hoy','9:15','am']}),
        ...fila(800,{nombre:'Pedro Ram*',importe:55,menos:false,fecha:['09 dic. 2026 -','3:24','pm']}),
        ...fila(990,{nombre:'Tienda Demo',importe:14.9,fecha:['10 dic. 2026 -','12:05','pm']})
      ];
      // y del importe = base+33..base+73
      const r=L.leerMovimientosYape(p,{ancho:ANCHO,hoy:'2026-12-13',esRojo:rojoSi([[453,true],[643,true],[833,false],[1023,true]])});
      assert.equal(r.ingresos,1,'el importe negro es ingreso y no entra');
      assert.equal(r.ilegibles,0);
      assert.deepEqual(r.filas.map(f=>[f.fecha,f.hora,f.nombre,f.monto]),[
        ['2026-12-12','10:31 p. m.','Cafe Prueba',44.4],
        ['2026-12-13','9:15 a. m.','Maria Lop*',13.2],
        ['2026-12-10','12:05 p. m.','Tienda Demo',14.9]
      ]);
      assert.equal(r.filas[2].minutos,12*60+5,'12 pm es mediodía');
      assert.ok(r.filas.every(f=>f.tipo==='Gasto'&&f.dudas.length===0));
    }],
    ['Sin color disponible, el signo menos decide',()=>{
      const p=[...fila(420,{nombre:'Gasto Uno',importe:5,fecha:['Ayer','8:20','pm']}),...fila(610,{nombre:'Ingreso Uno',importe:7,menos:false,fecha:['Ayer','8:21','pm']})];
      const r=L.leerMovimientosYape(p,{ancho:ANCHO,hoy:'2026-12-13'});
      assert.deepEqual(r.filas.map(f=>f.nombre),['Gasto Uno']);
      assert.equal(r.ingresos,1);
    }],
    ['El ruido del OCR no ensucia el nombre ni la fecha',()=>{
      const p=[...encabezado,...fila(420,{nombre:'Luz Demo*',importe:20,fecha:['05 dic. 2026 -','8:46','pm'],ruido:true})];
      const r=L.leerMovimientosYape(p,{ancho:ANCHO,hoy:'2026-12-13',esRojo:()=>true});
      assert.equal(r.filas.length,1);
      assert.equal(r.filas[0].nombre,'Luz Demo*');
      assert.equal(r.filas[0].fecha,'2026-12-05');
      assert.equal(r.filas[0].monto,20);
    }],
    ['Importe pegado ("S/10.00") y nombre faltante quedan marcados para revisar',()=>{
      const p=[
        ...fila(420,{nombre:'Ana Test*',importe:'S/10.00',fecha:['Ayer','7:00','pm']}),
        ...fila(610,{importe:3,fecha:['Ayer','6:00','pm']}),
        ...fila(800,{nombre:'Raro Demo',importe:'S/ S.00',fecha:['Ayer','5:00','pm']})
      ];
      const r=L.leerMovimientosYape(p,{ancho:ANCHO,hoy:'2026-12-13',esRojo:()=>true});
      assert.equal(r.filas[0].monto,10);
      assert.deepEqual(r.filas[1].dudas,['nombre']);
      assert.equal(r.filas[1].nombre,'');
      assert.equal(r.filas[2].monto,null);
      assert.deepEqual(r.filas[2].dudas,['monto']);
    }],
    ['Un número tapado se rescata por su final',()=>{
      const p=[pal('»*E>*',45,420,160,453,30),pal('*XE*',175,420,260,453,30),pal('796',276,420,330,453,40),...fila(420,{importe:5,fecha:['Ayer','8:20','pm']})];
      const r=L.leerMovimientosYape(p,{ancho:ANCHO,hoy:'2026-12-13',esRojo:()=>true});
      assert.equal(r.filas[0].nombre,'*** *** 796');
      const solo=L.leerMovimientosYape([pal('796',45,420,120,453,90),...fila(420,{importe:5,fecha:['Ayer','8:20','pm']})],{ancho:ANCHO,hoy:'2026-12-13',esRojo:()=>true});
      assert.equal(solo.filas[0].nombre,'*** *** 796');
    }],
    ['Una fila cortada abajo (sin fecha) no se inventa',()=>{
      const p=[...fila(420,{nombre:'Completa',importe:9,fecha:['Ayer','7:00','pm']}),pal('Pablo',47,610,153,643),pal('Ber*',169,611,252,643),pal('S/',978,660,1138,700,7)];
      const r=L.leerMovimientosYape(p,{ancho:ANCHO,hoy:'2026-12-13',esRojo:()=>true});
      assert.deepEqual(r.filas.map(f=>f.nombre),['Completa']);
    }],
    ['La barra de estado ("1:41") no cuenta como una fila',()=>{
      const r=L.leerMovimientosYape([...encabezado,pal('pm',500,71,540,105,90)],{ancho:ANCHO,hoy:'2026-12-13'});
      assert.equal(r.filas.length,0);
    }],
    ['Dos capturas que se solapan se unen y se queda la lectura con nombre',()=>{
      const a=[{tipo:'Gasto',fecha:'2026-12-12',hora:'8:20 p. m.',minutos:1220,nombre:'',monto:5,dudas:['nombre']},{tipo:'Gasto',fecha:'2026-12-12',hora:'9:15 p. m.',minutos:1275,nombre:'Alba Test*',monto:13.2,dudas:[]}];
      const b=[{tipo:'Gasto',fecha:'2026-12-12',hora:'8:20 p. m.',minutos:1220,nombre:'*** *** 796',monto:5,dudas:[]},{tipo:'Gasto',fecha:'2026-12-11',hora:'1:00 p. m.',minutos:780,nombre:'Otro',monto:2,dudas:[]}];
      const u=L.unirLecturasYape([a,b]);
      assert.equal(u.repetidas,1);
      assert.deepEqual(u.filas.map(f=>f.nombre),['Alba Test*','*** *** 796','Otro'],'más reciente primero');
      assert.deepEqual(u.filas[1].dudas,[]);
      // Dos compras iguales a distinta hora siguen siendo dos.
      const dos=L.unirLecturasYape([[{...a[1]},{...a[1],hora:'9:16 p. m.',minutos:1276}]]);
      assert.equal(dos.filas.length,2);
    }],
    ['Gastos que ya tienes: mismo monto y mismo día en Lima, sin importar la hora',()=>{
      const tx=[
        // 03:15 UTC del 13 = 22:15 del 12 en Lima
        ['2026-12-13T03:15:00.000Z','Cafe','Comer afuera','Gasto',44.4,'Yape','id1'],
        ['2026-12-12T15:00:00.000Z','Algo','Compras','Ingreso',13.2,'Yape','id2'],
        ['2026-12-12T15:00:00.000Z','Otro monto','Compras','Gasto',99,'Yape','id3']
      ];
      const filas=[
        {fecha:'2026-12-12',monto:44.4},{fecha:'2026-12-12',monto:13.2},{fecha:'2026-12-13',monto:44.4},{fecha:'2026-12-12',monto:null}
      ];
      L.marcarGastosRepetidos(filas,tx);
      assert.deepEqual(filas[0].repetido,{descripcion:'Cafe',cuenta:'Yape'});
      assert.equal(filas[1].repetido,undefined,'un ingreso con el mismo monto no es el mismo gasto');
      assert.equal(filas[2].repetido,undefined,'otro día');
      assert.equal(filas[3].repetido,undefined);
    }],
    ['Categoría: historial primero, luego palabras clave, y solo si existe en tu catálogo',()=>{
      const cats=[['Comer afuera','#f00'],['Compras','#0f0'],['Familia','#00f']];
      const tx=[
        ['2026-12-01T15:00:00Z','Maria Lopez','Familia','Gasto',10,'Yape','a'],
        ['2026-11-01T15:00:00Z','Maria Lopez','Familia','Gasto',10,'Yape','b'],
        ['2026-10-01T15:00:00Z','Maria Lopez','Compras','Gasto',10,'Yape','c']
      ];
      assert.equal(L.sugerirCategoriaCaptura('Maria Lop*',tx,cats),'Familia','la más repetida con ese nombre');
      assert.equal(L.sugerirCategoriaCaptura('Kfc007 Camacho',tx,cats),'Comer afuera','palabra clave');
      assert.equal(L.sugerirCategoriaCaptura('Uber Trip',tx,cats),'','Auto no existe en este catálogo');
      assert.equal(L.sugerirCategoriaCaptura('Persona Nueva*',tx,cats),'');
      assert.equal(L.sugerirCategoriaCaptura('',tx,cats),'');
    }],
    ['Cada fila recuerda qué decía Yape ("Ayer") y a qué día equivale',()=>{
      const p=[...fila(420,{nombre:'Uno',importe:5,fecha:['Ayer','8:20','pm']}),...fila(610,{nombre:'Dos',importe:6,fecha:['10 dic. 2026 -','7:11','pm']})];
      const r=L.leerMovimientosYape(p,{ancho:ANCHO,hoy:'2026-12-13',esRojo:()=>true});
      assert.deepEqual(r.filas.map(f=>[f.fecha,f.relativa,f.fechaTexto]),[['2026-12-12',true,'Ayer'],['2026-12-10',false,'10 dic. 2026']]);
      // Con otro día de captura, «Ayer» cambia; la fecha escrita no.
      const r2=L.leerMovimientosYape(p,{ancho:ANCHO,hoy:'2026-12-20',esRojo:()=>true});
      assert.deepEqual(r2.filas.map(f=>f.fecha),['2026-12-19','2026-12-10']);
    }],
    ['Reconoce la app de la captura: Yape por su texto, otra app se rechaza',()=>{
      const t=(...xs)=>xs.map((x,i)=>pal(x,40,100+i*40,300,130+i*40,90));
      assert.deepEqual(L.detectarAppCaptura(t('Buscar','en','Yape','Mostrar','saldo')),{app:'yape',seguro:true});
      assert.deepEqual(L.detectarAppCaptura(t('Yapear','Escanear','QR')),{app:'yape',seguro:true});
      assert.deepEqual(L.detectarAppCaptura(t('Movimientos','Diciembre','2026')),{app:'yape',seguro:false},'la lista no dice Yape: se supone por su forma');
      assert.equal(L.detectarAppCaptura(t('Plin','Movimientos')).app,'otra');
      assert.equal(L.detectarAppCaptura(t('Plin','Movimientos')).nombre,'Plin');
      assert.equal(L.detectarAppCaptura(t('BBVA','Mis','cuentas')).app,'otra');
      assert.equal(L.detectarAppCaptura(t('Yape','Plin')).app,'yape','si dice Yape gana Yape');
      assert.deepEqual(L.detectarAppCaptura([]),{app:'yape',seguro:false});
    }],
    ['Color del importe: rojo de Yape contra negro',()=>{
      const px=(r,g,b,n)=>{const a=new Uint8ClampedArray(n*4);for(let i=0;i<n;i++){a[i*4]=r;a[i*4+1]=g;a[i*4+2]=b;a[i*4+3]=255;}return a;};
      const mezcla=(a,b)=>{const o=new Uint8ClampedArray(a.length+b.length);o.set(a);o.set(b,a.length);return o;};
      const blanco=px(255,255,255,500);
      assert.equal(L.esTextoRojo(mezcla(blanco,px(192,68,90,60))),true);
      assert.equal(L.esTextoRojo(mezcla(blanco,px(30,30,60,60))),false);
      assert.equal(L.esTextoRojo(blanco),null,'sin texto no se sabe');
      // Los bordes suavizados (rosados) no confunden: gana lo que más hay.
      assert.equal(L.esTextoRojo(mezcla(mezcla(blanco,px(240,200,210,100)),px(30,30,60,40))),false);
    }],
    ['Contraste: el gris claro de la fecha pasa a negro y solo si el fondo es claro',()=>{
      const px=(r,g,b,n)=>{const a=new Uint8ClampedArray(n*4);for(let i=0;i<n;i++){a[i*4]=r;a[i*4+1]=g;a[i*4+2]=b;a[i*4+3]=255;}return a;};
      const mezcla=(a,b)=>{const o=new Uint8ClampedArray(a.length+b.length);o.set(a);o.set(b,a.length);return o;};
      const claro=mezcla(px(255,255,255,2000),px(150,150,170,40));
      assert.equal(L.esFondoClaro(claro),true);
      assert.equal(L.esFondoClaro(px(20,20,30,500)),false,'modo oscuro: no se toca');
      assert.equal(L.esFondoClaro(new Uint8ClampedArray(0)),false);
      const r=L.realzarContraste(new Uint8ClampedArray(claro));
      assert.equal(r[0],255,'el blanco sigue blanco');
      assert.ok(r[2000*4]<100,'el gris de la fecha queda oscuro (menos de 100 de 255)');
      assert.equal(r[2000*4]===r[2000*4+1]&&r[2000*4+1]===r[2000*4+2],true,'queda en grises');
      assert.equal(r[3],255,'el alfa no cambia');
      const rojo=L.realzarContraste(px(192,68,90,4));
      assert.ok(rojo[0]<40,'el rojo de un gasto sigue siendo texto oscuro');
    }]
  ];
  let fallos=0;
  for(const [nombre,fn] of casos){
    try{fn();console.log('  ok  ',nombre);}
    catch(e){fallos++;console.log('  FALLA',nombre,'\n      ',e.message);}
  }
  if(fallos){console.log(`\n${fallos} caso(s) fallan`);process.exit(1);}
  console.log(`\nPASS: ${casos.length} casos de importar capturas.`);
})().catch(e=>{console.error(e);process.exit(1);});
