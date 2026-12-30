'use strict';
window.createWorkspace=function(ctx){
  const decisions=window.OpsDecisions.mount(ctx);
  const {root,desk,schemas,main,modal,h,n,pct,btn,box,select,tbl,tiny,navTo,notice,flash,csvDownload,getBook,getCurrent}=ctx;
  const $=selector=>root.querySelector(selector),A=window.OpsAnalysis;
  const button=(id,label,style='')=>btn('id="'+id+'"',label,style);
  const tag=(label,value)=>'<span class="vtag">'+h(label)+' <b>'+h(value)+'</b></span>';
  const field=(label,control)=>'<label>'+h(label)+control+'</label>';
  const opts=values=>Object.fromEntries(values.map((v,i)=>[i,v]));
  const rawSheets=()=>desk.archive?.sources.filter(s=>s.raw)||[];
  let tableState, lastQuery, conversation=[];
  function tableThread(){return conversation}
  const vaultName='OrderOps.LocalSnapshots.2';
  // Commit both data and metadata or neither. Listing never reads every raw workbook.
  async function vault(action,id,archive){
    const db=await new Promise((resolve,reject)=>{
      const req=indexedDB.open(vaultName,1);
      req.onupgradeneeded=()=>{for(const name of ['index','data'])req.result.createObjectStore(name)};
      req.onsuccess=()=>resolve(req.result);
      req.onerror=req.onblocked=()=>reject(Error('本机存储不可用，请检查浏览器设置。'));
    });
    try{
      return await new Promise((resolve,reject)=>{
        const tx=db.transaction(['data','index'],['list','open'].includes(action)?'readonly':'readwrite');
        const index=tx.objectStore('index'),data=tx.objectStore('data');
        let res;
        tx.oncomplete=()=>resolve(res?.result);
        tx.onabort=()=>reject(Error('未能写入本机存储，请检查剩余空间。'));
        if(action==='list')res=index.getAll();
        if(action==='open')res=data.get(id);
        if(action==='save'){
          data.add(archive,id);
          index.add({id,name:archive.name,fixture:archive.fixture||null,files:archive.sources.length,time:Date.now(),currency:archive.currency},id);
        }
        if(action==='remove'){data.delete(id);index.delete(id)}
      });
    }finally{db.close()}
  }
  async function snapshots(){
    const slot=$('#vault');
    if(!slot)return;
    const say=msg=>{slot.querySelector('p').textContent=msg};
    try{
      const list=(await vault('list')).sort((a,b)=>b.time-a.time);
      // Older index entries have no fixture flag. Confirm it on the archive
      // before relabeling any legacy name that a user could also have chosen.
      for(const x of list){
        if(!('fixture' in x)&&/^(印尼|马来西亚)模拟店$/.test(x.name)){
          x.fixture=(await vault('open',x.id))?.fixture;
        }
      }
      const panel=slot.querySelector('.saved');
      panel.innerHTML=list.length?list.map(x=>'<div class="between"><div><b>'+h(Finance.storeName(x.fixture)||x.name)+'</b> '+tiny(new Date(x.time).toLocaleString('zh-CN')+' · '+x.files+' 份资料 · '+x.currency)+'</div><div class="flex">'+btn('data-loadsnap="'+x.id+'"','打开')+btn('data-delsnap="'+x.id+'"','删除','text danger')+'</div></div>').join(''):tiny('尚未保存快照');
      slot.onclick=async e=>{
        const b=e.target.closest('button');if(!b||b.disabled)return;
        const {loadsnap,delsnap}=b.dataset;
        b.disabled=true;
        try{
          if(loadsnap){
            if(desk.archive&&!confirm('打开后将替换当前页面内容。请先保存需要保留的资料。'))return;
            const data=await vault('open',loadsnap);
            if(!data)throw Error('此快照已在其他页面删除。');
            if(!slot.isConnected)return;
            flash('已从本机快照恢复。修改后请另存新快照。');
            ctx.restore(data);
          }else if(delsnap){
            if(!confirm('永久删除这份本机快照？当前页面和原文件不受影响。'))return;
            await vault('remove',delsnap);say('已删除所选快照。');await snapshots();
          }else if(b.id==='saveSnapshot'&&desk.archive){
            await vault('save',crypto.randomUUID(),desk.archive);
            say('已保存独立快照，可在此浏览器的「资料管理」中重新打开。');
            await snapshots();
          }
        }catch(error){say('操作未完成。'+error.message)}
        finally{b.disabled=false}
      };
    }catch{say('无法访问本机数据库。可继续分析，关闭前请导出所需内容。');slot.querySelector('button')?.setAttribute('disabled','')}
  }
  function guess(sheet,forced){
    if(forced&&!Object.hasOwn(schemas,forced))return {type:forced,map:{}};
    const prior=rawSheets().findLast(x=>x.map&&(!forced||x.type===forced)&&JSON.stringify(x.raw.headers)===JSON.stringify(sheet.headers));
    if(prior)return {type:prior.type,map:{...prior.map},reuse:true};
    return A.suggest(sheet.headers,sheet.name,schemas,forced);
  }
  function genericHint(s){
    const g=s.guess?.suggestion;
    return '<p class="note">'+(g?'可能是'+h(schemas[g.type].label)+'表。'+(g.missing.length?'缺少或冲突的字段有 '+h(g.missing.join('、'))+'。':'存在多种匹配。'):'')+'按通用表格导入，仅分析原表，不计入店铺收入。可在右上角改选经营表。'+'</p><div class="vwrap">'+A.profile(s).map(x=>tag(x.name,x.type)).join('')+'</div>';
  }
  function mappingHint(s){
    const fields=schemas[s.type].fields, missing=fields.filter(f=>f.required&&s.map[f.key]==null);
    const uncertain=s.guess?.uncertain||[];
    return '<p class="note">'+(s.guess?.reuse?'沿用当前资料中相同表头的映射。':'按字段名称和别名识别。')+'已匹配 '+Object.keys(s.map).length+' 列。'+(missing.length?'请补充 '+h(missing.map(f=>f.label).join('、'))+'。':'必填字段已匹配。')+(uncertain.length?'存在多列候选，请手动核对 '+h(uncertain.join('、'))+'。':'')+'</p>';
  }

  function pager(id,count,page,size){
    const pages=Math.max(1,Math.ceil(count/size));
    return '<div class="between vpage">'+tiny('共 '+n(count)+' 条 · '+(page+1)+' / '+pages)+'<div class="flex">'+btn('data-'+id+'="-1"'+(page?'':' disabled'),'上一页')+btn('data-'+id+'="1"'+(page+1<pages?'':' disabled'),'下一页')+'</div></div>';
  }
  function tables(){
    const all=rawSheets();
    if(!all.length){
      main.innerHTML=box('分析任意表格',btn('data-go="5" data-upload="1"','导入表格','primary'),'<p class="note">选择 CSV、TSV 或 XLSX 后，可按任意列分组，计算合计、均值、中位数与极值。无需先导入订单。</p>');
      return;
    }
    if(tableState?.archive!==desk.archive){
      tableState={archive:desk.archive,sheet:Math.max(0,all.findIndex(x=>x.type==='generic'))};
    }
    const state=tableState,source=all[state.sheet],raw=source.raw;
    const profile=state.profile??=A.profile(raw);
    const names=opts(raw.headers),columns={[-1]:'全部列',...names};
    const first=profile.findIndex(c=>c.type==='数值');
    const day=profile.findIndex(c=>c.type==='日期');
    const category=profile.findIndex(c=>c.type==='文本'&&c.distinct>1&&c.distinct<=100);
    const defaults={dim:category>=0?category:day,metric:first,agg:first<0?'rows':'sum',sort:'desc',column:-1,op:'contains',term:'',bucket:'',selected:null};
    const q=state.q??={...defaults};
    const choose=(key,label,options)=>field(label,select('v'+key,label,options,String(q[key])));
    const metrics={sum:'合计',mean:'平均值',median:'中位数',min:'最小值',max:'最大值',rows:'行数',count:'有效数值数'};
    main.innerHTML=box('原表分析',button('resetTbl','重置条件','text'),
      '<div class="vform">'+field('数据表',select('sheetSelect','数据表',opts(all.map((s,i)=>(i+1)+' · '+s.name)),String(state.sheet)))+
      choose('dim','分组字段',{[-1]:'不分组',...names})+choose('bucket','日期粒度',{'':'原值',day:'按天',month:'按月'})+
      choose('metric','数值字段',{[-1]:'按行计数',...names})+choose('agg','统计方式',metrics)+choose('sort','排序',{desc:'从高到低',asc:'从低到高',name:'按分组名称'})+'</div>'+
      '<div class="vform">'+choose('column','筛选列',columns)+choose('op','匹配方式',{contains:'包含',eq:'等于',gt:'大于',lt:'小于',blank:'为空'})+
      field('筛选值','<input id="term" type="search" maxlength="160" placeholder="输入内容或数值" value="'+h(q.term)+'">')+
      button('exportGroups','导出汇总')+button('exportRows','导出明细')+'</div>'+
      '<details class="vdetails"><summary>字段识别与数据质量 · '+n(raw.rows.length)+' 行 × '+profile.length+' 列</summary>'+
      tbl(['字段','推断类型','非空去重','空值','格式异常'],profile.map(c=>'<tr><td>'+h(c.name)+'</td><td>'+c.type+'</td><td>'+n(c.distinct)+'</td><td>'+n(c.missing)+'</td><td>'+n(c.invalid)+'</td></tr>').join(''))+'</details>')+
      '<div id="vresult" class="stack"></div>';
    const rerender=()=>{state.rawPage=state.groupPage=0;q.selected=null;compute()};
    $('#sheetSelect').onchange=e=>{tableState={archive:desk.archive,sheet:+e.target.value};tables()};
    $('#resetTbl').onclick=()=>{state.q=null;state.rawPage=state.groupPage=0;tables()};
    for(const key of ['dim','metric','agg','sort','column','op','bucket']){
      $('#v'+key).onchange=e=>{
        q[key]=['dim','metric','column'].includes(key)?+e.target.value:e.target.value;
        if(key==='metric')q.agg=q.metric<0?'rows':'sum';
        if(key==='dim')q.bucket='';
        rerender();
      };
    }
    $('#term').oninput=e=>{q.term=e.target.value;rerender()};
    function compute(){
      $('#vagg').value=q.agg;$('#vagg').disabled=q.metric<0;
      $('#vbucket').disabled=profile[q.dim]?.type!=='日期';$('#vbucket').value=q.bucket;
      $('#term').disabled=q.op==='blank';
      const name=q.metric<0?'行数':raw.headers[q.metric],dim=raw.headers[q.dim]||'全部';
      const {ranked,indices,stats,noCompare,warning,currency,mixed}=A.analyze(raw,q);
      $('#vsort').disabled=noCompare;$('#vsort').value=noCompare?'name':q.sort;
      const label=q.agg==='rows'?'行数':name+' · '+metrics[q.agg]+(currency&&q.agg!=='count'?' '+currency:'');
      if(lastQuery?.source!==source||JSON.stringify(lastQuery?.opts)!==JSON.stringify(q))conversation=[];
      lastQuery={source,name,dim,label,ranked,indices,stats,noCompare,warning,mixed,opts:{...q}};
      const rows=indices.length,invalid=rows-stats.count;
      const max=noCompare?1:Math.max(1,...ranked.map(g=>Math.abs(g.value||0)));
      const gp=state.groupPage||0,rp=state.rawPage||0;
      const section=ranked.slice(gp*10,gp*10+10);
      const warn=invalid?invalid+' 个空值或非数值未计入数值统计。':'';
      const msg=warning+(q.metric>=0&&profile[q.metric].type==='标识'?'当前字段疑似编号，请谨慎使用合计。':'')+warn;
      const cards=[['筛选行数',rows],['分组数',ranked.length],...(q.metric>=0?[['有效值',stats.count],['合计',stats.sum],['平均值',stats.mean],['中位数',stats.median],['最小值',stats.min],['最大值',stats.max]]:[])];
      const valid=noCompare?[]:ranked.filter(x=>x.value!=null);
      const top=valid.reduce((a,b)=>a&&a.value>=b.value?a:b,null);
      const insight=noCompare?'':top?h(label)+'最高的分组为 <b>'+h(top.label)+'</b>，结果 '+n(top.value)+'，包含 '+n(top.rows)+' 行。':'暂无可计算的结果。';
      $('#vresult').innerHTML='<div class="vwrap">'+cards.map(x=>tag(x[0],x[1]==null?'—':n(x[1]))).join('')+'</div>'+
        box('分组分析',q.selected!==null?button('clearGroup','返回全部分组'):tiny('点击分组查看原行'),
          '<p class="vsummary">'+insight+' '+h(msg)+'</p>'+
          tbl([h(dim),'行数',h(label),'相对大小'],section.map((g,i)=>'<tr><td>'+btn('data-group="'+i+'"',h(g.label),'text')+'</td><td>'+n(g.rows)+'</td><td>'+(g.value==null?'—':n(g.value))+'</td><td>'+(noCompare?'—':bar(g.value,max))+'</td></tr>').join(''))+
          pager('gp',ranked.length,gp,10))+
        box('原始明细',tiny('保留原始行号 · 未应用经营去重'),
          '<div class="vraw">'+tbl(['原行号',...raw.headers.map(h)],indices.slice(rp*15,rp*15+15).map(i=>'<tr><td>'+h(raw.numbers?.[i]??i+2)+'</td>'+raw.rows[i].map(v=>'<td>'+h(v)+'</td>').join('')+'</tr>').join(''))+'</div>'+pager('rp',rows,rp,15));
      $('#vresult').onclick=e=>{
        const b=e.target.closest('button');if(!b)return;
        if(b.id==='clearGroup')return rerender();
        if(b.dataset.group!=null){q.selected=JSON.stringify(section[+b.dataset.group].key);state.rawPage=state.groupPage=0}
        if(b.dataset.gp)state.groupPage=gp+Number(b.dataset.gp);
        if(b.dataset.rp)state.rawPage=rp+Number(b.dataset.rp);
        compute();
      };
      $('#exportGroups').onclick=()=>csvDownload('分组汇总',[dim,'行数',label],ranked.map(g=>[g.label,g.rows,g.value]));
      $('#exportRows').onclick=()=>csvDownload('筛选结果',['原行号',...raw.headers],indices.map(i=>[raw.numbers?.[i]??i+2,...raw.rows[i]]));
    }
    compute();
  }

  function bar(value,max){
    return '<div class="vmeter"><i style="width:'+Math.min(100,Math.abs(value||0)/max*100)+'%;'+(value<0?'background:#d47242':'')+'"></i></div>';
  }

  function origin(order){
    const links=[];
    for(const [index,source] of desk.archive.sources.entries()){
      if(!source.raw||!['orders','items','refunds','packages','reviews'].includes(source.type))continue;
      const rows=desk.mine.audit?.[source.type]||[];
      for(let i=0;i<source.count;i++){
        const record=rows[source.start+i];
        if(record?.state!=='ok'||record.clean?.order_id!==order.order_id)continue;
        const row=source.raw.numbers?.[i]??i+2;
        links.push(btn('data-raw="'+index+'" data-sourcerow="'+row+'"',h(source.name)+Finance.t(' · 第 '+row+' 行',' · Row '+row),'text'));
      }
    }
    return links.length?'<section class="vorigin"><h3>'+Finance.t('来源行 · '+links.length+' 条','Source rows · '+links.length)+'</h3><p>'+Finance.t('点击查看入账依据，输入搜索内容可查整张原表。','Select a row to inspect the original file.')+'</p>'+links.join('')+'</section>':'';
  }

  function check(){
    const book=getBook(),r=A.reconcile(book),k=book.k;
    const headers=['订单号','下单日期','收入判定','订单金额','确认收入','完成退款','净收入','广告前贡献','待核对'];
    const cols=x=>[x.id,x.date,x.reason,x.amount,x.gross,x.refund,x.net,x.profit,x.issues.join('、')];
    const opts={all:'全部订单',in:'计入收入',out:'未计入收入',refund:'有退款',risk:'全部待核对',missing:'成本不全',loss:'负贡献',diff:'金额差异'};
    const money=(v)=>v==null?'缺数据':n(v);
    main.innerHTML=box('账面复核 · '+h(book.currency),btn('data-go="5"','查看来源'),
      '<div class="vwrap vr">'+[['确认收入',k.revenue],['扣减退款',book.availability.refunds?k.refunds:null],['重算净收入',r.net],['净收入差额',r.netGap],['重算投放后贡献',r.profit],['贡献差额',r.profitGap]].map(([l,v])=>tag(l,money(v))).join('')+'</div>'+
      '<p class="vsummary">按下单日期统计，每单只确认一次。净收入扣除收入单的已完成退款，再减货品成本、运费、手续费和区间广告费得到投放后贡献。差额为逐单重算值减大屏值。'+(!book.availability.refunds?'未提供退款，净收入暂按确认收入计算。':'')+'这项检查不含银行流水或平台结算单。'+(desk.mine.errors.length?'全部资料中有 '+desk.mine.errors.length+' 行未通过校验，请在资料管理核对。':'')+'</p>')+
      box('逐单核账',button('saveCheck','导出核账表'),
        '<div class="tools">'+select('auditFilter','核账条件',opts,'all')+'<input id="auditText" type="search" placeholder="搜索单号或判定原因" aria-label="搜索核账记录"></div><div id="auditResult"></div>');
    let page=0;
    function update(){
      const f=$('#auditFilter').value,t=$('#auditText').value.trim().toLowerCase();
      const rows=r.entries.filter(x=>({all:true,in:x.recognized,out:!x.recognized,refund:x.refund>0,risk:x.issues.length,missing:x.issues.includes('成本不全'),loss:x.profit<0,diff:x.issues.includes('金额差异')})[f]&&[x.id,x.reason,...x.issues].some(s=>s.toLowerCase().includes(t)));
      const count=rows.length;
      $('#auditResult').innerHTML='<p class="vsummary">筛选结果 · '+count+' 单，净收入合计 '+n(rows.reduce((a,b)=>a+Math.round(b.net*100),0)/100)+' '+h(book.currency)+'</p>'+tbl(headers,rows.slice(page*15,page*15+15).map(x=>'<tr><td>'+btn('data-order="'+h(x.id)+'"',h(x.id),'text')+'</td>'+cols(x).slice(1).map((v,j)=>'<td class="'+((j===6&&v<0)||(j===7&&v)?'bad':'')+'">'+(j>=2&&j<=6?n(v):h(v||'—'))+'</td>').join('')+'</tr>').join(''))+pager('audit',count,page,15);
      $('#saveCheck').onclick=()=>csvDownload('经营核账_'+book.currency,headers,rows.map(cols));
    }
    $('#auditFilter').onchange=$('#auditText').oninput=()=>{page=0;update()};
    $('#auditResult').onclick=e=>{const dir=e.target.closest('[data-audit]')?.dataset.audit;if(dir){page+=Number(dir);update()}};
    update();
  }

  function line(values,style=''){
    const low=Math.min(...values),range=Math.max(...values)-low||1;
    const points=values.map((v,i)=>[(i+.5)*100/values.length,98-(v-low)/range*94]);
    return '<svg aria-hidden="true" viewBox="0 0 100 100" preserveAspectRatio="none" class="vspark '+style+'"><polyline vector-effect="non-scaling-stroke" fill="none" stroke="currentColor" stroke-width="2" points="'+points.join(' ')+'"/></svg>';
  }
  function plot(values,lower,delta){
    const points=values.map((v,i)=>[(i+.5)*100/values.length,100-100*(v-lower)/delta]);
    const y=100+100*lower/delta;
    return '<svg aria-hidden="true" class="vline" viewBox="0 0 100 100" preserveAspectRatio="none"><defs><linearGradient id="shade" x2="0%" y2="100%"><stop stop-color="#00a575" stop-opacity=".25"/><stop offset="1" stop-color="#00a575" stop-opacity=".02"/></linearGradient></defs><polygon points="'+points[0][0]+','+y+' '+points.join(' ')+' '+points.at(-1)[0]+','+y+'" fill="url(#shade)"/><polyline stroke="#029568" stroke-width="2.6" vector-effect="non-scaling-stroke" fill="none" points="'+points.join(' ')+'"/></svg>';
  }
  function overview(){
    const {orders,k,trend,ads,availability:av,currency}=getBook();
    const items=[
      ['yes','计入收入',k.paid_orders,'#009970'],['cancelled','已取消',k.cancelled_orders,'#4698df'],
      ['refused','已拒收',k.refused_orders,'#f4b643'],['cod','待收款',k.cod_pending_orders,'#95a4b6'],['pending','待付款',k.unpaid_orders,'#be82d9']
    ];
    let pos=0;
    const arcs=items.map(([,label,v,color])=>{let from=pos;pos+=v/Math.max(1,orders.length)*100;return color+' '+from+'% '+pos+'%'}).join(',');
    const legend=items.filter((x,i)=>i<4||x[2]).map(([id,label,v,color])=>btn('data-go="1" data-filter="'+id+'"','<i style="background:'+color+'"></i>'+label+'<b>'+n(v)+'</b>'+tiny(orders.length?pct(v/orders.length):'—'),'vlegend')).join('');
    const pieces=box('订单构成',btn('data-go="7"','核账','text'),'<div class="vcomposition"><div class="vdonut" style="background:conic-gradient('+arcs+')"><div><b>'+n(orders.length)+'</b>'+tiny('总订单数')+'</div></div><div>'+legend+'</div></div>','vstructure');
    const totals=new Map();
    for(const order of orders.filter(o=>o.recognized)){
      for(const item of order.items){
        if(!item.sku||item.qty==null)continue;
        const t=totals.get(item.sku)||{title:item.product||'',sold:0};
        t.sold+=item.qty;totals.set(item.sku,t);
      }
    }
    const ranking=[...totals].sort((a,b)=>b[1].sold-a[1].sold);
    const quantity=ranking.reduce((a,x)=>a+x[1].sold,0);
    const block=$('.grid');
    block.innerHTML=pieces;
    block.classList.add('vbottom');
    block.insertAdjacentHTML('beforeend',box('SKU 销量排行',tiny('计入收入的商品 · 前 5 名'),ranking.length?
      tbl(['SKU / 商品','件数','占比','相对销量'],ranking.slice(0,5).map(([sku,t])=>'<tr><td>'+btn('data-sku-search="'+h(sku)+'"',h(sku),'text')+' '+tiny(t.title)+'</td><td>'+n(t.sold)+'</td><td>'+pct(t.sold/quantity)+'</td><td>'+bar(t.sold,ranking[0][1].sold)+'</td></tr>').join('')):'<p class="note">缺少 SKU 或数量，暂不能排名。</p>','vrank'));
    block.onclick=e=>{
      const el=e.target.closest('[data-sku-search]');if(!el)return;
      navTo(1,'yes');
      const input=$('input[type=search]');input.value=el.dataset.skuSearch;input.oninput();
    };
  }

  function localAnswer(q){
    const b=getBook(),{k,trend,orders,availability:av,currency}=b;
    const reply=(title,answer,links,follow)=>({title,answer,links,follow,source:b.from?'按下单日 · '+b.from+' 至 '+b.to+' · '+currency:'本地原表统计'});
    if(getCurrent()===6&&lastQuery&&!/^查文档/.test(q)){
      const {source,name,dim,stats,indices,ranked,label}=lastQuery;
      const fields=source.raw.headers;
      const group=fields.findIndex(f=>q.includes('按'+f)||q.includes('每个'+f));
      const measures=fields.map((f,i)=>({f,i})).filter(({f,i})=>q.includes(f)&&tableState.profile[i].type==='数值');
      if(measures.length>1)return reply('请选择单个数值字段','请一次指定一个指标，或直接在表格中切换数值字段。',[],['分组排名']);
      if(group>=0||measures.length){
        const metric=measures[0]?.i??lastQuery.opts.metric;
        const agg=/行数|几行/.test(q)||metric<0?'rows':/均值|平均/.test(q)?'mean':/中位/.test(q)?'median':/最大/.test(q)?'max':/最小/.test(q)?'min':'sum';
        const direction=/最低|最少|倒数/.test(q)?'asc':'desc';
        const scope=lastQuery.indices.map(i=>source.raw.rows[i]);
        const result=A.analyze({headers:fields,rows:scope},{dim:group,metric,agg,sort:direction});
        const titles={rows:'行数',sum:'合计',mean:'平均值',median:'中位数',max:'最大值',min:'最小值'};
        const values=result.ranked.filter(g=>g.value!=null).slice(0,5);
        if(result.noCompare)return reply('按币种核对金额',result.warning+values.map(g=>g.label+' '+n(g.value)).join('，'),[{label:'复核原表',tab:6}],[]);
        const msg=values.length?values.map(g=>g.label+' '+n(g.value)+'（'+g.rows+' 行）').join('，')+'。':'筛选后无可计算记录。';
        return {...reply((group<0?'当前筛选':'按'+fields[group])+' · '+(agg==='rows'?'':fields[metric])+titles[agg],msg,[{label:'复核原表',tab:6}],['分组排名','合计与平均值']),source:source.name+' · 当前筛选 '+scope.length+' 行，按'+(direction==='asc'?'升序':'降序')+'展示最多五组'};
      }
      if(lastQuery.mixed)return reply('按币种核对金额',lastQuery.warning,[{label:'复核原表',tab:6}],[]);
      const wanted=/最低|最少|垫底/.test(q)?1:-1;
      const rank=ranked.filter(g=>g.value!=null).sort((a,b)=>wanted*(a.value-b.value));
      let msg;
      if(/最高|最低|最多|最少|排行|排名|垫底|分组|分析/.test(q))msg=rank.length?label+'按'+dim+(wanted>0?'由低到高':'由高到低')+'排列，'+rank.slice(0,5).map(g=>g.label+' '+n(g.value)).join('，')+'。':'没有可比较的分组。';
      else if(/平均|总计|合计|中位|行数|多少|统计|最大|最小/.test(q))msg='共 '+indices.length+' 行。'+(lastQuery.opts.metric<0?'请选择数值字段计算金额。':name+' 有效值 '+stats.count+' 个，合计 '+n(stats.sum)+'，均值 '+n(stats.mean)+'，中位数 '+n(stats.median)+'，最小值 '+n(stats.min)+'，最大值 '+n(stats.max)+'。');
      else msg='请先在通用表格中选择分组、数值字段和筛选条件，再询问排名、合计或均值。';
      return {...reply('当前原表 · '+name,msg,[{label:'返回筛选明细',tab:6}],['分组排名','平均值与中位数','哪个分组最低']),source:source.name+' · 当前筛选 '+indices.length+' 行，未做经营去重'};
    }
    const decision=decisions.answer(q);
    if(decision){
      const [tab,title,message]=decision;
      return reply(title,message,[{label:'查看'+title,tab}],['经营诊断']);
    }
    if(!orders.length||!/(经营诊断|趋势异常|趋势分析|收入趋势|经营建议|经营分析|经营情况|经营表现|亏损订单|负贡献)/.test(q))return null;
    const loss=orders.filter(o=>o.profit<0).sort((a,b)=>a.profit-b.profit);
    const key=av.refunds?'净收入':'确认收入';
    const model=A.trendModel(trend.map(x=>x.net_revenue));
    const slope=model?'日均拟合变化 '+n(model.slope)+' '+currency+'。'+(model.outliers.length?'偏离趋势较大的日期有 '+model.outliers.slice(0,5).map(i=>trend[i].date).join('、')+'，可核对订单量和退款。':'未发现偏离拟合线超过两倍残差均方根的日期。'):'不足七天，不拟合趋势。';
    const links=[{label:'逐单核账',tab:7},{label:'查看经营大屏',tab:0}];
    const incomplete=orders.filter(o=>o.recognized&&o.profit==null).length;
    if(loss.length)links.unshift({label:'查看负贡献订单 '+loss[0].order_id,order:loss[0].order_id});
    const msg=orders.length+' 单中 '+k.paid_orders+' 单计入收入，'+key+' '+n(k.net_revenue)+' '+currency+'。'+
      (av.refunds?'已扣退款 '+n(k.refunds)+'。':'未提供退款，需补充售后记录。')+
      (incomplete?incomplete+' 单成本不全，不能确认整体贡献。':av.profit?'投放后贡献 '+n(k.profit)+'。':'暂不能计算投放后贡献。')+
      '可计算订单中 '+loss.length+' 单广告前贡献为负。'+(loss.length?'先查 '+loss[0].order_id+'，该单贡献 '+n(loss[0].profit)+'。':'');
    return reply('本地经营诊断',(/趋势/.test(q)?'':msg)+' '+key+'趋势采用最小二乘直线拟合。'+slope,links,['趋势异常','亏损订单','广告回报如何']);
  }

  function assistant(panel){
    const b=getBook(),k=b.k,t=getCurrent()===6?lastQuery:null;
    if(!t&&!b.orders.length)return;
    const facts=t?{'原表筛选行数':t.indices.length,'分组数':t.ranked.length,'有效值个数':t.stats.count,'数值合计':t.stats.sum,'均值':t.stats.mean,'中位数':t.stats.median}:
      {'期间天数':b.trend.length,'订单数':b.orders.length,'收入单数':k.paid_orders,'确认收入':k.revenue,'已扣退款':b.availability.refunds?k.refunds:null,'净收入':b.availability.refunds?k.net_revenue:null,'投放后贡献':b.availability.profit?k.profit:null,'广告费':b.availability.ads?k.ad_spend:null,'补货品种数':b.availability.restock?k.stock_risks:null,'低分评价数':b.availability.reviews?k.low_reviews:null};
    const evidence=Object.entries(facts).filter(([,v])=>Number.isFinite(v)).map(([name,value],i)=>({id:'E'+(i+1),name,value}));
    panel.innerHTML='<details class="vdetails"><summary>AI 分析 · 审阅汇总后发送</summary><p>只发送下列数字和你填写的问题。不会自动附带原表、文件名或订单号。模型只选择核查重点，金额由本地程序填入。</p><div class="vwrap">'+evidence.map(x=>tag(x.name,n(x.value))).join('')+'</div><p id="connection">正在检查模型配置…</p><input id="modelQuestion" aria-label="模型分析问题" maxlength="300" value="根据这份汇总，我应该优先核查哪些问题？">'+btn('id="modelRun" disabled','确认发送并分析','primary')+button('modelStop','停止')+'<div id="modelResult" role="status"></div></details>';
    const get=id=>panel.querySelector('#'+id),run=get('modelRun'),stop=get('modelStop'),out=get('modelResult');
    stop.hidden=true;
    if(!window.enableModelService||location.protocol==='file:'||location.hostname!=='127.0.0.1'){
      get('connection').textContent='静态版未连接模型。可在本机启动服务后配置，或使用本地查询。';
      return;
    }
    const ctrl=new AbortController();
    $('#assistant').addEventListener('close',()=>ctrl.abort(),{once:true});
    fetch('./api/model',{signal:ctrl.signal}).then(r=>r.ok?r.json():null).then(cfg=>{
      get('connection').textContent=cfg?.ready?'目标 '+cfg.host+' · '+cfg.model+'，可能产生模型费用。':'未配置模型，仍可使用本地查询和导出。';
      run.disabled=!cfg?.ready;
    }).catch(()=>{get('connection').textContent='此环境未连接模型服务。'});
    run.onclick=async()=>{
      const question=get('modelQuestion').value.trim();
      if(!question){out.textContent='请填写问题。';return}
      const job=new AbortController();
      ctrl.signal.addEventListener('abort',()=>job.abort(),{once:true});
      run.disabled=true;stop.hidden=false;stop.onclick=()=>job.abort();out.textContent='正在分析…';
      try{
        const res=await fetch('./api/model',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({question,evidence}),signal:job.signal});
        if(!res.ok)throw Error();
        const {items}=await res.json();
        out.innerHTML='<h3>模型建议 · 待人工复核</h3>'+items.map(x=>{
          const e=evidence.find(y=>y.id===x.id);
          return '<p><b>'+h(e.name)+' '+n(e.value)+'</b> · '+h(x.action)+'</p>';
        }).join('');
      }catch{out.textContent=job.signal.aborted?'分析已停止。':'模型调用失败或返回了无效证据，未生成结论。'}
      finally{run.disabled=false;stop.hidden=true}
    };
  }

  function decorate(tab,incoming){
    if(tableState?.archive!==desk.archive){tableState=null;lastQuery=null;conversation=[]}
    if(tab===0)overview();
    if(tab!==5||incoming)return;
    main.insertAdjacentHTML('beforeend',box('本机快照',desk.archive?button('saveSnapshot','保存当前快照','primary'):'',
      '<div id="vault"><p class="note" role="status">原表、字段映射与文档保存在此浏览器，关闭后仍可打开。共享设备请勿保存。清除站点数据会删除快照。</p><div class="saved"></div></div>','vaultBox'));
    const slot=$('#vault');
    if($('#saveSnapshot'))slot.prepend($('#saveSnapshot'));
    snapshots();
  }
  return {decisions,tables,check,guess,genericHint,mappingHint,decorate,localAnswer,assistant,plot,tableThread,origin};
};
