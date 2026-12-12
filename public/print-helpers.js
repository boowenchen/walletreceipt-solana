const paths = {
  wallet: '<path d="M3 7h16a2 2 0 0 1 2 2v9H5a2 2 0 0 1-2-2V7Zm0 0 13-4 1 4"/><path d="M21 11h-6v4h6"/><path d="M17 13h.01"/>',
  scan: '<path d="M8 3H4v4m12-4h4v4M4 16v4h4m12-4v4h-4M5 12h14"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  external: '<path d="M6 18 18 6M8 6h10v10"/>',
  receipt: '<path d="M5 3h14v18l-2.3-1.7-2.4 1.7-2.3-1.7L9.7 21l-2.4-1.7L5 21V3Z"/><path d="M8 7h8m-8 4h4m2 0h2m-8 4h5"/>',
  label: '<rect x="4" y="3" width="16" height="18" rx="1"/><path d="M7 7h10M7 10h10m-10 4h5m2 0h3m-10 3h10"/>',
  eye: '<path d="M2 12s3.7-6.5 10-6.5S22 12 22 12s-3.7 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.7"/>',
  download: '<path d="M12 3v12m-4-4 4 4 4-4M4 16v4h16v-4"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 4v3"/>',
  refresh: '<path d="M20 9a8 8 0 1 0 .2 6M20 4v5h-5"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>',
  chips: '<path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/>',
  bag: '<path d="M4 9h16l-1 11H5L4 9Zm4 0V7a4 4 0 0 1 8 0v2"/><path d="M8 13h8"/>',
  pools: '<path d="M3 9c3-3 5 3 8 0s5 3 10 0M3 14c3-3 5 3 8 0s5 3 10 0M3 19c3-3 5 3 8 0s5 3 10 0"/><path d="M6 4h12"/>',
  check: '<path d="m4 12 5 5L20 6"/>'
};

export function icon(name) {
  return '<span class="icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' + (paths[name] || '') + '</svg></span>';
}

export const solana = '<svg class="sol" viewBox="0 0 24 19" fill="currentColor" aria-hidden="true"><path d="m5 0-5 5h19l5-5ZM0 7l5 5h19l-5-5ZM5 14l-5 5h19l5-5Z"/></svg>';
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}
export const finite = n => typeof n === 'number' && Number.isFinite(n);
const dollars = new Intl.NumberFormat('en-US', {style:'currency',currency:'USD',minimumFractionDigits:2,maximumFractionDigits:2});
const compact = new Intl.NumberFormat('en-US', {notation:'compact',maximumFractionDigits:2});
const quantity = new Intl.NumberFormat('en-US', {maximumFractionDigits:4});
export const exactMoney = n => finite(n) ? dollars.format(n) : 'Unknown';
export function usd(n, threshold = 10000000) {
  if (!finite(n)) return '—';
  if (n > 0 && n < 0.01) return '<$0.01';
  return Math.abs(n) >= threshold ? '$'+compact.format(n) : dollars.format(n);
}
export function units(n) {
  if (!finite(n)) return '—';
  if (n > 0 && n < .0001) return '<0.0001';
  return Math.abs(n) >= 100000 ? compact.format(n) : quantity.format(n);
}
export function pct(n) {
  if (!finite(n)) return '—';
  if (n > 0 && n < .01) return '<0.01%';
  return n.toLocaleString('en-US',{maximumFractionDigits:2})+'%';
}
export function short(address, length = 5) {
  const text = String(address || '');
  return text.length > 2*length+1 ? text.slice(0,length)+'…'+text.slice(-length) : text;
}
export function utc(value, seconds = false) {
  if (!value) return 'Time unavailable';
  const d = new Date(value);
  if (Number.isNaN(d.valueOf())) return 'Time unavailable';
  return d.toISOString().slice(0,seconds?19:16).replace('T',' ')+' UTC';
}
export function sourceName(source) {
  return ({LIVE:'Live',VERIFIED_SNAPSHOT:'Verified snapshot',SNAPSHOT:'Verified snapshot',MIXED:'Mixed sources',UNAVAILABLE:'Unavailable',
    PARTIAL_LIVE:'Live · incomplete',PARTIAL_VERIFIED_SNAPSHOT:'Snapshot · incomplete',PARTIAL_MIXED:'Mixed · incomplete'})[source] || 'Unavailable';
}
export function gradeClass(grade) {
  return ['A','B'].includes(grade)?'good':grade==='C'?'fair':['D','E','F'].includes(grade)?'bad':'';
}
export const symbolOf = line => line.symbol || short(line.mint,4) || 'Token';
export function lineSource(line) {
  const readings = [line.marketSource, line.chainSource];
  const known = new Set(readings.filter(s => s && s !== 'UNAVAILABLE')
    .map(s => s === 'SNAPSHOT' ? 'VERIFIED_SNAPSHOT' : s));
  if (known.size === 0) return 'UNAVAILABLE';
  const origin = known.size > 1 ? 'MIXED' : [...known][0];
  const missing = readings.some(s => !s || s === 'UNAVAILABLE') ||
    Object.values(line.marketInputs || {}).some(read => read.source === 'UNAVAILABLE');
  return missing ? 'PARTIAL_' + origin : origin;
}
export function serial(address) {
  let hash = 2166136261;
  for (const char of String(address)) hash = Math.imul(hash ^ char.charCodeAt(0),16777619);
  return (hash>>>0).toString(16).toUpperCase().padStart(8,'0');
}
// Code 39 encodes the same hexadecimal identifier printed below the bars.
const code39 = {
  '0':'nnnwwnwnn','1':'wnnwnnnnw','2':'nnwwnnnnw','3':'wnwwnnnnn','4':'nnnwwnnnw','5':'wnnwwnnnn','6':'nnwwwnnnn','7':'nnnwnnwnw','8':'wnnwnnwnn','9':'nnwwnnwnn',
  'A':'wnnnnwnnw','B':'nnwnnwnnw','C':'wnwnnwnnn','D':'nnnnwwnnw','E':'wnnnwwnnn','F':'nnwnwwnnn','*':'nwnnwnwnn'
};
export function bars(id) {
  let pos=6;
  const rects=[];
  for(const c of '*'+id+'*') {
    for (const [i,width] of [...code39[c]].entries()) {
      const w=width==='w'?3:1;
      if(i%2===0) rects.push([pos,w]);
      pos+=w;
    }
    pos++;
  }
  return {rects,width:pos+5};
}
export function barcode(id) {
  const b = bars(id);
  return '<svg class="barcode" aria-hidden="true" preserveAspectRatio="none" viewBox="0 0 '+b.width+' 20"><g fill="#25291f">'+b.rects.map(([x,w])=>'<rect x="'+x+'" y="0" width="'+w+'" height="20"/>').join('')+'</g></svg>';
}
