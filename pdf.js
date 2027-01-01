/* A neat PDF of one quote request, made on the device: pages are drawn on a canvas and saved as pictures. No library, no cost. */
"use strict";
(function(){
const W=1240,H=1754,M=90;
const load=blob=>new Promise(ok=>{ const u=URL.createObjectURL(blob), i=new Image(); i.onload=()=>{ URL.revokeObjectURL(u); ok(i); }; i.onerror=()=>{ URL.revokeObjectURL(u); ok(null); }; i.src=u; });
async function build(row,files){   // files: [{path, blob}]
  const pages=[]; let c,x,y;
  const page=()=>{ c=document.createElement("canvas"); c.width=W; c.height=H; x=c.getContext("2d"); pages.push(c);
    x.fillStyle="#fff"; x.fillRect(0,0,W,H); x.fillStyle="#111"; x.fillRect(0,0,W,130); x.fillStyle="#fff"; x.font="800 46px sans-serif"; x.fillText("OzTeen  ·  Quote request",M,82); y=200; };
  const room=h=>{ if(y+h>H-M) page(); };
  const wrap=(text,width)=>{ const out=[]; let line=""; for(let w of String(text).split(/\s+/)){
      while(x.measureText(w).width>width){ let n=w.length; while(n>1&&x.measureText(w.slice(0,n)).width>width) n--; if(line){ out.push(line); line=""; } out.push(w.slice(0,n)); w=w.slice(n); }
      const t=line?line+" "+w:w; if(x.measureText(t).width>width){ out.push(line); line=w; } else line=t; } if(line) out.push(line); return out; };
  const head=t=>{ room(200); y+=24; x.fillStyle="#1f7a4d"; x.font="800 34px sans-serif"; x.fillText(t,M,y); y+=14; x.fillRect(M,y,W-2*M,3); y+=46; };
  const line=(label,value)=>{ if(!value) return; x.font="600 30px sans-serif"; const rows=wrap(value,W-2*M-300); room(rows.length*42+8);
    x.fillStyle="#666"; x.font="500 28px sans-serif"; x.fillText(label,M,y); x.fillStyle="#111"; x.font="600 30px sans-serif"; rows.forEach(r=>{ x.fillText(r,M+300,y); y+=42; }); y+=8; };
  const d=row.details||{};
  page();
  head("Customer");
  line("Name",row.name); line("Address",row.address); line("Mobile",row.phone); line("Email",row.email); line("Send quote by",d.contact);
  line("Taken",new Date(row.created_at||Date.now()).toLocaleString("en-AU",{dateStyle:"medium",timeStyle:"short"}));
  head("The job");
  line("Services",(d.services||[]).join(", ")); line("Includes",(d.items||[]).map(i=>i.split(": ")[1]).join(", "));
  line("Size",d.size); line("When",d.when); line("How often",d.how_often); line("Access",(d.access||[]).join(", "));
  const named=n=>files.filter(f=>f.path.split("/").pop().startsWith(n));
  const pics=[...named("photo-"),...named("sketch")];
  if(pics.length){
    head("Photos"+(named("sketch").length?" and sketch":""));
    const bw=(W-2*M-30)/2, bh=bw*.75; let col=0;
    for(const f of pics){ const i=await load(f.blob); if(!i) continue;
      if(col===0) room(bh+30);
      const k=Math.min(bw/i.width,bh/i.height), px=M+col*(bw+30);
      x.fillStyle="#f1f1f1"; x.fillRect(px,y,bw,bh); x.drawImage(i,px+(bw-i.width*k)/2,y+(bh-i.height*k)/2,i.width*k,i.height*k);
      col=1-col; if(col===0) y+=bh+30; }
    if(col===1) y+=bh+30;
  }
  const sig=named("signature")[0], si=sig&&await load(sig.blob);
  if(si){ room(380); head("Signature"); x.fillStyle="#444"; x.font="500 24px sans-serif"; x.fillText("OzTeen may keep these details and photos and contact me about this quote.",M,y); y+=20;
    const w=620,h=w*si.height/si.width; x.drawImage(si,M,y,w,h); x.strokeStyle="#bbb"; x.strokeRect(M,y,w,h); y+=h; }
  return assemble(pages.map(p=>{ const s=atob(p.toDataURL("image/jpeg",.85).split(",")[1]); return Uint8Array.from(s,ch=>ch.charCodeAt(0)); }));
}
function assemble(jpegs){
  const enc=new TextEncoder(), parts=[], at=[]; let size=0;
  const put=p=>{ const b=typeof p==="string"?enc.encode(p):p; parts.push(b); size+=b.length; };
  const obj=(n,...body)=>{ at[n]=size; put(n+" 0 obj\n"); body.forEach(put); put("\nendobj\n"); };
  put("%PDF-1.4\n");
  obj(1,"<< /Type /Catalog /Pages 2 0 R >>");
  obj(2,"<< /Type /Pages /Count "+jpegs.length+" /Kids ["+jpegs.map((_,i)=>(3+i*3)+" 0 R").join(" ")+"] >>");
  jpegs.forEach((j,i)=>{ const p=3+i*3, draw="q 595 0 0 842 0 0 cm /I Do Q";
    obj(p,"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /I "+(p+2)+" 0 R >> >> /Contents "+(p+1)+" 0 R >>");
    obj(p+1,"<< /Length "+draw.length+" >>\nstream\n"+draw+"\nendstream");
    obj(p+2,"<< /Type /XObject /Subtype /Image /Width "+W+" /Height "+H+" /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length "+j.length+" >>\nstream\n",j,"\nendstream");
  });
  const start=size, n=at.length;
  put("xref\n0 "+n+"\n0000000000 65535 f \n"+at.slice(1).map(o=>String(o).padStart(10,"0")+" 00000 n \n").join("")+"trailer\n<< /Size "+n+" /Root 1 0 R >>\nstartxref\n"+start+"\n%%EOF");
  return new Blob(parts,{type:"application/pdf"});
}
window.QUOTEPDF={build};
})();
