import {esc, exactMoney, finite, icon, lineSource, short, sourceName, symbolOf, utc} from './print-helpers.js';
import {receipt,nutrition,sourceMark} from './papers.js';
import {makePrint,downloadPrint} from './share-print.js';
import {discoverWallets} from './wallet.js';

const $=selector=>document.querySelector(selector);
const output=$('#output'),dialog=$('#dialog'),addressInput=$('#scan-address');
const state={examples:[],scan:null,mode:'snapshot',view:'receipt',mint:null,expanded:false,serial:0,request:null,
  lastAddress:null,savedCanvas:null,connected:null,unlisten:null,modal:null};
let toastTimer;
const providers=discoverWallets(()=>{
  if(state.modal==='wallets')showWallets();
});
document.querySelectorAll('[data-icon]').forEach(el=>{el.innerHTML=icon(el.dataset.icon);el.setAttribute('aria-hidden','true');});

function validAddress(text) {
  const alphabet='123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  if(!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(text))return false;
  let value=0n;
  for(const char of text)value=value*58n+BigInt(alphabet.indexOf(char));
  const zeroes=(text.match(/^1*/)||[''])[0].length;
  let bytes=0;
  while(value>0n){bytes++;value>>=8n;}
  return bytes+zeroes===32;
}
function toast(message) {
  const el=$('#toast');el.textContent=message;el.hidden=false;clearTimeout(toastTimer);
  toastTimer=setTimeout(()=>{el.hidden=true;},3000);
}
function addressError(message='') {
  const el=$('#form-message');el.textContent=message;el.hidden=!message;
  addressInput.setAttribute('aria-invalid',String(Boolean(message)));
}
function getRoute() {
  const url=new URL(location.href);
  const path=url.pathname.match(/^\/label\/([A-Za-z0-9]+)\/?$/);
  return {address:path?.[1]||url.searchParams.get('address'),mode:url.searchParams.get('mode')==='snapshot'?'snapshot':'live',viewMint:url.searchParams.get('token')};
}
function setRoute(replace=false) {
  if(!state.scan)return;
  const url=new URL('/',location.origin);
  url.searchParams.set('address',state.scan.address);
  if(state.mode==='snapshot')url.searchParams.set('mode','snapshot');
  if(state.view==='nutrition'&&state.scan.kind==='wallet')url.searchParams.set('token',state.mint);
  if(url.pathname+url.search===location.pathname+location.search)return;
  history[replace?'replaceState':'pushState'](null,'',url.pathname+url.search);
}
function exampleFor(address) {return state.examples.find(e=>e.address===address);}
function currentLine(){return state.scan?.lines.find(l=>l.mint===state.mint)||null;}
function renderExamples() {
  $('#examples').innerHTML=state.examples.map((e,i)=>'<button class="example" data-act="example" data-testid="example" data-address="'+esc(e.address)+'" aria-pressed="'+(e.address===state.scan?.address)+'" title="'+esc(e.name+' · '+e.address)+'">'+
    '<span class="tile">'+icon(['wallet','bag','pools'][i]||'chips')+'</span><span class="example-copy"><strong>'+esc(e.name)+'</strong><small>'+esc(e.description||short(e.address,5))+'</small></span><span class="move">'+icon('arrow')+'</span></button>').join('');
}
function toolsEnabled(scan) {
  for(const a of ['download','preview'])document.querySelector('[data-act="'+a+'"]').disabled=!scan;
  $('[data-act=receipt]').disabled=!scan||scan.kind!=='wallet';
  $('[data-act=nutrition]').disabled=!scan?.lines.length;
}
function render() {
  const scan=state.scan;
  const line=currentLine();
  const isLabel=state.view==='nutrition'&&line;
  output.setAttribute('aria-busy','false');
  output.innerHTML=isLabel?nutrition(scan,line):receipt(scan,exampleFor(scan.address),state.expanded);
  $('[data-act=receipt]').setAttribute('aria-pressed',String(!isLabel));
  $('[data-act=nutrition]').setAttribute('aria-pressed',String(Boolean(isLabel)));
  toolsEnabled(scan);renderExamples();
  const foot=$('#desk-foot');foot.hidden=false;
  foot.innerHTML='<button type="button" data-act="sources">'+icon('info')+' Source details</button>'+
    (isLabel?'<button type="button" data-act="blink" title="Copy the public Solana Action link">'+icon('external')+' Copy Blink link</button>':'')+
    '<button type="button" data-act="refresh" data-testid="refresh">'+icon('refresh')+' Refresh live</button>';
  document.title=(isLabel?symbolOf(line)+' · Token nutrition':(exampleFor(scan.address)?.name||'Wallet receipt'))+' — WalletReceipt';
}
function focusResult() {
  const desk=$('#desk');
  if(matchMedia('(max-width:760px)').matches)desk.scrollIntoView({block:'start',behavior:'instant'});
}
async function load(address,{mode='live',historyChange=true,viewMint=null,focus=false}={}) {
  if(!validAddress(address||'')) {
    addressError('Enter a valid Solana wallet or token mint address.');addressInput.focus();return;
  }
  addressError();
  state.lastAddress=address;
  state.request?.abort();
  const sequence=++state.serial,request=new AbortController();
  state.request=request;state.mode=mode;state.scan=null;state.savedCanvas=null;state.expanded=false;
  toolsEnabled(null);renderExamples();
  output.setAttribute('aria-busy','true');
  output.innerHTML='<div class="empty-paper"><h2>'+(mode==='snapshot'?'Opening snapshot':'Reading Solana mainnet')+'</h2><p>'+esc(short(address,7))+'</p></div>';
  $('#desk-foot').hidden=true;
  if(focus)focusResult();
  const url=new URL('/api/scan',location.origin);
  url.searchParams.set('address',address);if(mode==='snapshot')url.searchParams.set('mode','snapshot');
  try {
    const res=await fetch(url,{signal:request.signal});
    const data=await res.json();
    if(!res.ok)throw new Error(data.message||data.error||'Could not read this address.');
    if(sequence!==state.serial)return;
    if(data.address!==address||!Array.isArray(data.lines))throw new Error('The upstream response could not be verified.');
    state.scan=data;
    const selected=data.lines.find(l=>l.mint===viewMint);
    state.view=data.kind==='mint'||selected?'nutrition':'receipt';
    state.mint=selected?.mint||data.lines[0]?.mint||null;
    render();if(historyChange)setRoute();
  } catch(error) {
    if(request.signal.aborted||sequence!==state.serial)return;
    output.setAttribute('aria-busy','false');
    output.innerHTML='<div class="empty-paper"><h2>Scan unavailable</h2><p>'+esc(short(address,7))+'</p><p>'+esc(error.message||'Upstream data is temporarily unavailable.')+'</p><button class="dark" data-act="retry">Try live again</button>'+
      (exampleFor(address)?' <button class="plain" data-act="retry-snapshot">Open verified snapshot</button>':'')+'</div>';
  }
}
function switchView(view,mint) {
  const scan=state.scan;if(!scan)return;
  if(view==='receipt'&&scan.kind!=='wallet')return;
  if(view==='nutrition'){
    const line=scan.lines.find(l=>l.mint===mint)||currentLine()||scan.lines[0];
    if(!line)return;state.mint=line.mint;
  }
  state.view=view;state.savedCanvas=null;render();setRoute();
}
function showDialog(title,body,kind) {
  state.modal=kind;
  dialog.innerHTML='<div class="dialog-body"><div class="dialog-heading"><h2 id="dialog-title">'+esc(title)+'</h2><button type="button" class="dialog-close" data-act="close"'+(kind==='preview'?' data-testid="close-preview"':'')+' aria-label="Close dialog">'+icon('close')+'</button></div>'+body+'</div>';
  if(!dialog.open)dialog.showModal();
}
function method() {
  showDialog('How estimates work',
    '<h3>Paper value</h3><p>We multiply the tokens in your wallet by their observed market prices. Solana RPC supplies balances and issuer permissions.</p>'+
    '<h3>Cash-out in USDC</h3><p>We look for an indexed pool into USDC, or a two-pool path through SOL. The estimate uses half of each pool’s reported liquidity as a reserve and allows 1% per swap. Larger sales generally move the price more.</p>'+
    '<h3>Liquidity grades</h3><p>We score pool depth, age, 24-hour volume, two-sided trading and issuer permissions. Open any factor on the token label to see the observation behind it. An em dash marks a missing value.</p>'+
    '<h3>Reading the stamp</h3><p>“Checked” means public Solana account data was observed. The printed UTC time and source identify live readings and saved snapshots. Actual execution prices can differ.</p>'+
    '<p><a class="plain" href="https://www.coingecko.com/" target="_blank" rel="noreferrer">Powered by CoinGecko '+icon('external')+'</a></p>','method');
}
function sources() {
  const scan=state.scan;if(!scan)return;
  const lines=state.view==='nutrition'?[currentLine()].filter(Boolean):scan.lines;
  const details=lines.map(l=>{
    const pools=(l.routePools||[]).filter(p=>validAddress(p.address||'')).map(p=>'<a class="plain" href="https://www.geckoterminal.com/solana/pools/'+encodeURIComponent(p.address)+'" target="_blank" rel="noreferrer">'+esc(p.name||short(p.address))+' '+icon('external')+'</a>').join(' · ');
    const mintLink='<a class="plain" href="https://explorer.solana.com/address/'+encodeURIComponent(l.mint)+'" target="_blank" rel="noreferrer">'+esc(short(l.mint,6))+' '+icon('external')+'</a>';
    const marketInputs = Object.entries(l.marketInputs || {});
    const explainMarket = l.marketSource === 'MIXED' || marketInputs.some(([, r]) => r.source === 'UNAVAILABLE');
    const observations = explainMarket ? marketInputs.map(([key, r]) => '<small>' +
      ({price:'Token prices', pools:'Token pools', bridge:'SOL / USDC pools'})[key] + ' · ' + esc(sourceName(r.source)) +
      (r.at ? ' · ' + esc(utc(r.at,true)) : '') + '</small>').join('') : '';
    return '<div class="source-row"><strong>'+esc(symbolOf(l))+' · '+esc(l.route)+'</strong><small>Market · '+esc(sourceName(l.marketSource))+' · '+esc(utc(l.marketAsOf,true))+'</small><small>Chain · '+esc(sourceName(l.chainSource))+' · '+esc(utc(l.chainAsOf,true))+'</small><small>'+mintLink+(pools?' · '+pools:'')+'</small><small>'+esc(l.routeExplanation||'')+'</small>'+
      observations+(l.warning||[]).map(w=>'<small>'+esc(w)+'</small>').join('')+'</div>';
  }).join('');
  showDialog('Source details','<p>'+sourceMark(scan.source)+' · '+esc(utc(scan.asOf,true))+'</p>'+
    (scan.notes?.length?'<ul>'+scan.notes.map(n=>'<li>'+esc(n)+'</li>').join('')+'</ul>':'')+
    '<p>Observation times are in UTC. Each market reading comes from CoinGecko or GeckoTerminal. Solana mainnet supplies wallet balances and mint authorities.</p>'+
    details+'<p><a class="plain" href="https://www.coingecko.com/" target="_blank" rel="noreferrer">Powered by CoinGecko '+icon('external')+'</a></p>','sources');
}
async function copyBlink() {
  const line=currentLine();if(!line)return;
  const link=new URL('/label/'+line.mint,location.origin).href;
  try {
    await navigator.clipboard.writeText(link);
    toast('Blink link copied');
  }catch{
    showDialog('Share this token','<p>Copy the link to open this label in a compatible Solana Blink client.</p><div class="input-tray"><input aria-label="Token Blink link" readonly value="'+esc(link)+'"></div>','blink');
    const input=dialog.querySelector('input');input.focus();input.select();
  }
}
function showWallets() {
  if(state.connected){
    showDialog('Connected wallet','<p>'+esc(state.connected.name)+' · '+esc(short(state.connected.address,8))+'</p>'+
      '<button class="wallet-choice" data-act="wallet-scan">Scan this wallet <span>'+icon('arrow')+'</span></button><button class="wallet-choice" data-act="disconnect">Disconnect <span>'+icon('close')+'</span></button>','wallets');return;
  }
  const list=providers();
  const choices=list.map((p,i)=>'<button class="wallet-choice" data-act="wallet-choice" data-index="'+i+'">'+esc(p.name)+' <span>Connect '+icon('arrow')+'</span></button>').join('');
  const official=[['Phantom','https://phantom.com/download'],['Solflare','https://www.solflare.com/download/']].filter(([n])=>!list.some(p=>p.name.toLowerCase()===n.toLowerCase()));
  showDialog('Connect a wallet','<p>'+(list.length?'Choose a wallet to read its public Solana address.':'No compatible wallet was detected. Open this page in a Solana wallet browser, install a wallet, or paste a public address.')+'</p>'+choices+
    official.map(([name,url])=>'<a class="wallet-link" href="'+url+'" target="_blank" rel="noreferrer">'+name+' <span>Get wallet '+icon('external')+'</span></a>').join('')+
    '<p id="wallet-error" role="status"></p>','wallets');
}
function detach() {
  state.unlisten?.();state.unlisten=null;state.connected=null;$('#wallet-name').textContent='Connect wallet';
}
async function connect(i,button) {
  const p=providers()[i];if(!p)return;
  button.disabled=true;
  try {
    const address=await p.connect();
    if(!validAddress(address))throw new Error('The connected account has no valid Solana address.');
    detach();state.connected={...p,address};$('#wallet-name').textContent=short(address,4);
    state.unlisten=p.listen(newAddress=>{
      if(!newAddress){detach();return;}
      if(!validAddress(newAddress)||state.connected?.address===newAddress)return;
      state.connected.address=newAddress;$('#wallet-name').textContent=short(newAddress,4);addressInput.value=newAddress;load(newAddress);
    })||null;
    addressInput.value=address;dialog.close();await load(address,{focus:true});
  } catch {
    const el=$('#wallet-error');if(el)el.textContent='Connection did not finish. You can try again or scan a public address.';
  } finally {button.disabled=false;}
}
async function exportView(preview) {
  const scan=state.scan;if(!scan)return;
  const line=state.view==='nutrition'?currentLine():null;
  const key=(line?.mint||scan.address)+'/'+scan.asOf+'/'+state.view;
  try {
    let canvas=state.savedCanvas?.key===key?state.savedCanvas.canvas:null;
    if(!canvas){canvas=await makePrint(scan,line,exampleFor(scan.address)?.name);}
    if(state.scan!==scan||(line?state.view!=='nutrition'||line.mint!==state.mint:state.view!=='receipt'))return;
    state.savedCanvas={canvas,key};
    if(preview){
      showDialog('Share print','<div class="preview-frame" data-testid="export-preview"></div><div class="dialog-exports"><small>PNG · 1080 × 1350</small><button class="dark" data-act="preview-download" data-testid="preview-png">'+icon('download')+' Save PNG</button></div>','preview');
      canvas.setAttribute('aria-label',line?'Share image of '+symbolOf(line)+' token nutrition label':'Share image of this wallet receipt');
      $('.preview-frame').append(canvas);
    }else{
      const prefix=line?'token-label':'wallet-receipt';
      await downloadPrint(canvas,prefix+'-'+(line?.mint||scan.address).slice(0,9)+'.png');toast('PNG downloaded');
    }
  }catch{toast('The share image could not be generated. Try again.');}
}
document.addEventListener('click',async event=>{
  const button=event.target.closest('[data-act]');if(!button)return;
  const action=button.dataset.act;
  if(action==='method')method();
  else if(action==='example')await load(button.dataset.address,{mode:'snapshot',focus:true});
  else if(action==='holding')switchView('nutrition',button.dataset.mint);
  else if(action==='receipt'||action==='nutrition')switchView(action);
  else if(action==='more'){state.expanded=!state.expanded;render();}
  else if(action==='sources')sources();
  else if(action==='blink')await copyBlink();
  else if(action==='refresh'){const scan=state.scan;if(scan)await load(scan.address,{viewMint:state.view==='nutrition'?state.mint:null});}
  else if(action==='retry'||action==='retry-snapshot')await load(state.lastAddress,{mode:action==='retry'?'live':'snapshot'});
  else if(action==='preview'||action==='download'||action==='preview-download')await exportView(action==='preview');
  else if(action==='close')dialog.close();
  else if(action==='connect')showWallets();
  else if(action==='wallet-choice')await connect(Number(button.dataset.index),button);
  else if(action==='wallet-scan'&&state.connected){dialog.close();await load(state.connected.address,{focus:true});}
  else if(action==='disconnect'&&state.connected){
    try{await state.connected.disconnect();}catch{}finally{detach();dialog.close();toast('Wallet disconnected');}
  }
});
document.addEventListener('change',event=>{if(event.target.id==='label-token')switchView('nutrition',event.target.value);});
dialog.addEventListener('close',()=>{state.modal=null;});
dialog.addEventListener('click',event=>{if(event.target===dialog)dialog.close();});
$('#address-form').addEventListener('submit',event=>{event.preventDefault();load(addressInput.value.trim(),{focus:true});});
addressInput.addEventListener('input',()=>addressError());
async function openRoute() {
  const route=getRoute();
  const address=route.address||state.examples[0]?.address;
  if(!address){
    output.setAttribute('aria-busy','false');output.innerHTML='<div class="empty-paper"><h2>Scan a wallet</h2><p>Paste a public Solana address to get started.</p></div>';return;
  }
  if(!validAddress(address)){output.setAttribute('aria-busy','false');output.innerHTML='<div class="empty-paper"><h2>Invalid address</h2><p>Paste a valid Solana wallet or token mint.</p></div>';return;}
  await load(address,{mode:route.address?route.mode:'snapshot',historyChange:false,viewMint:route.viewMint});
}
window.addEventListener('popstate',openRoute);
async function boot(){
  try {
    const res=await fetch('/api/examples');if(res.ok){const data=await res.json();state.examples=Array.isArray(data.examples)?data.examples:[];}
  }catch{}
  renderExamples();await openRoute();
}
boot();
