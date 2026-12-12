import {barcode, esc, exactMoney, finite, gradeClass, icon, lineSource, pct, serial, short, solana, sourceName, symbolOf, units, usd, utc} from './print-helpers.js';

const credit='<a class="credit" href="https://www.coingecko.com/" target="_blank" rel="noreferrer">Powered by CoinGecko '+icon('external')+'</a>';
const addrLink=address=>'<a href="https://explorer.solana.com/address/'+encodeURIComponent(address)+'" target="_blank" rel="noreferrer" title="'+esc(address)+'">'+esc(short(address,5))+' '+icon('external')+'</a>';
export const sourceMark=s=>'<span class="source '+(s==='LIVE'?'live':s==='UNAVAILABLE'?'unavailable':'')+'"><i></i>'+esc(sourceName(s))+'</span>';
const grade=g=>'<span class="grade '+gradeClass(g)+'" title="Liquidity grade '+esc(g||'unavailable')+'">'+esc(g||'—')+'</span>';
const money=(n,cap)=>'<span title="'+esc(exactMoney(n))+'">'+esc(usd(n,cap))+'</span>';
const stamp=known=>'<span class="stamp '+(!known?'uncertain':'')+'" title="'+(known?'Solana mainnet account data observed':'Mainnet account data unavailable')+'"><span>Solana</span>'+solana+'<span>'+(known?'Checked':'Unknown')+'</span></span>';
function tail(address) {
  const id=serial(address);
  return '<div class="paper-tail"><div>'+barcode(id)+'<span class="barcode-label">'+id+'</span></div><span class="tail-network">'+icon('receipt')+' Solana mainnet</span></div>';
}
function holding(line,duplicate) {
  const name=symbolOf(line);
  return '<button type="button" class="holding" data-act="holding" data-testid="holding" data-mint="'+esc(line.mint)+'" aria-label="Open '+esc(name)+' token nutrition label">'+
    '<span class="token-cell">'+grade(line.grade)+'<span class="token-info"><strong>'+esc(name)+'</strong><small title="'+esc(line.mint)+'">'+esc(duplicate?short(line.mint,4):units(line.amount)+' units')+'</small></span></span>'+
    '<span class="money">'+money(line.paper,1000000)+'</span><span class="money cash">'+money(line.cash,1000000)+'</span><span class="row-arrow" aria-hidden="true">›</span></button>';
}
export function receipt(scan,example,expanded) {
  const rows=expanded?scan.lines:scan.lines.slice(0,3);
  const symbolCounts=new Map();
  for(const line of scan.lines){const name=symbolOf(line).toUpperCase();symbolCounts.set(name,(symbolCounts.get(name)||0)+1);}
  const freezable=scan.lines.filter(line=>line.freezeAuthority==='active');
  const first=freezable[0];
  const freezeName=first?symbolOf(first)+(symbolCounts.get(symbolOf(first).toUpperCase())>1?' · '+short(first.mint,3):''):'';
  const freezeAlert=first?'<button type="button" class="freeze-alert" data-act="holding" data-mint="'+esc(first.mint)+'"><b>'+esc(freezeName)+'</b><span>Issuer can still freeze this token.'+(freezable.length>1?' +'+(freezable.length-1)+' more.':'')+'</span><i aria-hidden="true">›</i></button>':'';
  const known=scan.lines.some(l=>l.chainSource&&l.chainSource!=='UNAVAILABLE')||(!scan.lines.length&&scan.source!=='UNAVAILABLE');
  const ratio=finite(scan.gap)&&finite(scan.paper)&&scan.paper>0&&finite(scan.cash)?Math.max(0,Math.min(100,scan.cash/scan.paper*100)):null;
  const meta='<div class="paper-micro">'+credit+sourceMark(scan.source)+'</div>';
  const coverage=scan.partial?'<p class="coverage">Available holdings only.'+(scan.unknownCount?' '+esc(scan.unknownCount)+' holding'+(scan.unknownCount===1?' has':'s have')+' missing values.':' Some balances could not be checked.')+'</p>':'';
  return '<article class="paper" data-testid="receipt" data-address="'+esc(scan.address)+'">'+meta+
    '<h2 class="receipt-title">Wallet receipt</h2><div class="ident"><strong>'+esc(example?.name||'Public wallet')+'</strong><span>/</span>'+addrLink(scan.address)+'</div>'+
    '<div class="observation">As of '+esc(utc(scan.asOf))+'</div><hr class="dash">'+
    '<div class="paper-line"><span>Paper value</span><strong>'+money(scan.paper)+'</strong></div>'+
    '<div class="main-value"><div class="amount-copy"><div class="tiny">Estimated cash-out · USDC</div><strong class="big-cash" title="'+esc(exactMoney(scan.cash))+'">'+esc(usd(scan.cash))+'</strong></div>'+stamp(known)+'</div>'+
    (ratio===null?'':'<div class="meter" aria-hidden="true"><b style="width:'+ratio+'%"></b></div>')+
    '<div class="gap-row"><span>Below paper value</span><strong>'+money(scan.gap)+'</strong></div>'+coverage+freezeAlert+'<hr class="dash">'+
    '<div class="table-head" aria-hidden="true"><span>Holding</span><span>Paper</span><span>Est. cash</span><span></span></div>'+
    (rows.length?rows.map(l=>holding(l,symbolCounts.get(symbolOf(l).toUpperCase())>1)).join(''):'<p class="foot-note">'+(scan.partial?'Holdings unavailable.':'No nonzero holdings found.')+'</p>')+
    (scan.lines.length>3?'<button class="more" type="button" data-act="more">'+(expanded?'Show top 3':'View all '+scan.lines.length+' holdings')+'</button>':'')+
    '<hr class="dash">'+tail(scan.address)+'</article>';
}
function measure(line,i){
  if(i===0)return usd(line.reserve,10000);
  if(i===1)return finite(line.ageDays)?units(line.ageDays)+'d':'—';
  if(i===2)return usd(line.volume,10000);
  if(i===3)return finite(line.buys)&&finite(line.sells)?units(line.buys)+' / '+units(line.sells):'—';
  if(i===4)return '';
  return '';
}
export function nutrition(scan,line) {
  const direct=scan.kind==='mint';
  const choose=(!direct&&scan.lines.length>1)?'<label class="label-choose">Token <select aria-label="Choose token" id="label-token">'+scan.lines.map(l=>'<option value="'+esc(l.mint)+'"'+(l.mint===line.mint?' selected':'')+'>'+esc(symbolOf(l))+' · '+esc(short(l.mint,3))+'</option>').join('')+'</select></label>':'';
  const warnings=(line.warning||[]).map(w=>'<p class="warning '+(w.toLowerCase().includes('freeze')?'freeze':'')+'">'+esc(w)+'</p>').join('');
  return '<article class="paper label-paper" data-testid="nutrition" data-mint="'+esc(line.mint)+'">'+
    '<div class="paper-micro">'+credit+sourceMark(lineSource(line))+'</div>'+choose+
    '<div class="fda"><h2>Nutrition Facts</h2><div class="fda-token"><strong>'+esc(symbolOf(line))+'</strong><span>·</span><span>'+esc(line.name||'Token')+'</span></div>'+
    '<div class="fda-block"><div class="fda-grade"><span><strong>Liquidity grade</strong><small>'+esc(finite(line.score)?line.score+'/100':'Insufficient data')+'</small></span>'+grade(line.grade)+'</div></div>'+
    '<div class="fda-amount-title">% of benchmark</div>'+
    line.factors.map((f,i)=>'<details class="factor"><summary><strong>'+esc(f.label)+'</strong><span class="measure">'+esc(measure(line,i))+'</span><b>'+esc(pct(f.percent))+'</b></summary><p>'+esc(f.explanation)+'</p></details>').join('')+
    '<div class="exit-head"><h3>Exit reality</h3><span class="fda-table-caption">USDC</span></div>'+
    '<table class="exit-table"><thead><tr><th scope="col">Sale size</th><th scope="col">Est. proceeds</th><th scope="col">Impact</th></tr></thead><tbody>'+
    line.exits.map(ex=>'<tr><td>'+esc(usd(ex.size).replace(/\.00$/,''))+'</td><td>'+money(ex.cash)+'</td><td>'+esc(pct(ex.impactPct))+'</td></tr>').join('')+'</tbody></table>'+
    '<p class="label-author">Mint authority: <b>'+esc(line.mintAuthority)+'</b> · Freeze: <b>'+esc(line.freezeAuthority)+'</b></p>'+warnings+
    '<p class="label-fn">'+esc(line.routeExplanation||'')+'</p></div>'+
    '<div class="ident"><span>Mint</span>'+addrLink(line.mint)+'</div>'+
    '<div class="observation">Market '+esc(utc(line.marketAsOf))+' · Chain '+esc(utc(line.chainAsOf))+'</div><hr class="dash">'+tail(line.mint)+'</article>';
}
