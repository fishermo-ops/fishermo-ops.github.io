'use strict';
(()=>{
  const ratio=(x,y)=>Number.isFinite(x)&&y>0?x/y:null;
  const cents=x=>Math.round(x*100);
  function total(rows,key){
    let sum=0;
    for(const r of rows){
      if(!Number.isFinite(r[key]))return null;
      sum+=cents(r[key]);
      if(!Number.isSafeInteger(sum))return null;
    }
    return sum/100;
  }

  // No line revenue is available. Keep baskets with multiple SKUs intact.
  function products(book){
    const groups=new Map();
    for(const order of book.orders){
      if(!order.recognized)continue;
      const skus=new Set(order.items.map(i=>i.sku));
      const sku=skus.size===1&&order.items[0].sku||null;
      const group=groups.get(sku)||{sku,name:sku?order.items[0].product:'多商品或缺少 SKU',orders:[]};
      group.orders.push(order);
      groups.set(sku,group);
    }
    return [...groups.values()].map(group=>{
      const rows=group.orders,items=rows.flatMap(o=>o.items);
      const net=total(rows,'net_revenue'),profit=total(rows,'profit');
      return {...group,count:rows.length,units:rows.every(o=>o.items.length)?total(items,'qty'):null,
        revenue:total(rows,'amount'),refund:book.availability.refunds?total(rows,'refund_amount'):null,
        net,cost:total(rows,'item_cost'),shipping:total(rows,'shipping_cost'),fee:total(rows,'fee'),
        profit,margin:ratio(profit,net),losses:rows.filter(o=>o.profit<0).length};
    }).sort((a,b)=>(b.profit??-Infinity)-(a.profit??-Infinity));
  }

  function estimate(base,values){
    if(!Number.isFinite(base))return null;
    let result=cents(base);
    for(const value of values){
      if(!/^\d{1,12}(?:\.\d{1,2})?$/.test(value))return null;
      result-=cents(Number(value));
    }
    return Number.isSafeInteger(result)?result/100:null;
  }

  // Multiply before dividing, without losing integer precision in an intermediate product.
  function supply(units,lead,days,stock){
    if(![units,lead,days,stock.safety,stock.on_hand,stock.in_transit].every(Number.isSafeInteger)||days<=0)return null;
    const demand=(BigInt(units)*BigInt(lead)+BigInt(days)-1n)/BigInt(days);
    const gap=demand-BigInt(stock.on_hand);
    const short=Math.max(0,Number(gap));
    const target=Math.max(0,Number(gap+BigInt(stock.safety)-BigInt(stock.in_transit)));
    return Number.isSafeInteger(short)&&Number.isSafeInteger(target)?{short,target}:null;
  }

  function inventory(book,delay=0){
    if(!book.availability.restock||!Number.isInteger(delay)||delay<0||delay>90)return [];
    const days=book.trend.length;
    if(!days)return [];
    return book.stock.map(s=>{
      const lead=s.lead_days+delay;
      const result=supply(s.units_sold,lead,days,s);
      if(!result)return {...s,lead,short:null,target:null,status:'超出计算范围'};
      const {short,target}=result;
      const status=!s.units_sold?'无动销':!s.on_hand?'已断货':short?'到货前风险':
        target?'低于安全线':s.days_cover>=Math.max(60,lead*2)?'库存偏高':'正常';
      return {...s,lead,short,target,status};
    }).sort((a,b)=>b.short-a.short||b.target-a.target);
  }

  function campaigns(book,limit){
    const groups=new Map();
    for(const ad of book.ads){
      if(!groups.has(ad.campaign_id))groups.set(ad.campaign_id,[]);
      groups.get(ad.campaign_id).push(ad);
    }
    return [...groups].map(([id,rows],index)=>{
      const [spend,sales,clicks,imps,conv]=['spend','revenue','clicks','impressions','conversions'].map(key=>total(rows,key));
      const acos=ratio(spend,sales);
      const status=spend===0?'无花费':sales===0?'无归因收入':conv===0?'无转化':
        limit!=null&&acos>limit?'超目标':'';
      return {id,index,spend,sales,conv,status,acos,roas:ratio(sales,spend),ctr:ratio(clicks,imps),
        cvr:ratio(conv,clicks),cpc:ratio(spend,clicks),cpa:ratio(spend,conv)};
    }).sort((a,b)=>b.spend-a.spend);
  }

  function mount(ctx){
    const {h,n,pct,box,tbl,btn,tiny,main,csvDownload,select,getBook,desk}=ctx;
    const find=s=>main.querySelector(s);
    const ask=q=>btn('data-ask="'+q+'"',q,'text');
    const format=x=>x==null?'':Number(x.toFixed(6));
    const badge=(s,warn)=>'<span class="status '+(warn?'attn':'')+'">'+h(s)+'</span>';
    const product=(sku,name)=>'<strong>'+h(sku||'未分摊')+'</strong>'+(sku!==name?tiny(name):'');
    const fields=['头程物流','仓储费用','汇兑损失','其他费用'];
    const cases=new WeakMap();
    function scenario(book){
      if(!cases.has(desk.archive))cases.set(desk.archive,new Map());
      const store=cases.get(desk.archive),key=book.from+'|'+book.to;
      if(!store.has(key))store.set(key,{fees:fields.map(()=>'0'),delay:'0',limit:''});
      return store.get(key);
    }
    const download=(title,headers,rows)=>{
      const {from,to,currency}=getBook();
      csvDownload(title,['开始日期','结束日期','币种',...headers],rows.map(row=>[from,to,currency,...row]));
    };
    function money(v){
      return '<b class="'+(v<0?'warn':'')+'">'+n(v)+'</b>';
    }
    function profit(){
      const book=getBook(),{k,currency,availability:av}=book,groups=products(book),config=scenario(book);
      const net=av.refunds?'净收入':'确认收入';
      const steps=[['确认收入',k.revenue],['已完成退款',av.refunds?k.refunds:null],['商品成本',k.item_cost],
        ['订单运费',k.shipping_cost],['平台费用',k.fee],['广告费',av.ads?k.ad_spend:null]];
      const status=!k.paid_orders?'所选区间没有计入收入的订单。':!av.order_profit?'成本或费用不全，补齐后可试算。':
        !av.ads?'缺少广告表，暂仅展示广告前贡献。':!av.refunds?'缺少退款资料，当前按确认收入试算。':'仅填未计入左侧的费用，避免重复扣减。';
      const controls=fields.map((name,i)=>'<label>'+name+'<input data-fee="'+i+'" inputmode="decimal" maxlength="15" value="'+h(config.fees[i])+'"></label>').join('');
      const ledger=steps.map(([name,value],i)=>'<div class="op-line"><span>'+name+'</span><i><em style="width:'+
        Math.min(100,100*(ratio(value,k.revenue)||0))+'%"></em></i><b>'+(i&&value>0?'− ':'')+n(value)+'</b></div>').join('');
      const foot='<div class="op-sum">广告前贡献 '+money(k.order_profit)+'<span>投放后贡献 '+money(av.profit?k.profit:null)+'</span></div>';
      const tools='<div class="flex">'+btn('id="feeReset"','重置','text')+btn('id="feeCSV"','导出试算')+'</div>';
      main.innerHTML='<div class="op-split">'+box('收入与扣减',btn('data-go="7"','逐单核账 →','text'),
        '<div class="op-pad">'+ledger+foot+'</div>','op')+
        box('期间费用试算 · '+h(currency),tools,'<div class="op-pad"><p>'+status+'</p><fieldset class="op-fields" '+(!av.profit?'disabled':'')+'>'+controls+
        '</fieldset><div id="feeResult" role="status"></div><small>仅本页试算，按所选期间保留输入。未计入的税费等仍需另核。</small></div>','op')+'</div>'+
        box('商品贡献',ask('哪些 SKU 贡献为负'),'<div class="op-tools"><input type="search" id="skuTerm" aria-label="搜索 SKU 或商品" placeholder="搜索 SKU 或商品">'+
        select('skuMode','贡献筛选',{all:'全部分组',loss:'负贡献',missing:'缺少成本或费用',mixed:'未分摊'},'all')+
        btn('id="skuCSV"','导出筛选结果')+'</div><div id="skuRows"></div><div id="skuOrders"></div>','op');
      function calc(){
        const result=estimate(av.profit?k.profit:null,config.fees);
        const exportBtn=find('#feeCSV');
        exportBtn.disabled=result==null;
        exportBtn.onclick=()=>download('期间费用试算',[...steps.map(([name])=>name),'广告前贡献','投放后贡献',...fields,'扣费后贡献','退款口径'],
          [[...steps.map(([,v])=>v),k.order_profit,k.profit,...config.fees.map(Number),result,av.refunds?'按已提供退款扣减':'缺少退款资料']]);
        find('#feeResult').innerHTML=result==null?(av.profit?'请输入非负金额，最多 12 位整数和 2 位小数。':'资料不足，暂停试算。'):
          '<span>扣费后贡献</span>'+money(result)+'<span>占'+net+' '+pct(ratio(result,k.net_revenue))+'</span>';
      }
      for(const input of main.querySelectorAll('[data-fee]'))input.oninput=()=>{config.fees[input.dataset.fee]=input.value.trim();calc()};
      find('#feeReset').onclick=()=>{config.fees.fill('0');for(const i of main.querySelectorAll('[data-fee]'))i.value='0';calc()};
      calc();
      const head=['商品 / SKU','订单','件数',net,'商品成本','运费','平台费','广告前贡献','贡献率'];
      let page=0;
      function render(){
        const term=find('#skuTerm').value.trim().toLowerCase(),mode=find('#skuMode').value;
        const rows=groups.filter(g=>(!term||[g.sku,g.name].some(s=>s?.toLowerCase().includes(term)))&&
          ({all:true,loss:g.profit<0,missing:g.profit==null,mixed:!g.sku})[mode]);
        const start=page*20;
        find('#skuRows').innerHTML=tbl(head,rows.slice(start,start+20).map((g,i)=>'<tr><td>'+
          btn('data-group="'+(i+start)+'"',product(g.sku,g.name),'text')+'</td><td>'+n(g.count)+'</td><td>'+n(g.units)+'</td><td>'+n(g.net)+'</td><td>'+n(g.cost)+
          '</td><td>'+n(g.shipping)+'</td><td>'+n(g.fee)+'</td><td>'+money(g.profit)+'</td><td>'+pct(g.margin)+'</td></tr>').join(''))+
          '<div class="op-tools"><small>'+rows.length+' 组 · 点击商品查看订单。多 SKU 和无编码订单单列，广告费仅在全店扣减。</small>'+
          (rows.length>20?btn('id="prevSku" '+(!page?'disabled':''),'上一页')+tiny((page+1)+' / '+Math.ceil(rows.length/20))+btn('id="nextSku" '+(start+20>=rows.length?'disabled':''),'下一页'):'')+'</div>';
        const detail=find('#skuOrders');detail.innerHTML='';
        find('#skuCSV').disabled=!rows.length;
        find('#skuCSV').onclick=()=>download('商品贡献',['SKU','商品',...head.slice(1,-1),'贡献率（小数）','确认收入','已完成退款'],
          rows.map(g=>[g.sku,g.name,g.count,g.units,g.net,g.cost,g.shipping,g.fee,g.profit,format(g.margin),g.revenue,g.refund]));
        if(rows.length>20){
          find('#prevSku').onclick=()=>{page--;render()};
          find('#nextSku').onclick=()=>{page++;render()};
        }
        find('#skuRows').onclick=e=>{
          const link=e.target.closest('[data-group]');if(!link)return;
          const g=rows[link.dataset.group];
          detail.innerHTML='<div class="op-tools"><b>'+h(g.sku||'未分摊')+' · '+g.count+' 单</b>'+tiny(g.losses+' 单负贡献')+btn('id="closeSku"','收起')+'</div>'+
            tbl(['订单号','下单日','确认收入','退款',net,'广告前贡献'],g.orders.map(o=>'<tr data-order="'+h(o.order_id)+'"><td>'+btn('data-order="'+h(o.order_id)+'"',h(o.order_id),'text')+
              '</td><td>'+h(o.ordered_at.slice(0,10))+'</td><td>'+n(o.amount)+'</td><td>'+n(av.refunds?o.refund_amount:null)+'</td><td>'+n(o.net_revenue)+'</td><td>'+money(o.profit)+'</td></tr>').join(''));
          find('#closeSku').onclick=()=>{detail.innerHTML='';link.focus()};
          detail.scrollIntoView({block:'nearest'});
        };
      }
      find('#skuMode').onchange=find('#skuTerm').oninput=()=>{page=0;render()};
      render();
    }

    function stock(){
      const book=getBook(),config=scenario(book);
      if(!book.availability.restock)return;
      main.insertAdjacentHTML('afterbegin',box('到货风险试算',ask('哪些商品可能断货'),
        '<div class="op-tools"><label>额外延迟（天） <input type="number" step="1" min="0" max="90" id="delay" value="'+h(config.delay)+'"></label>'+
        select('stockMode','风险筛选',{all:'全部商品',risk:'到货前风险',buy:'建议补货',slow:'库存偏高或无动销'},'all')+
        btn('id="planCSV"','导出试算')+'</div><div id="stockPlan"></div>','op'));
      const delay=find('#delay'),mode=find('#stockMode'),out=find('#stockPlan'),save=find('#planCSV');
      function update(){
        save.disabled=true;
        if(!delay.value||!delay.validity.valid){out.textContent='额外延迟须为 0 至 90 的整数。';return}
        config.delay=delay.value;
        const all=inventory(book,Number(delay.value)),rows=all.filter(r=>
          ({all:true,risk:r.short>0,buy:r.target>0,slow:['无动销','库存偏高'].includes(r.status)})[mode.value]);
        const count=all.filter(r=>r.short>0).length,qty=all.reduce((a,r)=>a+r.target,0);
        if(!Number.isSafeInteger(qty)||all.some(r=>r.target==null)){
          out.textContent='数量超出可精确显示的范围，请检查销量、备货天数或缩短延迟。';return;
        }
        const heads=['商品 / SKU','状态','现货可售天数','到货天数','到货前缺口','原建议','试算补货'];
        out.innerHTML='<div class="op-note">库存表中 <b>'+count+' 款</b> 可能提前售罄，试算需补 <b>'+n(qty)+' 件</b>。按所选 '+book.trend.length+' 天日均销量推算。</div>'+
          tbl(heads,rows.map(r=>'<tr><td>'+product(r.sku,r.product)+'</td><td>'+badge(r.status,!!r.short)+'</td><td>'+n(r.days_cover)+'</td><td>'+n(r.lead)+
          '</td><td>'+n(r.short)+'</td><td>'+n(r.reorder_qty)+'</td><td><b>'+n(r.target)+'</b></td></tr>').join(''))+
          '<details><summary>试算口径与假设</summary>到货天数为备货天数加额外延迟。缺口按到货前没有新入库计算，需求向上取整后减现货。试算补货再加安全库存并扣在途，最低为零。若在途货物提前到达，实际缺口可能更小。无销量不推算可售天数。可售天数达到 60 天且至少为到货天数两倍时标记库存偏高。库存表缺少备货天数时默认 7 天，在途和安全库存默认 0。下方保留原建议。</details>';
        save.disabled=!rows.length;
        save.onclick=()=>download('到货试算',['SKU','商品',...heads.slice(1),'现货','在途','安全库存','日均销量','额外延迟'],
          rows.map(r=>[r.sku,r.product,r.status,format(r.days_cover),r.lead,r.short,r.reorder_qty,r.target,r.on_hand,r.in_transit,r.safety,format(r.daily_sales),Number(config.delay)]));
      }
      mode.onchange=delay.oninput=update;update();
    }

    function ads(){
      const book=getBook();
      if(!book.ads.length)return;
      const config=scenario(book),sales=book.k.revenue;
      const allCost=total(book.ads,'spend'),tacos=ratio(allCost,sales);
      find('.stats').insertAdjacentHTML('afterend',box('全店计划对比',ask('广告计划诊断'),
        '<div class="op-tools"><label>目标 ACOS（%） <input id="acos" type="number" min="0" max="1000" step="0.01" placeholder="选填" value="'+h(config.limit)+'"></label>'+
        '<span>全店 TACOS <b>'+pct(tacos)+'</b></span>'+btn('id="adCSV"','导出对比')+'</div><div id="adPlan"></div>','op'));
      const input=find('#acos'),out=find('#adPlan'),save=find('#adCSV');
      function update(){
        save.disabled=true;
        if(!input.validity.valid){out.textContent='请输入 0 至 1000 的百分数，最多两位小数。';return}
        config.limit=input.value;
        const limit=config.limit===''?null:Number(config.limit)/100;
        const rows=campaigns(book,limit);
        const head=['计划','提示','花费','归因收入','CTR','CVR','CPC','CPA','ROAS','ACOS'];
        out.innerHTML=tbl(head,rows.map(r=>'<tr><td>'+btn('data-plan="'+r.index+'"',h(r.id),'text')+'</td><td>'+
          (r.status?badge(r.status,!!r.spend):'—')+'</td><td>'+n(r.spend)+'</td><td>'+n(r.sales)+'</td><td>'+pct(r.ctr)+'</td><td>'+pct(r.cvr)+
          '</td><td>'+n(r.cpc)+'</td><td>'+n(r.cpa)+'</td><td>'+n(r.roas)+'</td><td>'+pct(r.acos)+'</td></tr>').join(''))+
          '<details><summary>点击计划筛选每日明细 · 查看指标口径</summary>先合计再计算。CTR 为点击 / 曝光，CVR 为转化 / 点击，CPC 与 CPA 分别是每次点击和每次转化的花费。ROAS 为归因收入 / 花费，ACOS 为花费 / 归因收入，TACOS 为全店广告费 / 确认收入（退款前）。分母为零时留空。目标值由你设定，超目标不等于亏损。归因收入不并入订单收入。</details>';
        save.disabled=false;
        save.onclick=()=>download('广告对比',head.concat('目标 ACOS','全店 TACOS'),rows.map(r=>[r.id,r.status,r.spend,r.sales,pct(r.ctr),pct(r.cvr),format(r.cpc),format(r.cpa),format(r.roas),pct(r.acos),pct(limit),pct(tacos)]));
      }
      out.onclick=e=>{
        const link=e.target.closest('[data-plan]');if(!link)return;
        const picker=find('#campaign');picker.value='id'+link.dataset.plan;
        picker.dispatchEvent(new Event('change'));find('#campaign').scrollIntoView({block:'center'});
      };
      input.oninput=update;update();
    }

    function answer(q){
      const book=getBook();
      if(!book.orders.length)return null;
      if(/哪些\s*SKU\s*贡献为负/i.test(q)){
        const rows=products(book).filter(r=>r.sku),loss=rows.filter(r=>r.profit<0).reverse();
        return [8,'商品贡献',loss.length+' 个单 SKU 分组广告前贡献为负。'+loss.slice(0,3).map(r=>r.sku+' '+n(r.profit)+' '+book.currency).join('，')+
          '（未分摊订单和 '+rows.filter(r=>r.profit==null).length+' 个成本不全分组不参与比较。）'];
      }
      if(/可能断货/.test(q)){
        const delay=Number(scenario(book).delay),rows=inventory(book,delay),risk=rows.filter(r=>r.short>0);
        if(rows.some(r=>r.target==null))return [2,'到货风险','数量超出计算范围，请检查销量与备货天数。'];
        return [2,'到货风险',rows.length?'额外延迟 '+delay+' 天、到货前无新入库时，'+risk.length+' 款可能出现缺口。'+risk.slice(0,3).map(r=>r.sku+' 缺 '+n(r.short)+' 件').join('，'):'库存或销量资料不足。'];
      }
      if(/广告计划诊断/.test(q)){
        const limit=scenario(book).limit,rows=campaigns(book,limit===''?null:Number(limit)/100);
        const risk=rows.filter(r=>r.status&&r.spend);
        return [3,'广告计划',rows.length?rows.length+' 个计划中 '+risk.length+' 个需核查'+(limit===''?'，未设置 ACOS 目标':'，ACOS 目标 '+limit+'%')+'。'+
          risk.slice(0,3).map(r=>r.id+' '+r.status+'（花费 '+n(r.spend)+' '+book.currency+'）').join('，'):'当前期间没有投放记录。'];
      }
      return null;
    }
    return {profit,stock,ads,answer};
  }
  const api={products,estimate,inventory,campaigns,mount,supply};
  if(typeof window!=='undefined')window.OpsDecisions=api;
  else module.exports=api;
})();
