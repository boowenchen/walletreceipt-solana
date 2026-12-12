import {bars, exactMoney, finite, gradeClass, lineSource, pct, serial, short, sourceName, symbolOf, units, usd, utc} from './print-helpers.js';

const P={ink:'#141414',green:'#086241',rust:'#ab422b',muted:'#555c51',rule:'#a9aa9b',ground:'#ebe6da'};

export async function makePrint(scan, line, exampleName) {
  await Promise.all([
    document.fonts.load('740 72px Bricolage'),document.fonts.load('400 25px Plex'),
    document.fonts.load('600 24px Plex'),document.fonts.load('italic 55px Instrument')
  ]);
  const canvas=document.createElement('canvas');
  canvas.width=1080;canvas.height=1350;
  const c=canvas.getContext('2d');
  const left=130,right=950,inner=right-left;
  const word=(value,x,y,size,opts={})=>{
    c.fillStyle=opts.color||P.ink;c.font=(opts.style||'')+' '+(opts.weight||400)+' '+size+'px '+(opts.family||'Plex');
    c.textAlign=opts.align||'left';c.textBaseline='alphabetic';
    c.fillText(String(value),x,y,opts.max||inner);
  };
  function rule(y,width=2,color=P.rule,dash=false) {
    c.beginPath();c.strokeStyle=color;c.lineWidth=width;c.setLineDash(dash?[10,8]:[]);
    c.moveTo(left,y);c.lineTo(right,y);c.stroke();c.setLineDash([]);
  }
  function pair(label,value,y,opts={}) {
    word(label,left,y,opts.size||24,{color:opts.color||P.ink,max:inner*.58});
    word(value,right,y,opts.size||25,{align:'right',weight:600,color:opts.color||P.ink,max:inner*.43});
  }
  function paper() {
    c.fillStyle=P.ground;c.fillRect(0,0,1080,1350);
    c.fillStyle='#c7c0ad';
    for(let x=7;x<1080;x+=15)for(let y=6;y<1350;y+=15)c.fillRect(x,y,1.6,1.6);
    for(const [x,y] of [[38,40],[1042,40],[38,1310],[1042,1310]]){
      c.fillStyle='#868877';c.fillRect(x-10,y,21,2);c.fillRect(x,y-10,2,21);
    }
    c.fillStyle='#949486';c.fillRect(67,98,946,14);
    c.fillStyle='#464a3d';c.fillRect(75,105,930,9);
    c.save();c.shadowColor='#514e3844';c.shadowBlur=15;c.shadowOffsetY=9;
    c.beginPath();c.moveTo(81,109);c.lineTo(999,109);c.lineTo(999,1231);
    for(let i=0;i<34;i++){const x=999-i*27;c.lineTo(x-13.5,1244);c.lineTo(x-27,1231);}
    c.closePath();c.fillStyle='#fff';c.fill();c.restore();
    c.fillStyle='#e9e9e3';c.fillRect(81,109,918,5);
    word('WalletReceipt',80,69,37,{family:'Bricolage',weight:760});
    word('SOLANA  /  MAINNET',1000,64,18,{align:'right',weight:600});
  }
  function stamp(x,y,known,scale=1) {
    c.save();c.translate(x,y);c.scale(scale,scale);c.rotate(-.16);
    const cl=known?'#427b56':'#8c7962';
    c.strokeStyle=cl;
    for(const [r,w] of [[67,4],[59,1.5]]){c.lineWidth=w;c.beginPath();c.arc(0,0,r,0,2*Math.PI);c.stroke();}
    word('SOLANA',0,-21,16,{align:'center',weight:600,color:cl});
    c.fillStyle=cl;
    for(const [dx,dy,reverse] of [[-19,-9,false],[-19,0,true],[-19,9,false]]){
      c.beginPath();c.moveTo(dx+(reverse?0:6),dy);c.lineTo(dx+(reverse?32:38),dy);
      c.lineTo(dx+(reverse?38:32),dy+6);c.lineTo(dx+(reverse?6:0),dy+6);c.closePath();c.fill();
    }
    word(known?'CHECKED':'UNKNOWN',0,37,14,{align:'center',weight:600,color:cl});c.restore();
  }
  function tail(address,marketAt,chainAt) {
    const id=serial(address), b=bars(id);
    const baseX=left,sy=1126,scale=2.2;
    c.fillStyle=P.ink;
    for(const [x,w] of b.rects)c.fillRect(baseX+x*scale,sy,w*scale,43);
    word(id,baseX+13,1189,16,{weight:600});
    word('Powered by CoinGecko',right,1160,23,{weight:600,align:'right',max:385});
    word('Market  '+utc(marketAt),right,1186,13,{align:'right',color:P.muted,max:410});
    word('Chain   '+utc(chainAt),right,1206,13,{align:'right',color:P.muted,max:410});
    word(line?'TOKEN NUTRITION LABEL':'WALLET CASH-OUT RECEIPT',80,1304,19,{color:P.muted});
    word('PNG  /  1080 × 1350',1000,1304,17,{align:'right',color:P.muted});
  }
  paper();
  if(!line) {
    const known=scan.lines.some(l=>l.chainSource&&l.chainSource!=='UNAVAILABLE') || (scan.lines.length===0&&scan.source!=='UNAVAILABLE');
    word('SOLANA  /  WALLET',left,175,20,{weight:600,color:P.muted});
    word(sourceName(scan.source).toUpperCase(),right,175,18,{align:'right',weight:600,color:P.muted});
    word('Wallet receipt',left,269,83,{family:'Bricolage',weight:760});
    word((exampleName?exampleName+'   /   ':'')+short(scan.address,8),left,311,24,{color:P.muted});
    rule(349,2,P.rule,true);pair('Paper value',usd(scan.paper),401);
    word('ESTIMATED CASH-OUT',left,474,25,{weight:600,color:P.green});
    word(usd(scan.cash),left,577,105,{family:'Bricolage',weight:760,color:P.green,max:640});
    stamp(876,512,known);
    if(finite(scan.paper)&&scan.paper>0&&finite(scan.cash)) {
      c.fillStyle='#e9d9bb';c.fillRect(left,616,inner,13);
      c.fillStyle=P.green;c.fillRect(left,616,inner*Math.min(1,Math.max(0,scan.cash/scan.paper)),13);
    }
    pair('Below paper value',usd(scan.gap),678,{size:23,color:P.rust});
    const freezable=scan.lines.filter(l=>l.freezeAuthority==='active');
    if(scan.partial || scan.unknownCount>0)word(scan.unknownCount?'Partial estimate · '+scan.unknownCount+' unpriced / unresolved':'Partial coverage · available balances only',left,706,16,{color:P.rust});
    if(freezable.length){
      const l=freezable[0],tag=symbolOf(l)+' · '+short(l.mint,3);
      word(tag+' — Issuer can still freeze this token.'+(freezable.length>1?' +'+(freezable.length-1)+' more.':''),left,733,17,{color:P.rust});
    }
    rule(750,2,P.rule,true);
    word('HOLDING',left,792,19,{weight:600,color:P.muted});
    word('PAPER',741,792,19,{weight:600,align:'right',color:P.muted});
    word('EST. CASH',right,792,19,{weight:600,align:'right',color:P.muted});
    const rows=[...scan.lines].sort((a,b)=>(b.paper??-1)-(a.paper??-1));
    const symbolCounts=new Map();
    for(const l of rows){const sym=symbolOf(l).toUpperCase();symbolCounts.set(sym,(symbolCounts.get(sym)||0)+1);}
    rows.slice(0,4).forEach((l,i)=>{
      const y=843+i*54;
      const tone=gradeClass(l.grade),cl=tone==='good'?P.green:tone==='bad'?P.rust:P.muted;
      c.fillStyle=tone==='good'?'#e7efe4':tone==='bad'?'#fae7dd':'#f1eee5';c.fillRect(left,y-33,39,41);
      word(l.grade||'—',left+19,y-2,26,{align:'center',weight:600,color:cl});
      if(symbolCounts.get(symbolOf(l).toUpperCase())>1){
        word(symbolOf(l),left+54,y-8,23,{weight:600,max:250});
        word(short(l.mint,4),left+54,y+9,14,{color:P.muted,max:250});
      }else word(symbolOf(l),left+54,y,25,{weight:600,max:260});
      word(usd(l.paper,1000000),741,y,23,{align:'right'});
      word(usd(l.cash,1000000),right,y,23,{align:'right',weight:600});
    });
    if(rows.length>4)word('+ '+(rows.length-4)+' more holdings',left,1059,18,{color:P.muted});
    if(rows.length===0)word(scan.partial?'Holdings unavailable':'No nonzero holdings found',left,864,22,{color:P.muted});
    word('Modeled proceeds in USDC · '+utc(scan.asOf),left,1090,16,{color:P.muted});
    const earliest=key=>rows.map(l=>l[key]).filter(Boolean).sort()[0];
    tail(scan.address,earliest('marketAsOf'),earliest('chainAsOf')||scan.asOf);
  } else {
    word('SOLANA  /  TOKEN MINT',left,174,20,{weight:600,color:P.muted});
    word(sourceName(lineSource(line)).toUpperCase(),right,174,18,{align:'right',weight:600,color:P.muted});
    c.strokeStyle=P.ink;c.lineWidth=6;c.strokeRect(left-13,203,inner+26,876);
    word('Nutrition Facts',left,286,78,{family:'Bricolage',weight:800});
    stamp(right-62,254,line.chainSource&&line.chainSource!=='UNAVAILABLE',.67);
    rule(305,3,P.ink);
    word(symbolOf(line)+'   /   '+short(line.mint,7),left,349,28,{weight:600,max:680});
    rule(374,16,P.ink);
    word('Liquidity grade',left,447,50,{family:'Bricolage',weight:750,max:550});
    const gc=gradeClass(line.grade),color=gc==='good'?P.green:gc==='bad'?P.rust:P.ink;
    word(line.grade||'—',right-8,454,74,{family:'Bricolage',weight:780,align:'right',color});
    rule(477,8,P.ink);word('% OF BENCHMARK',right,512,17,{align:'right',weight:600});
    line.factors.slice(0,6).forEach((f,i)=>{
      const y=554+i*47;
      rule(y-31,1.5,'#45493e');pair(f.label,pct(f.percent),y,{size:23});
    });
    rule(806,9,P.ink);word('Exit reality',left,849,36,{family:'Bricolage',weight:750});
    word('SALE SIZE',left,884,17,{weight:600});word('EST. PROCEEDS',716,884,17,{weight:600,align:'right'});word('IMPACT',right,884,17,{weight:600,align:'right'});
    line.exits.forEach((ex,i)=>{
      const y=922+i*39;rule(y-27,1,'#666a5f');
      word(usd(ex.size),left,y,23);word(usd(ex.cash),716,y,23,{weight:600,align:'right'});word(pct(ex.impactPct),right,y,23,{align:'right'});
    });
    let authority='Freeze: '+(line.freezeAuthority||'unknown')+'  /  Mint: '+(line.mintAuthority||'unknown');
    if(line.freezeAuthority==='active')authority='Issuer can still freeze this token.';
    word(authority,left,1050,20,{color:line.freezeAuthority==='active'?P.rust:P.muted});
    word('Proceeds modeled in USDC. Pool activity and authorities can change.',left,1109,15,{color:P.muted});
    tail(line.mint,line.marketAsOf,line.chainAsOf);
  }
  return canvas;
}

export async function downloadPrint(canvas, name) {
  const blob=await new Promise((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error('PNG encoding failed')),'image/png'));
  const url=URL.createObjectURL(blob);
  const a=document.createElement('a');a.href=url;a.download=name;a.hidden=true;
  document.body.append(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}
