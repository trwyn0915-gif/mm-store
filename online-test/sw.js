const CACHE="mm-world-shell-v634";
const SHELL=[
 "./assets/mm-eat-user-reference.png?v=532",
 "./assets/food-icons-user-atlas.png?v=507",
 "./","./index.html","./manifest.webmanifest","./click.wav","./assets/ui/mm-world-play.webp?v=2","./assets/ui/mm-world-play.png",
 "./assets/ui/mm-world-jump.webp?v=1",
 "./assets/mm-dirt-road-test.png?v=370","./assets/mm-touch-hand.svg",
 "./assets/mm-burger-hud.webp","./assets/mm-heart-hud.webp",
 "./assets/mm-punch-fist-v2.svg?v=492",
 "./assets/kaykit-forest-models.glb.gz?v=547",
 "./assets/grass-ground.webp?v=147","./assets/mm-beach-sand.jpg?v=1"
];
// A single unavailable optional image must not prevent the entire offline shell installing.
self.addEventListener("install",event=>event.waitUntil((async()=>{
 const cache=await caches.open(CACHE);
 await Promise.allSettled(SHELL.map(async url=>{
  const response=await fetch(url,{cache:"reload"});
  if(!response.ok)throw new Error("Precache failed: "+url+" ("+response.status+")");
  await cache.put(url,response);
 }));
 await self.skipWaiting();
})()));
self.addEventListener("activate",event=>event.waitUntil((async()=>{
 const keys=await caches.keys();
 await Promise.all(keys.filter(key=>key.startsWith("mm-world-shell-")&&key!==CACHE).map(key=>caches.delete(key)));
 await self.clients.claim();
})()));
self.addEventListener("fetch",event=>{
 const request=event.request;
 const url=new URL(request.url);
 if(request.method!=="GET"||url.origin!==location.origin)return;
 // Prefer a fresh network response; use the last known good copy only when offline.
 event.respondWith((async()=>{
  try{
   const freshRequest=new Request(request,{cache:"no-cache"});
   const response=await fetch(freshRequest);
   if(response.ok&&response.status===200&&request.method==="GET"){
    const cache=await caches.open(CACHE);
    await cache.put(request,response.clone()).catch(error=>console.warn("MM WORLD cache write skipped:",error));
   }
   return response;
  }catch(error){
   const cached=await caches.match(request);
   if(cached)return cached;
   if(request.mode==="navigate"){
    const shell=await caches.match("./index.html");
    if(shell)return shell;
   }
   throw error;
  }
 })());
});
