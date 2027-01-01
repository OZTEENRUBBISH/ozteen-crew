/* OzTeen Crew — Door to Door: a Northern Beaches map with one coloured pin per house. */
"use strict";
(function(){
const BOUNDS=[[-33.85,151.14],[-33.55,151.36]];
const ST={ no:{label:"Not interested",mark:"✕"}, maybe:{label:"Follow up",mark:"?"}, quote:{label:"Wants a quote",mark:"✓"} };
const QKEY="oz-doors-pending";
const D={ rows:[], map:null, layer:null, me:null, ring:null, watch:null, follow:true, pos:null, sel:null, filter:null, missing:false };
const inside=(lat,lng)=>lat>=BOUNDS[0][0]&&lat<=BOUNDS[1][0]&&lng>=BOUNDS[0][1]&&lng<=BOUNDS[1][1];
const uuid=()=>crypto.randomUUID?crypto.randomUUID():"10000000-1000-4000-8000-100000000000".replace(/[018]/g,c=>(c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>c/4).toString(16));
const canEdit=r=>isOwner()||r.created_by===S.uid;

/* ---- saves that survive a patchy signal ---- */
const queue=()=>{ try{ return JSON.parse(localStorage.getItem(QKEY))||{}; }catch(e){ return D.mem||{}; } };
function setQueue(q){ D.mem=q; try{ localStorage.setItem(QKEY,JSON.stringify(q)); }catch(e){} }
function enqueue(id,op){ const q=queue(); q[id]={...op,uid:S.uid,v:Date.now()+Math.random()}; setQueue(q); flush(); }
let flushing=false, again=false;
async function flush(){
  if(flushing){ again=true; return; } flushing=true;
  for(const [id,op] of Object.entries(queue())){
    if(op.uid!==S.uid) continue;
    let error;
    if(op.del) ({error}=await sb.from("doors").delete().eq("id",id));
    else if(op.add) ({error}=await sb.from("doors").upsert(op.row,{onConflict:"id"}));
    else ({error}=await sb.from("doors").update(op.row).eq("id",id));
    if(error && !/check constraint|row-level security/i.test(error.message)) break;   // keep it and try again later
    if(error) toast("That pin couldn't be saved.");
    const q=queue(); if(q[id]&&q[id].v===op.v){ delete q[id]; setQueue(q); }
  }
  flushing=false; status();
  if(again){ again=false; flush(); }
}
function withPending(rows){
  const m=new Map(rows.map(r=>[r.id,r]));
  for(const [id,op] of Object.entries(queue())){ if(op.uid!==S.uid) continue; if(op.del) m.delete(id); else m.set(id,{...m.get(id),...op.row}); }
  return [...m.values()].filter(r=>r.lat!=null);
}
async function load(){
  const all=[];
  for(let from=0;;from+=1000){
    const {data,error}=await sb.from("doors").select("*").order("created_at").range(from,from+999);
    if(error){ D.missing=/does not exist|schema cache/i.test(error.message); D.rows=withPending(D.rows); return draw(); }
    all.push(...data); if(data.length<1000) break;
  }
  D.missing=false; D.rows=withPending(all); draw();
}

/* ---- pins ---- */
function icon(r){ return L.divIcon({className:"", iconSize:[30,30], iconAnchor:[15,15], html:'<span class="dpin d-'+r.status+(D.sel===r.id?" on":"")+'">'+ST[r.status].mark+'</span>'}); }
function draw(){
  if(!D.map) return;
  D.layer.clearLayers();
  D.rows.filter(r=>!D.filter||r.status===D.filter).forEach(r=>
    L.marker([r.lat,r.lng],{icon:icon(r), title:ST[r.status].label+(r.address?" · "+r.address:"")})
      .on("click",()=>open(r.id)).addTo(D.layer));
  keys(); status();
}
function keys(){
  const box=$("#doorKeys"); box.replaceChildren();
  Object.entries(ST).forEach(([k,s])=>box.append(el("button",{type:"button",class:"dkey d-"+k,"aria-pressed":D.filter===k?"true":"false",title:"Show only "+s.label,
    onclick:()=>{ D.filter=D.filter===k?null:k; draw(); }}, el("b",{text:D.rows.filter(r=>r.status===k).length}), el("span",{text:s.label}))));
}
function status(){
  const n=Object.values(queue()).filter(o=>o.uid===S.uid).length, s=$("#doorStatus"); if(!s) return;
  s.textContent = D.missing ? "Door to Door needs one setup step in Supabase before pins are shared." : n ? n+" waiting to save (will send when you have signal)" : "";
  s.hidden=!s.textContent;
}

/* ---- the card at the bottom ---- */
function close(){ D.sel=null; D.draft=null; $("#doorCard").hidden=true; if(D.tmp){ D.tmp.remove(); D.tmp=null; } draw(); }
function card(...kids){ const c=$("#doorCard"); c.replaceChildren(...kids); c.hidden=false; }
const head=(t)=>el("div",{class:"dhead"}, el("b",{text:t}), el("button",{type:"button",class:"dclose","aria-label":"Close",text:"✕",onclick:close}));
const choices=(cur,pick)=>el("div",{class:"dchoices"}, Object.entries(ST).map(([k,s])=>
  el("button",{type:"button",class:"d-"+k,"aria-pressed":cur===k?"true":"false",onclick:()=>pick(k)}, el("b",{text:s.mark}), el("span",{text:s.label}))));

function start(lat,lng){
  if(!inside(lat,lng)){ toast("That spot is outside the Northern Beaches."); return; }
  close();
  D.tmp=L.marker([lat,lng],{interactive:false,icon:L.divIcon({className:"",iconSize:[30,30],iconAnchor:[15,15],html:'<span class="dpin d-new on">+</span>'})}).addTo(D.map);
  reveal(lat,lng);
  card(head("How did this house go?"), choices(null,k=>{
    const now=new Date().toISOString(), r={id:uuid(),lat,lng,status:k,address:"",note:"",created_by:S.uid,created_at:now,updated_at:now};
    D.rows.push(r); enqueue(r.id,{add:true,row:r}); open(r.id); lookUp(r);
    if(navigator.vibrate) navigator.vibrate(20);
  }));
}
function save(r,change){
  Object.assign(r,change,{updated_at:new Date().toISOString()});
  const q=queue()[r.id], adding=q&&q.add;
  enqueue(r.id, adding?{add:true,row:{...r}}:{row:{status:r.status,address:r.address,note:r.note,updated_at:r.updated_at}});
}
function open(id){
  const r=D.rows.find(x=>x.id===id); if(!r) return;
  if(D.tmp){ D.tmp.remove(); D.tmp=null; }
  D.sel=id; draw();
  const who=r.created_by===S.uid?"you":(S.profiles[r.created_by]?pname(r.created_by):"a past team member");
  const meta=el("p",{class:"muted dmeta",text:"Added by "+who+" · "+new Date(r.created_at).toLocaleDateString("en-AU",{weekday:"short",day:"numeric",month:"short"})});
  if(!canEdit(r)){ card(head(ST[r.status].label), el("p",{class:"nm",text:r.address||"No address added"}), r.note?el("p",{class:"nm",text:r.note}):null, meta); return; }
  const addr=el("input",{type:"text",id:"doorAddr",placeholder:"Street address",maxlength:"160",value:r.address,"aria-label":"Street address",onchange:e=>save(r,{address:e.target.value.trim()})});
  const note=el("input",{type:"text",id:"doorNote",placeholder:"Note, e.g. come back Saturday",maxlength:"500",value:r.note,"aria-label":"Note",onchange:e=>save(r,{note:e.target.value.trim()})});
  let armed=false;
  card(head("Saved: "+ST[r.status].label),
    choices(r.status,k=>{ save(r,{status:k}); open(id); }), addr, note, meta,
    el("div",{class:"dacts"},
      el("button",{type:"button",class:"btn danger small",text:"Remove pin",onclick:e=>{ if(!armed){ armed=true; e.target.textContent="Tap again to remove"; return; }
        D.rows=D.rows.filter(x=>x.id!==id); enqueue(id,{del:true}); close(); }}),
      el("button",{type:"button",class:"btn",text:"Done",onclick:()=>{ document.activeElement&&document.activeElement.blur(); close(); }})));
  reveal(r.lat,r.lng);
}
function reveal(lat,lng){   // keep the chosen house above the card on a phone
  D.follow=false; followBtn();
  D.map.panTo(D.map.unproject(D.map.project([lat,lng]).add([0,D.map.getSize().y*0.2])));
}
async function lookUp(r){   // fill in the street address from OpenStreetMap
  try{
    const res=await fetch("https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&lat="+r.lat+"&lon="+r.lng);
    const a=(await res.json()).address||{};
    const text=[[a.house_number,a.road].filter(Boolean).join(" "), a.suburb||a.town||a.village].filter(Boolean).join(", ");
    if(!text||r.address||!D.rows.includes(r)) return;
    const box=D.sel===r.id&&$("#doorAddr"); if(box&&(document.activeElement===box||box.value)) return;
    save(r,{address:text.slice(0,160)}); if(box) box.value=r.address;
  }catch(e){}
}

/* ---- map and location ---- */
function build(){
  if(D.map) return;
  D.map=L.map("doorMap",{center:[-33.75,151.285],zoom:13,minZoom:11,maxZoom:20,maxBounds:BOUNDS,maxBoundsViscosity:1,zoomControl:false});
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",{maxZoom:20,maxNativeZoom:19,attribution:'© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'}).addTo(D.map);
  L.control.zoom({position:"topright"}).addTo(D.map);
  D.layer=L.layerGroup().addTo(D.map);
  D.map.on("click",e=>{
    if(D.sel||D.tmp){ close(); return; }
    if(D.map.getZoom()<17){ D.follow=false; followBtn(); D.map.setView(e.latlng,18); toast("Zoomed in. Now tap the house."); return; }
    start(e.latlng.lat,e.latlng.lng);
  });
  D.map.on("dragstart",()=>{ D.follow=false; followBtn(); });
  $("#doorMe").addEventListener("click",()=>{ D.follow=true; followBtn(); if(D.pos) D.map.setView(D.pos,Math.max(D.map.getZoom(),18)); else { stopWatch(); watch(); toast("Finding you…"); } });
  $("#doorHere").addEventListener("click",()=>{ if(!D.pos){ watch(); toast("Location isn't ready. Tap the house on the map instead."); return; } start(D.pos[0],D.pos[1]); });
}
function followBtn(){ $("#doorMe").setAttribute("aria-pressed",D.follow?"true":"false"); }
function watch(){
  if(D.watch!==null||!navigator.geolocation) return;
  D.watch=navigator.geolocation.watchPosition(p=>{
    const ll=[p.coords.latitude,p.coords.longitude];
    if(!inside(ll[0],ll[1])){ D.pos=null; return; }
    const first=!D.pos; D.pos=ll;
    if(!D.me){ D.ring=L.circle(ll,{radius:p.coords.accuracy,weight:0,fillOpacity:.12,interactive:false}).addTo(D.map); D.me=L.circleMarker(ll,{radius:8,color:"#fff",weight:3,fillColor:"#2F7CF6",fillOpacity:1,interactive:false}).addTo(D.map); }
    D.me.setLatLng(ll); D.ring.setLatLng(ll).setRadius(p.coords.accuracy);
    if(D.follow) D.map.setView(ll, first?18:D.map.getZoom());
  },()=>{ stopWatch(); toast("Turn on location for this site to see where you are."); },{enableHighAccuracy:true,maximumAge:5000,timeout:20000});
}
function stopWatch(){ if(D.watch!==null){ navigator.geolocation.clearWatch(D.watch); D.watch=null; } }

window.DOORS={
  onShow(v){
    if(v!=="doors"){ stopWatch(); return; }
    if(!S.started) return;
    if(!window.L){ toast("The map couldn't load. Check your signal."); return; }
    build(); D.follow=true; followBtn(); watch();
    setTimeout(()=>{ D.map.invalidateSize(); flush().then(load); },50);
  },
  async start(){
    window.addEventListener("online",()=>flush());
    sb.channel("doors").on("postgres_changes",{event:"*",schema:"public",table:"doors"},()=>{ if(D.map&&!$("#v-doors").hidden) load(); }).subscribe();
    if(!$("#v-doors").hidden) DOORS.onShow("doors"); else flush();
  }
};
document.addEventListener("visibilitychange",()=>{ if(!D.map) return; if(document.visibilityState!=="visible") stopWatch(); else if(!$("#v-doors").hidden){ watch(); flush().then(load); } });
})();
