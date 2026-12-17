// SOLO DURANTE LA PRUEBA DEL REDISEÑO. Pone un interruptor "Actual · Nuevo"
// para comparar la misma pantalla con y sin css/rediseno.css (la elección se
// guarda en este navegador). La tecla D también alterna.
// Si el rediseño se queda: borrar este archivo y su <script> en index.html.
// Si no se queda: borrar también css/rediseno.css y su <link>.
(function(){
  var CLAVE='rediseno-preview';
  var hoja=document.getElementById('hojaRediseno');
  if(!hoja)return;
  var activo=localStorage.getItem(CLAVE)!=='0';

  var estilo=document.createElement('style');
  estilo.textContent=
    '.rd-toggle{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(100px + env(safe-area-inset-bottom));z-index:150;'+
    'display:flex;gap:2px;padding:3px;border-radius:999px;background:rgba(20,20,24,.88);border:1px solid rgba(255,255,255,.14);'+
    'box-shadow:0 10px 30px rgba(0,0,0,.6);font:600 11px/1 -apple-system,BlinkMacSystemFont,sans-serif;-webkit-backdrop-filter:blur(16px);backdrop-filter:blur(16px)}'+
    '.rd-toggle button{all:unset;cursor:pointer;padding:7px 12px;border-radius:999px;color:#a3a3ad;letter-spacing:.02em;transition:background-color .3s cubic-bezier(.32,.72,0,1),color .3s cubic-bezier(.32,.72,0,1)}'+
    '.rd-toggle button[aria-pressed="true"]{background:#f5f5f7;color:#050505}'+
    '@media(min-width:1050px){.rd-toggle{bottom:24px;left:auto;right:120px;transform:none}}';
  document.head.appendChild(estilo);

  var caja=document.createElement('div');
  caja.className='rd-toggle';caja.setAttribute('role','group');caja.setAttribute('aria-label','Comparar diseño');
  caja.innerHTML='<button type="button" data-v="0">Actual</button><button type="button" data-v="1">Nuevo</button>';

  function aplicar(){
    hoja.disabled=!activo;
    caja.querySelectorAll('button').forEach(function(b){b.setAttribute('aria-pressed',String((b.dataset.v==='1')===activo));});
    localStorage.setItem(CLAVE,activo?'1':'0');
  }
  caja.addEventListener('click',function(e){
    var b=e.target.closest('button');if(!b)return;
    activo=b.dataset.v==='1';aplicar();
  });
  document.addEventListener('keydown',function(e){
    if(e.key!=='d'&&e.key!=='D')return;
    var t=e.target;if(t&&(t.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))return;
    activo=!activo;aplicar();
  });
  aplicar();
  document.body.appendChild(caja);
})();
