import fs from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {execFileSync} from "node:child_process";
const root=process.cwd(),out=path.join(root,"dist","MM-WORLD-OFFLINE");
await fs.rm(path.join(root,"dist"),{recursive:true,force:true});
await fs.mkdir(out,{recursive:true});
const copy=async(a,b)=>{await fs.mkdir(path.dirname(b),{recursive:true});await fs.copyFile(a,b)};
await fs.cp(path.join(root,"online-test/assets"),path.join(out,"assets"),{recursive:true});
await copy(path.join(root,"online/chat-bubble.js"),path.join(out,"chat-bubble.js"));
await copy(path.join(root,"online/survival-config.js"),path.join(out,"survival-config.js"));
await copy(path.join(root,"offline-build/offline.js"),path.join(out,"offline.js"));
let html=await fs.readFile(path.join(root,"online-test/index.html"),"utf8");
html=html.replace(/@import url\(['"]https:\/\/fonts\.googleapis\.com\/css2\?family=Vazirmatn[^'"]*['"]\);?/g,"");
html=html.replace(/<link rel="preconnect"[^>]*d2ol7oe51mr4n9\.cloudfront\.net[^>]*>/g,"");
html=html.replace(/<link rel="canonical"[^>]*>/g,"");
html=html.replace(/<meta property="og:url"[^>]*>/g,"");
html=html.replace(/<meta property="og:image"[^>]*>/g,'<meta property="og:image" content="./assets/mm-world-bg.svg">');
html=html.replace(/<meta name="twitter:image"[^>]*>/g,'<meta name="twitter:image" content="./assets/mm-world-bg.svg">');
html=html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/,"");
html=html.replace('import { createRipOnline } from "../online/multiplayer.js?v=79";','import { createRipOnline } from "./offline.js";');
html=html.replace('import { clearPreviousChatBubbles } from "../online/chat-bubble.js?v=1";','import { clearPreviousChatBubbles } from "./chat-bubble.js";');
html=html.replace('import { SUPABASE_URL } from "../online/config.js";','const SUPABASE_URL = location.origin;');
html=html.replace('from "../online/survival-config.js?v=2"','from "./survival-config.js"');
html=html.replaceAll('https://cdn.jsdelivr.net/npm/three@0.160.0/','./vendor/three/');
html=html.replaceAll('https://unpkg.com/three@0.160.0/','./vendor/three/');
html=html.replace('"three":"https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js"','"three":"./vendor/three/build/three.module.js"');
html=html.replace(/https:\/\/d2ol7oe51mr4n9\.cloudfront\.net\/user_3K50FCJs1msSTbBAWUvYyhaT9CO\/c5bc433d-5b35-4211-a9b1-7acb00254a4d\.png/g,"./assets/mm-world-logo.png");
html=html.replace(/https:\/\/d2ol7oe51mr4n9\.cloudfront\.net\/user_3K50FCJs1msSTbBAWUvYyhaT9CO\/989c167a-42e9-448e-a0ae-f05469ec1877\.mp4/g,"./assets/mm-world-intro.mp4");
html=html.replace(/https:\/\/d2ol7oe51mr4n9\.cloudfront\.net\/user_3K50FCJs1msSTbBAWUvYyhaT9CO\/b8d5d75a-f067-4429-ba90-a997026d2749\.mp3/g,"./assets/music/Purrple%20Cat%20-%20Butterfly-1.mp3");
html=html.replace(/https:\/\/d2ol7oe51mr4n9\.cloudfront\.net\/user_3K50FCJs1msSTbBAWUvYyhaT9CO\/9eacd5f7-3381-443f-9840-1234c4543fbd\.mp3/g,"./assets/music/Purrple%20Cat%20-%20Butterfly-1.mp3");
const remote=[
["https://cdn.3dassets.dev/assets/28750/v1/model.glb","./assets/models/shop-bank.glb"],
["https://cdn.3dassets.dev/assets/32734/v1/model.glb","./assets/models/shop-tailor.glb"],
["https://cdn.3dassets.dev/assets/28748/v1/model.glb","./assets/models/shop-grocery.glb"],
["https://polyfork.dev/cdn/herring-gull-base.glb","./assets/models/herring-gull.glb"],
["https://ncdbhxttxqxsygsbsyyc.supabase.co/functions/v1/mm-horse-assets?asset=paint","./assets/models/horse-paint.glb"],
["https://ncdbhxttxqxsygsbsyyc.supabase.co/functions/v1/mm-horse-assets?asset=shetland","./assets/models/horse-shetland.glb"],
["https://ncdbhxttxqxsygsbsyyc.supabase.co/functions/v1/mm-horse-assets?asset=appaloosa","./assets/models/horse-appaloosa.glb"],
["https://ncdbhxttxqxsygsbsyyc.supabase.co/functions/v1/mm-horse-assets?asset=western","./assets/models/horse-western.glb"],
["https://ncdbhxttxqxsygsbsyyc.supabase.co/functions/v1/mm-horse-assets?asset=race","./assets/models/horse-race.glb"],
["https://ncdbhxttxqxsygsbsyyc.supabase.co/functions/v1/mm-horse-assets?asset=stable","./assets/models/horse-stable.glb"]];
for(const [url,rel] of remote){
 const dest=path.join(out,rel);await fs.mkdir(path.dirname(dest),{recursive:true});
 const res=await fetch(url,{headers:{"user-agent":"MM-WORLD-offline-builder/1.0"}});
 if(!res.ok)throw new Error("Required game asset download failed ("+res.status+"): "+url);
 const bytes=Buffer.from(await res.arrayBuffer());
 if(bytes.length<128)throw new Error("Required game asset is unexpectedly small: "+url);
 await fs.writeFile(dest,bytes);html=html.split(url).join(rel);
}
const cloudAssets=[
["https://d2ol7oe51mr4n9.cloudfront.net/user_3K50FCJs1msSTbBAWUvYyhaT9CO/c5bc433d-5b35-4211-a9b1-7acb00254a4d.png","assets/mm-world-logo.png"],
["https://d2ol7oe51mr4n9.cloudfront.net/user_3K50FCJs1msSTbBAWUvYyhaT9CO/989c167a-42e9-448e-a0ae-f05469ec1877.mp4","assets/mm-world-intro.mp4"]];
for(const [url,rel] of cloudAssets){const dest=path.join(out,rel);await fs.mkdir(path.dirname(dest),{recursive:true});const res=await fetch(url);if(!res.ok)throw new Error("Required media download failed "+res.status);await fs.writeFile(dest,Buffer.from(await res.arrayBuffer()));}
html=html.replaceAll("https://flybrain.app/","#").replaceAll("https://rubika.ir/AnimalRush_MM","#").replaceAll("https://vinish.dev/free-3d-models/horses","#").replaceAll("https://mmworld.runs-at.dev/online-test/","#");
html=html.replace("<title>بازی جهان MM (MM WORLD) | بازی آنلاین تحت وب</title>","<title>بازی جهان MM (MM WORLD) | نسخه آفلاین</title>");
html=html.replace(/<meta name="description"[^>]*>/,'<meta name="description" content="نسخه آفلاین و تک‌نفره بازی جهان MM">');
html=html.replace("</head>","<style>.offline-ribbon{position:fixed;top:7px;right:8px;z-index:999999;background:#143b2a;border:1px solid #65d6a0;color:#d9ffea;border-radius:20px;padding:5px 10px;font:700 11px Tahoma;pointer-events:none}#chooseGoogle,#bankInteract,#bankTransfer{display:none!important}</style></head>");
html=html.replace("ادامه به‌صورت مهمان","شروع بازی آفلاین");
html=html.replace("<body>","<body><div class=\"offline-ribbon\">نسخه آفلاین · ذخیره محلی</div>");
await fs.writeFile(path.join(out,"index.html"),html);
const vendor=path.join(root,".offline-vendor");await fs.rm(vendor,{recursive:true,force:true});execFileSync("npm",["install","--prefix",vendor,"--no-save","--ignore-scripts","three@0.160.0"],{stdio:"inherit"});
await fs.cp(path.join(vendor,"node_modules/three"),path.join(out,"vendor/three"),{recursive:true});
await fs.rm(vendor,{recursive:true,force:true});
execFileSync("go",["build","-trimpath","-ldflags=-s -w","-o",path.join(out,"mmworld-server.exe"),path.join(root,"offline-build/server.go")],{stdio:"inherit",env:{...process.env,GOOS:"windows",GOARCH:"amd64",CGO_ENABLED:"0"}});
execFileSync("go",["build","-trimpath","-ldflags=-s -w","-o",path.join(out,"mmworld-server-linux"),path.join(root,"offline-build/server.go")],{stdio:"inherit",env:{...process.env,GOOS:"linux",GOARCH:"amd64",CGO_ENABLED:"0"}});
console.log("Portable local server binaries built and bundled.");
await fs.writeFile(path.join(out,"start.bat"),["@echo off","cd /d \"%~dp0\"","if not exist mmworld-server.exe (echo Offline server executable is missing.& pause & exit /b 1)","start \"MM WORLD Server\" /min \"%~dp0mmworld-server.exe\"","timeout /t 2 /nobreak >nul","start \"\" http://127.0.0.1:8765/","echo Keep this window open while playing.","pause",""].join("\r\n"));
await fs.writeFile(path.join(out,"start.sh"),["#!/bin/sh","cd \"$(dirname \"$0\")\"","chmod +x ./mmworld-server-linux","./mmworld-server-linux &","PID=$!","trap \"kill $PID 2>/dev/null\" EXIT","(sleep 1; xdg-open http://127.0.0.1:8765/ >/dev/null 2>&1 || true) &","wait $PID",""].join("\n"));
await fs.chmod(path.join(out,"start.sh"),0o755);
await fs.writeFile(path.join(out,"README-FA.txt"),["MM WORLD — نسخه آفلاین","","ویندوز: روی start.bat دوبار کلیک کنید.","لینوکس: فایل start.sh را اجرا کنید.","به Python یا نصب کتابخانه‌های بازی نیاز نیست؛ فقط یک مرورگر به‌روز لازم است.","","این نسخه تک‌نفره است. ورود گوگل، چندنفره، چت زنده و انتقال سکه بین بازیکنان در حالت آفلاین در دسترس نیستند. پیشرفت، سکه، خریدها و تنظیمات روی همین دستگاه در مرورگر ذخیره می‌شوند.","","برای حفظ ذخیره‌ها، داده‌های سایت مرورگر را پاک نکنید.",""].join("\n"));
const all=await fs.readFile(path.join(out,"index.html"),"utf8");
const remaining=[...new Set(all.match(/https?:\/\/[^"'\s)<>]+/g)||[])].filter(x=>!x.startsWith("https://schema.org"));
if(remaining.length)throw new Error("External network references remain in offline HTML: "+remaining.join(", "));
for(const rel of remote.map(x=>x[1]).concat(["assets/mm-world-logo.png","assets/mm-world-intro.mp4","mmworld-server.exe","mmworld-server-linux"]))if(!(await fs.stat(path.join(out,rel))).size)throw new Error("Missing/empty asset: "+rel);
execFileSync(process.execPath,[path.join(root,"offline-build/test-adapter.mjs")],{stdio:"inherit"});
console.log("Offline package staged:",out);
console.log("HTML bytes:",Buffer.byteLength(all),"; required remote models:",remote.length);
