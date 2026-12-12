// Only the address returned by connect is used. Providers receive no transaction.
export function discoverWallets(onChange) {
  const registered=new Set();
  const api=Object.freeze({register(...wallets) {
    for(const w of wallets)registered.add(w);
    onChange();
    return ()=>{for(const w of wallets)registered.delete(w);onChange();};
  }});
  window.addEventListener('wallet-standard:register-wallet',event=>{
    if(typeof event.detail==='function')event.detail(api);
  });
  window.dispatchEvent(new CustomEvent('wallet-standard:app-ready',{detail:api}));
  return ()=>{
    const providers=[];
    for(const w of registered) {
      const connect=w?.features?.['standard:connect'];
      if(!connect || !w.chains?.some(chain=>chain.startsWith('solana:')))continue;
      providers.push({
        name:w.name,
        connect:async()=>{
          const {accounts}=await connect.connect();
          const accountsForChain=accounts.filter(account=>account.chains?.some(chain=>chain.startsWith('solana:')));
          const account=accountsForChain.find(a=>a.chains.includes('solana:mainnet'))||accountsForChain[0];
          if(!account)throw new Error('The wallet did not provide a Solana account.');
          return account.address;
        },
        disconnect:()=>w.features['standard:disconnect']?.disconnect(),
        listen:fn=>w.features['standard:events']?.on('change',evt=>{
          if(!evt.accounts)return;
          const account=evt.accounts.find(a=>a.chains?.includes('solana:mainnet'))||evt.accounts.find(a=>a.chains?.some(c=>c.startsWith('solana:')));
          fn(account?.address||null);
        })
      });
    }
    const injected=[['Phantom',window.phantom?.solana || (window.solana?.isPhantom && window.solana)],['Solflare',window.solflare]];
    for(const [name,p] of injected) {
      if(!p?.connect || providers.some(w=>w.name.toLowerCase()===name.toLowerCase()))continue;
      providers.push({name,
        connect:async()=>{
          const result=await p.connect();
          const address=(result?.publicKey||p.publicKey)?.toString();
          if(!address)throw new Error('The wallet did not provide a public address.');
          return address;
        },
        disconnect:()=>p.disconnect?.(),
        listen:fn=>{
          const change=key=>fn(key?.toString()||null),end=()=>fn(null);
          p.on?.('accountChanged',change);p.on?.('disconnect',end);
          return ()=>{p.removeListener?.('accountChanged',change);p.removeListener?.('disconnect',end);};
        }
      });
    }
    return providers;
  };
}
