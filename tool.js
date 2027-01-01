/* OzTeen Crew — Door Tool: a locked iPad mode for taking quote requests at the door. */
"use strict";
(function(){
const LOCK="oz-doortool";
const SERVICES_T=[
  ["Landscaping",["Retaining wall","Paving or steps","Turf or lawn","Garden beds","Full makeover","Fencing or screening"]],
  ["Garden care",["Lawn mowing","Hedging","Weeding","Pruning","Mulching","Full tidy-up"]],
  ["Excavation",["Dig-out","Levelling","Trenching","Site prep","Driveway base"]],
  ["Rubbish removal",["Green waste","Household junk","Mattresses","Garage clear-out","Renovation waste"]],
  ["Pressure washing",["Driveway","Paths or patio","Roof","Walls","Deck"]]];
const ASK=[["size","How big is the job?",["Small (a few hours)","Medium (a day)","Large (several days)","Not sure"]],
  ["when","When would they like it?",["As soon as possible","Within 2 weeks","Next month","Flexible"]],
  ["how_often","How often?",["One-off","Weekly","Fortnightly","Monthly"]],
  ["access","Access (tap all that apply)",["Easy from street","Side gate","Stairs","Steep","No truck parking","Dog on site"],true]];
const CALLBACK=["This weekend","Next week","In a month","Mornings","Afternoons","Evenings","Text first"];
const SEND_TO="0438 619 660";   // where finished quote PDFs get sent
const EMAIL_URL="https://script.google.com/macros/s/AKfycbydafRFOq5mNZrkt9xaaVzH7FnXNTbNBplvqsFaYDfox0t9i6iGZdf5v-VdovBJnxLE/exec";   // email-quotes.gs: emails the PDF automatically
const STEPS=["House","Result","The job","Photos","Customer","Send"];
const T={ f:null, step:0, home:true, sending:false, waiting:0, near:null, quotes:[] };

/* ---- the lock ---- */
const lockData=()=>{ try{ return JSON.parse(localStorage.getItem(LOCK)); }catch(e){ return null; } };
const locked=()=>!!lockData();
async function hash(code,salt){
  if(!crypto.subtle){ let h=5381; for(const ch of salt+":"+code) h=(h*33+ch.charCodeAt(0))>>>0; return "x"+h; }   // page opened without https
  const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(salt+":"+code)); return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join(""); }
function keypad(title,done,cancel){
  let code="";
  const dots=el("div",{class:"pdots","aria-live":"polite"}), msg=el("p",{class:"muted nm"});
  const paint=()=>dots.replaceChildren(...[0,1,2,3].map(i=>el("i",{class:i<code.length?"on":""})));
  const press=async k=>{
    if(k==="⌫") code=code.slice(0,-1); else if(code.length<4) code+=k;
    paint();
    if(code.length===4){ const c=code; code=""; const err=await done(c); paint(); if(err) msg.textContent=err; }
  };
  const box=el("div",{class:"pin-back",role:"dialog","aria-label":title}, el("div",{class:"pin"},
    el("h2",{text:title}), dots, msg,
    el("div",{class:"pkeys"}, ["1","2","3","4","5","6","7","8","9","","0","⌫"].map(k=>k?el("button",{type:"button",text:k,onclick:()=>press(k)}):el("span",{}))),
    el("button",{type:"button",class:"link",text:"Cancel",onclick:()=>{ box.remove(); cancel&&cancel(); }})));
  paint(); document.body.append(box);
  return {box, say:t=>msg.textContent=t};
}
function startLock(){
  let first=null;
  const pad=keypad("Choose a 4-digit unlock code",async c=>{
    if(!first){ first=c; pad.box.querySelector("h2").textContent="Enter it again"; return ""; }
    if(c!==first){ first=null; pad.box.querySelector("h2").textContent="Choose a 4-digit unlock code"; return "Those didn't match. Try again."; }
    const salt=String(crypto.getRandomValues(new Uint32Array(1))[0]);
    try{ localStorage.setItem(LOCK,JSON.stringify({salt,hash:await hash(c,salt)})); }catch(e){ return "This browser can't remember the lock. Turn off Private Browsing."; }
    pad.box.remove(); apply(); T.home=true; show("tool");
  });
}
let wrong=0, waitUntil=0;
function unlock(){
  const pad=keypad("Staff code",async c=>{
    if(Date.now()<waitUntil) return "Too many tries. Wait a minute.";
    const d=lockData();
    if(d && await hash(c,d.salt)!==d.hash){ if(++wrong>=5){ wrong=0; waitUntil=Date.now()+60000; } return "Wrong code."; }
    wrong=0; localStorage.removeItem(LOCK); pad.box.remove(); apply(); show("home"); toast("Door Tool unlocked");
  });
}
function apply(){
  const on=locked(); document.body.classList.toggle("kiosk",on);
  $("#kioskBar").hidden=!on; if(on) closeSheet();
}

/* ---- kept on the iPad until it has been sent ---- */
let dbp=null; const mem=new Map();
function db(){ return dbp||(dbp=new Promise((ok,no)=>{ const r=indexedDB.open("oz-doortool",1);
  r.onupgradeneeded=()=>{ r.result.createObjectStore("outbox",{keyPath:"id"}); r.result.createObjectStore("draft"); };
  r.onsuccess=()=>ok(r.result); r.onerror=()=>no(r.error); })); }
async function store(name,mode,fn){
  const d=await db(); return new Promise((ok,no)=>{ const tx=d.transaction(name,mode), req=fn(tx.objectStore(name)); tx.oncomplete=()=>ok(req&&req.result); tx.onerror=tx.onabort=()=>no(tx.error); });
}
const saveDraft=()=>{ if(T.f) store("draft","readwrite",s=>s.put({f:T.f,step:T.step,uid:S.uid},"now")).catch(()=>{}); };
const dropDraft=()=>store("draft","readwrite",s=>s.delete("now")).catch(()=>{});
async function outbox(){ try{ return (await store("outbox","readonly",s=>s.getAll()))||[]; }catch(e){ return [...mem.values()]; } }
async function send(){
  if(T.sending) return; T.sending=true;
  try{
    for(const item of await outbox()){
      if(item.uid!==S.uid) continue;
      let ok=true;
      for(const file of item.files){
        const {error}=await sb.storage.from("door-photos").upload(file.path,file.blob,{contentType:file.blob.type});
        if(error && !/exists|duplicate/i.test(error.message)){ ok=false; break; }
      }
      if(!ok) break;
      const {error}=await sb.from("door_quotes").insert(item.row);
      if(error && !/duplicate key/i.test(error.message)) break;
      if(!(await email(item))) break;
      mem.delete(item.id); await store("outbox","readwrite",s=>s.delete(item.id)).catch(()=>{});
    }
  }finally{
    T.sending=false; T.waiting=(await outbox()).filter(i=>i.uid===S.uid).length;
    if(T.home && !$("#v-tool").hidden) render();
  }
}

async function email(item){   // stays in the outbox and tries again until the email has gone
  if(!EMAIL_URL) return true;
  try{
    const pdf=await QUOTEPDF.build(item.row,item.files);
    const b64=await new Promise((ok,no)=>{ const r=new FileReader(); r.onload=()=>ok(r.result.split(",")[1]); r.onerror=no; r.readAsDataURL(pdf); });
    const {data}=await sb.auth.getSession();
    // sent as plain text so the browser doesn't need a pre-check that Google's scripts can't answer
    const res=await fetch(EMAIL_URL,{method:"POST",headers:{"Content-Type":"text/plain"},body:JSON.stringify({id:item.id,token:data.session.access_token,pdf:b64})});
    return (await res.json()).ok===true;
  }catch(e){ return false; }
}

/* ---- drawing with the pen ---- */
function pad(w,h,saved,onsave,bg){
  const c=el("canvas",{class:"draw",width:w,height:h}), x=c.getContext("2d");
  let down=false, pen=false, inked=!!saved;
  const base=src=>new Promise(ok=>{ if(!src) return ok(); const i=new Image(); i.onload=()=>{ x.drawImage(i,0,0,c.width,c.height); ok(); }; i.onerror=ok; i.src=src; });
  x.fillStyle="#fff"; x.fillRect(0,0,w,h); base(saved||bg);
  const at=e=>{ const r=c.getBoundingClientRect(); return [(e.clientX-r.left)*c.width/r.width,(e.clientY-r.top)*c.height/r.height]; };
  c.addEventListener("pointerdown",e=>{ if(e.pointerType==="pen") pen=true; if(pen&&e.pointerType==="touch") return;   // ignore a resting palm
    down=true; inked=true; c.setPointerCapture(e.pointerId); x.strokeStyle=bg?"#E5243B":"#111"; x.lineWidth=bg?Math.max(5,w/180):3.5; x.lineCap=x.lineJoin="round"; const [a,b]=at(e); x.beginPath(); x.moveTo(a,b); x.lineTo(a+.1,b+.1); x.stroke(); });
  c.addEventListener("pointermove",e=>{ if(!down||(pen&&e.pointerType==="touch")) return; const [a,b]=at(e); x.lineTo(a,b); x.stroke(); });
  const up=()=>{ if(!down) return; down=false; onsave(c.toDataURL("image/jpeg",.85)); };
  c.addEventListener("pointerup",up); c.addEventListener("pointercancel",up);
  c.clear=()=>{ inked=false; x.fillStyle="#fff"; x.fillRect(0,0,w,h); base(bg); onsave(null); };
  return c;
}
async function shrink(file){   // smaller upload, and drops the location stored inside the photo
  const url=URL.createObjectURL(file);
  try{
    const i=await new Promise((ok,no)=>{ const im=new Image(); im.onload=()=>ok(im); im.onerror=no; im.src=url; });
    const k=Math.min(1,1600/Math.max(i.width,i.height)), c=document.createElement("canvas");
    c.width=Math.round(i.width*k); c.height=Math.round(i.height*k); c.getContext("2d").drawImage(i,0,0,c.width,c.height);
    return {url:c.toDataURL("image/jpeg",.8), w:c.width, h:c.height};
  } finally { URL.revokeObjectURL(url); }
}
function markUp(i){
  const p=T.f.photos[i]; let next=p.marked||null;
  const c=pad(p.w,p.h,next,v=>next=v,p.url);
  const box=el("div",{class:"mark-back",role:"dialog","aria-label":"Draw on photo"},
    el("p",{text:"Circle or mark what needs doing"}), c,
    el("div",{class:"tacts"},
      el("button",{type:"button",class:"btn ghost",text:"Delete photo",onclick:()=>{ T.f.photos.splice(i,1); box.remove(); saveDraft(); render(); }}),
      el("button",{type:"button",class:"btn ghost",text:"Clear drawing",onclick:()=>c.clear()}),
      el("button",{type:"button",class:"btn",text:"Done",onclick:()=>{ p.marked=next; box.remove(); saveDraft(); render(); }})));
  document.body.append(box);
}

/* ---- the PDF ---- */
// Two taps on purpose: the iPad only opens its share menu straight from a tap, so the PDF is made first.
function pdfButton(row,getFiles,cls){
  let file=null, busy=false;
  const label=()=>file?"Send PDF to "+SEND_TO:"Make PDF";
  const btn=el("button",{type:"button",class:cls,text:label(),onclick:async()=>{
    if(busy) return;
    if(!file){ await make(); return; }
    try{ navigator.clipboard&&navigator.clipboard.writeText(SEND_TO.replace(/ /g,"")).catch(()=>{}); }catch(e){}
    if(navigator.canShare&&navigator.canShare({files:[file]})){
      try{ await navigator.share({files:[file]}); }catch(e){ if(e.name!=="AbortError") save(); }
    } else save();
  }});
  const save=()=>{ const a=el("a",{href:URL.createObjectURL(file),download:file.name}); document.body.append(a); a.click(); a.remove(); toast("PDF saved. Attach it to a message to "+SEND_TO); };
  async function make(){
    busy=true; btn.disabled=true; btn.textContent="Making the PDF…";
    try{ const blob=await QUOTEPDF.build(row,await getFiles()); file=new File([blob],"OzTeen quote "+row.address.replace(/[^\p{L}\p{N} ]+/gu," ").replace(/ +/g," ").trim()+".pdf",{type:"application/pdf"}); }
    catch(e){ toast("Couldn't make the PDF. Check the signal and try again."); }
    busy=false; btn.disabled=false; btn.textContent=label();
  }
  btn.make=make; return btn;
}
const stored=q=>async()=>{ const out=[]; for(const path of q.photos){ const {data,error}=await sb.storage.from("door-photos").download(path); if(error) throw error; out.push({path,blob:data}); } return out; };

/* ---- the screens ---- */
// crypto.randomUUID only exists on a secure (https) page with a recent iPad, so don't rely on it
const newId=()=>crypto.randomUUID?crypto.randomUUID():"10000000-1000-4000-8000-100000000000".replace(/[018]/g,c=>(c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>c/4).toString(16));
const blank=()=>({id:newId(), address:"", lat:null, lng:null, result:null, services:[], items:[], size:"", when:"", how_often:"", access:[], callback:[], photos:[], sketch:null, name:"", phone:"", email:"", contact:"Text", consent:false, signature:null});
function go(step){ T.step=step; T.home=false; saveDraft(); render(); window.scrollTo({top:0}); }
function chips(list,isOn,tap){ return el("div",{class:"chips"}, list.map(v=>el("button",{type:"button",class:"chipt","aria-pressed":isOn(v)?"true":"false",text:v,onclick:()=>{ tap(v); saveDraft(); render(); }}))); }
const toggle=(arr,v)=>{ const i=arr.indexOf(v); i<0?arr.push(v):arr.splice(i,1); };
function field(label,key,attrs){ return el("label",{class:"tfield"}, label, el("input",{...attrs, value:T.f[key], oninput:e=>{ T.f[key]=e.target.value; saveDraft(); refreshNext(); }})); }
function problem(){
  const f=T.f;
  if(T.step===0 && !f.address.trim()) return "Pick or write the address";
  if(T.step===2 && !f.services.length) return "Tap at least one service";
  if(T.step===4){ if(!f.name.trim()) return "Name is needed"; if(f.phone.replace(/\D/g,"").length<8 && !/^\S+@\S+\.\S+$/.test(f.email.trim())) return "A phone number or email is needed";
    if(!f.consent) return "Customer needs to tick the box"; if(!f.signature) return "Customer needs to sign"; }
  return "";
}
function refreshNext(){ const b=$("#tNext"), w=$("#tWhy"); if(!b) return; const p=problem(); b.disabled=!!p; w.textContent=p; }
function nav(next,label){
  return el("div",{class:"tnav"},
    el("button",{type:"button",class:"btn ghost",text:"Back",onclick:()=>{ if(T.step===0){ T.home=true; render(); } else go(T.step-1); }}),
    el("span",{id:"tWhy",class:"muted"}),
    next?el("button",{type:"button",class:"btn",id:"tNext",text:label||"Next",onclick:next}):null);
}
async function findHouses(){
  T.near="finding";
  if(!navigator.geolocation){ T.near=[]; return render(); }
  navigator.geolocation.getCurrentPosition(async p=>{
    T.here=[p.coords.latitude,p.coords.longitude];
    try{ T.near=await DOORS.near(T.here[0],T.here[1]); }catch(e){ T.near=[]; }
    if(T.step===0&&!T.home) render();
  },()=>{ T.near=[]; if(T.step===0&&!T.home) render(); },{enableHighAccuracy:true,timeout:12000,maximumAge:5000});
}
function newHouse(prefill){
  T.sent=null; T.f={...blank(),...prefill}; T.near=null; T.here=null; dropDraft(); go(prefill&&prefill.address?1:0);
  if(!(prefill&&prefill.address)) { findHouses(); render(); }
}
function pin(status){ const f=T.f; const at=f.lat!=null?[f.lat,f.lng]:T.here; if(at) DOORS.add({lat:at[0],lng:at[1],status,address:f.address.trim()}); }
function finish(text){ T.f=null; T.home=true; dropDraft(); toast(text); render(); window.scrollTo({top:0}); }
async function submit(){
  const f=T.f, files=[], photos=[];
  const add=async(name,url)=>{ const path=S.uid+"/"+f.id+"/"+name+".jpg"; files.push({path,blob:await (await fetch(url)).blob()}); photos.push(path); };
  for(let i=0;i<f.photos.length;i++) await add("photo-"+(i+1), f.photos[i].marked||f.photos[i].url);
  if(f.sketch) await add("sketch",f.sketch);
  await add("signature",f.signature);
  const row={id:f.id, created_by:S.uid, address:f.address.trim(), name:f.name.trim(), phone:f.phone.trim(), email:f.email.trim(), consent:true, photos,
    details:{services:f.services, items:f.items, size:f.size, when:f.when, how_often:f.how_often, access:f.access, contact:f.contact, lat:f.lat, lng:f.lng}};
  const item={id:f.id, uid:S.uid, row, files};
  try{ await store("outbox","readwrite",s=>s.put(item)); }catch(e){ mem.set(f.id,item); }
  pin("quote"); T.waiting++; T.sent={row:{...row,created_at:new Date().toISOString()},files}; finish("Thanks! Quote request saved."); send();
}
function render(){
  const root=$("#tool"); if(!root) return;
  if(T.sent){
    const b=pdfButton(T.sent.row,async()=>T.sent.files,"btn tbig");
    root.replaceChildren(el("div",{class:"thome"},
      el("h2",{text:"Quote saved"}), el("p",{class:"muted",text:T.sent.row.name+" · "+T.sent.row.address}),
      b, el("p",{class:"muted",text:"In the menu that opens, pick Messages and paste the number "+SEND_TO+" into To (it's copied for you)."}),
      el("button",{type:"button",class:"btn ghost tbig",text:"Done, next house",onclick:()=>{ T.sent=null; render(); window.scrollTo({top:0}); }})));
    b.make(); return;
  }
  if(T.home||!T.f){
    const today_=new Date().toDateString(), mine=DOORS.rows().filter(r=>r.created_by===S.uid&&new Date(r.created_at).toDateString()===today_);
    root.replaceChildren(
      el("div",{class:"thome"},
        el("h2",{text:"Door Tool"}),
        el("p",{class:"muted",text:"Today: "+mine.length+" door"+(mine.length===1?"":"s")+" · "+mine.filter(r=>r.status==="quote").length+" quote"+(mine.filter(r=>r.status==="quote").length===1?"":"s")}),
        el("button",{type:"button",class:"btn tbig",text:"New house",onclick:()=>newHouse()}),
        el("button",{type:"button",class:"btn ghost tbig",text:"Map of houses",onclick:()=>show("doors")}),
        T.waiting?el("p",{class:"twarn",text:T.waiting+" quote"+(T.waiting===1?"":"s")+" waiting to send. Keep this page open when you have signal."}):null,
        !locked()?el("button",{type:"button",class:"btn ghost",text:"Lock this iPad to Door Tool",onclick:startLock}):null));
    return;
  }
  const f=T.f, kids=[el("ol",{class:"tsteps"}, STEPS.map((s,i)=>el("li",{class:i===T.step?"on":i<T.step?"was":"",text:s})))];
  if(T.step===0){
    kids.push(el("h2",{text:"Which house?"}));
    if(T.near==="finding") kids.push(el("p",{class:"muted",text:"Finding the houses near you…"}));
    else if(T.near&&T.near.length) kids.push(el("div",{class:"tiles2"}, T.near.map(h=>el("button",{type:"button",class:"chipt","aria-pressed":f.address===h.address?"true":"false",text:h.address,
      onclick:()=>{ f.address=h.address; f.lat=h.lat; f.lng=h.lng; go(1); }}))));
    else kids.push(el("p",{class:"muted",text:"Couldn't find nearby houses. Write the address below."}));
    kids.push(el("label",{class:"tfield"},"Or write it",el("input",{type:"text",value:f.address,maxlength:"160",placeholder:"12 Example Street, Newport",oninput:e=>{ f.address=e.target.value; f.lat=f.lng=null; saveDraft(); refreshNext(); }})),
      el("button",{type:"button",class:"link",text:"Look again",onclick:()=>{ findHouses(); render(); }}), nav(()=>go(1)));
  }
  if(T.step===1){
    kids.push(el("h2",{text:f.address}), el("p",{class:"muted",text:"How did it go?"}),
      el("div",{class:"dchoices tres"},
        [["no","✕","Not interested"],["maybe","?","Follow up"],["quote","✓","Wants a quote"]].map(([k,m,l])=>el("button",{type:"button",class:"d-"+k,"aria-pressed":f.result===k?"true":"false",
          onclick:()=>{ f.result=k; if(k==="no"){ pin("no"); finish("Marked not interested"); } else if(k==="quote") go(2); else { saveDraft(); render(); } }}, el("b",{text:m}), el("span",{text:l})))));
    if(f.result==="maybe") kids.push(el("h3",{text:"Best time to come back (optional)"}), chips(CALLBACK,v=>f.callback.includes(v),v=>toggle(f.callback,v)),
      el("button",{type:"button",class:"btn tbig",text:"Save follow up",onclick:()=>{ const at=f.lat!=null?[f.lat,f.lng]:T.here; if(at) DOORS.add({lat:at[0],lng:at[1],status:"maybe",address:f.address.trim(),note:f.callback.join(", ")}); finish("Follow up saved"); }}));
    kids.push(nav(null));
  }
  if(T.step===2){
    kids.push(el("h2",{text:"What do they need?"}));
    SERVICES_T.forEach(([name,items])=>{
      const on=f.services.includes(name);
      kids.push(el("div",{class:"tsvc"+(on?" on":"")},
        el("button",{type:"button",class:"tsvc-h","aria-pressed":on?"true":"false",onclick:()=>{ toggle(f.services,name); if(on) f.items=f.items.filter(i=>!i.startsWith(name+": ")); saveDraft(); render(); }}, el("span",{text:name}), el("b",{text:on?"✓":"+"})),
        on?chips(items,v=>f.items.includes(name+": "+v),v=>toggle(f.items,name+": "+v)):null));
    });
    ASK.forEach(([k,q,list,many])=>{
      if(k==="how_often"&&!f.services.includes("Garden care")) return;
      kids.push(el("h3",{text:q}), chips(list,v=>many?f[k].includes(v):f[k]===v,v=>{ if(many) toggle(f[k],v); else f[k]=f[k]===v?"":v; }));
    });
    kids.push(nav(()=>go(3)));
  }
  if(T.step===3){
    const input=el("input",{type:"file",accept:"image/*",capture:"environment",hidden:"",onchange:async e=>{ const file=e.target.files[0]; if(!file) return; try{ f.photos.push(await shrink(file)); }catch(err){ toast("Couldn't read that photo."); } saveDraft(); render(); }});
    kids.push(el("h2",{text:"Photos of the job"}), el("p",{class:"muted",text:"Take a few. Tap a photo to draw on it."}),
      el("div",{class:"shots"}, f.photos.map((p,i)=>el("button",{type:"button",class:"shot",onclick:()=>markUp(i)}, el("img",{src:p.marked||p.url,alt:"Photo "+(i+1)}))),
        f.photos.length<8?el("button",{type:"button",class:"shot add",onclick:()=>input.click()}, el("b",{text:"+"}), el("span",{text:"Take photo"})):null), input,
      el("h3",{text:"Sketch or measurements (optional)"}));
    const sk=pad(1000,520,f.sketch,v=>{ f.sketch=v; saveDraft(); });
    kids.push(sk, el("button",{type:"button",class:"link",text:"Clear sketch",onclick:()=>sk.clear()}), nav(()=>go(4)));
  }
  if(T.step===4){
    kids.push(el("h2",{text:"Your details"}), el("p",{class:"muted",text:"Hand the iPad to the customer. You can write with the pen in any box."}),
      field("Name","name",{type:"text",autocomplete:"off",maxlength:"80"}),
      field("Mobile","phone",{type:"tel",autocomplete:"off",maxlength:"30",inputmode:"tel"}),
      field("Email (optional)","email",{type:"email",autocomplete:"off",maxlength:"120"}),
      el("h3",{text:"Best way to send your quote"}), chips(["Text","Call","Email"],v=>f.contact===v,v=>f.contact=v),
      el("label",{class:"tcheck"}, el("input",{type:"checkbox",checked:f.consent?"":null,onchange:e=>{ f.consent=e.target.checked; saveDraft(); refreshNext(); }}), el("span",{text:"OzTeen may keep these details and photos and contact me about this quote."})),
      el("h3",{text:"Sign here"}));
    const sg=pad(1000,260,f.signature,v=>{ f.signature=v; saveDraft(); refreshNext(); });
    kids.push(sg, el("button",{type:"button",class:"link",text:"Clear signature",onclick:()=>sg.clear()}), nav(()=>go(5)));
  }
  if(T.step===5){
    const line=(k,v)=>v?el("div",{class:"tsum"}, el("span",{class:"muted",text:k}), el("b",{text:v})):null;
    kids.push(el("h2",{text:"Check and send"}), el("div",{class:"gpanel"},
      line("Address",f.address), line("Name",f.name), line("Mobile",f.phone), line("Email",f.email), line("Send quote by",f.contact), line("Services",f.services.join(", ")),
      line("Includes",f.items.map(i=>i.split(": ")[1]).join(", ")), line("Size",f.size), line("When",f.when), line("How often",f.how_often), line("Access",f.access.join(", ")), line("Photos",String(f.photos.length)+(f.sketch?" + sketch":""))),
      el("p",{class:"muted",text:"There's no price yet. Max or Nick will send your quote."}),
      nav(async()=>{ $("#tNext").disabled=true; await submit(); },"Send quote request"));
  }
  root.replaceChildren(...kids); refreshNext();
}

/* ---- owners: the requests that came in ---- */
async function loadQuotes(){
  if(!isOwner()) return;
  const {data,error}=await sb.from("door_quotes").select("*").order("created_at",{ascending:false}).limit(200);
  if(!error) T.quotes=data||[]; list();
}
function list(){
  const box=$("#doorRequests"); if(!box) return;
  box.hidden=!isOwner()||locked(); if(box.hidden) return;
  const open=T.quotes.filter(q=>!q.done).length;
  box.replaceChildren(el("h3",{text:"Quote requests"+(open?" · "+open+" to do":"")}));
  if(!T.quotes.length) box.append(el("p",{class:"muted nm",text:"Requests taken with Door Tool show up here."}));
  T.quotes.forEach(q=>{
    const d=q.details||{}, pics=el("div",{class:"shots"});
    const card=el("details",{class:"req"+(q.done?" done":""),ontoggle:async e=>{
        if(!e.target.open||pics.childElementCount||!q.photos.length) return;
        const {data}=await sb.storage.from("door-photos").createSignedUrls(q.photos,3600);
        pics.replaceChildren(...(data||[]).filter(x=>x.signedUrl).map(x=>el("a",{class:"shot",href:x.signedUrl,target:"_blank",rel:"noopener"}, el("img",{src:x.signedUrl,alt:""})))); }},
      el("summary",{}, el("b",{text:q.name+" · "+q.address}), el("small",{text:(d.services||[]).join(", ")+" · "+new Date(q.created_at).toLocaleDateString("en-AU",{day:"numeric",month:"short"})+(q.done?" · done":"")})),
      el("p",{class:"nm",text:[(d.items||[]).join(", "),d.size,d.when,d.how_often,(d.access||[]).join(", ")].filter(Boolean).join(" · ")}),
      el("p",{class:"nm",text:[q.phone,q.email,"Prefers "+(d.contact||"text").toLowerCase()].filter(Boolean).join(" · ")}), pics,
      el("div",{class:"tacts"},
        pdfButton(q,stored(q),"btn ghost small"),
        q.phone?el("a",{class:"btn ghost small",href:"tel:"+q.phone.replace(/[^\d+]/g,""),text:"Call"}):null,
        q.phone?el("a",{class:"btn ghost small",href:"sms:"+q.phone.replace(/[^\d+]/g,""),text:"Text"}):null,
        el("button",{type:"button",class:"btn small",text:q.done?"Reopen":"Mark done",onclick:async()=>{ const {error}=await sb.from("door_quotes").update({done:!q.done}).eq("id",q.id); if(error) return toast("Couldn't save."); q.done=!q.done; list(); }})));
    box.append(card);
  });
}

window.TOOL={
  locked, startLock,
  onShow(v){ if(v==="tool"){ apply(); render(); send(); } if(v==="doors"){ loadQuotes(); } $$("#kioskBar [data-k]").forEach(b=>b.setAttribute("aria-pressed",b.dataset.k===v?"true":"false")); },
  quoteFor(r){ show("tool"); newHouse({address:r.address||"",lat:r.lat,lng:r.lng,result:"quote"}); if(r.address) go(2); },
  async start(){
    $("#kToolBtn").addEventListener("click",()=>show("tool"));
    $("#kMapBtn").addEventListener("click",()=>show("doors"));
    $("#kUnlock").addEventListener("click",unlock);
    window.addEventListener("online",send); setInterval(()=>{ if(T.waiting) send(); },60000);
    try{ const d=await store("draft","readonly",s=>s.get("now")); if(d&&d.uid===S.uid&&d.f){ T.f=d.f; T.step=d.step; T.home=false; } }catch(e){}
    apply(); if(!$("#v-tool").hidden) render(); send(); loadQuotes();
  }
};
})();
