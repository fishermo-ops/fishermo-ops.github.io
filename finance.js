/* One row per order comes from OpsLedger. Count a reason once per order,
   even when several parcels or reviews have triggered the same rule. */
(function(scope){
  'use strict';
  const priority=[
    'pickup_overdue','ship_overdue','delivery_overdue','refund_issue','package_mismatch',
    'missing_cost','refund_pending','ship_due','stale','refused','loss','cod_unpaid','low_review'
  ];
  const stages=['pending','paid','packed','shipped','delivered','cancelled','refused'];
  function flagsFor(order){
    const flags=new Set(order.flags);
    if(order.recognized&&order.profit!=null&&order.profit<0)flags.add('loss');
    if(order.payment_method==='cod'&&!order.recognized&&['paid','packed','shipped'].includes(order.status))flags.add('cod_unpaid');
    return [...flags];
  }
  function matches(o,key){
    if(key==='all')return true;
    if(key==='yes'||key==='no')return Boolean(o.recognized)===(key==='yes');
    if(key==='refunded')return o.recognized&&o.refund_amount>0;
    if(stages.includes(key))return o.status===key;
    const flags=flagsFor(o);
    if(key==='flagged')return flags.length>0;
    return flags.includes(key==='cod'?'cod_unpaid':key);
  }
  function summarize(orders){
    const status=Object.fromEntries(stages.map(key=>[key,0]));
    const counts=Object.fromEntries(priority.map(key=>[key,0]));
    let hits=0;
    const issues=[];
    for(const order of orders){
      if(Object.hasOwn(status,order.status))status[order.status]++;
      const flags=flagsFor(order);
      if(!flags.length)continue;
      hits+=flags.length;
      for(const flag of flags)counts[flag]=(counts[flag]||0)+1;
      const rank=priority.findIndex(key=>flags.includes(key));
      issues.push({order,rank:rank===-1?priority.length:rank,size:flags.length});
    }
    issues.sort((a,b)=>a.rank-b.rank||b.size-a.size||a.order.ordered_at.localeCompare(b.order.ordered_at));
    return {status,counts,hits,queue:issues.map(entry=>entry.order)};
  }
  scope.OpsReview={flagsFor,matches,summarize,stages};
})(globalThis);

