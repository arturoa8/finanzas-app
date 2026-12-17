// La entrada "sube y aparece" de las páginas, aplicada a una lista que se
// acaba de volver a dibujar por un filtro (categoría, Gastos, Ingresos…).
// Solo anima los primeros bloques, en cascada de 45 ms: lo de más abajo está
// fuera de pantalla y ya tiene su propia entrada al hacer scroll. No retrasa
// nada: la lista nueva ya está puesta y se puede tocar desde el primer momento.
const PRIMEROS=8;

export function animarEntrada(contenedor){
  if(!contenedor||globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches)return;
  const hijos=[...contenedor.children].slice(0,PRIMEROS);
  hijos.forEach((h,i)=>{
    h.classList.remove('rd-entra');
    void h.offsetWidth;            // reinicia la animación si ya estaba
    h.style.setProperty('--i',String(i));
    h.classList.add('rd-entra');
    h.addEventListener('animationend',e=>{if(e.animationName==='rdSube')h.classList.remove('rd-entra');},{once:true});
  });
}
