/* OzTeen Crew — Door to Door: a Northern Beaches map with one coloured pin per house. */
"use strict";
(function(){
const BOUNDS=[[-33.85,151.14],[-33.55,151.36]];
const ST={ no:{label:"Not interested",mark:"✕"}, maybe:{label:"Follow up",mark:"?"}, quote:{label:"Wants a quote",mark:"✓"} };
const QKEY="oz-doors-pending";
const NSW="https://portal.spatial.nsw.gov.au/server/rest/services/NSW_Geocoded_Addressing_Theme/MapServer/1/query";
const CREDIT='© <a href="https://www.spatial.nsw.gov.au" target="_blank" rel="noopener">State of New South Wales (Spatial Services)</a>';
const HOUSE_ZOOM=18;
const D={ rows:[], map:null, layer:null, me:null, ring:null, watch:null, follow:true, pos:null, sel:null, filter:null, missing:false, houses:[], got:null, view:"map" };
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
  keys(); status(); drawHouses(); graph();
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

/* ---- every house, from the NSW Government address database ---- */
const nice_addr=a=>String(a||"").toLowerCase().replace(/(^|[\s\/'-])([a-z])/g,(m,p,c)=>p+c.toUpperCase()).replace(/(\d)([a-z])\b/g,(m,n,c)=>n+c.toUpperCase());
const metres=(a,b,c,d)=>Math.hypot((a-c)*111000,(b-d)*92500);
function toHouses(features){   // one dot per spot: units that share a point become one house
  const spots=new Map();
  for(const f of features){
    const p=f.properties||{}, g=f.geometry; if(!g||!p.housenumber||!p.address) continue;
    const [lng,lat]=g.coordinates, k=lat.toFixed(5)+","+lng.toFixed(5), h=spots.get(k);
    if(!h) spots.set(k,{key:k,lat,lng,all:[p]}); else h.all.push(p);
  }
  return [...spots.values()].map(h=>{
    const main=h.all.find(p=>!String(p.address).includes("/"))||h.all[0];
    const num=String(main.housenumber).split("/").pop();
    const text=h.all.length>1?String(main.address).replace(/^\S*\//,""):String(main.address);
    return {key:h.key,lat:h.lat,lng:h.lng,num,address:nice_addr(text).slice(0,160)};
  });
}
let asked=0;
async function loadHouses(){
  if(!D.map) return;
  if(D.map.getZoom()<HOUSE_ZOOM){ D.houseLayer.clearLayers(); hint("Zoom in to see house numbers"); return; }
  const view=D.map.getBounds();
  if(D.got&&D.got.contains(view)) return drawHouses();
  const want=view.pad(0.6), mine=++asked, found=[];
  hint("Loading houses…");
  try{
    for(let offset=0;offset<6000;){
      const q=new URLSearchParams({f:"geojson",where:"1=1",geometry:[want.getWest(),want.getSouth(),want.getEast(),want.getNorth()].join(","),
        geometryType:"esriGeometryEnvelope",inSR:"4326",outSR:"4326",spatialRel:"esriSpatialRelIntersects",outFields:"address,housenumber",resultOffset:offset,resultRecordCount:2000});
      const j=await (await fetch(NSW+"?"+q)).json(); if(mine!==asked) return;
      if(j.error) throw new Error(j.error.message);
      found.push(...(j.features||[])); offset+=(j.features||[]).length;
      if(!(j.features||[]).length||!(j.exceededTransferLimit||(j.properties&&j.properties.exceededTransferLimit))) break;
    }
  }catch(e){ if(mine===asked) hint("Couldn't load house numbers. Move the map to try again."); return; }
  D.houses=toHouses(found); D.got=want; drawHouses();
}
function drawHouses(){
  if(!D.map) return;
  D.houseLayer.clearLayers();
  if(D.map.getZoom()<HOUSE_ZOOM) return;
  hint("");
  const view=D.map.getBounds().pad(0.15);
  D.houses.filter(h=>view.contains([h.lat,h.lng])&&!D.rows.some(x=>x.address===h.address||metres(x.lat,x.lng,h.lat,h.lng)<6)).forEach(h=>
    L.marker([h.lat,h.lng],{title:h.address,zIndexOffset:-1000,icon:L.divIcon({className:"",iconSize:[30,30],iconAnchor:[15,15],html:'<span class="dhouse">'+h.num.replace(/[^0-9A-Za-z-]/g,"")+'</span>'})})
      .on("click",()=>start(h.lat,h.lng,h.address)).addTo(D.houseLayer));
}
function hint(t){ const h=$("#doorHint"); h.textContent=t; h.hidden=!t; }

/* ---- graph view: totals by street and by day, and every house in a list ---- */
const streetOf=a=>String(a||"").replace(/,/g,"").replace(/^\s*[0-9][0-9A-Za-z\/-]*\s+/,"").trim()||"No address";
const dayKey=d=>d.getFullYear()+"-"+(d.getMonth()+1)+"-"+d.getDate();
const dayText=d=>d.toLocaleDateString("en-AU",{day:"numeric",month:"short"});
const count=rows=>({no:rows.filter(r=>r.status==="no").length, maybe:rows.filter(r=>r.status==="maybe").length, quote:rows.filter(r=>r.status==="quote").length});
const spoken=c=>Object.entries(ST).filter(([k])=>c[k]).map(([k,s])=>c[k]+" "+s.label.toLowerCase()).join(", ")||"none";
const segs=(c,dim)=>Object.keys(ST).filter(k=>c[k]).map(k=>{ const i=el("i",{class:"d-"+k,title:c[k]+" "+ST[k].label}); i.style[dim]=c[k]+" 1 0"; return i; });
let allStreets=false;
function graph(){
  if(D.view!=="graph") return;
  const shown=D.rows.filter(r=>!D.filter||r.status===D.filter);
  const t=count(D.rows), total=D.rows.length;
  $("#doorTotals").textContent = total ? total+" house"+(total===1?"":"s")+" knocked · "+Math.round(t.quote/total*100)+"% want a quote · "+Math.round(t.maybe/total*100)+"% to follow up" : "No houses logged yet. Add some on the map.";
  // by street
  const by=new Map(); shown.forEach(r=>{ const k=streetOf(r.address); (by.get(k)||by.set(k,[]).get(k)).push(r); });
  const streets=[...by].sort((a,b)=>b[1].length-a[1].length||a[0].localeCompare(b[0])), max=streets.length?streets[0][1].length:1;
  const box=$("#doorStreets"); box.replaceChildren();
  streets.slice(0,allStreets?streets.length:8).forEach(([name,rows])=>{
    const c=count(rows);
    const bar=el("div",{class:"gbar"}, segs(c,"flex")); bar.style.width=(rows.length/max*100)+"%";
    box.append(el("button",{type:"button",class:"grow-row","aria-label":name+": "+spoken(c),onclick:()=>{ $("#doorSearch").value=name==="No address"?"":name; graph(); $("#doorList").scrollIntoView({behavior:"smooth",block:"nearest"}); }},
      el("span",{class:"gname",text:name}), el("span",{class:"gnums"}, Object.keys(ST).filter(k=>c[k]).map(k=>el("span",{}, el("i",{class:"d-"+k}), String(c[k])))),
      el("div",{class:"gtrack"}, bar)));
  });
  if(!streets.length) box.append(el("p",{class:"muted nm",text:"Nothing to show yet."}));
  if(streets.length>8) box.append(el("button",{type:"button",class:"link",text:allStreets?"Show fewer streets":"Show all "+streets.length+" streets",onclick:()=>{ allStreets=!allStreets; graph(); }}));
  // last 14 days
  const days=[...Array(14)].map((_,i)=>addDays(today(),i-13));
  const per=days.map(d=>shown.filter(r=>dayKey(new Date(r.created_at))===dayKey(d)));
  const top=Math.max(1,...per.map(p=>p.length));
  $("#doorDays").replaceChildren(...days.map((d,i)=>{
    const c=count(per[i]), col=el("div",{class:"gstack"}, segs(c,"flex").reverse()); col.style.height=(per[i].length/top*100)+"%";
    return el("div",{class:"gday",title:dayText(d)+": "+spoken(c),role:"img","aria-label":dayText(d)+": "+spoken(c)},
      el("div",{class:"gplot"}, per[i].length?el("b",{text:per[i].length}):null, col), el("small",{text:d.getDate()}));
  }));
  $("#doorRange").textContent=dayText(days[0])+" – "+dayText(days[13]);
  // every house
  const q=$("#doorSearch").value.trim().toLowerCase();
  const list=shown.filter(r=>!q||(r.address+" "+r.note+" "+streetOf(r.address)).toLowerCase().includes(q)).sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
  $("#doorCount").textContent=list.length+" house"+(list.length===1?"":"s");
  $("#doorList").replaceChildren(...list.slice(0,300).map(r=>el("button",{type:"button",class:"house",onclick:()=>goTo(r)},
    el("span",{class:"hmark d-"+r.status,text:ST[r.status].mark}),
    el("span",{class:"hinfo"}, el("b",{text:r.address||"No address"}), el("small",{text:ST[r.status].label+" · "+dayText(new Date(r.created_at))+(S.profiles[r.created_by]?" · "+pname(r.created_by):"")}), r.note?el("em",{text:r.note}):null),
    el("span",{class:"hgo",text:"›"}))));
  if(list.length>300) $("#doorList").append(el("p",{class:"muted",text:"Showing the newest 300. Search to find older ones."}));
}
function setView(v){
  D.view=v; close();
  $$("#doorViews button").forEach(b=>b.setAttribute("aria-pressed",b.dataset.dv===v?"true":"false"));
  $("#doorMapPane").hidden=v!=="map"; $("#doorGraph").hidden=v!=="graph";
  if(v==="map"){ watch(); D.map.invalidateSize(); loadHouses(); } else { stopWatch(); graph(); }
}
function goTo(r){
  setView("map"); D.filter=null; D.follow=false; followBtn(); stopWatch();
  D.map.setView([r.lat,r.lng],19,{animate:false}); open(r.id); watch();
}

/* ---- the card at the bottom ---- */
function close(){ D.sel=null; D.draft=null; $("#doorCard").hidden=true; if(D.tmp){ D.tmp.remove(); D.tmp=null; } draw(); }
function card(...kids){ const c=$("#doorCard"); c.replaceChildren(...kids); c.hidden=false; }
const head=(t)=>el("div",{class:"dhead"}, el("b",{text:t}), el("button",{type:"button",class:"dclose","aria-label":"Close",text:"✕",onclick:close}));
const choices=(cur,pick)=>el("div",{class:"dchoices"}, Object.entries(ST).map(([k,s])=>
  el("button",{type:"button",class:"d-"+k,"aria-pressed":cur===k?"true":"false",onclick:()=>pick(k)}, el("b",{text:s.mark}), el("span",{text:s.label}))));

function start(lat,lng,address){
  if(!inside(lat,lng)){ toast("That spot is outside the Northern Beaches."); return; }
  close();
  D.tmp=L.marker([lat,lng],{interactive:false,icon:L.divIcon({className:"",iconSize:[30,30],iconAnchor:[15,15],html:'<span class="dpin d-new on">+</span>'})}).addTo(D.map);
  reveal(lat,lng);
  card(head(address||"How did this house go?"), choices(null,k=>{
    const now=new Date().toISOString(), r={id:uuid(),lat,lng,status:k,address:address||"",note:"",created_by:S.uid,created_at:now,updated_at:now};
    D.rows.push(r); enqueue(r.id,{add:true,row:r});
    if(navigator.vibrate) navigator.vibrate(20);
    if(k==="no"){ close(); toast("Marked not interested"+(address?": "+address.split(" ").slice(0,3).join(" "):"")); }   // straight on to the next house
    else open(r.id);
    if(!address) lookUp(r);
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
    window.TOOL&&r.status!=="no"?el("button",{type:"button",class:"btn ghost",text:"Fill in a quote",onclick:()=>{ close(); TOOL.quoteFor(r); }}):null,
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
  const six=n=>L.tileLayer("https://maps.six.nsw.gov.au/arcgis/rest/services/public/"+n+"/MapServer/tile/{z}/{y}/{x}",{maxZoom:20,maxNativeZoom:19,attribution:CREDIT});
  const street=six("NSW_Base_Map"), photo=six("NSW_Imagery");
  street.addTo(D.map);
  $("#doorSat").addEventListener("click",()=>{
    const on=!D.map.hasLayer(photo);
    D.map.addLayer(on?photo:street); D.map.removeLayer(on?street:photo);
    $("#doorSat").textContent=on?"Street map":"Satellite";
  });
  L.control.zoom({position:"topright"}).addTo(D.map);
  D.houseLayer=L.layerGroup().addTo(D.map);
  D.layer=L.layerGroup().addTo(D.map);
  D.map.on("moveend",loadHouses);
  D.map.on("click",e=>{
    if(D.sel||D.tmp){ close(); return; }
    if(D.map.getZoom()<17){ D.follow=false; followBtn(); D.map.setView(e.latlng,18); toast("Zoomed in. Now tap the house."); return; }
    start(e.latlng.lat,e.latlng.lng);
  });
  $$("#doorViews button").forEach(b=>b.addEventListener("click",()=>setView(b.dataset.dv)));
  $("#doorSearch").addEventListener("input",graph);
  D.map.on("dragstart",()=>{ D.follow=false; followBtn(); });
  $("#doorMe").addEventListener("click",()=>{ D.follow=true; followBtn(); if(D.pos) D.map.setView(D.pos,Math.max(D.map.getZoom(),18)); else { stopWatch(); watch(); toast("Finding you…"); } });
  $("#doorHere").addEventListener("click",()=>{ if(!D.pos){ watch(); toast("Location isn't ready. Tap the house on the map instead."); return; } const near=D.houses.map(h=>[metres(h.lat,h.lng,D.pos[0],D.pos[1]),h]).sort((a,b)=>a[0]-b[0])[0];
    if(near&&near[0]<35){ const h=near[1], old=D.rows.find(x=>x.address===h.address); if(old) open(old.id); else start(h.lat,h.lng,h.address); }
    else start(D.pos[0],D.pos[1]); });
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
  rows:()=>D.rows,
  add(p){ if(!inside(p.lat,p.lng)) return; const now=new Date().toISOString(), r={id:uuid(),lat:p.lat,lng:p.lng,status:p.status,address:p.address||"",note:p.note||"",created_by:S.uid,created_at:now,updated_at:now};
    D.rows.push(r); enqueue(r.id,{add:true,row:r}); draw(); },
  async near(lat,lng){   // the closest houses to where you're standing
    if(!inside(lat,lng)) return [];
    const d=0.0009, q=new URLSearchParams({f:"geojson",where:"1=1",geometry:[lng-d,lat-d,lng+d,lat+d].join(","),geometryType:"esriGeometryEnvelope",inSR:"4326",outSR:"4326",spatialRel:"esriSpatialRelIntersects",outFields:"address,housenumber"});
    const j=await (await fetch(NSW+"?"+q)).json();
    return toHouses(j.features||[]).sort((a,b)=>metres(a.lat,a.lng,lat,lng)-metres(b.lat,b.lng,lat,lng)).slice(0,8);
  },
  load,
  onShow(v){
    if(v!=="doors"){ stopWatch(); return; }
    if(!S.started) return;
    if(!window.L){ toast("The map couldn't load. Check your signal."); return; }
    build(); D.follow=D.view==="map"; followBtn(); if(D.view==="map") watch();
    setTimeout(loadHouses,80);
    setTimeout(()=>{ D.map.invalidateSize(); flush().then(load); },50);
  },
  async start(){
    load();
    window.addEventListener("online",()=>flush());
    sb.channel("doors").on("postgres_changes",{event:"*",schema:"public",table:"doors"},()=>{ if(D.map&&!$("#v-doors").hidden) load(); }).subscribe();
    if(!$("#v-doors").hidden) DOORS.onShow("doors"); else flush();
  }
};
document.addEventListener("visibilitychange",()=>{ if(!D.map) return; if(document.visibilityState!=="visible") stopWatch(); else if(!$("#v-doors").hidden){ if(D.view==="map") watch(); flush().then(load); } });
})();