/* The public example and active ledger share one amount bridge. */
window.Finance = (() => {
 'use strict';
 const money = v => v == null ? '—' : v.toLocaleString('en-US',{maximumFractionDigits:2});
 const round = n => Math.round(n * 100) / 100;
 const en = () => document.documentElement.dataset.language === 'en';
 const t = (zh,us) => en() ? us : zh;
 const storeName=code=>code==='id'?t('印尼百货店','Indonesia General Store'):code==='my'?t('马来西亚百货店','Malaysia General Store'):'';
 const icons = [
  'M3 3h7v8H3zM14 3h7v5h-7zM3 15h7v6H3zM14 12h7v9h-7z',
  'M5 3h14v18l-3-2-4 2-4-2-3 2zM9 8h6m-6 5h4',
  'M3 6l9-4 9 4v12l-9 4-9-4zM3 6l9 4 9-4m-9 4v12M8 4l9 4',
  'M3 18l6-6 4 4 8-10M15 6h6v6',
  'M5 3h14v18H5zM9 16v-2m3 2V9m3 7v-5',
  'M3 10v10h18V10M12 15V3m-5 5 5-5 5 5',
  'M3 4h18v16H3zM3 10h18M10 10v10M3 15h18',
  'M10 20a8 8 0 1 1 0-16 8 8 0 0 1 0 16zM16 18l5 4M7 12l2 2 4-5',
  'M3 20V10m6 10V4m6 16v-7m6 7V7',
  'M4 12h16m-7-7 7 7-7 7',
  'M6 4v4M18 4v4M3 6h18v15H3zM3 11h18',
  'M4 12V7a8 8 0 0 1 16 0v5M2 12h20v9H2zM12 15v3'
 ];
 const icon = i => `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[i]}"/></svg>`;
 function bridge({k,orders,availability:av},demo=false) {
   const raw=round(orders.reduce((s,o)=>s+Number(o.amount),0));
   const lines=[
    [t('订单总额','Order value'),raw,'all','total'],
    [t('未计收入','Unrecognized'),round(raw-k.revenue),'no','hold'],
    [t('确认收入','Recognized'),k.revenue,'yes','total'],
    [t('完成退款','Refunds'),av.refunds?k.refunds:null,'refunded','deduct'],
    [t('净收入','Net revenue'),av.refunds?k.net_revenue:null,'net_revenue','subtotal'],
    [t('商品成本','Goods'),k.item_cost,'item_cost','deduct'],
    [t('运费','Shipping'),k.shipping_cost,'shipping_cost','deduct'],
    [t('平台费','Fees'),k.fee,'fee','deduct'],
    [t('广告前贡献','Before ads'),k.order_profit,'profit','subtotal'],
    [t('广告花费','Ad spend'),av.ads?k.ad_spend:null,'ads','deduct'],
    [t('投放后贡献','Contribution'),av.profit?k.profit:null,'check','end']
   ];
   let balance=0;
   const steps=lines.map(([label,value,key,kind])=>{
    const minus=kind==='deduct'||kind==='hold';
    const start=minus?balance:0;
    balance=minus?(start==null||value==null?null:round(start-value)):value;
    if(key==='refunded'&&!av.refunds)balance=k.revenue;
    if(kind==='subtotal'&&!av.refunds)balance=k.revenue;
    return {start,end:balance,label,value,key,kind,minus};
   });
   const points=steps.flatMap(row=>[row.start,row.end]).filter(Number.isFinite);
   const low=Math.min(...points),scale=Math.max(.01,Math.max(...points)-low);
   const rows=steps.map(({start,end,label,value,key,kind,minus})=>{
    const pos=100*(Math.min(start,end)-low)/scale,width=100*Math.abs(end-start)/scale;
    const target=value!=null?key:k.missing_cost_orders&&['item_cost','fee','shipping_cost','check','profit'].includes(key)?'missing_cost':'data';
    const attr=demo?`href="#merchant/example/${target}"`:`data-step="${target}"`;
    const tag=demo?'a':'button';
    return `<${tag} class="flow-row ${kind}" ${attr}><span>${label}</span><span class="rail">${value==null||start==null||end==null?'':`<i style="left:${pos}%;width:${width}%;min-width:${width?2:0}px"></i>`}</span><b>${minus&&value>0?'− ':''}${money(value)}</b></${tag}>`;
   }).join('');
   return `<div class="bridge">${rows}</div>`;
 }
 let warmedTour=false;
 function setupTour(host,initial=true){
   const video=host.querySelector('.screen video'),play=host.querySelector('.playTour');
   const message=host.querySelector('.tourStatus');
   const player=host.querySelector('.tour'),bar=host.querySelector('.videoControls');
   const toggle=bar.querySelector('.pauseTour'),seek=bar.querySelector('input'),expand=bar.querySelector('.expandTour');
   const clock=bar.querySelector('time'),heading=host.querySelector('.tourBar'),caption=host.querySelector('.tourCaption');
   const stamp=seconds=>Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
   const native=!player.requestFullscreen&&!video.webkitEnterFullscreen;
   const src='./orderops-demo.mp4?v=lite1';
   const tools=player.querySelector('.tourTools'),cancel=tools.querySelector('.cancelTour'),retry=tools.querySelector('.retryTour');
   const events=new AbortController(),{signal}=events;
   let state='idle',slow,timeout,frame,warmTimer,warm,painted=false,started=false;
   // Warm a bounded, cacheable prefix only after the cover has loaded. Even
   // preload=metadata may fetch an entire fast-start movie on a fast link.
   const cover=play.querySelector('img');
   function stopWarm(){
     clearTimeout(warmTimer);
     warm?.abort();
   }
   function prepare(){
     const net=navigator.connection;
     if(!initial||warmedTour||net?.saveData||/2g/.test(net?.effectiveType)||!/^https?:$/.test(location.protocol))return;
     warmTimer=setTimeout(async()=>{
       if(signal.aborted||state!=='idle'||document.hidden||!host.isConnected)return;
       warmedTour=true;
       warm=new AbortController();
       const limit=setTimeout(()=>warm.abort(),4000);
       try{
         const res=await fetch(src,{mode:'same-origin',priority:'low',headers:{Range:'bytes=0-98303'},signal:warm.signal});
         if(res.status===206&&res.headers.get('Content-Range')==='bytes 0-98303/4434595')await res.arrayBuffer();
         else warm.abort();
       }catch{}finally{clearTimeout(limit)}
     },650);
   }
   if(cover.complete)prepare();else cover.addEventListener('load',prepare,{once:true,signal});
   function clearWait(){
     clearTimeout(slow);clearTimeout(timeout);
     tools.hidden=true;message.textContent='';
   }
   function showMessage(text,waiting=false){
     tools.hidden=false;message.textContent=text;
     retry.hidden=waiting;cancel.hidden=!waiting;
   }
   function watch(){
     clearWait();
     showMessage(t('正在准备视频…','Preparing video…'),true);
     slow=setTimeout(()=>{
       message.textContent=t('视频加载较慢…','Still loading…');
       retry.hidden=false;
     },3000);
     timeout=setTimeout(()=>reset(t('视频加载超时。','The video timed out.')),15000);
   }
   function stop(){
     events.abort();stopWarm();clearWait();
     if(frame!=null)video.cancelVideoFrameCallback?.(frame);
     if(video.hasAttribute('src')){
       video.pause();video.removeAttribute('src');video.load();
     }
   }
   host.stopTour=stop;
   function reset(reason='',restart=false){
     if(signal.aborted||!host.isConnected)return;
     const focus=player.contains(document.activeElement);
     stop();
     if(document.fullscreenElement===player)document.exitFullscreen().catch(()=>{});
     // A fresh element isolates the next attempt from queued events and promises.
     video.hidden=true;video.replaceWith(video.cloneNode(false));
     player.classList.remove('synced','pending');
     bar.hidden=caption.hidden=true;heading.hidden=false;
     play.hidden=play.disabled=false;
     setupTour(host,false);
     if(restart){play.click();return}
     if(reason)showMessage(reason);
     if(focus)play.focus({preventScroll:true});
   }
   function fallback(){
     reset(t('视频暂时无法播放。','Video unavailable.'));
   }
   function reveal(){
     if(signal.aborted||state!=='loading'||!painted||!started||video.readyState<2||!host.isConnected)return;
     const focus=player.contains(document.activeElement);
     state='playing';clearWait();
     player.classList.remove('pending');
     play.hidden=true;bar.hidden=caption.hidden=native;heading.hidden=!native;
     update();
     if(focus)video.focus({preventScroll:true});
   }

   function update(){
     const length=video.duration||41;
     const active=cues.findLast(([start])=>video.currentTime>=start);
     if(active){
       const text=en()?active[1]:active[2];
       if(caption.textContent!==text)caption.textContent=text;
     }
     seek.max=length;
     seek.value=video.currentTime;
     seek.style.setProperty('--played',(video.currentTime/length*100)+'%');
     clock.textContent=stamp(video.currentTime)+' / '+stamp(length);
     seek.setAttribute('aria-valuetext',clock.textContent);
     toggle.textContent=video.ended?t('重播','Replay'):video.paused?t('播放','Play'):t('暂停','Pause');
   }
   let playRequest=0;
   function requestPlay(){
     const id=++playRequest;
     video.play().catch(error=>{
       // A pause during an unbuffered seek interrupts play(). Media errors
       // still arrive through the video element's error listener.
       if(signal.aborted||id!==playRequest||error.name==='AbortError')return;
       fallback();
     });
   }
   function switchPlayback(){
     if(signal.aborted||state!=='playing')return;
     if(video.paused)requestPlay();
     else{playRequest++;video.pause()}
   }
   function full(){
     if(document.fullscreenElement===player)return document.exitFullscreen();
     if(!player.requestFullscreen)return video.webkitEnterFullscreen();
     player.requestFullscreen().catch(()=>{
       if(signal.aborted)return;
       showMessage(t('浏览器未允许全屏，可继续在页面内观看。','Full screen unavailable. Continue watching here.'));
       retry.hidden=true;
     });
   }
   player.onfullscreenchange=()=>{
     expand.textContent=document.fullscreenElement===player?t('退出全屏','Exit full screen'):t('全屏','Full screen');
   };
   toggle.onclick=switchPlayback;
   seek.oninput=()=>{if(video.readyState>=1)video.currentTime=Number(seek.value)};
   expand.onclick=full;
   if(!native){
     video.onclick=e=>{if(e.detail<2&&state==='playing')switchPlayback()};
     video.onkeydown=e=>{
       if(![' ','Enter','ArrowLeft','ArrowRight','f','F'].includes(e.key))return;
       e.preventDefault();
       if(e.key===' '||e.key==='Enter')switchPlayback();
       else if(e.key.length===1)full();
       else if(video.readyState>=1)video.currentTime=Math.max(0,Math.min(video.duration,video.currentTime+(e.key==='ArrowLeft'?-5:5)));
     };
   }
   for(const event of ['play','pause','ended','loadedmetadata','timeupdate','seeked'])video.addEventListener(event,update,{signal});
   const cues=[
     [0, "What’s left after 30 days of sales?", "这 30 天，扣完费用还剩多少？"],
     [3, "After refunds, net revenue is IDR 125,812,296.", "扣除已完成的退款，净收入为 125,812,296 IDR"],
     [5.93, "After costs, fees and ads, contribution is IDR 51,106,234.", "再扣成本、运费、平台费和广告费，投放后贡献为 51,106,234 IDR"],
     [9.92, "126 flags affect 88 orders.", "126 项异常，涉及 88 笔订单"],
     [12.98, "One order can have several flags. Open ID-345.", "一笔订单可能有多项异常，点开 ID-345"],
     [16.5, "Cash on delivery is pending. IDR 319,288 is not yet revenue.", "货到付款尚未签收，319,288 IDR 暂不计入收入"],
     [20.95, "Dispatch and pickup are late. Check with the warehouse and carrier.", "发货和揽收都已超时，先查出库记录，再找承运商核实"],
     [24.95, "Mark this order for follow-up in the list.", "标记跟进，回到清单就能找到这笔订单"],
     [28.66, "Open the video campaign in the ad report.", "广告费花在哪儿？点开短视频计划"],
     [33.12, "The report attributes IDR 2.94 in revenue to each IDR spent.", "每花 1 IDR，报表归因收入为 2.94 IDR"],
     [37.75, "Visit Indonesia General Store and check an order.", "打开印尼百货店，试着核对一笔订单"]
   ];
   if(en()&&!native&&window.VTTCue){
     const track=video.addTextTrack('captions','English','en');
     cues.forEach(([start,text],i)=>{
       const cue=new VTTCue(start,cues[i+1]?.[0]??41,text);
       cue.line=0;
       track.addCue(cue);
     });
     track.mode='hidden';
   }
   video.addEventListener('error',fallback,{signal});
   video.addEventListener('playing',()=>{
     if(state==='playing'){if(!video.paused&&video.readyState>=3)clearWait();return}
     started=true;
     if(!video.requestVideoFrameCallback){
       // Older browsers need a paint after playing plus decoded video data.
       requestAnimationFrame(()=>requestAnimationFrame(()=>{painted=true;reveal()}));
     }else reveal();
   },{signal});
   video.addEventListener('waiting',()=>{
     if(state==='playing'&&!video.paused&&video.readyState<3&&tools.hidden)watch();
   },{signal});
   video.addEventListener('pause',()=>{if(state==='playing'&&video.paused)clearWait()},{signal});
   cancel.onclick=()=>reset();
   retry.onclick=()=>reset('',true);
   play.onclick=()=>{
     if(state!=='idle'||signal.aborted)return;
     state='loading';stopWarm();
     // Decode behind the opaque cover. Neither play() nor loadedmetadata
     // means the first frame has reached the compositor.
     player.classList.toggle('synced',!native);
     player.classList.add('pending');
     watch();
     if(document.activeElement===play)cancel.focus({preventScroll:true});
     play.disabled=true;video.hidden=false;video.controls=native;
     if(video.requestVideoFrameCallback)frame=video.requestVideoFrameCallback(()=>{painted=true;reveal()});
     video.src=src;
     requestPlay();
   };

 }
 function welcome(host,snapshot){
   const {orders,k,trend}=snapshot;
   const {queue,counts,hits}=OpsReview.summarize(orders);
   const ordersLabel=num=>en()?num+' orders':num+' 单';
   const amount=money(k.profit),margin=k.net_revenue>0?(100*k.profit/k.net_revenue).toFixed(2)+'%':'—';
   const link=(key,title,total,action)=>`<a href="#merchant/example/${key}"><span>${title}</span><b>${ordersLabel(total)}</b><em>${action} ${icon(9)}</em></a>`;
   host.stopTour?.();
   host.lang=en()?'en':'zh-CN';
   host.innerHTML=`<div class="welcome">
    <div class="mast"><strong>${icon(2)}OrderOps</strong><nav>
      <a href="./cleaning.html">${t('清洗案例','Cleaning example')}</a>
      <a href="#archive">${t('历史案例','Case library')}</a>
      <button data-lang>${t('English','中文')}</button>
    </nav></div>
    <main>
     <div class="lead"><div class="pitch">
       <h1>${t('订单卖了多少，<br><span>扣完还剩多少？</span>','How much did you sell?<br><span>What’s left after costs?</span>')}</h1>
       <p>${t('从店铺净收入查到每一笔订单。看看退款、成本和广告费扣了多少，哪些订单还要跟进。','Trace sales, refunds, costs and ads to individual orders. Check the next action for each exception.')}</p>
       <div class="calls"><a class="go" href="#merchant/example">${t('体验印尼百货店','Visit Indonesia General Store')} ${icon(9)}</a><a href="#merchant/data">${icon(5)} ${t('导入我的报表','Import reports')}</a></div>
       <small>${icon(11)} ${t('文件在浏览器内处理，无需登录。请先移除买家信息。','Local processing. Remove customer details first.')}</small>
     </div>
     <section class="tour" aria-label="${t('看板实录','Dashboard tour')}">
       <div class="screen">
         <video controls playsinline preload="none" hidden tabindex="0" aria-label="${t('印尼百货店操作实录','Indonesia General Store walkthrough')}"></video>
         <button type="button" class="playTour" aria-label="${t('播放看板实录，41 秒','Play dashboard tour, 41 seconds')}">
           <img src="./orderops-cover.webp?v=lite1" width="1600" height="882" alt="${t('印尼百货店的收入、费用与经营趋势','Indonesia General Store sales, costs and trends')}" fetchpriority="high">
           <span class="playIcon"><svg aria-hidden="true" viewBox="0 0 28 28"><path d="M8 4.5Q8 2.8 9.6 3.7L25 13Q26.6 14 25 15L9.6 24.3Q8 25.2 8 23.5Z" fill="currentColor"/></svg></span>
           <span class="length">0:41</span>
         </button>
       </div>
       <div class="tourCaption" hidden></div>
       <div class="videoControls" hidden>
         <button type="button" class="pauseTour">${t('暂停','Pause')}</button>
         <input type="range" min="0" max="41" step="0.1" value="0" aria-label="${t('视频进度','Seek video')}">
         <time>0:00 / 0:41</time>
         <button type="button" class="expandTour">${t('全屏','Full screen')}</button>
       </div>
       <div class="tourBar"><strong>${icon(0)} ${t('看板实录','Dashboard tour')}</strong><span>${t('示例数据 · 从经营看板查到 ID-345','Sample data · Trace order ID-345')}</span></div>
       <div class="tourTools" hidden>
         <span class="tourStatus" role="status" aria-live="polite"></span>
         <button type="button" class="cancelTour">${t('取消','Cancel')}</button>
         <button type="button" class="retryTour">${t('重试','Retry')}</button>
         <a href="#merchant/example">${t('进入看板','Open dashboard')} ${icon(9)}</a>
       </div>
     </section>
     </div>
     <div class="preview">
       <section class="tasks">
         <div><strong>${t('店铺待办','Store tasks')}</strong><a href="#merchant/example/flagged">${t('全部 '+queue.length+' 单 · '+hits+' 项异常',queue.length+' orders · '+hits+' flags')} ${icon(9)}</a></div>
         ${link('pickup_overdue',t('揽收超时','Late pickup'),counts.pickup_overdue,t('查揽收凭证','Check pickup'))}
         ${link('ship_overdue',t('发货超时','Dispatch overdue'),counts.ship_overdue,t('核对出库','Check dispatch'))}
         ${link('loss',t('广告前负贡献','Loss before ads'),counts.loss,t('核对成本','Check costs'))}
       </section>
     <section class="example"><div class="heading"><strong>${storeName('id')}</strong><span>${trend[0].date} — ${trend.at(-1).date}</span></div>
       <div class="total-label">${ordersLabel(orders.length)} · ${t('投放后贡献','After ads')} · IDR</div>
       <a class="num" href="#merchant/example/check">${amount}<span>${t('贡献率','Margin')} ${margin}</span></a>
       <details class="breakdown"><summary><span>${t('展开金额拆解','Show deductions')}</span><span>${t('收起金额拆解','Hide deductions')}</span></summary>
       ${bridge(snapshot,true)}
       <small>${t('点金额查看明细 · 未扣租金、人力等固定费用','Select an amount for details. Fixed costs excluded.')}</small></details>
     </section></div>
     <div class="paths">
       <a href="#merchant/example/id-345"><span>${icon(2)} ${t('订单追溯','Trace an order')}</span><b>${t('货到付款待签收','COD pending')} · ${ordersLabel(k.cod_pending_orders)}</b>${t('查看 ID-345 为什么没计收入','Why is ID-345 unrecognized?')} ${icon(9)}</a>
       <a href="#merchant/example/ads"><span>${icon(3)} ${t('广告分析','Advertising')}</span><b>${k.ad_spend?money(k.ad_revenue/k.ad_spend)+'×':'—'} ROAS</b>${t('对比各计划的花费与回报','Compare campaign returns')} ${icon(9)}</a>
       <a href="#merchant/myr"><span>${icon(6)} ${storeName('my')}</span><b>${t('缺少成本，怎么补？','Missing costs?')}</b>${t('分批补表，复核贡献变化','Add costs and reconcile again')} ${icon(9)}</a>
     </div>
     <div class="foot">${t('仅在本机核算，不连接店铺或广告账户。账号账本、定时任务和在线模型需要独立服务。','Local analysis only. No ad or store connections. Accounts, jobs and model calls require separate services.')}</div>
    </main></div>`;
   setupTour(host);
   host.querySelector('[data-lang]').onclick=()=>{document.documentElement.dataset.language=en()?'zh':'en';welcome(host,snapshot)};
 }
 return {bridge,icon,t,en,welcome,storeName};
})();
