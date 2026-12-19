const KEY="mmworld-offline-save-v1";
const uid=()=>{try{return crypto.randomUUID()}catch{return "offline-"+Math.random().toString(36).slice(2)}};
const clone=v=>JSON.parse(JSON.stringify(v));
const initial=()=>({userId:uid(),name:"بازیکن MM",character_id:"hero",x:2500,y:2500,facing:"down",level:1,experience:0,balance:1000,owned_characters:["hero","robot"],collected_ids:[],herbs:0,quest_started:false,quest_done:false,health:100,max_health:100,hunger:35,food_count:3,unlimited_food:false,food_slots:Array.from({length:10},()=>({item_id:null,quantity:0})),owned_tracks:[],owned_horses:[],active_horse:null,horse_x:0,horse_z:0,horse_heading:0,chat:[],transfers:[]});
function read(){try{const x=JSON.parse(localStorage.getItem(KEY)||"null");return x&&typeof x==="object"?{...initial(),...x}:initial()}catch{return initial()}}
let state=read(),currentUser={id:state.userId,is_anonymous:true};
function save(){try{localStorage.setItem(KEY,JSON.stringify(state))}catch(e){throw new Error("ذخیره‌سازی محلی در این مرورگر در دسترس نیست: "+e.message)}}
function economy(){return {balance:state.balance,owned_characters:[...state.owned_characters],collected_ids:[...state.collected_ids],herbs:state.herbs,quest_started:state.quest_started,quest_done:state.quest_done,level:state.level,experience:state.experience}}\nfunction character(){return {display_name:state.name,character_id:state.character_id,room_id:"mm-world-offline",x:state.x,y:state.y,facing:state.facing,level:state.level,experience:state.experience,name_setup_completed:true}}
function inventory(){return {balance:state.balance,slots:state.food_slots.map((x,slot)=>({slot,item_id:x.item_id,quantity:x.quantity}))}}
function survival(){return {health:state.health,max_health:state.max_health,hunger:state.hunger,food_count:state.food_count,unlimited_food:state.unlimited_food,is_dead:false,respawn_seconds:0}}
const catalog={hero:100,robot:0,knight:180,wizard:220,pirate:160,astronaut:300,zombie:140,princess:260};
const horsePrices={paint:1000,shetland:1800,appaloosa:2500,western:3200,race:4000};
function fail(message){throw new Error(message)}
export function createRipOnline(){
return {
ensureGoogleSignIn:async()=>({signedIn:true,userId:state.userId,guest:true}),
ensureGuestSignIn:async()=>({signedIn:true,userId:state.userId,guest:true}),
hasActiveSession:async()=>true,getActiveAuthMethod:async()=>"guest",
connect:async()=>({userId:state.userId,offsetMs:0,roundTripMs:0}),
getClockStatus:()=>({offsetMs:0,serverNowMs:Date.now()}),getServerNowMs:()=>Date.now(),
loadCharacter:async()=>character(),
loadPlayerId:async()=>null,loadEconomy:async()=>economy(),loadHomeEconomy:async()=>({economy:economy(),character:character()}),
loadSurvival:async()=>survival(),
eatFood:async()=>{if(state.hunger>=100)fail("already full");if(!state.unlimited_food&&state.food_count<1)fail("No food");if(!state.unlimited_food)state.food_count--;state.hunger=Math.min(100,state.hunger+25);save();return survival()},
loadMusicUnlocks:async()=>({owned_tracks:[...state.owned_tracks]}),
buyMusicTrack:async id=>{if(id!=="stickwar-funk")fail("Unknown music track.");if(state.owned_tracks.includes(id))return {success:true,owned_tracks:[...state.owned_tracks],balance:state.balance};const cost=250;if(state.balance<cost)fail("Not enough coins");state.balance-=cost;state.owned_tracks.push(id);save();return {success:true,balance:state.balance,owned_tracks:[...state.owned_tracks]}},
loadFoodInventory:async()=>inventory(),
buyFood:async(id,qty=1)=>{const prices={bread:12,apple:8,cheese:18,roast_chicken:35,carrot:7,fish:28,berries:10,soup:30};const price=prices[id];const n=Math.max(1,Math.min(64,Math.trunc(Number(qty)||1)));if(!price)fail("Unknown food");if(state.balance<price*n)fail("Not enough coins");let slot=state.food_slots.find(x=>x.item_id===id&&x.quantity<64)||state.food_slots.find(x=>!x.item_id);if(!slot)fail("Inventory full");state.balance-=price*n;slot.item_id=id;slot.quantity=Math.min(64,slot.quantity+n);save();return {success:true,inventory:inventory()}},
consumeFood:async slot=>{const x=state.food_slots[Number(slot)];if(!x||!x.item_id||x.quantity<1)fail("No food");x.quantity--;if(!x.quantity)x.item_id=null;state.hunger=Math.min(100,state.hunger+25);save();return {success:true,inventory:inventory(),survival:survival()}},
attackPlayer:async()=>fail("در نسخه آفلاین بازیکن دیگری برای مبارزه وجود ندارد."),
loadTransferRecipients:async()=>[],findTransferRecipient:async()=>null,transferCoins:async()=>fail("انتقال سکه در نسخه آفلاین غیرفعال است."),
loadTransferHistory:async()=>[],
buyCharacter:async id=>{const price=catalog[id];if(price===undefined)fail("Unknown character");if(state.owned_characters.includes(id))return economy();if(state.balance<price)fail("Not enough coins");state.balance-=price;state.owned_characters.push(id);save();return economy()},
equipCharacter:async id=>{if(!state.owned_characters.includes(id))fail("Character is not owned");state.character_id=id;save();return economy()},
confirmPlayerName:async name=>{const clean=String(name||"").trim().slice(0,20);if(clean.length<2)fail("نام بازیکن کوتاه است");state.name=clean;save();return {success:true,display_name:clean}},
loadHorses:async()=>({owned:state.owned_horses.map(h=>({horse_id:h,purchased_at:"offline"})),active:state.active_horse?[{owner_user_id:state.userId,horse_id:state.active_horse,x:state.horse_x,z:state.horse_z,heading:state.horse_heading}]:[],riders:[]}),
buyHorse:async id=>{const p=horsePrices[id];if(!p)fail("Unknown horse");if(state.owned_horses.includes(id))return {success:true};if(state.balance<p)fail("Not enough coins");state.balance-=p;state.owned_horses.push(id);save();return {success:true,balance:state.balance}},
setActiveHorse:async id=>{if(id&&!state.owned_horses.includes(id))fail("Horse is not owned");state.active_horse=id||null;save();return {success:true}},
parkHorse:async()=>{state.active_horse=null;save();return {success:true}},
claimHorseSeat:async()=>({success:true}),leaveHorse:async()=>{state.active_horse=null;save();return {success:true}},endHorseSession:async()=>null,
updateActiveHorsePosition:async p=>{state.horse_x=Number(p.x)||0;state.horse_z=Number(p.z)||0;state.horse_heading=Number(p.heading)||0;save();return {success:true}},
loadRoomPlayers:async()=>[],
saveCharacter:async c=>{state.name=String(c.displayName||state.name).slice(0,20);state.character_id=String(c.characterId||state.character_id);state.x=Number(c.x)||state.x;state.y=Number(c.y)||state.y;state.facing=c.facing||state.facing;save();return character()},
updatePosition:async p=>{state.x=Number(p.x)||state.x;state.y=Number(p.y)||state.y;state.facing=p.facing||state.facing;save();return {success:true}},
startQuest:async()=>{state.quest_started=true;save();return economy()},
collectHerb:async id=>{const n=Number(id);if(state.collected_ids.includes(n))fail("already been collected");state.collected_ids.push(n);state.herbs=state.collected_ids.length;state.balance+=3;save();return economy()},
completeQuest:async()=>{if(!state.quest_started||state.herbs<3)fail("Quest is not ready");if(!state.quest_done){state.quest_done=true;state.balance+=100}save();return economy()},
joinRoom:async()=> "SUBSCRIBED",publishMove:async p=>{state.x=Number(p.x)||state.x;state.y=Number(p.y)||state.y;state.facing=p.facing||state.facing;save();return {accepted:true}},
setTyping:async()=>null,sendChat:async(_room,message,name)=>{const row={id:uid(),user_id:state.userId,display_name:String(name||state.name),message:String(message||"").slice(0,300),created_at:new Date().toISOString()};state.chat.push(row);state.chat=state.chat.slice(-100);save();return row},
loadRecentChat:async()=>clone(state.chat),leave:async()=>null
};}
