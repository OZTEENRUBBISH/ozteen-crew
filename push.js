/* OzTeen Crew — phone notifications (Web Push).
   - Everyone: the site can be added to the home screen (manifest + sw.js).
   - Owners: "Turn on notifications" in the account menu; reminders arrive the day after a quote visit
     that isn't ticked "Quote sent", or a job that isn't marked complete.
   - One-time owner setup card on the People & access page (keys + daily schedule). */
"use strict";
(function(){
const P = { reg:null, sub:null, vapid:"", supported:false };
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform==="MacIntel" && navigator.maxTouchPoints>1);
const standalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone===true;
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const fromB64u = s => { const p="=".repeat((4-s.length%4)%4); const b=atob((s+p).replace(/-/g,"+").replace(/_/g,"/")); return Uint8Array.from(b, c=>c.charCodeAt(0)); };

async function start(){
  P.supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if("serviceWorker" in navigator){
    try{ P.reg = await navigator.serviceWorker.register("sw.js"); P.sub = P.reg.pushManager ? await P.reg.pushManager.getSubscription() : null; }catch(e){ P.reg=null; }
  }
  const {data}=await sb.from("app_settings").select("key,value").in("key",["vapid_public_key"]);
  P.vapid=((data||[]).find(r=>r.key==="vapid_public_key")||{}).value||"";
  renderSetup();
  // opened from a notification: ?job=<id>
  const jid=new URLSearchParams(location.search).get("job");
  if(jid && S.jobs.some(j=>j.id===jid)){ history.replaceState(null,"",location.pathname); openDetails(jid); }
}

async function turnOn(){
  if(isIOS && !standalone()) return howToInstall();
  if(!P.supported || !P.reg) return toast("This browser can't show notifications. On iPhone, add the site to your Home Screen first.");
  if(!P.vapid) return toast("Notifications aren't set up yet. An owner needs to do the one-time setup on the People & access page.");
  const perm = await Notification.requestPermission();
  if(perm!=="granted") return toast("Notifications are blocked. Allow them in Settings for this app, then try again.");
  try{
    P.sub = await P.reg.pushManager.subscribe({ userVisibleOnly:true, applicationServerKey: fromB64u(P.vapid) });
    const j=P.sub.toJSON();
    const {error}=await sb.from("push_subscriptions").upsert({ user_id:S.uid, endpoint:j.endpoint, p256dh:j.keys.p256dh, auth:j.keys.auth, device:(isIOS?"iPhone":"")+" "+(navigator.platform||"") },{onConflict:"endpoint"});
    if(error) throw error;
    toast("Notifications are on for this device");
  }catch(e){ toast("Couldn't turn on notifications: "+(e.message||e)); }
}
async function turnOff(){
  if(!P.sub) return;
  const ep=P.sub.endpoint;
  try{ await P.sub.unsubscribe(); }catch(e){}
  await sb.from("push_subscriptions").delete().eq("endpoint",ep);
  P.sub=null; toast("Notifications are off for this device");
}
function howToInstall(){
  openSheet("Add OzTeen to your Home Screen", [
    el("ol",{class:"steps"},
      el("li",{}, "In Safari, tap the ", el("b",{text:"Share"}), " button (square with an arrow)."),
      el("li",{}, "Scroll down and tap ", el("b",{text:"Add to Home Screen"}), ", then ", el("b",{text:"Add"}), "."),
      el("li",{}, "Open OzTeen from the new icon, sign in, and tap your initials → ", el("b",{text:"Turn on notifications"}), ".")),
    el("p",{class:"muted",style:"margin:0 8px 8px",text:"Apple only allows website notifications from apps added to the Home Screen (iOS 16.4 or later)."})]);
}
function menuItem(){
  if(!isOwner()) return null;
  const on=!!P.sub && Notification.permission==="granted";
  return el("button",{type:"button",class:"item",onclick:()=>{ closeSheet(); on?turnOff():turnOn(); }},
    el("span",{}, on?"Notifications are on ✓":"Turn on notifications",
      el("small",{text:on?"Tap to turn off on this device":"Get a reminder when a quote isn't sent or a job isn't completed"})));
}

/* ---------- one-time owner setup (on the People & access page) ---------- */
async function genKeys(){
  const kp=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
  const pub=b64u(await crypto.subtle.exportKey("raw",kp.publicKey));
  const priv=(await crypto.subtle.exportKey("jwk",kp.privateKey)).d;
  const secret=b64u(crypto.getRandomValues(new Uint8Array(24)));
  const {error}=await sb.from("app_settings").upsert({key:"vapid_public_key",value:pub,updated_at:new Date().toISOString()},{onConflict:"key"});
  if(error) return toast("Couldn't save the key: "+error.message);
  P.vapid=pub; P.generated={pub,priv,secret}; renderSetup();
}
async function copy(text, btn){ try{ await navigator.clipboard.writeText(text); const o=btn.textContent; btn.textContent="Copied"; setTimeout(()=>btn.textContent=o,1500); }catch(e){ toast("Press and hold to copy."); } }
const copyRow=(label,val)=>el("div",{class:"copyrow"}, el("span",{class:"muted",text:label}), el("code",{text:val}), el("button",{type:"button",class:"btn ghost small",text:"Copy",onclick:e=>copy(val,e.currentTarget)}));
function cronSql(secret){
  const anon=(CFG.SUPABASE_ANON_KEY||"").trim();
  return "select cron.schedule('ozteen-reminders', '0 22 * * *', $$\n  select net.http_post(\n    url := '"+PROJECT_URL+"/functions/v1/send-reminders',\n    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer "+anon+"','x-cron-secret','"+secret+"'),\n    body := '{}'::jsonb);\n$$);";
}
function renderSetup(){
  const host=$("#pushSetup"); if(!host) return;
  host.replaceChildren();
  if(!isOwner()) return;
  const g=P.generated;
  host.append(el("div",{class:"card"},
    el("h3",{text:"Phone notifications · one-time setup"}),
    el("p",{class:"muted",style:"margin:0 0 10px",text:P.vapid&&!g?"Set up. Each owner turns notifications on from their own phone: tap your initials (top right) → Turn on notifications.":"Reminders go to owners the day after a quote visit isn't ticked “Quote sent”, or a job isn't marked complete."}),
    !g?el("button",{type:"button",class:P.vapid?"btn ghost":"btn",text:P.vapid?"Make new keys (only if starting again)":"Step 1: Make notification keys",onclick:e=>confirmTwice(e.currentTarget,genKeys)}):null,
    g?el("ol",{class:"steps"},
      el("li",{}, el("b",{text:"Save these three now."}), " They're only shown once.", copyRow("VAPID_PUBLIC_KEY",g.pub), copyRow("VAPID_PRIVATE_KEY",g.priv), copyRow("CRON_SECRET",g.secret)),
      el("li",{}, "In Supabase go to ", el("b",{text:"Edge Functions → Secrets"}), " and add those three, using exactly those names. Add one more: ", el("b",{text:"VAPID_SUBJECT"}), " = mailto:ozteengardens@gmail.com"),
      el("li",{}, "Go to ", el("b",{text:"Edge Functions → Deploy a new function → Via Editor"}), ", name it ", el("b",{text:"send-reminders"}), ", paste in the code from supabase/functions/send-reminders/index.ts (in the zip) and deploy."),
      el("li",{}, "Go to ", el("b",{text:"Database → Extensions"}), " and switch on ", el("b",{text:"pg_cron"}), " and ", el("b",{text:"pg_net"}), "."),
      el("li",{}, "In ", el("b",{text:"SQL Editor"}), ", run this. It sends reminders every morning at 9am (8am in winter):", copyRow("SQL",cronSql(g.secret))),
      el("li",{}, "On your iPhone: add the site to your Home Screen, open it from the icon, tap your initials → ", el("b",{text:"Turn on notifications"}), ". Nick does the same.")):null));
}

window.PUSH = { start, menuItem, renderSetup, turnOn };
})();
