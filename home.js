/* OzTeen Crew — Home dashboard (tiles). Owners see business numbers; crew see their own day. */
"use strict";
(function(){
const greet = () => { const h=new Date().getHours(); return h<12?"Good morning":h<17?"Good afternoon":"Good evening"; };
const longToday = () => new Date().toLocaleDateString("en-AU",{weekday:"long",day:"numeric",month:"long"});
const qLabel = j => (j.kind==="quote"&&!/^quote/i.test(j.title)?"Quote: ":"")+j.title;
const mine = j => isOwner() || j.crew.includes(S.uid);
const nowHM = () => { const d=new Date(); return String(d.getHours()).padStart(2,"0")+":"+String(d.getMinutes()).padStart(2,"0"); };

function tile(cls, title, ...kids){ return el("section",{class:"tile2 "+(cls||""),"aria-label":title}, title?el("h3",{text:title}):null, ...kids); }
function row(dotSvc, main, sub, right, onclick, extraCls){
  return el(onclick?"button":"div",{class:"trow"+(extraCls?" "+extraCls:""),type:onclick?"button":null,onclick},
    el("span",{class:"tdot s-"+(dotSvc||"Rubbish"),"aria-hidden":"true"}),
    el("span",{class:"tmain"}, el("b",{text:main}), sub?el("small",{text:sub}):null),
    right!=null?el("span",{class:"tright",text:right}):null);
}

function render(){
  const box=$("#homePage"); if(!box||!S.me) return;
  const tk=key(today());
  const todays=S.jobs.filter(j=>j.date<=tk && endOf(j)>=tk).sort((a,b)=>(a.time||"99").localeCompare(b.time||"99"));
  const myToday=todays.filter(mine);
  const upcomingMine=S.jobs.filter(j=>mine(j) && !j.done && !(j.kind==="quote"&&j.quoteSent) && endOf(j)>=tk)
    .sort((a,b)=>(a.date+(a.time||"99")).localeCompare(b.date+(b.time||"99")));
  const next=upcomingMine.find(j=>j.date>tk || !j.time || (j.endTime||j.time)>=nowHM()) || upcomingMine[0] || null;
  const overdue=S.jobs.filter(j=>mine(j) && endOf(j)<tk && endOf(j)>=key(addDays(today(),-60)) && !j.reminderOff && ((j.kind==="job"&&!j.done)||(j.kind==="quote"&&!j.quoteSent)));
  const maintWeek=window.MAINT?MAINT.weekVisits():[];
  const maintToday=window.MAINT?MAINT.todayVisits():[];

  box.replaceChildren();
  box.append(el("div",{class:"homehead"},
    el("div",{}, el("p",{class:"muted nm",text:longToday()}), el("h1",{text:greet()+", "+pname(S.uid).split(" ")[0]})),
    el("div",{class:"statchips"},
      el("span",{class:"statchip"}, el("b",{text:String(myToday.length)}), " today"),
      el("span",{class:"statchip"+(overdue.length?" warn":"")}, el("b",{text:String(overdue.length)}), " to tick off"),
      el("span",{class:"statchip"}, el("b",{text:String(maintWeek.length)}), " maintenance this week"))));

  const grid=el("div",{class:"homegrid"});

  // Next up
  if(next){
    const loc=[next.address,next.suburb].filter(Boolean).join(", ");
    const startsToday=next.date===tk;
    grid.append(tile("span2 nextup", null,
      el("div",{class:"nu-top"},
        el("span",{class:"eyebrow",text:(next.kind==="quote"?"Next quote visit":"Next job")+" · "+(startsToday?"today":nice(next.date))+(next.time?" "+fmtTime(next.time):"")}),
        el("span",{class:"svcbadge s-"+next.service,text:SERVICES[next.service]})),
      el("div",{class:"nu-main"},
        el("div",{class:"minw0"}, el("h2",{text:next.title}),
          el("p",{class:"muted nm",text:[next.client, loc, next.crew.map(pname).join(", ")].filter(Boolean).join(" · ")})),
        isOwner()&&next.kind!=="quote"&&next.price!=null?el("span",{class:"nu-price",text:fmtPrice(next.price)}):null),
      window.NOTES&&NOTES.openFor(next.client,next.id).length?el("div",{class:"nu-note"},"Note: "+NOTES.openFor(next.client,next.id)[0].body):null,
      el("div",{class:"btnrow"},
        next.kind==="quote"
          ? el("button",{type:"button",class:"btn",text:"Quote sent ✓",onclick:()=>markQuoteSent(next,true)})
          : (canComplete(next)?el("button",{type:"button",class:"btn",text:"Complete job",onclick:()=>{ S.completing=next.id; openDetails(next.id); }}):null),
        loc?el("a",{class:"btn ghost",href:wazeUrl(loc),target:"_blank",rel:"noopener",text:"Waze"}):null,
        el("button",{type:"button",class:"btn ghost",text:"Details",onclick:()=>openDetails(next.id)}))));
  } else {
    grid.append(tile("span2 nextup", null, el("span",{class:"eyebrow",text:"Next job"}),
      el("h2",{text:"Nothing booked for you"}), el("p",{class:"muted nm",text:isOwner()?"Add a job or quote visit with + New.":"Set your availability so Max and Nick can book you in."})));
  }

  // Owner: money
  if(isOwner() && window.BIZ && BIZ.monthStats){
    const m=BIZ.monthStats();
    grid.append(tile("money","Revenue · "+MONTHS[today().getMonth()],
      el("b",{class:"bignum",text:fmtPrice(m.revenue)||"$0"}),
      el("small",{class:"muted",text:"Profit "+(fmtPrice(m.profit)||"$0")+" · "+m.jobs+" job"+(m.jobs===1?"":"s")+" done"}),
      el("div",{class:"bars","aria-hidden":"true"}, m.weeks.map((w,i)=>el("span",{style:"height:"+Math.max(6,Math.round(w/Math.max(1,...m.weeks)*100))+"%",class:i===m.weeks.length-1?"on":""}))),
      el("small",{class:"faint",text:"Profit by week, last "+m.weeks.length+" weeks"})));
  }

  // Today timeline
  const tl=[];
  todays.forEach(j=>tl.push({t:j.time||"99", node:row(j.service, qLabel(j),
    [j.time?fmtTime(j.time):"Time TBC", j.client, j.suburb].filter(Boolean).join(" · "),
    j.done?"✓":(j.kind==="quote"?(j.quoteSent?"✓ sent":"quote"):(isOwner()&&j.price!=null?fmtPrice(j.price):"")), ()=>openDetails(j.id), j.done||(j.kind==="quote"&&j.quoteSent)?"isdone":"")}));
  maintToday.forEach(v=>tl.push({t:v.time?String(v.time).slice(0,5):"99", node:row(v.plan.service, v.plan.client_name+" (maintenance)",
    [v.time?fmtTime(String(v.time).slice(0,5)):null, v.plan.suburb, "not booked yet"].filter(Boolean).join(" · "), isOwner()&&v.plan.price!=null?fmtPrice(Number(v.plan.price)):"", ()=>MAINT.openVisit(v))}));
  tl.sort((a,b)=>a.t.localeCompare(b.t));
  grid.append(tile("timeline","Today", tl.length? el("div",{class:"tlist"}, tl.map(x=>x.node)) : el("p",{class:"muted nm",text:"Nothing on today."}),
    el("button",{type:"button",class:"linkbtn2",text:"Open calendar →",onclick:()=>show("jobs")})));

  // To tick off
  if(overdue.length){
    grid.append(tile("attention","To tick off", el("div",{class:"tlist"}, overdue.slice(0,6).map(j=>row(j.service, j.title,
      (j.kind==="quote"?"Quote not sent · ":"Not completed · ")+nice(endOf(j))+(j.client?" · "+j.client:""), null, ()=>{ if(j.kind!=="quote") S.completing=j.id; openDetails(j.id); }, "warnrow")))));
  }

  // Coming up
  const coming=upcomingMine.filter(j=>j.date>tk).slice(0,5);
  grid.append(tile("","Coming up", coming.length? el("div",{class:"tlist"}, coming.map(j=>row(j.service,qLabel(j),
    [nice(j.date)+(j.time?" "+fmtTime(j.time):""), j.client].filter(Boolean).join(" · "), j.kind==="quote"?"":(isOwner()&&j.price!=null?fmtPrice(j.price):""), ()=>openDetails(j.id), j.crew.length?"":"nocrew"))) : el("p",{class:"muted nm",text:"Nothing booked yet."})));

  // Crew today
  const ids=activeIds().sort((a,b)=>pname(a).localeCompare(pname(b)));
  grid.append(tile("","Crew today", el("div",{class:"tlist"}, ids.map(id=>{ const v=availOn(id,tk);
    return el("div",{class:"crewrow"}, el("span",{}, avatar(id), " "+pname(id)), el("span",{class:"tag a-"+(v||"none"),text:v?AV[v]:"Not set"})); })),
    el("button",{type:"button",class:"linkbtn2",text:"Set my availability →",onclick:()=>show("avail")})));

  // Notes for today's clients
  if(window.NOTES){
    const notes=NOTES.todayNotes(todays.map(j=>j.client).filter(Boolean).concat(maintToday.map(v=>v.plan.client_name)));
    if(notes.length) grid.append(tile("","Notes for today", el("div",{class:"tlist"}, notes.slice(0,5).map(n=>el("div",{class:"noteline"}, el("b",{text:n.client_name}), el("span",{text:n.body}))))));
  }

  // Owner: leads
  if(isOwner() && window.BIZ && BIZ.leadsDue){
    const leads=BIZ.leadsDue();
    grid.append(tile("","Leads to call", leads.length? el("div",{class:"tlist"}, leads.slice(0,5).map(c=>row("Gardens", c.name, [c.service, c.suburb].filter(Boolean).join(" · "), c.overdue?"Overdue":(c.follow_up?nice(c.follow_up):""), ()=>{ show("clients"); }, c.overdue?"warnrow":""))) : el("p",{class:"muted nm",text:"No leads waiting."}),
      el("button",{type:"button",class:"linkbtn2",text:"All clients & leads →",onclick:()=>show("clients")})));
  }

  // Maintenance this week
  if(window.MAINT){
    grid.append(tile("","Maintenance this week", maintWeek.length? el("div",{class:"tlist"}, maintWeek.slice(0,6).map(v=>row(v.plan.service, v.plan.client_name,
      nice(v.date)+(v.plan.suburb?" · "+v.plan.suburb:""), v.status==="booked"?"booked":v.status==="done"?"✓":"", ()=>MAINT.openVisit(v)))) : el("p",{class:"muted nm",text:"No maintenance visits this week."}),
      el("button",{type:"button",class:"linkbtn2",text:"Maintenance calendar →",onclick:()=>show("maint")})));
  }
  box.append(grid);
}
window.HOME = { render };
})();
