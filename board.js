/* Workspace widgets. Use the existing store, import audit and source viewer. */
window.createBoard = function(ctx){
 const {root,desk,btn,h,n,pct,box,arrow,ordersTable,flagsFor,navTo,show,chart,quality,getBook,notice}=ctx;
 const {bridge,icon,t,en}=Finance;
 const $=q=>root.querySelector(q);
 let returnRange=null, drill=null;
 const routeNames=['Overview','Orders','Inventory','Advertising','Daily report','Data & imports','Tables','Reconciliation','Products'];
 const routes=['经营看板','订单明细','库存补货','广告分析','经营日报','资料管理','通用表格','逐单核账','商品贡献'];
 const labels={item_cost:t('商品成本','Goods'),fee:t('平台费','Fees'),shipping_cost:t('运费','Shipping'),net_revenue:t('净收入','Net revenue'),profit:'投放后贡献',orders:'订单量'};
 function go(key,span){
   
   returnRange={period:desk.period,range:desk.range,scroll:window.scrollY};
   if(span){desk.range=span;desk.period=0;desk.threads.mine=[]}
   drill=labels[key]?key:null;
   const tab={ads:3,check:7,data:5,stock:2,profit:span?7:8,daily:4}[key]??1;
   navTo(tab,drill?key==='orders'?'all':'yes':key);
 }
 function header(tab,ready,filters,actions){
   const b=getBook(),src=desk.mine;
   $('nav').innerHTML=[0,7,1,8,3,2,4,6,5].map(j=>btn(`data-go="${j}" ${j===tab?'aria-current="page"':''} ${!ready&&![5,6].includes(j)?'disabled title="导入订单后启用"':''}`,icon(j)+t(routes[j],routeNames[j]))).join('');
   $('h1').textContent=tab===5&&!ready?t('导入经营报表','Import reports'):t(routes[tab],routeNames[tab]);
   $('#actions').innerHTML=actions;
   if(tab===0){
     $('#actions').innerHTML=btn('id="wide"',t('全屏','Full screen'))+btn('data-go="5" data-upload',icon(5)+t('导入报表','Import'))+btn('data-ask=""',t('本地查询','Local search'),'primary');
     $('#wide').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await root.host.requestFullscreen()}catch{notice('此浏览器未允许全屏。')}};
     const label=()=>{if($('#wide'))$('#wide').textContent=document.fullscreenElement?t('退出全屏','Exit full screen'):t('全屏','Full screen')};
     label();root.host.onfullscreenchange=label;
   }
   if(tab===0){drill=null;returnRange=null}
   const menu=$('#jump');
   menu.innerHTML=Array.from($('nav').children).map(b=>`<option value="${b.dataset.go}" ${b.disabled?'disabled':''} ${Number(b.dataset.go)===tab?'selected':''}>${b.textContent}</option>`).join('');
   menu.onchange=()=>navTo(Number(menu.value));
   if(tab!==0&&ready){
     $('#actions').insertAdjacentHTML('afterbegin',btn('id="backBoard"',t('返回看板','Back to overview'),'text'));
     $('#backBoard').onclick=()=>{
       const previous=returnRange;
       if(previous){desk.period=previous.period;desk.range=previous.range;desk.threads.mine=[]}
       navTo(0);window.scrollTo(0,previous?.scroll||0);
     }
   }
   const ctx=$('#context');
   ctx.innerHTML='';
   if(!ready||tab===5||tab===6)return;
   const limits=`min="${src.from}" max="${src.to}" required`;
   ctx.innerHTML=`<div class="scope">
    <strong>${h(Finance.storeName(desk.archive.fixture)||b.name)} <span>${b.currency}${desk.archive.fixture?t(' · 示例数据',' · Sample data'):''}</span></strong>
    <div class="dates">${filters}
     <form id="dates" novalidate>${icon(10)}<input type="date" aria-label="开始日期" ${limits} value="${b.from}">–<input type="date" aria-label="结束日期" ${limits} value="${b.to}"><button>${t('应用','Apply')}</button></form>
    </div></div>`;
   $('#dates').onsubmit=e=>{
     e.preventDefault();
     const [start,end]=e.target.querySelectorAll('input');
     const from=start.value,to=end.value;
     const available=src.from+' – '+src.to,applied=b.from+' – '+b.to;
     const reject=reason=>{
       start.value=b.from;end.value=b.to;
       notice(reason+t('未应用，仍显示 ',' Not applied. Still showing ')+applied);
     };
     if(!from||!to)return reject(t('请填写完整的起止日期。','Enter both dates.'));
     if(from>to)return reject(t('开始日期不能晚于结束日期。','Start date must precede the end date.'));
     if(from<src.from||to>src.to)return reject(t('所选日期超出报表范围 ','Dates are outside the report range ')+available+t('。','.'));
     const filter=$('#filter')?.value,q=$('#list')?$('input[type=search]').value:'';
     desk.period=0;desk.range={from,to};desk.threads.mine=[];returnRange=null;
     show(tab,filter);
     if(q){const input=$('input[type=search]');input.value=q;input.oninput()}
   };
 }
 function overview(mode){
   const b=getBook(),{orders,k,availability:av,currency,stock}=b;
   const {queue:issue,hits,counts,status}=OpsReview.summarize(orders);
   const readyAds=av.ads&&b.ads.length>0;
   const refund=av.refunds?k.refunds:null;
   const profit=av.profit?k.profit:null;
   const metric=(key,title,v,sub)=>btn(`data-step="${key}"`,`<span>${title}${arrow}</span><b>${v}</b><small>${sub}</small>`,'measure');
   const totals=`<div class="measures box">
    ${metric(av.refunds?'net_revenue':'yes',av.refunds?t('净收入','Net revenue'):t('确认收入','Recognized'),n(av.refunds?k.net_revenue:k.revenue),t(`${k.paid_orders} / ${orders.length} 单计入收入`,`${k.paid_orders} / ${orders.length} recognized`))}
    ${metric(profit!=null?'check':k.missing_cost_orders?'missing_cost':'data',t('投放后贡献','After ads'),n(profit),k.missing_cost_orders?t(k.missing_cost_orders+' 单缺成本','Missing costs'):!av.ads?t('缺少广告表','Missing ad data'):t('贡献率 ','Margin ')+pct(k.margin))}
    ${metric(av.refunds?'refunded':'data',t('已扣退款','Refunds'),n(refund),av.refunds?t(`${k.refund_orders} 单 · 占收入单 ${pct(k.refund_rate)}`,`${k.refund_orders} orders · ${pct(k.refund_rate)}`):t('未提供退款数据','No refund data'))}
    ${metric(av.ads?'ads':'data',t('广告花费','Ad spend'),n(av.ads?k.ad_spend:null),readyAds?'ROAS  '+(k.roas!=null?n(k.roas)+'×':'—'):av.ads?t('区间内无记录','No rows in period'):t('导入广告表','Import ad data'))}
   </div>`;
   const reasons=[
     ['pickup_overdue',t('揽收超时','Pickup overdue'),t('查揽收凭证','Verify pickup')],
     ['ship_overdue',t('发货超时','Dispatch overdue'),t('核对出库','Check dispatch')],
     ['delivery_overdue',t('送达超时','Delivery overdue'),t('查物流轨迹','Trace parcels')],
     ['refund_issue',t('退款异常','Refund issue'),t('核对实付','Check paid amount')],
     ['missing_cost',t('成本不全','Missing costs'),t('查缺失明细','Inspect missing costs')],
     ['refund_pending',t('待处理售后','Open refunds'),t('核实退款进度','Check refunds')],
     ['stale',t('物流停滞','Stalled'),t('查物流轨迹','Trace parcels')],
     ['loss',t('广告前负贡献','Loss before ads'),t('复核成本','Review costs')],
     ['low_review',t('低分评价','Low ratings'),t('查看评价','Read reviews')]
   ];
   const first=reasons.filter(([key])=>counts[key]).slice(0,3);
   const alerts=first.map(([key,label,action])=>btn(`data-step="${key}"`,
     `<span>${label} <b>${counts[key]} ${t('单','orders')}</b></span><small>${action} ${arrow}</small>`)).join('');
   const attention=orders.length?`<section class="box attention">
     ${btn('data-go="1" data-filter="flagged"',`<span>${icon(7)} ${t('待核对','To review')} <b>${issue.length} ${t('单','orders')}</b>${arrow}</span>
     <small>${t(hits+' 项异常 · 订单已去重',hits+' flags · distinct orders')}</small>`)}
     ${alerts}
   </section>`:'';
   const stageLabels=[
     ['pending',t('待付款','Unpaid')],['paid',t('待发货','To dispatch')],['packed',t('已打包','Packed')],
     ['shipped',t('运输中','In transit')],['delivered',t('已签收','Delivered')]
   ];
   const pipeline=stageLabels.map(([key,label],i)=>btn(`data-step="${key}"`,
     `<span>${label}</span><strong>${status[key]}</strong><small>${orders.length?pct(status[key]/orders.length):'—'}</small>`)).join('');
   const other=[
     ['cancelled',t('已取消','Cancelled'),status.cancelled],
     ['refused',t('已拒收','Refused'),status.refused],
     ['cod',t('货到付款待签收','COD pending'),counts.cod_unpaid],
     ['refund_pending',t('待处理售后','Open refunds'),av.refunds?counts.refund_pending:null],
     ['low_review',t('低分评价','Low ratings'),av.reviews?counts.low_review:null],
     ['stock',t('待补货款数','Restock'),av.restock?stock.filter(s=>s.reorder_qty>0).length:null]
   ];
   const strip=other.map(([key,label,v])=>btn(`data-step="${v==null?'data':key}"`,`<span>${label}</span><b>${v??'—'}</b>`)).join('');
   const fix=desk.archive.fixture==='my'&&desk.archive.step<2?btn('data-correct',desk.archive.step?'修正订单日期':'补录商品成本','primary'):'';
   const hint=!av.refunds?t('未提供退款记录，按确认收入核算。','No refund data. Using recognized revenue.'):!k.paid_orders?t('本期没有收入单。','No recognized orders.'):k.missing_cost_orders?t('成本未齐，暂不估算贡献。','Costs incomplete.'):!av.ads?t('未提供广告表，投放后贡献待核算。','Ad data missing.'):t('不含租金、人力等固定费用。','Fixed expenses excluded.');
   const reconcile=box(t('从订单到贡献','Order value to contribution'),btn('data-go="7"',t('逐单核账','Reconcile')+arrow,'text'),bridge(b)+`<p class="calcNote">${hint}</p>`,'moneyflow');
   const opt=`<div class="duo">${reconcile}<section class="box chart" id="chart"></section></div>`;
   const jumps=box(t('履约进度','Fulfillment'),btn('data-go="1"',t('查看全部 ','All ')+orders.length+t(' 单',' orders')+arrow,'text'),
     (orders.length?`<div class="stages">${pipeline}</div>`:'')+`<div class="signals">${strip}</div>`+
     `<p class="calcNote">${t('按订单当前状态统计，占比按全部订单计算。待签收货款 '+n(k.cod_pending_amount)+' '+currency+'，签收前不计收入。','Share of all orders by reported status. Pending COD '+n(k.cod_pending_amount)+' '+currency+' is excluded from revenue.')}</p>`,'risk');
   const queue=issue.length?box(t('优先核对','Review first'),'<div class="flex">'+(counts.loss?btn('data-step="loss"',t('广告前负贡献 ','Losses ')+counts.loss,'text'):'')+btn('data-step="flagged"',t('全部异常单 ','All flagged ')+issue.length+arrow,'text')+'</div>',ordersTable(issue.slice(0,5))+
   `<p class="calcNote">${t('优先列出揽收、发货和送达超时的订单，同类先看异常较多的订单。','Late pickup, dispatch and delivery first. More flags take priority within each type.')}</p>`):'';
   const summary=`<details class="box note"><summary>${t('统计口径与数据范围','Scope & definitions')}</summary>
    <p>${t('按报表下单日统计，取消、拒收、待付款和未签收的货到付款不计收入。退款只扣收入单的已完成金额，每单只计一次。广告按投放日期汇总，归因收入不加进订单收入。时效预警以最后报表日末为准，异常可重叠。库存是导入时的存量。','Orders use order dates. Only completed refunds on recognized orders reduce revenue. Ads use spend dates. Alerts use the last report day and can overlap. Stock is a snapshot.')}</p><p>${t('报表预警共触发 '+k.alerts+' 次，其中订单 '+(k.alerts-k.stock_risks)+' 次，库存 '+k.stock_risks+' 次。不同包裹可能分别触发。待核对清单只看订单，另含货到付款待签收和广告前负贡献。同单同类只计一次，共 '+hits+' 项，涉及 '+issue.length+' 单。','Alerts fired '+k.alerts+' times, including '+k.stock_risks+' stock risks. Order review excludes stock and adds pending COD and losses. One flag per type per order, '+hits+' flags on '+issue.length+' orders.')}</p><p>${h(b.warnings.join(' '))}</p></details>`;
   const help=fix||k.missing_cost_orders||b.errors.length?`<div class="assist">${fix}${btn('data-go="5"',t('核对导入记录','Inspect imports')+arrow,'text')}${k.missing_cost_orders?btn('data-step="missing_cost"',k.missing_cost_orders+' 单缺成本','text'):''}</div>`:'';
   $('#main').innerHTML=help+(!orders.length?`<p class="assist">${t('这段时间没有订单，可调整日期。广告仍按投放日统计。','No orders. Adjust dates to see more.')}</p>`:'')+totals+attention+opt+jumps+queue+`<details class="box breakdown"><summary>${t('订单构成与商品销量','Order mix and top products')}</summary><div class="grid"></div></details>`+quality()+summary;
   chart(mode);
 }
 function timeline(o){
   const stop=['cancelled','refused'].includes(o.status);
   const labels=[['ordered_at','下单','Ordered'],['packed_at','打包','Packed'],['shipped_at','发货','Shipped'],['delivered_at','签收','Delivered']];
   const last={delivered:3,shipped:2,packed:1}[o.status]||0;
   const stages=labels.map(([key,label,us],i)=>{
     const done=o[key]||(!stop&&i<=last);
     const limit=i===2?o.ship_by:i===3?o.expected_at:null;
     const text=o[key]|| (done?t('未记时间','Time missing'):stop?'—':t('待确认','Pending'));
     return `<li class="${done?'done':''}"><b>${t(label,us)}</b><time>${h(text)}</time>${limit?`<small>${i===2?t('最迟发货','Due'):t('预计送达','ETA')} ${h(limit)}</small>`:''}</li>`;
   }).join('');
   const tips=[];
   const has=f=>o.flags.includes(f);
   if(has('ship_overdue')||has('ship_due'))tips.push(t('联系仓库确认出库，核对发货扫描记录。','Check dispatch scans with the warehouse.'));
   if(has('pickup_overdue'))tips.push(t('向承运商索取揽收凭证，未取件则重新约取。','Confirm pickup with the carrier or reschedule.'));
   if(has('package_mismatch')||has('delivery_overdue')||has('stale'))tips.push(t('逐包核对最新轨迹和签收证明。','Check each parcel and proof of delivery.'));
   if(has('refund_pending')||has('refund_issue')||has('refused'))tips.push(t('核对退件轨迹、售后单号和实际退款额。','Check returns and completed refunds.'));
   if(o.recognized&&o.profit<0)tips.push(t('核对退款、商品成本和运费，定位广告前亏损。','Check refunds, goods and shipping costs to explain the loss before ads.'));
   if(has('missing_cost'))tips.push(t('补录缺失的成本和费用后再核算贡献。','Add missing costs before calculating contribution.'));
   if(o.status==='refused')tips.push(t('向承运商核实拒收原因，跟踪退回入库。','Check refusal and return status with the carrier.'));
   if(!tips.length&&o.payment_method==='cod'&&!o.recognized&&['paid','packed','shipped'].includes(o.status))tips.push(t('核实签收和代收货款记录，签收前不计收入。','Check delivery and collection. Revenue requires delivery.'));
   if(has('low_review'))tips.push(t('查看评价原文并核实对应包裹。','Inspect the review and related parcel.'));
   return `${tips.length?`<section class="next"><h3>${t('下一步','Next steps')}</h3>${tips.map(x=>`<p>${x}</p>`).join('')}</section>`:''}<section><h3>${t('履约时间线','Fulfillment timeline')}</h3><ol class="journey">${stages}</ol></section>`;
 }
 root.addEventListener('click',e=>{
   const el=e.target.closest('button');
   if(!el)return;
   if(el.dataset.step)go(el.dataset.step);
   if(el.hasAttribute('data-correct')){navTo(5);$('[data-fixture="correction"]').click()}
   if(el.dataset.range){returnRange=null;desk.range=null}
   if(el.hasAttribute('data-go'))drill=null;
 },true);
 return {overview,header,go,timeline,clear(){drill=null;returnRange=null;desk.range=null},column(){
   const filter=$('#filter')?.value;
   if(filter==='refunded')return ['refund_amount',t('已扣退款','Refunds')];
   if(filter!=='yes'||!['item_cost','shipping_cost','fee','net_revenue'].includes(drill))return null;
   if(drill==='net_revenue'&&!getBook().availability.refunds)return null;
   return [drill,labels[drill]];
 }};
};
