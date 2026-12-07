const CACHE="mm-world-shell-v592";
const SHELL=["./assets/mm-eat-user-reference.png?v=532","./assets/food-icons-user-atlas.png?v=507","./","./index.html","./manifest.webmanifest","./click.wav","./assets/mm-dirt-road-test.png?v=370","./assets/mm-touch-hand.svg","./assets/mm-burger-hud.webp","./assets/mm-eat-user-reference.png?v=532","./assets/mm-heart-hud.webp","./assets/mm-punch-fist-v2.svg?v=492","./assets/kaykit-forest-models.glb.gz?v=547","./assets/grass-ground.webp?v=147","./assets/mm-beach-sand.jpg?v=1","./assets/mm-cartoon-dirt-road.svg?v=590"];
self.addEventListener("install",event=>event.waitUntil(caches.open(CACHE).then(c=>c.addAll(SHELL)).then(()=>self.skipWaiting())));
self.addEventListener("activate",event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener("fetch",event=>{
 const u=new URL(event.request.url);
 if(event.request.method!=="GET"||u.origin!==location.origin)return;
 if(event.request.mode==="navigate"||u.pathname.endsWith("/index.html")){
  event.respondWith(fetch(new Request(event.request,{cache:"no-store"})).then(res=>{
   if(res.ok)caches.open(CACHE).then(c=>c.put(event.request,res.clone()));
   return res;
  }).catch(()=>caches.match(event.request).then(hit=>hit||caches.match("./index.html"))));
  return;
 }
 event.respondWith(caches.match(event.request).then(hit=>hit||fetch(event.request).then(res=>{
  if(res.ok&&u.pathname.includes("/online-test/"))caches.open(CACHE).then(c=>c.put(event.request,res.clone()));
  return res;
 })));
});