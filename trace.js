// Render only decisions made by the local ledger. Source sheets remain immutable.
(() => {
'use strict';
const kinds = {insert:'新增',update:'更新',duplicate:'重复',stale:'旧版',error:'异常',generic:'仅分析'};
const rules = {applied:'新增或更新',map:'字段映射',ignored:'有未映射列',normal:'格式转换',keep:'沿用旧值',join:'匹配订单',missing:'未匹配订单',cost:'缺成本',pending:'未计收入',locked:'库存取价',invalid:'数值未识别',empty:'有空值',number:'参与数值统计'};
const carryFields={orders:['payment_method','shipping_cost','fee','refund_amount','sku','qty','item_cost','unit_cost'],items:['unit_cost'],stock:['unit_cost']};
const child = new Set(['items','packages','refunds','reviews']);
const present=x=>x!=null && String(x).trim()!=='';
function identity(type,row){
  const parts=window.OpsLedger.schemas[type].keys.map(k=>String(present(row[k])?row[k]:k==='line_id'?row.sku:'').trim());
  return JSON.stringify(parts);
}
function metrics(book){
  if(!book?.orders.length)return null;
  const k=book.k;
  return {net:k.net_revenue,order:k.order_profit,profit:k.profit,ads:book.availability.ads,refunds:book.availability.refunds,missing:k.missing_cost_orders,errors:book.errors.length};
}
function prepare(a,old,prior){
  a.process={id:Array.from(crypto.getRandomValues(new Uint8Array(5)),v=>v.toString(16).padStart(2,'0')).join(''),start:old?.sources.length||0,
    mode:old?'补充':prior?'替换':'首次导入',before:old?metrics(prior):null};
  if(!old)return;
  a.costLocks=old.costLocks||prior.costLocks;
  for(const [type,rows] of Object.entries(a.tables)){
    const count=old.tables[type]?.length||0;
    if(rows.length===count||!count)continue;
    const lookup=new Map();
    for(let i=0;i<count;i++){
      const clean=prior.audit?.[type]?.[i]?.clean;
      if(clean)lookup.set(identity(type,clean),i);
    }
    for(const row of rows.slice(count)){
      const idx=lookup.get(identity(type,row));
      if(idx==null)continue;
      row._previous=idx;
      const prev=rows[idx];
      // Never borrow identifiers, required inputs or version stamps.
      for(const f of window.OpsLedger.schemas[type].fields){
        if(!carryFields[type]?.includes(f.key)||present(row[f.key]))continue;
        if(present(row.sku)&&row.sku.trim()!==String(prev.sku||prev._carry?.sku||'').trim()&&['qty','unit_cost','item_cost'].includes(f.key))continue;
        if(f.key==='item_cost'&&prior.audit[type][idx].clean.item_cost==null)continue;
        const value=present(prev[f.key])?prev[f.key]:prev._carry?.[f.key];
        if(present(value))(row._carry??={})[f.key]=value;
      }
    }
  }
}
function finalize(a,book,old,prior){
  a.process.after=metrics(book);
  a.process.recovered=[];
  if(!old)return;
  for(const [type,rows] of Object.entries(old.tables)){
    rows.forEach((row,i)=>{
      if(prior.audit?.[type]?.[i]?.state==='error'&&book.audit?.[type]?.[i]?.state==='ok')
        a.process.recovered.push([type,i]);
    });
  }
}
function summarize(a,book){
  const refs=new Map(),files=[],rows=[];
  const orders=new Map(book.orders.map(x=>[x.order_id,x]));
  a.sources.forEach((s,i)=>{
    if(!s.raw||s.type==='doc')return;
    const schema=window.OpsLedger.schemas[s.type];
    const fields=(schema?.fields||[]).filter(f=>s.map?.[f.key]!=null);
    const used=new Set(fields.map(f=>s.map[f.key]));
    const ignored=schema?s.raw.headers.filter((_,j)=>!used.has(j)):[];
    const file={s,i,fields,ignored,schema};
    for(let j=0;j<s.count;j++)refs.set(s.type+'/'+(s.start+j),[s.name,s.raw.numbers?.[j]??j+2]);
    if(i>=a.process.start)files.push(file);
  });
  const location=(type,i)=>refs.get(type+'/'+i)?.join(' · 第 ')+' 行';
  const recovered=a.process.recovered.map(([t,i])=>location(t,i));
  for(const file of files){
    const {s,i,fields,ignored,schema}=file;
    const type=s.type;
    const A=window.OpsAnalysis;
    const readers=type==='generic'?A.profile(s.raw).flatMap((col,k)=>
      col.type==='数值'?[{k,col,read:A.metricReader(s.raw,k).read}]:[]):[];
    for(let j=0;j<s.count;j++){
      const at=s.start+j;
      const num=s.raw.numbers?.[j]??j+2, cells=s.raw.rows[j];
      const raw=a.tables[type]?.[at]||{};
      const audit=book.audit?.[type]?.[at];
      const clean=audit?.clean, marks=[];
      const action=type==='generic'?'generic':clean?(raw._previous!=null?'update':'insert'):audit?.state||'error';
      let reason=audit?.reason||'';
      const changes=[];
      if(fields.length)marks.push('map');
      if(ignored.length)marks.push('ignored');
      if(action==='generic'){
        let usable=0;
        for(const {k,col,read} of readers){
          const {value,issue,unit}=read(cells);
          if(!present(cells[k])){
            if(!marks.includes('empty'))marks.push('empty');
            changes.push([col.name,'空值','排除','不计入数值统计']);
          }else if(value==null){
            if(!marks.includes('invalid'))marks.push('invalid');
            changes.push([col.name,cells[k],'排除',issue||'非数值']);
          }else{
            usable++;
            if(String(value)!==String(cells[k])){
              if(!marks.includes('normal'))marks.push('normal');
              changes.push([col.name,cells[k],String(value)+(unit?' '+unit:''),'统计时转换']);
            }
          }
        }
        if(usable)marks.push('number');
        reason=readers.length?usable+' / '+readers.length+' 个数值可统计，保留原行':'按原表计数，保留原值';
      }
      if(audit?.winner)reason+='，采用 '+location(type,audit.winner-2);
      if(reason.includes('未找到匹配'))marks.push('missing');
      if(clean){
        marks.push('applied');
        const prev=a.tables[type][raw._previous];
        if(prev)reason='更新原记录，原值来自 '+location(type,raw._previous);
        for(const f of schema.fields){
          const k=f.key;
          if(clean[k]==null)continue;
          if(prev){
            const old=present(prev[k])?prev[k]:prev._carry?.[k];
            if(present(raw._carry?.[k])){
              changes.push([f.label,'本次缺省',clean[k],'沿用旧值']);
              if(!marks.includes('keep'))marks.push('keep');
              continue;
            }
            if(String(old??'')!==String(raw[k]??''))changes.push([f.label,old??'未提供',clean[k],'更新记录']);
          }
          if(!present(raw[k])&&k==='line_id'){changes.push([f.label,'未提供',clean[k],'用 SKU 区分明细']);continue}
          if(present(raw[k])&&String(raw[k])!==String(clean[k])){
            changes.push([f.label,raw[k],clean[k],'格式转换']);
            if(!marks.includes('normal'))marks.push('normal');
          }
        }
        if(child.has(type)){
          marks.push('join');reason+=(reason?' · ':'')+'已关联订单 '+clean.order_id;
        }
        if(type==='orders'){
          const o=orders.get(clean.order_id);
          if(o){
            let text=o.recognized?(book.availability.refunds?'扣除退款 '+o.refund_amount+' 后，净收入 '+o.net_revenue:'确认收入 '+o.net_revenue+'，未提供退款资料'):
              (o.payment_method==='cod'&&['shipped','paid','packed'].includes(o.status)?'货到付款未签收':'当前订单状态')+'，未计收入';
            if(!o.recognized)marks.push('pending');
            if(o.recognized&&o.profit==null){marks.push('cost');text+=' · 成本不全，贡献待核算'}
            const lines=o.items.filter(it=>it.cost_source);
            if(lines.length){
              marks.push('locked');
              for(const it of lines)changes.push([it.sku+' 单价','未提供',it.unit_cost,it.cost_source]);
            }
            reason+=(reason?' · ':'')+text;
          }
        }
        if(!reason)reason='通过校验，纳入'+schema.label+'统计';
      }
      rows.push({file,i,j,num,cells,action,marks,changes,clean,reason,record:clean?.order_id||raw.order_id||raw.sku||raw.campaign_id||''});
    }
  }
  return {files,rows,recovered};
}
function create({h,n,types,csvDownload,inspectTable,canUndo,undo}){
 function mount(el,a,book,preview){
   if(!el||!a?.process)return;
   const {files,rows,recovered}=summarize(a,book);
   const {id,mode,before,after}=a.process;
   const comparable=before&&after;
   function metric(key,label){
     const v=after?.[key],b=before?.[key];
     const delta=comparable&&v!=null&&b!=null?Math.round((v-b)*100)/100:null;
     return '<div><span>'+label+'</span><strong>'+(comparable?'<small>'+n(b)+' → </small>':'')+n(v)+'</strong>'+
       (delta!=null?'<em> '+(delta===0?'持平':(delta>0?'+':'')+n(delta))+'</em>':v==null?'<em>待补资料</em>':'')+'</div>';
   }
   const profitKey=after?.ads?'profit':'order';
   const undoBtn=canUndo(a)?'<button data-reverse>撤销本次导入</button>':'';
   const hits=Object.keys(rules).map(k=>[k,rows.filter(r=>r.marks.includes(k)).length]).filter(x=>x[1]);
   const stage=(key,title,count)=>'<button data-stage="'+key+'" aria-pressed="false">'+title+' <b>'+n(count)+'</b> 行</button>';
   const count=k=>hits.find(([key])=>key===k)?.[1]||0;
   const inBook=rows.some(r=>r.action!=='generic');
   const pipeline=inBook?[
     stage('','读取',rows.length),stage('map','匹配字段',count('map')),
     stage('normal','转换格式',count('normal')),
     count('join')||count('missing')?stage('join','关联订单',count('join')):'',
     stage('applied',preview?'可入账':'已入账',count('applied'))
   ].filter(Boolean).join('<span aria-hidden="true">›</span>'):
     [stage('','读取',rows.length),stage('number','可统计数值',count('number')),stage('normal','转换格式',count('normal')),stage('empty','数值缺失',count('empty')),stage('invalid','数值未识别',count('invalid'))].join('<span aria-hidden="true">›</span>');
   const header='<div class="tr-head"><div><strong>'+(preview?'处理预览':'最近一次处理')+'</strong><small>'+mode+' · 批次 '+h(id)+'</small></div><div>'+undoBtn+
     (rows.length?'<button data-tr-download>导出明细 CSV</button>':'')+'</div></div>';
   el.className='trace';
   if(!rows.length){
     el.innerHTML=header+'<small>本次没有新增表格行，文档不参与账本计算。</small>';
     if(undoBtn)el.querySelector('[data-reverse]').onclick=()=>undo(a);
     return;
   }
   const stats=Object.keys(kinds).map(k=>[k,rows.filter(r=>r.action===k).length]).filter(x=>x[1]);
   const filterBtn=(key,label,count)=>'<button data-tr-kind="'+key+'" aria-pressed="'+(key==='all')+'"><i></i>'+label+' <b>'+n(count)+'</b></button>';
   const opt=(k,label)=>'<option value="'+k+'">'+h(label)+'</option>';
      el.innerHTML=header+
    (inBook&&after?'<div class="tr-metrics">'+metric('net',after.refunds?'净收入':'确认收入')+metric(profitKey,after.ads?'投放后贡献':'订单贡献（广告前）')+metric('missing','缺成本订单')+metric('errors','未入账异常行')+'</div>'+
    '<small>全店'+(comparable?'导入前 → 导入后':preview?'预计结果':'导入后结果')+' · 全部日期 · '+h(a.currency)+(after.refunds?'':' · 缺少退款数据')+(after.ads?'':' · 未导入广告费')+'</small>':'')+
    (recovered.length?'<details><summary>另有 '+recovered.length+' 行历史异常已恢复匹配</summary>'+h(recovered.join('，'))+'</details>':'')+
    '<div class="tr-stages">'+pipeline+'<small>'+(inBook?'同一行可经过多步':'按推断类型统计，原表不去重、不入账')+'</small></div>'+
    '<div class="tr-track" aria-label="本批次处理结果">'+stats.map(([k,c])=>'<button data-tr-kind="'+k+'" style="flex:'+c+'" aria-label="'+kinds[k]+c+' 行" title="'+kinds[k]+' '+c+' 行"></button>').join('')+'</div>'+
    '<div class="tr-actions">'+filterBtn('all','本批全部',rows.length)+stats.map(([k,c])=>filterBtn(k,kinds[k],c)).join('')+'</div>'+
    '<div class="tr-tools"><select aria-label="按文件筛选" data-tr-file>'+opt('','全部文件 · '+files.length+' 张表')+files.map(f=>opt(f.i,f.s.name+' · '+f.s.count+' 行')).join('')+'</select>'+
    '<select aria-label="按处理规则筛选" data-tr-rule>'+opt('','全部规则')+hits.map(([k,c])=>opt(k,rules[k]+' · '+c+' 行')).join('')+'</select>'+
    '<input type="search" data-tr-term placeholder="查订单号、原值或原因" aria-label="搜索处理明细"></div>'+
    '<div class="tr-list"></div><div class="tr-foot"></div>';
   const $=s=>el.querySelector(s);
   const file=$('[data-tr-file]'),rule=$('[data-tr-rule]'),term=$('[data-tr-term]');
   let page=0,kind='all',result=rows;
   const size=5;
   const diff=change=>change[0]+'：'+change[1]+' → '+change[2]+'（'+change[3]+'）';
   function rowView(r){
     const {s,schema,fields,ignored}=r.file;
     const mapping=fields.map(f=>h(s.raw.headers[s.map[f.key]])+' → '+h(f.label)).join('　');
     const details=r.changes.map(([label,from,to,why])=>'<div class="tr-diff"><span>'+h(label)+'</span><span>'+h(String(from))+'</span><b>→</b><strong>'+h(String(to))+'</strong><small>'+h(why)+'</small></div>').join('');
     const first=r.changes.find(c=>c[2]==='排除')||r.changes.find(c=>c[3]==='沿用旧值')||r.changes.find(c=>c[3]==='更新记录')||r.changes.find(c=>c[0].includes('金额'))||r.changes[0];
     return '<div class="tr-entry"><details><summary><span class="tr-source">'+h(s.name)+' · 第 '+r.num+' 行</span>'+
       '<span class="tr-badge" data-tr-color="'+r.action+'">'+kinds[r.action]+'</span><span class="tr-reason">'+(r.record?'<b>'+h(r.record)+'</b> · ':'')+h(r.reason)+'</span>'+
       '<span class="tr-change">'+(first?h(diff(first))+' · '+r.changes.length+' 项':schema?'查看字段':'查看原值')+'</span></summary>'+
       '<div class="tr-more">'+(details||'<small>'+(r.clean?'映射字段值未变。':schema?'未写入经营账本。':'原始值无需转换。')+'</small>')+
       (mapping?'<div>'+h(types[s.type])+' · 映射 '+fields.length+' 列　'+mapping+'</div>':'')+
       (ignored.length?'<div>仅留在原表的列　'+h(ignored.join('、'))+'</div>':'')+
       (!schema?'<div>'+s.raw.headers.map((x,k)=>h(x)+'　'+h(r.cells[k]??'')).join('　·　')+'</div>':'')+
       '</div></details><button data-peek="'+r.i+'" data-no="'+r.num+'">原行 ↗</button></div>';
   }
   function render(reset=true){
     if(reset)page=0;
     el.querySelectorAll('[data-stage]').forEach(b=>b.setAttribute('aria-pressed',String(kind==='all'&&rule.value===b.dataset.stage)));
     const q=term.value.trim().toLowerCase();
     result=rows.filter(r=>(kind==='all'||kind===r.action)&&(!file.value||String(r.i)===file.value)&&(!rule.value||r.marks.includes(rule.value))&&
        (!q||[r.file.s.name,r.reason,r.num,...r.cells,...r.changes.map(diff),kinds[r.action],...r.marks.map(k=>rules[k])].join(' ').toLowerCase().includes(q)));
     const pages=Math.max(1,Math.ceil(result.length/size));
     $('.tr-list').innerHTML=result.slice(page*size,page*size+size).map(rowView).join('')||'<div class="tr-more">没有符合条件的记录</div>';
     el.querySelectorAll('[data-peek]').forEach(btn=>btn.onclick=()=>inspectTable(+btn.dataset.peek,preview,+btn.dataset.no));
     $('.tr-foot').innerHTML='<small>共 '+n(result.length)+' 行 · 点开行查看处理依据</small><button data-reset>清空筛选</button>'+
       (pages>1?'<button data-prev '+(page===0?'disabled':'')+'>上一页</button>'+(page+1)+' / '+pages+'<button data-next '+(page+1===pages?'disabled':'')+'>下一页</button>':'');
     $('[data-reset]').onclick=()=>{file.value=rule.value=term.value='';selectKind('all')};
     if(pages>1){
       $('[data-prev]').onclick=()=>{page--;render(false)};
       $('[data-next]').onclick=()=>{page++;render(false)};
     }
     $('[data-tr-download]').disabled=!result.length;
   }
   function selectKind(k){
     kind=k;
     el.querySelectorAll('[data-tr-kind]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.trKind===k)));
     render();
   }
   el.querySelectorAll('[data-tr-kind]').forEach(b=>b.onclick=()=>{rule.value='';selectKind(b.dataset.trKind)});
   el.querySelectorAll('[data-stage]').forEach(b=>b.onclick=()=>{rule.value=b.dataset.stage;selectKind('all')});
   file.onchange=rule.onchange=term.oninput=()=>render();
   if(undoBtn)$('[data-reverse]').onclick=()=>undo(a);
   $('[data-tr-download]').onclick=()=>csvDownload('处理明细_'+id,['批次','文件','表类型','原行号','业务编号','处理','原因','命中规则','字段变化','未映射列'],
     result.map(r=>[id,r.file.s.name,types[r.file.s.type]||'通用表',r.num,r.record,kinds[r.action],r.reason,r.marks.map(k=>rules[k]).join('、'),r.changes.map(diff).join('；'),r.file.ignored.join('、')]));
   render();
 }
 return {mount};
}
window.OpsTrace={create,prepare,finalize};
})();
