/* Shared offline calculations. Row indices always refer to the original sheet. */
(function (root) {
  'use strict';
  const text = x => String(x ?? '').normalize('NFKC').trim();
  const norm = x => text(x).toLowerCase().replace(/[\s_.:：()\-\/]+/gu, '');
  const extras = {
    order_id:'平台交易编号|电商订单号|网店订单号|订单流水号|交易订单号|平台订单编号|销售单号|销售订单号|网店订单编号|No. Pesanan|Order reference|No. Pesanan Shopee|เลขที่คำสั่งซื้อ',
    ordered_at:'交易日期|下单时刻|订单日期|下单时间戳|订购时间|创建日期|下单时间(当地)|购买日期|订单时间|order created time|pesanan dibuat|waktu pemesanan|วันที่สั่งซื้อ',
    status:'订单当前状态|履约状态|订单进度|订单处理状态|当前状态|状态描述|สถานะคำสั่งซื้อ',
    amount:'顾客实付|客户实付|订单支付金额|实付总额|实付总金额|订单实收|实际付款金额|买家支付金额|买家付款金额|交易金额|Order total amount|Paid total|jumlah pembayaran|ยอดชำระ',
    fee:'平台扣费|平台手续费|服务手续费|平台服务费用|交易手续费',
    item_cost:'货品总成本|总货品成本|订单成本|进货总成本|商品成本总额',
    shipping_cost:'卖家承担运费|发货运费|配送成本|物流费用|物流支出',
    refund_amount:'已完成退款金额|售后退款金额|已退款金额|累计已退款',
    product:'商品名称(中文)|产品名|货品名称|货品名',qty:'销售件数|商品件数|销量|购买量',
    sku:'商品款号|货品编码|商品SKU编码|SKU货号|库存编码',
    on_hand:'当前库存|可用库存量|可销售库存|可售数量|实时库存',
    spend:'推广费用|广告消耗金额|花费金额|广告支出',revenue:'转化金额|广告归因收入|归因成交金额',
  };
  const unitSuffix = /\s*[(（【\[]\s*(?:人民币|元|件|个|单|本币|当地时间|rmb|cny|idr|myr|thb|usd|php|vnd|sgd|¥|￥|rp|rm)\s*[）)】\]]$/i;
  function units(headers,map){
    const result=new Set();
    for(const key of ['amount','fee','shipping_cost','item_cost','unit_cost','refund_amount','spend','revenue']){
      const unit=text(headers[map[key]]).match(/[(【\[]\s*(人民币|元|rmb|cny|idr|myr|thb|usd|php|vnd|sgd|rp|rm)\s*[)】\]]$/i)?.[1]?.toUpperCase();
      if(unit)result.add(({人民币:'CNY',元:'CNY',RMB:'CNY',RP:'IDR',RM:'MYR'})[unit]||unit);
    }
    return [...result];
  }
  function suggest(headers, name, schemas, forced = '') {
    const keys = headers.map(x => norm(text(x).replace(unitSuffix,'')));
    const guesses = [];
    for (const [type, schema] of Object.entries(schemas)) {
      if (forced && forced !== type) continue;
      const map = {}, used = new Set(), uncertain = [], reasons = {};
      for (const f of schema.fields) {
        const extra = (type==='orders'||!['status','amount'].includes(f.key))?extras[f.key]:'';
        const aliases = new Set([...f.aliases,...(extra||'').split('|')].filter(Boolean).map(norm));
        const found = keys.flatMap((key,i) => aliases.has(key) && !used.has(i) ? [i] : []);
        const exact = found.filter(i=>keys[i]===norm(f.key));
        // Two different amount columns must be inspected before either is used.
        if (found.length>1 && (exact.length!==1 || ['amount','refund_amount','item_cost','fee','ordered_at'].includes(f.key))) {
          uncertain.push(f.label); continue;
        }
        const index = exact[0] ?? found[0];
        if (index == null) continue;
        map[f.key]=index;
        reasons[f.key]=exact.length?'标准字段':unitSuffix.test(headers[index])?'已识别单位':'名称匹配';
        used.add(index);
      }
      const required=schema.fields.filter(f=>f.required);
      const missing=required.filter(f=>map[f.key]==null).map(f=>f.label);
      const matched=required.length-missing.length;
      const score=matched/required.length*100+matched*4+used.size*.1+Number(norm(name).includes(type)||norm(name).includes(schema.label));
      guesses.push({type,map,missing,matched,score,uncertain,reasons});
    }
    const [best,next]=guesses.sort((a,b)=>b.score-a.score);
    if(forced||(!best.missing.length && best.score!==next?.score))return best;
    return {type:'generic',map:{},suggestion:best.matched>=2?best:null};
  }

  const moneyName=/amount|price|金额|价格|费用|成交额|销售额|交易额|退款额|广告花费|成本价|实付|单价|^(?:退款|收入|净收入|成本|货品成本|运费成本|商品成本|平台费|手续费|利润|贡献利润|运费)$|(?:^|[\s_-])(?:gmv|revenue|sales|refund|spend|profit|cost|fee|fees)$/i;
  const currencyColumn=h=>/^(?:currency|currencycode|ordercurrency|currencytype|币种|货币|交易币种|结算币种|订单币种|货币代码)$/.test(norm(h));
  const aliases={RM:'MYR',RP:'IDR',RMB:'CNY',人民币:'CNY',元:'CNY',马币:'MYR','US$':'USD','S$':'SGD','HK$':'HKD','₫':'VND','฿':'THB','₱':'PHP','€':'EUR','£':'GBP','₹':'INR'};
  function code(x){
    const unit=text(x).toUpperCase().replace(/^RP\.$/,'RP');
    return aliases[unit]||(/^(?:[A-Z]{3}|[$¥])$/.test(unit)?unit:'');
  }
  function inlineUnit(x){
    const s=text(x).replace(/^\(|\)$/g,'');
    if(!/\d/.test(s)||/^[+\d.,%-]+$/.test(s))return '';
    const prefix=code(s.match(/^[+-]?\s*([^\d.,+\s-]+\.?)/)?.[1]),suffix=code(s.match(/([^\d.,+\s-]+)$/)?.[1]);
    return prefix&&suffix&&prefix!==suffix?'conflict':prefix||suffix;
  }
  function numeric(x,currency='') {
    let s=text(x);
    if(!s)return null;
    const negative=/^\(.+\)$/.test(s);
    if(negative)s=s.slice(1,-1).trim();
    const unit=inlineUnit(s);
    if(unit){
      if(unit==='conflict'||currency&&unit!==currency)return null;
      currency=unit;
      s=s.replace(/^([+-]?)\s*[^\d.,+\s-]+\.?\s*/,'$1').replace(/\s*[^\d.,+\s-]+$/,'');
    }
    if(currency==='IDR'&&typeof x!=='number'){
      const local=s.match(/^([+-]?\d{1,3}(?:\.\d{3})+)(?:,(\d{1,6}))?$/);
      if(local){
        if(!local[2]&&s.indexOf('.')===s.lastIndexOf('.'))return null;
        s=local[1].replaceAll('.','')+(local[2]?'.'+local[2]:'');
      }else if(/^[+-]?\d+,\d{1,2}$/.test(s))s=s.replace(',','.');
    }
    if(!/^[+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?%?$/.test(s)||negative&&/^[+-]/.test(s))return null;
    const value=Number(s.replace(/[,%]/g,''))*(negative?-1:1)/(s.endsWith('%')?100:1);
    return Number.isFinite(value)&&Math.abs(value)<=Number.MAX_SAFE_INTEGER?value:null;
  }
  function metricReader(raw,j){
    const headers=raw.headers||[],ci=headers.findIndex(currencyColumn);
    const header=text(headers[j]),suffix=header.match(/[(【\[]\s*([^\s)】\]]+)\s*[)】\]]$/);
    const headerUnit=code(suffix?.[1]),money=moneyName.test(suffix?header.slice(0,suffix.index).trim():header);
    const useUnits=!!headerUnit||money&&ci>=0||raw.rows.some(r=>inlineUnit(r[j]));
    return {money,ci,read(row){
      const x=row[j];
      if(!useUnits||!text(x))return {value:numeric(x)};
      const cell=text(row[ci]),rowUnit=code(cell),inline=inlineUnit(x),unit=rowUnit||headerUnit||inline;
      if(!unit||cell&&!rowUnit||headerUnit&&unit!==headerUnit||inline==='conflict'||inline&&inline!==unit)
        return {value:null,issue:'币种缺失或冲突'};
      const value=numeric(x,unit);
      return {value,unit,issue:value==null&&unit==='IDR'?'印尼盾格式不明确，请核对千位与小数点':''};
    }};
  }
  function dateKey(x) {
    const m=text(x).match(/^(\d{4})[年/-](\d{1,2})[月/-](\d{1,2})日?(?:[ T]\d{1,2}:\d{2}(?::\d{2})?)?$/);
    if(!m)return '';
    const iso=m[1]+'-'+m[2].padStart(2,'0')+'-'+m[3].padStart(2,'0');
    return Number.isFinite(Date.parse(iso))&&new Date(iso).toISOString().slice(0,10)===iso?iso:'';
  }
  function profile(raw) {
    return raw.headers.map((name,j)=>{
      const reader=metricReader(raw,j);
      let count=0,dates=0,numbers=0,zeroPrefix=0;
      const values=new Set();
      for(const row of raw.rows){
        const val=text(row[j]);
        if(!val)continue;
        count++;values.add(val);
        if(dateKey(val))dates++;
        else if(reader.read(row).value!=null)numbers++;
        if(/^0\d+$/.test(val))zeroPrefix++;
      }
      const id=/编号|编码|单号|号码|条码|邮编|电话|手机号|身份证|流水号|(?:^|[_\s])id$|code$|sku|orderid|userid|phone/i.test(name)||zeroPrefix>0;
      const type=!count?'空列':id?'标识':dates/count>=.8?'日期':numbers/count>=.75||reader.money?'数值':'文本';
      return {name,type,missing:raw.rows.length-count,invalid:type==='数值'?count-numbers:type==='日期'?count-dates:0,distinct:values.size};
    });
  }
  const round=x=>Number(x.toFixed(8));
  function summarize(values){
    const nums=values.filter(Number.isFinite).sort((a,b)=>a-b), count=nums.length;
    if(!count)return {count:0,sum:null,mean:null,min:null,max:null,median:null};
    const sum=round(nums.reduce((a,b)=>a+b,0));
    return {count,sum,mean:round(sum/count),min:nums[0],max:nums.at(-1),median:round((nums[(count-1)>>1]+nums[count>>1])/2)};
  }
  function analyze(raw,opts){
    const {metric=-1,dim=-1,column=-1,op='contains',term='',bucket='',agg='sum',sort='desc',selected=null}=opts;
    const groups=new Map(), indices=[], values=[], q=text(term).toLowerCase(),filters=new Map();
    const reader=metric>=0?metricReader(raw,metric):null,currencies=new Set(),issues=new Set();
    const keyFor=row=>{
      if(dim<0)return '全部';
      const value=text(row[dim]);
      const date=bucket&&dateKey(value);
      return date?date.slice(0,bucket==='month'?7:10):value||null;
    };
    raw.rows.forEach((row,i)=>{
      const match=(x,j)=>{
        const s=text(x).toLowerCase();
        if(op==='blank')return !s;
        if(!q)return true;
        if(op==='eq')return s===q;
        if(op==='gt'||op==='lt'){
          if(!filters.has(j))filters.set(j,j===metric?reader:metricReader(raw,j));
          const {value,unit,issue}=filters.get(j).read(row),target=numeric(q,unit);
          if(issue)issues.add(issue);
          if(target==null&&unit==='IDR')issues.add('印尼盾筛选值格式不明确，请核对千位与小数点');
          return value!=null&&target!=null&&(op==='gt'?value>target:value<target);
        }
        return s.includes(q);
      };
      if(column<0?!row.some(match):!match(row[column],column))return;
      const {value,unit,issue}=reader?reader.read(row):{value:1};
      const key=dim>=0&&dim===reader?.ci&&unit?unit:keyFor(row);
      if(selected!==null&&JSON.stringify(key)!==selected)return;
      if(value!=null&&unit)currencies.add(unit);
      if(issue)issues.add(issue);
      if(!groups.has(key))groups.set(key,[]);
      groups.get(key).push(value);
      values.push(value);indices.push(i);
    });
    const mixed=currencies.size>1,blocked=mixed&&(dim<0||dim!==reader.ci);
    const noCompare=mixed&&!['count','rows'].includes(agg);
    if(mixed)issues.add('含不同币种，不能跨币种汇总或比较金额。请按币种分组或筛选单一币种');
    const counts=list=>({...summarize([]),count:list.filter(Number.isFinite).length});
    const ranked=Array.from(groups,([key,list])=>{
      const s=blocked?counts(list):summarize(list);
      return {key,label:key??'（空白）',rows:list.length,...s,value:agg==='rows'?list.length:s[agg]};
    });
    ranked.sort((a,b)=>noCompare||sort==='name'?a.label.localeCompare(b.label,'zh-CN',{numeric:true}):
      a.value==null?1:b.value==null?-1:(sort==='asc'?1:-1)*(a.value-b.value));
    return {indices,ranked,stats:mixed?counts(values):summarize(values),mixed,noCompare,
      warning:[...issues].map(x=>x+'。').join(''),currency:currencies.size===1?[...currencies][0]:''};
  }

  const cents=x=>Math.round(x*100);
  function reconcile(book) {
    const entries=book.orders.map(o=>{
      const completed=o.refunds.filter(r=>r.status==='completed').reduce((s,r)=>s+cents(r.amount),0);
      const gross=o.recognized?cents(o.amount):0;
      const net=gross-(o.recognized?completed:0);
      const costs=[o.item_cost,o.shipping_cost,o.fee];
      const profit=!o.recognized||costs.includes(null)||costs.includes(undefined)?null:net-costs.reduce((s,c)=>s+cents(c),0);
      const reason=o.recognized?'计入收入':({cancelled:'已取消',refused:'已拒收',pending:'待付款'}[o.status]||'货到付款待收款');
      const issues=[];
      if(completed>cents(o.amount)||(!o.recognized&&completed))issues.push('退款异常');
      if(o.recognized&&profit==null)issues.push('成本不全');
      if(net!==cents(o.net_revenue)||(profit==null?o.profit!=null:o.profit==null||profit!==cents(o.profit)))issues.push('金额差异');
      if(profit<0)issues.push('负贡献');
      return {id:o.order_id,date:o.ordered_at.slice(0,10),amount:o.amount,reason,recognized:o.recognized,gross:gross/100,refund:completed/100,net:net/100,profit:profit==null?null:profit/100,issues};
    });
    const sum=key=>entries.reduce((a,r)=>a+cents(r[key]),0);
    const net=sum('net'),costMissing=entries.some(r=>r.recognized&&r.profit==null);
    const spend=book.availability.ads?book.ads.reduce((a,r)=>a+cents(r.spend),0):null;
    const profit=costMissing||spend==null||!entries.some(r=>r.recognized)?null:sum('profit')-spend;
    const diff=(c,v)=>c==null||v==null?null:(c-cents(v))/100;
    return {entries,net:net/100,profit:profit==null?null:profit/100,netGap:diff(net,book.k.net_revenue),profitGap:diff(profit,book.k.profit)};
  }

  // Least squares describes the selected period, never a sales forecast.
  function trendModel(values){
    const n=values.length;
    if(n<7||values.some(v=>!Number.isFinite(v)))return null;
    const center=(n-1)/2,mean=values.reduce((a,b)=>a+b,0)/n;
    const slope=values.reduce((sum,v,i)=>sum+(i-center)*(v-mean),0)/(n*(n*n-1)/12);
    const residual=values.map((v,i)=>v-mean-slope*(i-center));
    const dev=Math.sqrt(residual.reduce((s,x)=>s+x*x,0)/n);
    return {slope:round(slope),outliers:residual.flatMap((x,i)=>Math.abs(x)>2*dev&&Math.abs(x)>1e-6?[i]:[])};
  }
  const api={suggest,units,numeric,profile,analyze,reconcile,trendModel,metricReader};
  if(typeof module!=='undefined')module.exports=api;
  else root.OpsAnalysis=api;
})(globalThis);
