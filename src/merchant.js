'use strict';
(()=>{
const {k,orders,ads,stock,trend}=/* INSERT_SNAPSHOT */ null;
// Browser-only spreadsheet reader. No network, HTML rendering, formula evaluation or external references.
(() => {
  'use strict';
  const MiB = 1024 * 1024;
  function check(ok, message = '工作簿内容不完整，请用 Excel 重新另存为 XLSX 或 CSV。') {
    if (!ok) throw new Error(message);
  }

  function tables() {
    let lines = 0, cells = 0, chars = 0;
    const sheets = [];
    function sheet(name) {
      const headers = [], rows = [], numbers = [];
      let record=0;
      return function add(values,number) {
        record++;
        if (!values.some(v => v.trim() !== '')) return;
        check(values.length <= 100, '每张表最多 100 列，请删除多余列再重试。');
        for (const v of values) {
          check(v.length <= 32767, '单个单元格内容太长，请缩短后重试。');
          chars += v.length;
        }
        check(chars <= 8 * MiB, '表格文字过多，请拆分后导入。');
        if (!headers.length) {
          const seen = new Set();
          values.forEach((v, index) => {
            const label = v.trim();
            check(label, '第 ' + (index + 1) + ' 列缺少表头，请填写列名。');
            const key = label.normalize('NFKC').toLowerCase();
            check(!seen.has(key), '第 ' + (index + 1) + ' 列表头重复，请改成不同的列名。');
            seen.add(key);
            headers.push(label);
          });
          sheets.push({name, headers, rows, numbers});
          return;
        }
        check(values.length <= headers.length, '存在没有对应表头的数据列，请核对表头与分隔符。');
        check(++lines <= 20000, '单次最多读取 20,000 行数据，请按日期拆分后导入。');
        cells += headers.length;
        check(cells <= 500000, '单次最多读取 50 万个单元格，请先拆分表格。');
        while (values.length < headers.length) values.push('');
        numbers.push(Number.isSafeInteger(number)&&number>0?number:record);
        rows.push(values);
      };
    }
    function result() {
      check(lines > 0, '没有可导入的数据，请在表头下方填写至少一行。');
      return sheets.filter(s => s.rows.length);
    }
    return {sheet, result};
  }

  function decode(bytes, xml = false) {
    const utf16 = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' :
      bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : '';
    const charsets = utf16 ? [utf16] : xml ? ['utf-8'] : ['utf-8', 'gb18030'];
    for (const charset of charsets) {
      try { return new TextDecoder(charset, {fatal:true}).decode(bytes); }
      catch { /* try the next supported encoding */ }
    }
    throw new Error(xml ? '无法读取工作簿文字，请另存为标准 XLSX。' : '无法识别文件编码，请另存为 UTF-8 CSV。');
  }

  function delimited(bytes, tsv, add) {
    let text = decode(bytes);
    check(!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(text), '文件含有二进制内容，请另存为 CSV、TSV 或 XLSX。');
    const directive = /^sep=([,;\t])(?:\r\n?|\n)/i.exec(text);
    if (directive) text = text.slice(directive[0].length);
    const counts = new Map([[',',0],['\t',0],[';',0]]);
    let quoted = false, content = false;
    for (const ch of text) {
      if (ch === '"') quoted = !quoted;
      if (quoted) continue;
      if (ch === '\n' || ch === '\r') {
        if (content) break;
        continue;
      }
      if (ch.trim()) content = true;
      if (counts.has(ch)) counts.set(ch, counts.get(ch)+1);
    }
    const sep = directive ? directive[1] : tsv ? '\t' : [...counts].sort((a,b) => b[1]-a[1])[0][0];
    let row = [], value = '', closed = false;
    quoted = false;
    for (let i = 0; i <= text.length; i++) {
      const ch = text[i];
      if (quoted) {
        check(ch !== undefined, '有未闭合的双引号，请核对文件。');
        if (ch !== '"') value += ch;
        else if (text[i+1] === '"') { value += '"'; i++; }
        else { quoted = false; closed = true; }
      } else if (ch === sep || ch === '\r' || ch === '\n' || ch === undefined) {
        check(row.length < 100, '每张表最多 100 列，请删除多余列再重试。');
        row.push(value);
        value = ''; closed = false;
        if (ch !== sep) {
          add(row);
          row = [];
          if (ch === '\r' && text[i+1] === '\n') i++;
        }
      } else if (closed) {
        check(ch === ' ' || ch === '\t', '双引号后有多余文字，请核对文件。');
      } else if (ch === '"' && value === '') quoted = true;
      else value += ch;
      check(value.length <= 32767, '单个单元格内容太长，请缩短后重试。');
    }
  }

  // Read local OOXML parts from the ZIP directory, enforcing both claimed and actual lengths.
  const crcTable = Uint32Array.from({length:256}, (_, n) => {
    for (let j = 0; j < 8; j++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
    return n;
  });
  function zip(bytes) {
    const parts = new Map();
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const u16 = p => view.getUint16(p, true), u32 = p => view.getUint32(p, true);
    let end = bytes.length - 22;
    const min = Math.max(0, end - 65535);
    while (end >= min && (u32(end) !== 0x06054b50 || end + 22 + u16(end+20) !== bytes.length)) end--;
    check(end >= min, '文件不是有效的 XLSX 工作簿，请确认未加密且格式正确。');
    const count = u16(end+10);
    let at = u32(end+16), total = 0;
    check(!u32(end+4) && count === u16(end+8) && at + u32(end+12) === end);
    check(count <= 500, '工作簿附加内容过多，请将数据表另存为新文件。');
    const directory = at;
    for (let i = 0; i < count; i++) {
      check(at+46 <= end && u32(at) === 0x02014b50);
      const method = u16(at+10), crc = u32(at+16), length = u32(at+20), size = u32(at+24);
      const pathLen = u16(at+28), local = u32(at+42);
      const name = decode(bytes.subarray(at+46, at+46+pathLen), true);
      check(!parts.has(name) && !/^(?:\/|[a-z]:)|(?:^|\/)\.\.(?:\/|$)|[\\\x00]/i.test(name));
      check(!/vbaProject\.bin$|^(?:xl|word)\/(?:activeX|embeddings|externalLinks|macrosheets)\//i.test(name),
        '请移除宏、嵌入对象或外部工作簿引用，或将数据另存为 CSV。');
      check(!(u16(at+8)&1) && (method === 0 || method === 8), '请使用未加密的普通 XLSX 工作簿。');
      check(local+30 <= directory && u32(local) === 0x04034b50 && u16(local+8) === method && !(u16(local+6)&1));
      const start = local + 30 + u16(local+26) + u16(local+28);
      check(start + length <= directory);
      check(decode(bytes.subarray(local+30, local+30+u16(local+26)), true) === name);
      total += size;
      check(total <= 32*MiB, '工作簿解压后超过 32 MB，请拆分或转为 CSV。');
      parts.set(name, {method, crc, length, size, start});
      at += 46 + pathLen + u16(at+30) + u16(at+32);
    }
    check(at === end);
    const read = new Set();
    async function xml(name) {
      check(parts.has(name) && !read.has(name));
      read.add(name);
      const {method,crc,length,size,start} = parts.get(name);
      let data = bytes.subarray(start, start+length);
      if (method === 8) {
        check(typeof DecompressionStream === 'function', '当前浏览器无法解压 XLSX，请使用新版浏览器或导入 CSV。');
        const output = new Uint8Array(size);
        const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        let pos = 0;
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) break;
          if (pos + chunk.value.length > size) {
            await reader.cancel();
            throw new Error('工作簿压缩数据异常。');
          }
          output.set(chunk.value,pos);
          pos += chunk.value.length;
        }
        check(pos === size);
        data = output;
      }
      check(data.length === size);
      let checksum = 0xffffffff;
      for (const octet of data) checksum = crcTable[(checksum ^ octet) & 255] ^ (checksum >>> 8);
      check(((checksum ^ 0xffffffff) >>> 0) === crc);
      const raw = decode(data, true);
      check(!/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(raw));
      const doc = new DOMParser().parseFromString(raw, 'application/xml');
      check(!doc.getElementsByTagNameNS('*','parsererror').length);
      return doc.documentElement;
    }
    return {xml,has:name => parts.has(name), names:() => parts.keys()};
  }

  const nodes = (el, tag) => el.getElementsByTagNameNS('*', tag);
  const list = (el, tag) => Array.from(nodes(el,tag));
  const attr = (el, key) => el.getAttribute(key) || '';
  function stringCell(el) {
    return list(el, 't').filter(t => t.parentElement.localName !== 'rPh').map(t => t.textContent).join('');
  }

  async function dateFormats(book) {
    if (!book.has('xl/styles.xml')) return [];
    const styles = await book.xml('xl/styles.xml');
    const records = nodes(styles, 'cellXfs')[0];
    if (!records) return [];
    const codes = new Map(list(styles,'numFmt').map(fmt => [Number(attr(fmt,'numFmtId')),attr(fmt,'formatCode')]));
    return list(records, 'xf').map(xf => {
      const id = Number(attr(xf,'numFmtId'));
      if (codes.has(id)) {
        const code = codes.get(id).replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g,'').toLowerCase();
        if (/[yd]/.test(code)) return 'date';
        if (/[hs]/.test(code)) return 'time';
        if (/m/.test(code)) return 'date';
      }
      if ((id >= 18 && id <= 21) || (id >= 45 && id <= 47)) return 'time';
      if ((id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return 'date';
      return '';
    });
  }
  function excelDate(raw, format, use1904) {
    const num = Number(raw);
    check(Number.isFinite(num) && num >= 0 && num < 2958466, '存在超出范围的 Excel 日期，请先修正。');
    const day = Math.floor(num);
    check(use1904 || day !== 60, '工作簿含有不存在的 1900 年 2 月 29 日，请修正。');
    // Excel's 1900 calendar includes a fictitious leap day. Never shift a store-local date by timezone.
    const origin = use1904 ? Date.UTC(1904,0,1) : Date.UTC(1899,11,day < 60 ? 31 : 30);
    const iso = new Date(origin+Math.round(num*86400000)).toISOString();
    const time = iso.slice(11,19);
    return format === 'time' ? time : iso.slice(0,10) + (time === '00:00:00' ? '' : ' '+time);
  }

  async function excel(bytes, out) {
    const book = zip(bytes);
    const meta = await book.xml('xl/workbook.xml');
    const prop = nodes(meta,'workbookPr')[0];
    const use1904 = !!prop && /^(true|1)$/i.test(attr(prop,'date1904'));
    const rels = await book.xml('xl/_rels/workbook.xml.rels');
    const paths = new Map();
    for (const rel of list(rels,'Relationship')) {
      check(attr(rel,'TargetMode').toLowerCase() !== 'external', '请移除工作簿的外部数据引用。');
      if (!attr(rel,'Type').endsWith('/worksheet')) continue;
      const target = attr(rel,'Target');
      const path = target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//,'');
      check(/^xl\/worksheets\/[^/\\]+\.xml$/.test(path));
      paths.set(attr(rel,'Id'),path);
    }
    const sheets = list(meta,'sheet');
    check(sheets.length <= 30, '工作簿最多 30 张表，请拆分后再导入。');
    const shared = book.has('xl/sharedStrings.xml') ? list(await book.xml('xl/sharedStrings.xml'),'si').map(stringCell) : [];
    const types = await dateFormats(book);
    let count = 0;
    for (const sheet of sheets) {
      if (['hidden','veryHidden'].includes(attr(sheet,'state'))) continue;
      const id = Array.from(sheet.attributes).find(a => a.localName === 'id');
      if (!id || !paths.has(id.value)) continue;
      const body = await book.xml(paths.get(id.value));
      const data = nodes(body,'sheetData')[0];
      if (!data) continue;
      check(!nodes(data,'f').length, '工作表含有公式，请先复制并选择「粘贴为值」，再导入。');
      const add = out.sheet(attr(sheet,'name') || '工作表');
      for (const row of data.children) {
        if (row.localName !== 'row') continue;
        let next = 0;
        const values = [];
        for (const cell of row.children) {
          if (cell.localName !== 'c') continue;
          const ref = attr(cell,'r');
          if (ref) {
            const letters = /^([A-Z]{1,3})[1-9]\d*$/.exec(ref);
            check(letters);
            const col = [...letters[1]].reduce((n,c) => n*26+c.charCodeAt(0)-64,0)-1;
            check(col >= next, '单元格坐标重复或顺序异常，请重新保存工作簿。');
            next = col;
          }
          const pos = next++;
          const type = attr(cell,'t');
          let text = type === 'inlineStr' ? stringCell(cell) : nodes(cell,'v')[0]?.textContent || '';
          if (!text) continue;
          check(pos < 100, '每张表最多 100 列，请删除多余列再重试。');
          check(++count <= 503000, '工作表过大，请先拆分。');
          if (type === 's') {
            check(/^\d+$/.test(text) && Number(text) < shared.length);
            text = shared[Number(text)];
          } else if (type === 'e') throw new Error('工作表存在错误值，请先修正后再导入。');
          else if (type === 'b') text = text === '1' ? 'TRUE' : 'FALSE';
          else if (type === 'n' || type === '') {
            const format = types[Number(attr(cell,'s'))];
            if (format) text = excelDate(text,format,use1904);
            else if (/^-?\d+\.\d{10,}$/.test(text)) {
              // Excel writers can represent a decimal cent value with a trailing binary ulp.
              const num=Number(text),near=Number(num.toFixed(2));
              if (Number.isFinite(num) && Math.abs(num-near)<=Math.min(1e-8,Math.abs(num)*Number.EPSILON*2)) text=String(near);
            }
          }
          while (values.length < pos) values.push('');
          values.push(text);
        }
        add(values,Number(attr(row,'r')));
      }
    }
  }

  async function read(file, allowed) {
    check(file && typeof file.arrayBuffer === 'function', '请选择本机文件。');
    check(allowed.test(file.name), '暂不支持此格式，请先另存为支持的文件类型。');
    check(file.size > 0 && file.size <= 5 * MiB, '文件不能为空，且不能超过 5 MB。');
    return new Uint8Array(await file.arrayBuffer());
  }

  window.readOpsFile = async file => {
    const bytes = await read(file, /\.(xlsx|csv|tsv)$/i);
    const out = tables();
    try {
      if (/\.xlsx$/i.test(file.name)) await excel(bytes, out);
      else delimited(bytes, /\.tsv$/i.test(file.name), out.sheet(file.name.replace(/\.[^.]+$/, '')));
      return out.result();
    } catch (err) {
      if (/[\u4e00-\u9fff]/.test(err.message)) throw err;
      throw new Error('表格无法读取，请使用新版浏览器或另存为 UTF-8 CSV 后重试。');
    }
  };

  window.readOpsDocx = async file => {
    const bytes = await read(file,/\.docx$/i);
    try {
      const book = zip(bytes);
      for (const part of book.names()) {
        if (!part.endsWith('.rels')) continue;
        const rels = await book.xml(part);
        for (const rel of list(rels,'Relationship')) {
          check(attr(rel,'TargetMode').toLowerCase() !== 'external' && !/^(?:[a-z][a-z0-9.+-]*:|[/\\]{2})/i.test(attr(rel,'Target')),
            '文档含有外部引用，请先移除外链或另存为纯文本。');
        }
      }
      const documentPart = await book.xml('word/document.xml');
      const body = nodes(documentPart,'body')[0];
      check(body, '无法找到 Word 正文，请另存为标准 DOCX。');
      for (const tag of ['altChunk','fldSimple','fldChar','instrText','object','control']) {
        check(!nodes(body,tag).length, '文档含有域或嵌入对象，请先转为纯文本再导入。');
      }
      const paragraphs = [];
      let length = 0;
      for (const p of list(body,'p')) {
        const pieces = [];
        for (const node of nodes(p, '*')) {
          if (node.namespaceURI !== p.namespaceURI) continue;
          if (node.localName === 't') pieces.push(node.textContent);
          else if (node.localName === 'tab') pieces.push('\t');
          else if (node.localName === 'br' || node.localName === 'cr') pieces.push('\n');
        }
        const line = pieces.join('').trim();
        if (!line) continue;
        length += line.length + (paragraphs.length ? 1 : 0);
        check(length <= 1000000, '文档正文超过 100 万字，请拆分后再导入。');
        paragraphs.push(line);
      }
      check(paragraphs.length, '没有找到可读取的正文，图片或扫描件请先识别为文字。');
      return paragraphs.join('\n');
    } catch (err) {
      if (/[\u4e00-\u9fff]/.test(err.message)) throw err;
      throw new Error('文档无法读取，请另存为标准 DOCX 或纯文本。');
    }
  };
})();

// Read-only browser ledger. Business fields match the Python importer.
// Keep monetary arithmetic in integer hundredths until presentation.
(() => {
  'use strict';
  const labels = {
    "order_id": "订单号",
    "status": "状态",
    "ordered_at": "下单时间",
    "amount": "金额",
    "currency": "币种",
    "ship_by": "发货截止时间",
    "packed_at": "打包时间",
    "shipped_at": "发货时间",
    "expected_at": "预计送达时间",
    "delivered_at": "签收时间",
    "shipping_cost": "运费成本",
    "fee": "平台费用",
    "payment_method": "支付方式",
    "warehouse": "仓库",
    "line_id": "明细编号",
    "sku": "SKU",
    "qty": "数量",
    "unit_cost": "单位成本",
    "product": "商品名称",
    "package_id": "包裹号",
    "carrier": "承运商",
    "tracking_no": "运单号",
    "refund_id": "退款单号",
    "kind": "售后类型",
    "reason": "退款原因",
    "on_hand": "现有库存",
    "in_transit": "在途库存",
    "lead_days": "补货周期天数",
    "safety": "安全库存",
    "date": "日期",
    "campaign_id": "广告计划ID",
    "spend": "广告花费",
    "impressions": "曝光量",
    "clicks": "点击量",
    "conversions": "转化量",
    "revenue": "归因收入",
    "review_id": "评价编号",
    "rating": "评分",
    "text": "评价内容",
    "updated_at": "更新时间",
    "item_cost": "整单商品成本",
    "refund_amount": "已完成退款金额"
  };
  const aliases = {
    "order_id": "订单编号|订单ID|主订单编号|主订单号|平台订单号|订单号码|order no|order number|order sn|订单编码|单号|交易单号|交易号|订单标识|ID Pesanan|Nomor Pesanan|Mã đơn hàng|Order Code",
    "ordered_at": "订单创建时间|订单提交时间|订单生成时间|创建时间|购买时间|下单日期|order date|order time|created at|created time|order creation date|order purchase timestamp|日期|order datetime|date|creation date|waktu pesanan dibuat|tanggal pesanan|waktu pembuatan pesanan",
    "currency": "货币|交易币种|货币代码|结算币种|订单币种|currency code|order currency|currency type|currency symbol|mata uang",
    "updated_at": "最后更新时间|最后修改时间|修改时间|数据更新时间|订单更新时间|update time|updated time|last updated|last updated at|modified at",
    "ship_by": "最晚发货时间|承诺发货时间|应发货时间|发货期限|发货时限|ship by date|ship deadline|shipping deadline",
    "packed_at": "打包完成时间|配货时间|装箱时间|packed time|pack time",
    "shipped_at": "实际发货时间|出库时间|寄出时间|揽收时间|shipped time|ship time|ship date|shipping time",
    "expected_at": "预计到达时间|预计签收时间|预计送达日期|承诺送达时间|estimated delivery date|expected delivery|eta|order estimated delivery date",
    "delivered_at": "送达时间|妥投时间|实际送达时间|订单签收时间|delivery time|delivered time|delivery date|order delivered customer date",
    "shipping_cost": "物流成本|物流费|快递费|运费|freight cost|shipping fee|freight|运费支出|Seller shipping fee|shipping fee paid by seller",
    "fee": "平台佣金|平台费|手续费|佣金|服务费|平台服务费|platform fee|commission|fees|platform commission|transaction fee",
    "payment_method": "付款方式|支付类型|支付渠道|payment type|payment mode|pay method|payment methods|metode pembayaran",
    "warehouse": "发货仓库|仓库名称|发货仓|warehouse name|warehouse id",
    "line_id": "子订单编号|子订单号|明细ID|订单明细ID|订单行号|行号|商品行ID|order item id|line item id|order line id|line no|sub order id",
    "sku": "商家编码|商家SKU|商家SKU编码|SKU编码|SKU编号|SKU ID|商品编码|货号|规格编码|seller sku|merchant sku|product sku|seller sku id|SKU reference no.|SKU Induk|Nomor Referensi SKU",
    "qty": "购买数量|下单数量|件数|商品数量|购买件数|销售数量|quantity|units|quantity ordered|jumlah|Qty ordered",
    "unit_cost": "成本单价|单件成本|成本价|采购单价|采购价|单位成本价|cost price|cost per unit|unit purchase price",
    "product": "商品|商品名|商品标题|产品名称|品名|product name|product title|item name|title|nama produk|product title",
    "package_id": "包裹编号|包裹ID|快递包裹号|package no|package number|parcel id|shipment id",
    "carrier": "物流公司|快递公司|物流商|物流服务商|物流公司名称|shipping provider|logistics company|carrier name",
    "tracking_no": "物流单号|快递单号|物流编号|快递单编号|tracking number|tracking id|waybill no",
    "refund_id": "退款编号|退款单编号|退款ID|售后单号|售后编号|退货单号|refund no|refund number|return id|after sale id",
    "kind": "退款类型|退货类型|申请类型|类型|type|refund type|after sale type|return type",
    "reason": "退货原因|售后原因|申请原因|原因|refund reason|return reason",
    "on_hand": "库存|库存量|可用库存|当前库存|在库数量|实际库存|库存数量|stock|stock qty|inventory|available stock|quantity on hand|stok",
    "in_transit": "在途|在途数量|采购在途|在途量|incoming|incoming qty|in transit qty",
    "lead_days": "补货天数|补货周期|采购周期|采购周期天数|补货周期(天)|交货天数|lead time|lead time days",
    "safety": "安全库存量|安全库存数量|安全库存数|safety stock|safety qty",
    "date": "统计日期|报表日期|投放日期|广告日期|day|report date|stat date|time",
    "campaign_id": "广告ID|广告组ID|广告计划编号|计划ID|推广计划ID|广告活动ID|计划编号|campaign|ad id|plan id",
    "spend": "广告费|广告支出|广告消耗|消耗|花费|总花费|投放金额|ad spend|cost|spending|amount spent",
    "impressions": "展示量|展示次数|曝光|曝光次数|展现量|impression|views",
    "clicks": "点击次数|点击数|点击|click",
    "conversions": "转化数|转化次数|成交订单数|订单数|conversion|purchases|orders",
    "revenue": "归因销售额|广告收入|成交金额|归因成交金额|广告成交金额|转化金额|attributed revenue|attributed sales|conversion value|sales|gross revenue",
    "review_id": "评价ID|评价单号|评论ID|评论编号|评价号|review no|comment id",
    "rating": "星级|评价星级|评价分数|评价评分|分数|review score|score|stars|star rating",
    "text": "评论内容|评价|评论|买家评价|评价正文|review|review text|review comment message|comment|content|review content",
    "item_cost": "订单商品成本|商品总成本|订单货品成本|货品成本|商品成本|成本合计|total item cost|total cost of goods|cost of goods sold|cogs|total goods cost",
    "refund_amount": "退款金额|已退金额|累计退款金额|完成退款金额|退款合计|completed refund|refunded amount|order refund amount"
  };
  const specific = {
    "orders": {
      "status": "订单状态|交易状态|order status|order state|status pesanan",
      "amount": "订单实付金额|实付金额|买家实付|买家实付金额|订单实付|实际支付金额|实付款|实付|支付金额|付款金额|订单金额|订单总金额|订单总额|paid amount|amount paid|order amount|order total|total amount|total paid|total payment|order paid amount|total pembayaran|total pesanan"
    },
    "refunds": {
      "status": "退款状态|售后状态|退货状态|refund status|return status|after sale status",
      "amount": "退款金额|实际退款金额|退款总额|售后金额|refund amount|refunded amount|refund total"
    },
    "packages": {
      "status": "包裹状态|物流状态|发货状态|package status|shipment status|shipping status|logistics status"
    }
  };
  const orderStates = {
    "pending": "待付款|待支付|未付款|未支付|等待买家付款|unpaid|pending payment|awaiting payment|belum bayar",
    "paid": "已支付|待发货|备货中|待打包|已付款|买家已付款|awaiting shipment|to ship|ready to ship|processing|unshipped|to pack|to be shipped|perlu dikirim|siap dikirim",
    "packed": "已打包|已包装|待揽收|等待揽收|awaiting collection|awaiting pickup|ready for pickup|to handover|to be collected|to pick up",
    "shipped": "已发货|已揽收|运输中|配送中|派送中|待收货|在途|已出库|in transit|out for delivery|dispatched|shipping|in delivery|dikirim",
    "delivered": "已送达|已签收|签收|已妥投|已完成|交易成功|已收货|完成|completed|received|signed|selesai|terkirim",
    "cancelled": "已取消|取消|已关闭|交易关闭|订单取消|canceled|closed|dibatalkan",
    "refused": "拒收|已拒收|买家拒收|拒签|rejected|delivery refused"
  };
  const refundStates = {
    "pending": "待处理|申请中|已申请|退款中|处理中|待审核|待退款|退货中|审核中|processing|requested|in progress",
    "completed": "已完成|已退款|退款成功|退款完成|已退货退款|成功|refunded|success|succeeded|complete",
    "rejected": "已拒绝|拒绝|已驳回|已取消|已关闭|退款关闭|退款失败|商家拒绝|denied|declined|cancelled|canceled|closed"
  };
  const paymentTypes = {
    "cod": "货到付款|货到付|到付|cash on delivery|COD (Cash on Delivery)|bayar di tempat",
    "online": "在线支付|线上支付|在线付款|预付|支付宝|微信支付|银行卡|prepaid|card|credit card|debit card|paypal"
  };
  const refundTypes = {
    "refund": "退款|仅退款|只退款|refund only",
    "return": "退货|退货退款|退货并退款|return and refund|return refund"
  };
  const moneyUnits = {
    "人民币": "CNY",
    "RMB": "CNY",
    "元": "CNY",
    "美元": "USD",
    "美金": "USD",
    "欧元": "EUR",
    "日元": "JPY",
    "英镑": "GBP",
    "港币": "HKD",
    "€": "EUR",
    "£": "GBP",
    "₹": "INR",
    "₩": "KRW",
    "R$": "BRL",
    "US$": "USD",
    "RM": "MYR",
    "马币": "MYR",
    "RP": "IDR",
    "฿": "THB",
    "₱": "PHP",
    "₫": "VND",
    "HK$": "HKD",
    "S$": "SGD",
    "NT$": "TWD",
    "A$": "AUD",
    "C$": "CAD"
  };
  const shapes = {
    orders: ['订单', 'order_id', 'order_id status ordered_at amount', 'currency ship_by packed_at shipped_at expected_at delivered_at shipping_cost fee payment_method warehouse sku product qty unit_cost item_cost refund_amount updated_at'],
    items: ['商品明细', 'order_id line_id', 'order_id sku qty', 'line_id unit_cost product currency updated_at'],
    packages: ['物流包裹', 'package_id order_id', 'order_id package_id status', 'shipped_at delivered_at ship_by expected_at packed_at carrier tracking_no updated_at'],
    refunds: ['退款退货', 'refund_id', 'refund_id order_id amount status', 'kind sku reason currency updated_at'],
    stock: ['库存', 'sku', 'sku on_hand', 'in_transit lead_days safety unit_cost product currency updated_at'],
    ads: ['广告', 'date campaign_id', 'date campaign_id spend impressions clicks conversions revenue', 'currency updated_at'],
    reviews: ['评价', 'review_id order_id', 'review_id order_id rating', 'text sku updated_at'],
  };

  const norm = word => String(word || '').normalize('NFKC').toLowerCase().replace(/[\s_\-./()]+/g, '');
  const members = line => line.split(' ').filter(Boolean);
  const schemas = Object.fromEntries(Object.entries(shapes).map(([type, [label, pk, required, optional]]) => {
    const fields = members(required+' '+optional).map(key => {
      const extra = specific[type]?.[key]?.split('|') || [];
      return {
        key, label: extra[0] || labels[key], required: members(required).includes(key),
        aliases: [...new Set([key, labels[key], ...extra, ...(aliases[key] || '').split('|').filter(Boolean)])]
      };
    });
    return [type, {label, fields, keys: members(pk)}];
  }));
  function guess(headers, sheetName='', forcedType='') {
    const lookup = new Map();
    headers.forEach((v,i)=>{
      const key=norm(v);
      lookup.set(key,lookup.has(key) ? -1 : i);
    });
    const candidates=[];
    for (const [type,{label,fields}] of Object.entries(schemas)) {
      if (forcedType && forcedType !== type) continue;
      const map={},used=new Set();
      let required=0, matched=0;
      for (const field of fields) {
        if (field.required) required++;
        for (const raw of field.aliases) {
          const i=lookup.get(norm(raw));
          if (i!=null && i>=0 && !used.has(i)) {
            map[field.key]=i;
            used.add(i);
            if (field.required) matched++;
            break;
          }
        }
      }
      // Required columns matter more than optional overlaps. The sheet name only breaks ties.
      if (!forcedType && (!matched || matched<2 && matched<required)) continue;
      const name=norm(sheetName);
      const score=matched/required*100+matched*4+Math.min(used.size,12)*0.1+
        Number(name.includes(type)||name.includes(label));
      candidates.push({type,map,score});
    }
    const [first,second]=candidates.sort((a,b)=>b.score-a.score);
    return first && first.score!==second?.score ? {type:first.type,map:first.map} : {type:'',map:{}};
  }

  const DAY=86400000;
  const moneyFields=new Set(members('amount fee shipping_cost item_cost unit_cost refund_amount spend revenue'));
  const integers=new Set(members('qty on_hand in_transit lead_days safety impressions clicks conversions rating'));
  const indexEnum = obj => new Map(Object.entries(obj).flatMap(([k,v])=>[k,...v.split('|')].map(label=>[norm(label),k])));
  const enums = {status:indexEnum(orderStates), refundStatus:indexEnum(refundStates),
                 payment_method:indexEnum(paymentTypes),kind:indexEnum(refundTypes)};
  const fail = message => {throw new Error(message)};
  const clean = v => String(v??'').trim();
  const pad = n => String(n).padStart(2,'0');
  function dateStamp(str) {
    const match=str.normalize('NFKC').replace(/[年/月]/g,'-').replace('日','').match(
      /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d\d)(?::(\d\d)(?:\.\d{1,6})?)?(Z|[+-]\d\d:?\d\d)?)?$/
    );
    if (!match) fail('请用 YYYY-MM-DD，可带时分秒');
    const [,year,m,d,hr='00',mm='00',ss='00',zone='']=match;
    const date=year+'-'+pad(m)+'-'+pad(d), time=pad(hr)+':'+mm+':'+ss;
    if (+year<1900 || +year>2199 || +hr>23 || +mm>59 || +ss>59 ||
      new Date(Date.UTC(+year,+m-1,+d)).toISOString().slice(0,10)!==date ||
      !Number.isFinite(Date.parse(date+'T'+time+(zone||'Z')))) fail('日期或时间无效');
    return {local:date+' '+time, instant:Date.parse(date+'T'+time+(zone||'Z'))};
  }
  function currencyCode(raw,expected){
    const normalized=raw.normalize('NFKC').toUpperCase();
    if (normalized==='¥' && ['CNY','JPY'].includes(expected)) return expected;
    if (normalized==='$' && ['USD','CAD','SGD','HKD','TWD','AUD','NZD','MXN'].includes(expected)) return expected;
    const code=moneyUnits[normalized]||normalized;
    if (code!==expected) fail('币种与 '+expected+' 不一致，请分开导入');
    return expected;
  }
  function cents(raw, currency){
    let text=raw.normalize('NFKC').trim();
    const suffix=text.match(/^([^\d.,+\-]+)?([\d,.]+)([^\d.,+\-]+)?$/);
    if (!suffix) fail('应为非负金额，例 1234.50');
    if (suffix[1]) currencyCode(suffix[1].trim(),currency);
    if (suffix[3]) currencyCode(suffix[3].trim(),currency);
    text=suffix[2];
    if (/^\d{1,3}(,\d{3})+(\.\d{1,2})?$/.test(text)) text=text.replace(/,/g,'');
    if (!/^\d{1,13}(\.\d{1,2}0*)?$/.test(text)) fail('请使用小数点，最多两位小数，整数最多 13 位');
    const [whole,decimals='']=text.split('.');
    return +whole*100+Number((decimals+'00').slice(0,2));
  }
  const safeNumber=n=>Number.isSafeInteger(n) ? n : fail('金额或数量过大，请缩小报表范围');
  const fromCents=n=>n==null ? null : safeNumber(n)/100;
  const ratio=(a,b)=>a==null || !b ? null : Number((a/b).toFixed(6));
  function parseValue(type,key,text,currency){
    if (text.length>8192 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u200b\u202a-\u202e\u2066-\u2069\ufeff]/.test(text))
      fail('内容过长或含不可见字符');
    if (key==='currency') return currencyCode(text,currency);
    if (moneyFields.has(key)) return cents(text,currency);
    if (integers.has(key)) {
      if (!/^\d{1,10}(?:\.0+)?$/.test(text) || +text>2147483647) fail('请输入非负整数');
      if (key==='qty' && +text<1) fail('数量必须大于 0');
      if (key==='rating' && (+text<1 || +text>5)) fail('请填 1 到 5 的整数');
      return +text;
    }
    if (key==='date' || key==='ship_by' || key.endsWith('_at')) {
      const ts=dateStamp(text);
      return key==='date' ? ts.local.slice(0,10) : ts.local;
    }
    const choices=enums[type==='refunds' && key==='status' ? 'refundStatus' : key];
    if (choices) {
      const value=choices.get(norm(text));
      if (!value) fail('无法识别，可用 '+[...new Set(choices.values())].join('、'));
      return value;
    }
    if ((key.endsWith('_id') || key==='sku' || key==='tracking_no') &&
        (text.length>128 || /[\r\n\t]/.test(text) || /^\d+(?:\.\d+)?e[+-]?\d+$/i.test(text)))
      fail('编号无效，请使用原始文本编号');
    return text;
  }

  function validateRows(type, rawRows, currency, ctx) {
    const {keys, fields}=schemas[type], buckets=new Map();
    const audit=ctx.audit[type]=[];
    rawRows.forEach((raw,i)=>{
      const row=Number.isSafeInteger(raw._row) && raw._row>=2 ? raw._row : i+2;
      let label='',obj={};
      try {
        for (const f of fields) {
          label=f.label;
          const text=clean(raw[f.key]);
          if (!text) {
            if (f.required) fail('必填');
            continue;
          }
          obj[f.key]=parseValue(type,f.key,text,currency);
        }
        label='';
        if (type==='orders' && obj.refund_amount>obj.amount) fail('已完成退款大于订单实付金额');
        if (type==='items') obj.line_id??=obj.sku;
        if (type==='ads' && obj.clicks>obj.impressions) fail('点击量不能超过曝光量');
        const key=JSON.stringify(keys.map(k=>obj[k]));
        if (!buckets.has(key)) buckets.set(key,[]);
        buckets.get(key).push({row,obj,stamp:obj.updated_at ? dateStamp(clean(raw.updated_at)).instant : null});
      } catch(e) {
        ctx.errors.push({type,row,reason:(label?label+' · ':'')+e.message});
      }
    });
    const result=[];
    for (const batch of buckets.values()) {
      const latest=batch.reduce((t,r)=>r.stamp!=null && (t==null || r.stamp>t) ? r.stamp : t,null);
      const candidates=batch.filter(r=>r.stamp===latest);
      const signature=entry=>JSON.stringify({...entry.obj,updated_at:undefined});
      const base=signature(candidates[0]);
      const collision=candidates.some(r=>signature(r)!==base);
      const conflict=(entry)=>ctx.errors.push({type,row:entry.row,reason:'同一编号有不同记录，请补齐更新时间或拆分明细'});
      for (const entry of batch) {
        if (entry.stamp!==latest && entry.stamp!=null) {
          ctx.stale++;
          audit[entry.row-2]={state:'stale',reason:'同一编号已有更新的记录'};
        }
        else if (collision || signature(entry)!==base) conflict(entry);
        else if (entry!==candidates[0]) {
          ctx.duplicates++;
          audit[entry.row-2]={state:'duplicate',reason:'同一编号的相同记录只采用一次'};
        }
      }
      if (!collision) {
        const winner=candidates[0];
        audit[winner.row-2]={state:'ok',clean:amounts(winner.obj)};
        result.push({...winner.obj,_row:winner.row});
      }
    }
    return result;
  }

  // Keep all joins one-to-many under an order before any sums.
  function attachChildren(data,ctx){
    const byId=new Map(data.orders.map(o=>[o.order_id,o]));
    for (const type of ['items','packages','refunds','reviews']) {
      data.orders.forEach(order=>{order[type]=[]});
      data[type]=data[type].filter(row=>{
        const order=byId.get(row.order_id);
        if (!order) {
          ctx.errors.push({type,row:row._row,reason:'未找到匹配的有效订单'});
          return false;
        }
        order[type].push(row);
        return true;
      });
    }
  }
  function amounts(row){
    const copy={...row};
    for (const key of Object.keys(copy)) {
      if (moneyFields.has(key)) copy[key]=fromCents(copy[key]);
      if ((key.endsWith('_at') || key==='ship_by') && typeof copy[key]==='string' && copy[key].length===19)
        copy[key]=copy[key].replace(/:00$/,'');
    }
    return copy;
  }
  function logisticFlags(order,now,mark) {
    const stamp=t=>Date.parse(t.replace(' ','T')+'Z');
    if (['cancelled','pending'].includes(order.status)) return;
    if (order.status==='refused') return mark('refused',true);
    for (const rec of order.packages.length ? order.packages : [order]) {
      if (order.status==='delivered' && !rec.delivered_at && !['delivered','cancelled'].includes(rec.status))
        mark('package_mismatch',true);
      if (rec.status==='refused') {mark('refused',true); continue}
      if (rec.delivered_at || ['delivered','pending','cancelled'].includes(rec.status)) continue;
      if (rec.shipped_at || rec.status==='shipped') {
        const expected=rec.expected_at || order.expected_at;
        if (expected && stamp(expected)<now) mark('delivery_overdue',true);
        const last=[rec.shipped_at,rec.updated_at].filter(Boolean).sort().pop();
        if (last && now-stamp(last)>=3*DAY) mark('stale');
      } else {
        const due=rec.ship_by || order.ship_by;
        if (due && stamp(due)<=now+4*3600000) mark(stamp(due)<=now ? 'ship_overdue' : 'ship_due',stamp(due)<=now);
        const packed=rec.packed_at || (rec.status==='packed' && rec.updated_at);
        if (packed && now-stamp(packed)>=DAY) mark('pickup_overdue',true);
      }
    }
  }

  function build(tables={},opts={}) {
    const currency=clean(opts.currency||'CNY').toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) fail('请选择三位币种代码');
    const ctx={errors:[],warnings:[],duplicates:0,stale:0,audit:{}},notes=new Set();
    const data={};
    for (const type of Object.keys(schemas)) data[type]=validateRows(type,tables[type]||[],currency,ctx);
    attachChildren(data,ctx);
    for(const {type,row,reason} of ctx.errors)ctx.audit[type][row-2]={state:'error',reason};
    const dates=[...data.orders.map(r=>r.ordered_at.slice(0,10)),...data.ads.map(r=>r.date)].sort();
    const reference=opts.asOf ? dateStamp(clean(opts.asOf)).local : '';
    const asOf=reference.slice(0,10) || dates.at(-1)||'';
    const from=dates[0]||asOf, to=dates.at(-1)||asOf;
    const now=reference && String(opts.asOf).includes(':') ? Date.parse(reference.replace(' ','T')+'Z') :
      asOf ? Date.parse(asOf)+DAY-1 : Date.now();
    const days=from ? (Date.parse(to)-Date.parse(from))/DAY+1 : 0;
    if (days>3650) fail('统计跨度超过 3650 天，请检查年份或分期导入');
    const availability={
      orders:!!data.orders.length, ads:!!data.ads.length, stock:!!data.stock.length,
      refunds:!!data.refunds.length||data.orders.some(o=>o.refund_amount!=null),
      reviews:!!data.reviews.length, packages:!!data.packages.length,
      items:!!data.items.length||data.orders.some(o=>o.sku||o.product)
    };
    const summary=()=>({orders:0,paid_orders:0,revenue:0,refunds:0,net_revenue:0,ad_spend:0,order_profit:0,missing:0});
    const totals={
      ...summary(),unpaid_orders:0,cancelled_orders:0,refused_orders:0,cod_pending_orders:0,cod_pending_amount:0,
      refund_orders:0,return_orders:0,pending_refunds:0,currency_mismatch_orders:0,ad_revenue:0,
      item_cost:0,shipping_cost:0,fee:0,alerts:0,high_alerts:0,
      review_count:data.reviews.length,low_reviews:data.reviews.filter(r=>r.rating<=2).length,
      average_rating:ratio(data.reviews.reduce((n,r)=>n+r.rating,0),data.reviews.length)
    };
    const daily=new Map(), sales=new Map(),stockBySku=new Map(data.stock.map(s=>[s.sku,s]));
    for (let i=0;i<days;i++) {
      const date=new Date(Date.parse(from)+i*DAY).toISOString().slice(0,10);
      daily.set(date,{date,...summary()});
    }
    const orders=[];
    let incompleteSku=false;
    for (const order of data.orders) {
      const flags=new Set();
      const mark=(id,high=false)=>{
        flags.add(id);
        totals.alerts++;
        if (high) totals.high_alerts++;
      };
      const {status,amount,shipping_cost,fee}=order;
      const codPending=order.payment_method==='cod' && ['paid','packed','shipped'].includes(status);
      const recognized=!codPending && ['paid','packed','shipped','delivered'].includes(status);
      if (status==='cancelled') totals.cancelled_orders++;
      if (status==='refused') totals.refused_orders++;
      if (status==='pending') totals.unpaid_orders++;
      if (codPending) {totals.cod_pending_orders++;totals.cod_pending_amount+=amount}
      logisticFlags(order,now,mark);
      for (const r of order.reviews) if (r.rating<=2) mark('low_review');
      for (const r of order.refunds) if (r.status==='pending') {mark('refund_pending');totals.pending_refunds++}
      const done=order.refunds.filter(r=>r.status==='completed');
      const totalRefunds=safeNumber(done.reduce((n,r)=>n+r.amount,0));
      if (order.refunds.length && order.refund_amount!=null && order.refund_amount!==totalRefunds)
        notes.add('订单内退款合计与售后明细不一致时，以该单售后明细为准。');
      const requested=order.refunds.length ? totalRefunds : order.refund_amount??0;
      if (requested>amount || (requested && !recognized)) {
        mark('refund_issue',true);
        notes.add('有订单的退款超过实付或未满足确认收入条件，请检查售后明细。');
      }
      const deducted=recognized ? requested : 0;
      if (deducted) totals.refund_orders++;
      if (recognized && done.some(r=>r.kind==='return')) totals.return_orders++;
      if (!order.refunds.length && requested) order.refunds.push({
        amount:requested,status:'completed',reason:'订单内累计已完成退款',kind:'refund'
      });
      if (!order.items.length && (order.product || order.sku || order.unit_cost!=null)) {
        order.items.push({sku:order.sku||'',product:order.product||'',qty:order.qty??null,unit_cost:order.unit_cost??null});
      }
      const missing=[];
      let cost=order.items.length ? 0 : null;
      for (const line of order.items) {
        line.product ||= stockBySku.get(line.sku)?.product||line.sku||'';
        line.unit_cost ??= stockBySku.get(line.sku)?.unit_cost??null;
        if (line.unit_cost==null || line.qty==null) cost=null;
        else if (cost!=null) cost=safeNumber(cost+line.unit_cost*line.qty);
        if (recognized && line.sku && line.qty) sales.set(line.sku,(sales.get(line.sku)||0)+line.qty);
      }
      if (recognized && (!order.items.length || order.items.some(i=>!i.sku||!i.qty))) incompleteSku=true;
      if (cost!=null && order.item_cost!=null && cost!==order.item_cost)
        notes.add('整单商品成本与明细不一致时，以可核算的明细为准。');
      cost ??= order.item_cost??null;
      if (recognized) {
        for (const [key,value,label] of [['item_cost',cost,'商品成本'],['shipping_cost',shipping_cost,'运费'],['fee',fee,'平台费用']]) {
          if (value==null) {totals[key]=null;missing.push(label)}
          else if (totals[key]!=null) totals[key]+=value;
        }
        if (missing.length) mark('missing_cost');
      }

      const net=(recognized ? amount : 0)-deducted;
      const profit=recognized && !missing.length ? safeNumber(net-cost-shipping_cost-fee) : null;
      const day=daily.get(order.ordered_at.slice(0,10));
      for (const rec of [totals,day]) {
        rec.orders++;
        if (!recognized) continue;
        rec.paid_orders++;
        rec.revenue+=amount;
        rec.refunds+=deducted;
        rec.net_revenue+=net;
        if (profit==null) rec.missing++;
        else rec.order_profit=safeNumber(rec.order_profit+profit);
      }
      orders.push({
        packed_at:'',ship_by:'',shipped_at:'',expected_at:'',delivered_at:'',
        fee:null,shipping_cost:null,payment_method:'online',...amounts(order),currency,
        items:order.items.map(amounts),packages:order.packages.map(amounts),
        reviews:order.reviews.map(amounts),refunds:order.refunds.map(amounts),
        recognized,profit:fromCents(profit),net_revenue:fromCents(net),item_cost:fromCents(cost),
        refund_amount:fromCents(deducted),flags:[...flags],missing_costs:missing
      });
    }
    orders.sort((a,b)=>b.ordered_at.localeCompare(a.ordered_at));

    const ads=data.ads.map(row=>{
      totals.ad_spend+=row.spend;
      totals.ad_revenue+=row.revenue;
      daily.get(row.date).ad_spend+=row.spend;
      return amounts(row);
    }).sort((a,b)=>b.date.localeCompare(a.date));
    availability.order_profit=totals.missing===0 && totals.paid_orders>0;
    availability.profit=availability.order_profit && availability.ads;
    availability.restock=availability.stock && !incompleteSku && sales.size>0;
    const stock=data.stock.map(raw=>{
      const s=amounts({...raw,in_transit:raw.in_transit??0,safety:raw.safety??0,lead_days:raw.lead_days??7});
      const sold=sales.get(s.sku)||0, lead=s.lead_days;
      if (!availability.restock) return {...s,daily_sales:null,days_cover:null,units_sold:null,reorder_qty:null};
      const reorder=Math.max(0,Math.ceil(safeNumber(sold*lead)/days)+s.safety-s.on_hand-s.in_transit);
      if (reorder || (s.on_hand<=0 && sold>0)) {
        totals.alerts++;
        if (!s.on_hand) totals.high_alerts++;
      }
      return {...s,product:s.product||s.sku,daily_sales:ratio(sold,days),days_cover:ratio(s.on_hand*days,sold),
              units_sold:sold,reorder_qty:reorder};
    }).sort((a,b)=>b.reorder_qty-a.reorder_qty);
    const summarize=raw=>{
      const rec={...raw};
      for (const key of ['revenue','refunds','net_revenue','ad_spend','cod_pending_amount','ad_revenue','item_cost','shipping_cost','fee'])
        if (key in rec) rec[key]=fromCents(raw[key]);
      rec.order_profit=raw.missing || !totals.paid_orders ? null : fromCents(raw.order_profit);
      rec.profit=rec.order_profit==null || !availability.ads ? null : fromCents(raw.order_profit-raw.ad_spend);
      rec.missing_cost_orders=raw.missing;
      delete rec.missing;
      return rec;
    };
    const k={
      ...summarize(totals),
      margin:availability.profit ? ratio(totals.order_profit-totals.ad_spend,totals.net_revenue) : null,
      average_order_value:ratio(totals.revenue/100,totals.paid_orders),
      refund_rate:availability.refunds ? ratio(totals.refund_orders,totals.paid_orders) : null,
      return_rate:data.refunds.length ? ratio(totals.return_orders,totals.paid_orders) : null,
      stock_risks:stock.filter(s=>s.reorder_qty>0 || (s.on_hand===0 && s.units_sold>0)).length,
      roas:ratio(totals.ad_revenue,totals.ad_spend)
    };
    const trend=[...daily.values()].map(summarize);
    if (ctx.stale) notes.add('已跳过 '+ctx.stale+' 条旧记录，按来源更新时间保留最新版本。');
    if (ctx.errors.length) notes.add('有 '+ctx.errors.length+' 行未计入，当前指标仅基于通过校验的记录。');
    if (!availability.orders) notes.add('没有有效订单，请检查订单表及关联编号。');
    if (data.orders.some(o=>!o.payment_method)) notes.add('未提供支付方式的订单按线上支付处理，货到付款请补充支付方式。');
    if (!availability.refunds) notes.add('未提供退款记录，净收入暂按确认收入计算。');
    if (totals.missing) notes.add(totals.missing+' 笔收入单缺少商品成本、运费或平台费用，整体利润暂不计算；费用确为零请填 0。');
    if (!availability.ads) notes.add('未提供广告数据，暂不计算投放后贡献及广告回报。');
    if (availability.stock && !availability.restock) notes.add('收入订单缺少 SKU 或销量，暂不推算补货量。');
    if (availability.stock && [...sales.keys()].some(sku=>!stockBySku.has(sku)))
      notes.add('部分已售 SKU 未提供库存记录，补货清单仅含已导入库存的 SKU。');
    ctx.warnings=[...notes];
    return {k,orders,stock,ads,trend,...ctx,from,to,asOf,days,currency,availability};
  }
  window.OpsLedger={schemas,guess,build};
})();

// Deterministic, read-only queries over the selected ledger. Return only text and typed navigation.
(() => {
  'use strict';
  const topics = ['哪些订单没计入收入', '投放后贡献怎么算', '哪里有异常', '哪些商品要补货', '广告回报如何', '低分评价有多少'];
  const flags = {ship_overdue:'发货超时',delivery_overdue:'送达超时',refund_pending:'待处理售后',low_review:'低分评价'};
  const status = {paid:'已付款',packed:'已打包',shipped:'已发货',delivered:'已签收',cancelled:'已取消',refused:'已拒收',unpaid:'未付款',pending:'待付款'};
  const known = v => v != null && v !== '' && Number.isFinite(+v);
  const fmt = v => known(v) ? (+v).toLocaleString('en-US',{maximumFractionDigits:2}) : '未提供';
  const pct = (a,b) => b > 0 && known(a) ? (100*a/b).toFixed(2)+'%' : '无法计算';
  const sum = (rows,key) => rows.reduce((n,r)=>n+Number(r[key]),0);
  const clean = s => String(s ?? '').trim().toLowerCase();
  const open = (label,tab,filter) => filter ? {label,tab,filter} : {label,tab};
  const detail = o => ({label:'查看 '+o.order_id,tab:1,order:String(o.order_id)});
  const snippet = (line,pos,len) => {
    const start=Math.max(0,pos-42), end=pos+len+75;
    return (start?'…':'')+line.slice(start,end)+(line.length>end?'…':'');
  };

  window.queryOps = function queryOps(input, data={}) {
    const q=clean(input).slice(0,300);
    const {k={}, orders=[], ads=[], stock=[], trend=[], documents=[], availability:av={}}=data;
    const unit=data.currency||'';
    const range=[data.from,data.to].filter(Boolean).join(' 至 ') || '当前范围';
    const source=name => [name,range,unit].filter(Boolean).join(' · ');
    const reply=(title,answer,source,links=[],follow=topics)=>({title,answer,source,links,follow:follow.filter(s=>clean(s)!==q).slice(0,3)});
    const missing=(what,hint)=>reply('缺少'+what,hint,source('已载入的数据'),[open('查看数据与资料',5)]);
    const refundNote=av.refunds===false?' 缺少退款数据，按确认收入计算。':'';
    const docPattern= /^(?:请|帮我|在|从|搜索|检索|请查|查找|查询|查|找|搜){0,4}(?:文档|资料|文件|制度|手册|政策|sop)(?:中|里|内)?(?:搜索|查询|查找|检索|搜|查|找)?[\s：:，,]*/i;
    function searchDocs(query) {
      if (!documents.length) return missing('本地文档','先加入 TXT、MD 或 DOCX 文档，再输入“查文档 关键词”。');
      const term=query.replace(docPattern,'').replace(/[?？。]+$/,'').trim();
      const desk=[open('查看文档',5)];
      if (!term) return reply('在文档中查找','输入“查文档”加原文关键词，可按文件名和行号定位。',documents.length+' 份本地文档',desk,['查文档 退款','查文档 发货','查文档 库存']);
      const lines=[],refs=[],cited=[];
      for (const doc of documents) {
        const body=String(doc.text||'').split(/\r\n?|\n/);
        for (let i=0;i<body.length;i++) {
          const pos=body[i].toLowerCase().indexOf(term);
          if (pos<0) continue;
          cited.push({label:'原文 '+(refs.length+1)+' · 第 '+(i+1)+' 行',tab:5,doc:documents.indexOf(doc),line:i+1});refs.push((doc.name||'未命名')+' 第 '+(i+1)+' 行');
          lines.push('['+refs.length+'] “'+snippet(body[i],pos,term.length)+'”');
          if (lines.length===3) break;
        }
        if (lines.length===3) break;
      }
      return lines.length
        ? reply('文档原文 · 最多列出 3 处',lines.join('\n'),refs.map((s,i)=>'['+(i+1)+'] '+s).join(' · '),cited)
        : reply('未找到对应原文','请缩短关键词，或核对是否已加入相应资料。',documents.length+' 份本地文档 · 逐行匹配',desk);
    }
    if (docPattern.test(q)) return searchDocs(q);
    if (/^(?:帮助|可以问什么|能做什么|你能做什么|功能|使用说明|help|)$/.test(q)) return reply('经营助手','按当前范围查收入、利润、补货、广告、评价与预警，也能按单号或 SKU 核对。输入“查文档 关键词”搜索原文。',source('本地规则查询'),[open('数据与资料',5)]);
    const parts=new Set(q.match(/[a-z0-9][a-z0-9._:@/#-]*/g)||[]);
    const matches=id=>clean(id)!=='' && (q===clean(id) || (parts.has(clean(id)) && (!/^\d+$/.test(clean(id)) || /订单|单号|编号|sku|计划|查询|核对|查\s*\d/.test(q))));
    const order=orders.find(o=>matches(o.order_id));
    if (order) {
      const refunds=order.refunds||[], packs=order.packages||[], reviews=order.reviews||[];
      const done=refunds.filter(r=>r.status==='completed');
      const pending=refunds.filter(r=>r.status==='pending');
      const parts=[(status[order.status]||order.status||'状态未知')+'，订单金额 '+fmt(order.amount)+' '+unit+'。'];
      if (packs.length) parts.push(packs.length+' 个包裹，'+packs.filter(p=>p.status==='delivered').length+' 个已签收。');
      else if (/包裹|拆包|物流|快递/.test(q)) parts.push('该单暂无包裹记录。');
      if (av.refunds===false) parts.push('未提供退款数据。');
      else {
        const refunded=done.length?sum(done,'amount'):order.refund_amount??0;
        parts.push('已完成退款'+(done.length?' '+done.length+' 笔':'')+'共 '+fmt(refunded)+'。');
        if (done.length) parts.push(done.slice(0,3).map(r=>(r.reason||r.refund_id||'已完成')+' '+fmt(r.amount)).join('、')+'。');
        if (order.flags?.includes('refund_issue')) parts.push('退款与订单金额或状态不一致，需另行核实。');
        if (pending.length) parts.push('另有 '+pending.length+' 笔售后待处理。');
      }
      parts.push(order.recognized?(av.refunds===false?'确认收入 '+fmt(order.amount)+'。':'计入净收入 '+fmt(order.net_revenue)+'。'):'未计入收入。');
      if (/贡献|利润|赚|成本/.test(q)) parts.push(known(order.profit)?'订单贡献 '+fmt(order.profit)+'，未扣店铺广告费。':'无法核算本单贡献。');
      if (/评价|反馈|差评|评论/.test(q)) parts.push(reviews.length?'评价原文 '+reviews.slice(0,2).map(r=>r.rating+' 分 “'+String(r.text||'').slice(0,90)+'”').join('、'):'暂无评价记录。');
      return reply('订单 '+order.order_id,parts.join(' '),source('订单及关联记录'),[detail(order)],[order.order_id+' 的评价','哪些订单没计入收入','哪里有异常']);
    }

    const sku=stock.find(r=>matches(r.sku));
    const itemOrders=sku?[]:orders.filter(o=>o.items?.some(r=>matches(r.sku)));
    if (sku || itemOrders.length) {
      const key=sku?.sku ?? itemOrders[0].items.find(r=>matches(r.sku)).sku;
      const lines=sku?orders.filter(o=>o.items?.some(r=>r.sku===key)):itemOrders;
      const units=lines.filter(o=>o.recognized).reduce((n,o)=>n+sum(o.items.filter(r=>r.sku===key),'qty'),0);
      const missingQty=lines.some(o=>o.recognized && o.items.some(r=>r.sku===key&&!known(r.qty)));
      const stats=lines.length?'关联 '+lines.length+' 单，'+(missingQty?'部分明细缺少销量。':'计入收入的订单含该商品 '+fmt(units)+' 件。'):'';
      const info=sku && av.stock!==false && known(sku.reorder_qty)
        ? '现货 '+fmt(sku.on_hand)+' 件，在途 '+fmt(sku.in_transit)+' 件，建议补货 '+fmt(sku.reorder_qty)+' 件。日均售出 '+fmt(sku.daily_sales)+' 件，备货 '+fmt(sku.lead_days)+' 天，安全库存 '+fmt(sku.safety)+' 件。'
        : '没有对应的库存数据，无法估算补货量。';
      const links=[sku?open('补货清单',2):open('查看订单',1),...lines.slice(0,2).map(detail)];
      return reply([key,sku?.product].filter(Boolean).join(' · '),stats+info,source('商品明细与库存'),links,['哪些商品要补货','低分评价有多少','投放后贡献怎么算']);
    }
    const campaign=ads.find(a=>matches(a.campaign_id))?.campaign_id;
    if (!campaign && (/(?:sku|订单号|单号|订单)\s*[:：#]?\s*[a-z0-9]/.test(q) || [...parts].some(t=>/^(?=.*\d)[a-z\d]+[-_][a-z\d-]+$/.test(t)&&!/^\d{4}-\d\d-\d\d$/.test(t)))) {
      return reply('当前范围找不到该编号','请核对单号、SKU、店铺和日期范围。',source('订单与商品'),[open('查找订单',1),open('查看库存',2)]);
    }
    if (campaign || /广告|投放|roas|roi|直播|短视频|回报/.test(q) && !/贡献|利润|赚了/.test(q)) {
      if (av.ads===false||!ads.length) return missing('广告数据','请加入包含计划、日期、花费与归因收入的广告表。');
      const rows=campaign?ads.filter(a=>a.campaign_id===campaign):ads;
      const costs=sum(rows,'spend'), revenue=sum(rows,'revenue');
      const groups=new Map();
      for (const a of rows) {
        const g=groups.get(a.campaign_id)||{spend:0,revenue:0};
        g.spend+=Number(a.spend);g.revenue+=Number(a.revenue);
        groups.set(a.campaign_id,g);
      }
      const ranks=[...groups].filter(([,g])=>g.spend>0&&known(g.revenue)).map(([name,g])=>[name,g.revenue/g.spend]).sort((a,b)=>b[1]-a[1]);
      const overall=costs>0&&known(revenue)?'ROAS '+(revenue/costs).toFixed(2)+'。':'无法计算 ROAS。';
      const rankText=ranks.length && !campaign?' 按计划比较，'+ranks.slice(0,3).map(([id,x])=>id+' 为 '+x.toFixed(2)).join('、')+'。':'';
      return reply(campaign?'广告计划 '+campaign:'广告投放回报','归因收入 '+fmt(revenue)+'，广告费 '+fmt(costs)+'，'+overall+rankText+' 广告归因收入不与订单收入重复相加。',source('广告表 · 归因收入 ÷ 广告费'),[open('广告明细',3)],['投放后贡献怎么算','哪些订单没计入收入']);
    }
    if (/库存|补货|断货|缺货|sku|备货/.test(q)) {
      if (!stock.length||av.stock===false) return missing('库存数据','请加入含 SKU、现货、在途、备货天数、安全库存的库存表及商品销量。');
      if (stock.every(r=>!known(r.reorder_qty))) return missing('销量或备货参数','请补齐 SKU、销售数量、备货天数和安全库存。');
      const missingRows=stock.filter(r=>!known(r.reorder_qty)).length;
      const needed=stock.filter(r=>r.reorder_qty>0).sort((a,b)=>b.reorder_qty-a.reorder_qty);
      const first=needed.slice(0,3).map(r=>r.sku+' '+fmt(r.reorder_qty)+' 件');
      return reply('库存补货建议',needed.length+' 个 SKU 合计建议补货 '+fmt(sum(needed,'reorder_qty'))+' 件。'+(missingRows?' 另有 '+missingRows+' 个 SKU 参数不全。':'')+(first.length?' 按建议量排序，'+first.join('、')+'。':''),source('库存 · 日均销量 × 备货天数 ＋ 安全库存 − 现货 − 在途，向上取整'),[open('查看补货清单',2)],first.length?needed.slice(0,3).map(r=>'查 SKU '+r.sku):topics);
    }
    if (!orders.length) {
      if (q && documents.length) return searchDocs(q);
      return missing('当前范围的订单','请导入订单或调整日期。也可以输入“查文档 关键词”。');
    }
    const flagged=key=>orders.filter(o=>o.flags?.includes(key));
    if (/低分|差评|评价|评论|客诉|评分|星级/.test(q)) {
      const rows=orders.flatMap(o=>(o.reviews||[]).map(r=>({o,r})));
      if (av.reviews===false||!rows.length) return missing('评价数据','请加入含订单号和评分的评价表。');
      const low=rows.filter(({r})=>Number(r.rating)>=1&&Number(r.rating)<=2);
      const unique=[...new Set(low.map(({o})=>o))];
      return reply('评价与评分','平均 '+fmt(sum(rows,'rating')/rows.length)+' 分。'+rows.length+' 条评价中有 '+low.length+' 条为 1 至 2 分，占 '+pct(low.length,rows.length)+'，涉及 '+unique.length+' 笔订单。'+(low.length?' 需结合原文与物流记录核对原因。':''),source('评价表 · 按评价条数统计，关联订单去重'),[open('查看低分订单',1,'low_review'),...unique.slice(0,2).map(detail)],unique.length?[unique[0].order_id+' 的评价','哪里有异常','哪些订单没计入收入']:topics);
    }

    if (/利润|贡献|赚|亏|成本/.test(q)) {
      if (av.order_profit===false || !known(k.order_profit) && !known(k.profit)) {
        return missing('完整成本','请补齐商品成本、运费及手续费。'+(k.missing_cost_orders>0?' 有 '+k.missing_cost_orders+' 笔收入单的成本信息不全。':''));
      }
      const before=/订单贡献|投放前|广告前/.test(q);
      const after=!before && av.profit!==false && av.ads!==false && known(k.profit);
      const breakdown=(av.refunds===false?'确认收入 '+fmt(k.revenue):'净收入 '+fmt(k.net_revenue))+'，减货品成本 '+fmt(k.item_cost)+'、运费 '+fmt(k.shipping_cost)+'、手续费 '+fmt(k.fee)+'。';
      return reply(after?'投放后贡献':'订单贡献',breakdown+(after?' 再减广告费 '+fmt(k.ad_spend)+'，投放后贡献 '+fmt(k.profit)+' '+unit+'。':' 订单贡献 '+fmt(k.order_profit)+' '+unit+'。'+(before?'未扣除广告费。':'缺少完整投放数据。'))+' 尚未扣除房租和人工等固定费用。'+(av.refunds===false?' 缺少退款数据。':''),source('经营日报 · 成本与费用'),[open('看经营日报',4),open('核对收入订单',1,'yes')],['广告回报如何','哪些订单没计入收入']);
    }
    if (/退款|退货|售后/.test(q) && !/收入|预警|异常/.test(q)) {
      if (av.refunds===false) return missing('售后数据','请加入包含订单号、金额及处理状态的退款或退货表。');
      const pending=flagged('refund_pending');
      const done=orders.filter(o=>o.recognized && o.refund_amount>0);
      const count=orders.filter(o=>o.recognized).length;
      const amount=k.refunds??sum(done,'refund_amount');
      return reply('退款与售后',count+' 笔收入单中 '+done.length+' 笔已退款'+(count?'，退款订单占比 '+pct(done.length,count):'')+'。已扣退款 '+fmt(amount)+' '+unit+'。仍有 '+pending.length+' 单含待处理售后。待处理金额不提前扣除。',source('售后记录 · 按单核对'),[open('已退款订单',1,'refunded'),open('待处理售后',1,'refund_pending'),...(pending.length?pending:done).slice(0,1).map(detail)],['哪些订单没计入收入','低分评价有多少']);
    }
    if (/异常|提醒|预警|逾期|超时|超期|延迟|晚到|发货|送达|履约|风险|待办|优先|先处理/.test(q)) {
      const keys=/发货/.test(q)?['ship_overdue']:/送达|晚到/.test(q)?['delivery_overdue']:/履约|逾期|超时|超期|延迟/.test(q)?['ship_overdue','delivery_overdue']:Object.keys(flags);
      const available={low_review:av.reviews!==false,refund_pending:av.refunds!==false,ship_overdue:orders.some(o=>o.ship_by),delivery_overdue:av.packages||orders.some(o=>o.expected_at)};
      const rows=keys.map(id=>({id,orders:flagged(id)})).filter(r=>r.orders.length||available[r.id]);
      if (!rows.length) return missing('履约时间','请先提供最迟发货、预计送达时间或对应包裹记录。');
      const all=keys.length===Object.keys(flags).length;
      const total=all?orders.filter(o=>o.flags?.length).length:new Set(rows.flatMap(r=>r.orders)).size;
      const text=rows.map(r=>flags[r.id]+' '+r.orders.length+' 单').join('，');
      const links=rows.filter(r=>r.orders.length).map(r=>open(flags[r.id],1,r.id));
      if (all && total) links.unshift(open('全部待核对订单',1,'flagged'));
      return reply('待核对订单',(all?'全部提醒去重后涉及 '+total+' 笔订单。部分分类为 ':'')+text+'。只统计当前已标记的提醒。',source('订单提醒 · 按订单去重'),links.length?links:[open('订单明细',1)],['发货超时','低分评价有多少','哪些商品要补货']);
    }
    if (/日报|趋势|哪天|最高|最低|波动/.test(q) && trend.length) {
      const rows=trend.filter(t=>known(t.net_revenue));
      if (rows.length) {
        const hi=rows.reduce((a,b)=>+a.net_revenue>=+b.net_revenue?a:b);
        const lo=rows.reduce((a,b)=>+a.net_revenue<=+b.net_revenue?a:b);
        return reply(av.refunds===false?'每日确认收入':'每日净收入','按下单日统计，最高为 '+hi.date+' 的 '+fmt(hi.net_revenue)+'，最低为 '+lo.date+' 的 '+fmt(lo.net_revenue)+'。'+refundNote,source('经营日报 · 每日净收入'),[open('经营日报',4)]);
      }
    }
    if (/收入|营收|销售|订单|成交|取消|拒收|货到付款|排除|gmv|单量|收款/.test(q)) {
      const no=orders.filter(o=>!o.recognized);
      const reasons=new Map();
      for (const o of no) {
        const reason=['cancelled','refused','unpaid','pending'].includes(o.status)?status[o.status]:o.payment_method==='cod'?'货到付款待签收':'其他未确认';
        reasons.set(reason,(reasons.get(reason)||0)+1);
      }
      const why=[...reasons].map(([name,n])=>name+' '+n+' 笔').join('、');
      const net=' 确认收入 '+fmt(k.revenue)+(av.refunds===false?' '+unit+'。未提供退款数据。':'，扣除已完成退款 '+fmt(k.refunds)+' 后，净收入 '+fmt(k.net_revenue)+' '+unit+'。');
      return reply('订单与收入核对',orders.length+' 笔订单中 '+(orders.length-no.length)+' 笔计入收入。'+(why?' 未计入的 '+no.length+' 笔中，'+why+'。':'')+net,source('订单确认状态与已完成退款'),[...(no.length?[open('查看未计入订单',1,'no')]:[]),open('查看收入订单',1,'yes'),open('查看日报',4)],['退款如何计算','投放后贡献怎么算','哪里有异常']);
    }
    if (q && documents.length) return searchDocs(q);
    return reply('可查询的内容','输入订单号、SKU，或询问净收入、补货、广告回报、差评和预警。输入“查文档 关键词”可检索已加入的文档。',source('本地规则查询'),[open('查看订单',1),open('数据与资料',5)]);
  };
})();


const blank=()=>({name:'我的资料',currency:'CNY',orders:[],stock:[],ads:[],trend:[],k:{},documents:[],availability:{},errors:[],warnings:[]});
const desk={mine:null,active:'mine',period:0,archive:null,persist:false,threads:{sample:[],mine:[]},flash:''};
const cacheName='orderops:store:v1';
function dropLocal(){
 try{sessionStorage.removeItem(cacheName);desk.persist=false;return true}catch{return false}
}
function saveLocal(enabled){
 if(!enabled)return dropLocal();
 try{sessionStorage.setItem(cacheName,JSON.stringify(desk.archive));desk.persist=true;return true}
 catch{dropLocal();return false}
}
function hydrate(archive){
 const {tables,currency,name,documents,sources}=archive;
 const book=tables.orders?.length?window.OpsLedger.build(tables,{currency}):blank();
 return {...book,currency,name,documents,sources,...(archive.excluded?.length?{errors:[...book.errors,...archive.excluded.map(row=>({type:'excluded',row:row[2],reason:row[3],source:row}))],warnings:[...book.warnings,archive.excluded.length+' 条异常已排除，可下载清单。']}:{})}
}
try{
 const recent=sessionStorage.getItem(cacheName);
 if(recent){const arch=JSON.parse(recent);desk.mine=hydrate(arch);desk.archive=arch;desk.persist=true;desk.active='mine'}
}catch{dropLocal()}
const supportedMoney=['CNY','IDR','MYR','THB','PHP','VND','SGD','USD','EUR','GBP','JPY','HKD','TWD','KRW','AUD','CAD','INR','BRL'];
const paths=['#merchant','#merchant/orders','#merchant/stock','#merchant/ads','#merchant/daily','#merchant/data'];

const template=document.getElementById('merchantTemplate');
customElements.define('orderops-merchant',class extends HTMLElement {
static get snapshot(){return {k,orders,ads,stock,trend};}
connectedCallback(){
 if(this.shadowRoot)return;
 const root=this.attachShadow({mode:'open'});
 root.append(template.content.cloneNode(true));
 const $=s=>root.querySelector(s), main=$('#main'), modal=$('dialog');
const h=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n=x=>x==null||!Number.isFinite(Number(x))?'—':Number(x).toLocaleString('en-US',{maximumFractionDigits:2}), pct=x=>x==null||!Number.isFinite(x)?'—':(x*100).toFixed(2)+'%', sum=(a,key)=>a.reduce((s,x)=>s+Number(x[key]),0);
const icon=path=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+path+'"/></svg>';
const arrow=icon('m9 6 6 6-6 6'), dl=icon('M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4'), check=icon('M14 3H5v18h14V8l-5-5ZM14 3v5h5M8 14l3 3 5-6');

const status={pending:'待付款',paid:'已付款',packed:'已打包',shipped:'已发货',delivered:'已签收',cancelled:'已取消',refused:'已拒收'};
const filters={all:'全部订单',missing_cost:'成本不全',refunded:'已退款订单',flagged:'有异常的订单',yes:'计入收入',no:'未计入收入',cod:'货到付款待签收',ship_overdue:'发货超时',refund_pending:'待处理退款或退货',delivery_overdue:'送达超时',low_review:'低分评价',...status};

const btn=(attr,label,style='')=>`<button type="button" class="${style}" ${attr}>${label}</button>`;
const box=(title,tools,body,cls='')=>`<section class="box ${cls}"><div class="title between"><h2>${title}</h2>${tools}</div>${body}</section>`;
const stats=lines=>`<div class="stats">${lines.map(([title,value,desc,focus])=>`<div class="stat box ${focus?'focus':''}"><p>${title}</p><b>${value}</b><small>${desc}</small></div>`).join('')}</div>`;
const tbl=(head,body,variant='')=>`<div class="tableWrap${variant?' '+variant:''}"><table><thead><tr>${head.map(hd=>`<th class="${hd.startsWith('*')?'hide':''}">${hd.replace(/^\*/,'')}</th>`).join('')}</tr></thead><tbody>${body||`<tr><td class="empty" colspan="${head.length}">没有匹配的记录，请调整筛选条件。</td></tr>`}</tbody></table></div>`;
const tiny=s=>`<small>${h(s)}</small>`;
const select=(id,label,options,chosen)=>`<select id="${id}" aria-label="${label}">${Object.entries(options).map(([key,value])=>`<option value="${h(key)}" ${key===chosen?'selected':''}>${h(value)}</option>`).join('')}</select>`;
const segment=(values,attr,key)=>`<div class="segment">${Object.entries(values).map(([id,title])=>btn(`data-${attr}="${id}" aria-pressed="${id===key}"`,title)).join('')}</div>`;


const assistant=$('#assistant'), work=$('#main');
const closeIcon=icon('M6 6l12 12M18 6 6 18');
const up=icon('M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5');
const askIcon=icon('M4 4h16a1 1 0 0 1 1 1v11H9l-5 4v-4H3V5a1 1 0 0 1 1-1Zm3 5h10M7 12h6');
const routes=['经营概览','订单明细','库存补货','广告投放','经营日报','资料管理'];
const exportButton=(type,label)=>btn(`data-save="${type}"`,dl+label);
const actionImport=btn('data-go="5" data-upload="1"',up+'导入资料');
const actionAsk=btn('data-ask=""',askIcon+'分析助手','primary');
const tally=(ar,key)=>ar.reduce((a,r)=>a+Number(r[key]||0),0);
const integer=v=>Math.round(v*100)/100;
const ratio=(a,b)=>b>0?(a/b).toFixed(2):'—';
let current=0,book,orders,ads,stock,trend,topup,k,availability,currency;
let chartMode='net_revenue',page=0,result=[],adRows=[],stockRows=[],incoming=null,busy=false,editing=false;
const dayOf=o=>String(o.ordered_at||'').slice(0,10);
const shortDate=date=>date.slice(5).replace('-','/');
function periodBook(){
 const src=desk.mine||blank();
 if(!desk.period||desk.period>=src.trend.length)return src;
 const chosen=src.trend.slice(-desk.period),from=chosen[0].date;
 const ord=src.orders.filter(o=>dayOf(o)>=from),adv=src.ads.filter(a=>a.date>=from);
 const inc=ord.filter(o=>o.recognized),avail={...src.availability};
 const stats={...src.k,orders:ord.length,paid_orders:inc.length,ad_spend:avail.ads?integer(tally(adv,'spend')):null,ad_revenue:avail.ads?integer(tally(adv,'revenue')):null,
   cancelled_orders:ord.filter(o=>o.status==='cancelled').length,refused_orders:ord.filter(o=>o.status==='refused').length,
   cod_pending_orders:ord.filter(o=>o.payment_method==='cod'&&!o.recognized&&!['refused','cancelled','pending'].includes(o.status)).length,
   refund_orders:inc.filter(o=>o.refund_amount>0).length,low_reviews:ord.flatMap(o=>o.reviews).filter(r=>Number(r.rating)<=2).length,review_count:ord.reduce((x,o)=>x+o.reviews.length,0)};
 for(const key of ['revenue','net_revenue','refunds','profit'])stats[key]=src.k[key]==null?null:integer(tally(chosen,key));
 for(const key of ['item_cost','shipping_cost','fee'])stats[key]=src.k[key]==null?null:integer(tally(inc,key));
 stats.order_profit=avail.order_profit?integer(tally(inc,'profit')):null;
 stats.margin=stats.net_revenue>0&&avail.profit?stats.profit/stats.net_revenue:null;
 stats.roas=stats.ad_spend>0?stats.ad_revenue/stats.ad_spend:null;
 stats.refund_rate=stats.paid_orders>0?stats.refund_orders/stats.paid_orders:null;
 stats.pending_refunds=ord.flatMap(o=>o.refunds).filter(x=>x.status==='pending').length;stats.unpaid_orders=ord.filter(o=>o.status==='pending').length;
 const qty=new Map();
 for(const o of inc)for(const it of o.items)qty.set(it.sku,(qty.get(it.sku)||0)+Number(it.qty));
 const nowStock=src.stock.map(it=>{
   if(it.reorder_qty==null)return it;
   const sold=qty.get(it.sku)||0,avg=sold/chosen.length;
   return {...it,units_sold:sold,daily_sales:avg,days_cover:avg?it.on_hand/avg:null,reorder_qty:it.reorder_qty==null?null:Math.max(0,Math.ceil(avg*it.lead_days+Number(it.safety)-it.on_hand-it.in_transit))};
 });
 stats.stock_risks=nowStock.filter(row=>row.reorder_qty>0).length;
 return {...src,from,orders:ord,ads:adv,stock:nowStock,trend:chosen,k:stats}
}
function syncBook(){
 book=periodBook();
 ({orders,ads,stock,trend,k,availability,currency}=book);
 topup=stock.filter(s=>s.reorder_qty>0);
 adRows=ads;stockRows=topup;
}
function filtersBar(){
 const src=desk.mine||blank();
 const lens=src.trend.length,options={all:lens>30?'全部日期':`全部 ${lens} 天`};
 if(lens>7)options[7]='近 7 天';
 if(lens>14)options[14]='近 14 天';
 if(lens>30)options[30]='近 30 天';
 return lens>7?segment(options,'range',String(desk.period||'all')):''
}
function context(){
 return `<div class="between context"><div class="flex source"><b>${textSafe(book.name)}</b>
 <span class="tag">${desk.archive?.fixture?'模拟店':'本机资料'}</span>
 ${trend.length?`<small>${h(book.from)} 至 ${h(book.to)} · ${h(currency)}</small>`:'<small>文档检索</small>'}</div>${filtersBar()}</div>`
}
function navTo(tab,filter='all'){
 history.replaceState(history.state,'',paths[tab]);show(tab,filter)
}
function flash(text){desk.flash=text}
function notice(text){
 $('#notice').textContent=text;
 $('#notice').hidden=!text;
}
function show(tab=0,filter='all'){
 syncBook();
 const ready=orders.length>0;
 if(!ready)tab=5;
 current=tab;page=0;
 $('nav').innerHTML=routes.map((name,j)=>btn(`data-go="${j}" ${j===tab?'aria-current="page"':''} ${!ready&&j!==5?'disabled title="导入订单后启用"':''}`,name)).join('');
 $('header small').textContent=!desk.mine?'待导入':desk.persist?'本标签页已暂存':'仅此页面';
 $('h1').textContent=tab===5&&!desk.mine&&!incoming?'导入经营资料':routes[tab];
 $('.intro p').textContent=tab===5?(!desk.mine?'导入订单后启用看板。所有报表和文档都在当前浏览器中处理。':'浏览器保留一套资料，可补充或替换。服务器完整版按店铺增量导入并保留批次。'):'';
 $('#actions').innerHTML=(tab===5?(ready?btn('data-go="0"','查看看板'+arrow):''):btn('data-go="5"','查看原始数据')+actionImport)+(desk.mine?actionAsk:'');
 $('#context').innerHTML=tab===5?'':context();
 $('footer').textContent=(desk.persist?'本标签页暂存，使用后可清除':'未暂存的资料会在刷新后清除')+' · '+(tab===5?'建议先移除姓名、地址和联系方式':'在浏览器本地计算，不向模型发送数据');
 notice(desk.flash);desk.flash='';
 [home,orderList,inventory,advert,report,materials][tab](filter);
 window.scrollTo(0,0);
}
function noData(title,detail){
 return `<section class="box emptySpace"><h2>${h(title)}</h2><p>${h(detail)}</p>${actionImport}</section>`
}



function priorSummary(){
 const src=desk.mine||blank();
 const days=trend.length;
 if(!days||!desk.period||src.trend.length<days*2)return '<div class="nobase">暂无完整上期数据，未计算环比'+(src.trend.length>=14?'。选择近 7 天可对比上周。':'。')+'</div>';
 const previous=src.trend.slice(-days*2,-days),key=availability.refunds?'net_revenue':'revenue';
 const now=integer(tally(trend,key)),before=integer(tally(previous,key));
 const diff=integer(now-before),units=orders.length-tally(previous,'orders');
 const change=diff===0?'持平':(diff>0?'增加 ':'减少 ')+n(Math.abs(diff))+' '+currency;
 return `<div class="compareline">与此前 ${days} 天相比，${availability.refunds?'净收入':'确认收入'}${change}${before>0&&diff!==0?'（'+pct(Math.abs(diff)/before)+'）':''}，订单量${units===0?'持平':(units>0?'增加 ':'减少 ')+Math.abs(units)+' 单'}。</div>`
}

const reasons={
 ship_overdue:'发货超时',delivery_overdue:'送达超时',pickup_overdue:'揽收超时',package_mismatch:'拆包状态不一致',
 ship_due:'临近发货时限',stale:'物流停滞',refused:'拒收',refund_pending:'待处理售后',low_review:'低分评价',
 refund_issue:'退款金额异常',missing_cost:'成本不全',cod_unpaid:'货到付款待签收'
};
function flagsFor(row){
 const flags=new Set(row.flags);
 if(row.payment_method==='cod'&&!row.recognized&&!['pending','cancelled','refused'].includes(row.status))flags.add('cod_unpaid');
 return [...flags]
}
function tags(row){
 return flagsFor(row).map(v=>`<span class="reason ${/overdue|missing|mismatch|issue/.test(v)?'hot':''}">${h(reasons[v]||filters[v]||'待核对')}</span>`).join(' ')
}
function queueTable(rows){
 if(!rows.length)return '<p class="balanced">当前时段没有待核对订单。</p>';
 return tbl(['订单号','核对原因','*履约状态','*计入收入','*订单金额','操作'], rows.map(o=>`<tr data-order="${h(o.order_id)}"><td>${btn(`data-order="${h(o.order_id)}"`,h(o.order_id),'text')}</td><td class="tags">${tags(o)}</td><td class="hide">${badge(o)}</td><td class="hide">${o.recognized?'是':'否'}</td><td class="hide">${n(o.amount)}</td><td>${btn(`data-order="${h(o.order_id)}"`,'核对','text')}</td></tr>`).join(''),'issueTable')
}
function health(){
 const data=desk.mine;
 const files=Object.values(desk.archive?.tables||{}).filter(rows=>rows.length).length;
 const missing=orders.filter(o=>o.recognized&&(o.flags.includes('missing_cost')||o.missing_costs?.length)).length;
 const bad=data.errors.length;
 const detail=`全部资料合并校验，重复 ${n(data.duplicates||0)} 行，跳过旧记录 ${n(data.stale||0)} 行，未通过校验 ${n(bad)} 行。`;
 const labels=['去重 '+n(data.duplicates||0),'跳过旧记录 '+n(data.stale||0),'错行 '+n(bad)];
 return {missing,bad,files,detail,labels,data}
}
function qualityPanel(){
 const {missing,bad,files,detail,labels,data}=health();
 const errs=bad?tbl(['来源','行号','未采用原因'],data.errors.slice(0,5).map(item=>{
    const [file,type,row,why]=errDetails(item,desk.archive);
    return `<tr><td>${h(file)}</td><td>${n(row)}</td><td class="tags">${h(why)}</td></tr>`
 }).join('')):'';
 return `<details class="quality box"><summary><strong>数据清洗</strong><span>已有 ${files} / 7 表</span><span class="extra">${labels.join('　')}</span><span class="${missing||bad?'red':'ok'}">${bad?bad+' 行待修正 · ':''}${missing?'本期 '+n(missing)+' 单缺成本':orders.some(o=>o.recognized)?'本期成本齐全':'暂无收入单'}</span><em>查看明细</em></summary>
 <div class="qbody"><a class="proof-link" href="./cleaning.html" rel="noopener noreferrer" target="_blank">清洗案例 · 9 行订单为什么只认了 2 单收入？</a><p>${detail}订单成本缺口仅统计当前区间已计入收入的订单，缺成本时不估算贡献。${bad?'仅列前 5 行。':''}</p>
 ${errs}${data.warnings.slice(0,4).map(w=>`<p>${h(w)}</p>`).join('')}<div class="flex">${btn('data-go="5"','管理资料')}${missing?btn('data-go="1" data-filter="missing_cost"','找出缺成本订单'):''}${btn('data-ask="数据清洗结果"','解读清洗结果','text')}</div></div></details>`
}
function healthAnswer(){
 const {files,detail,missing,bad}=health();
 return {title:'数据清洗与贡献核算',answer:`已有 ${files} 类报表。${detail}本期 ${missing} 笔收入订单缺成本。`+(missing?'建议按订单号与商品明细行号补齐成本，再核算利润。':bad?'请先按错误原因修正问题行，重新导入后再核对。':'可继续核对退款、收入和广告明细。'),
 source:'全部导入资料与本期收入订单 · 浏览器内核对',links:[{label:'查看资料',tab:5},...(missing?[{label:'缺成本订单',tab:1,filter:'missing_cost'}]:[])],follow:['订单贡献怎么算','哪些订单没计入收入']}
}
function previousValues(){
 const src=desk.mine||blank();
 const len=trend.length;
 if(!len||!desk.period||src.trend.length<2*len)return null;
 const pre=src.trend.slice(-2*len,-len),inRange=d=>d>=pre[0].date&&d<=pre.at(-1).date;
 const paid=src.orders.filter(o=>inRange(dayOf(o))&&o.recognized),ad=src.ads.filter(a=>inRange(a.date));
 const cost=tally(ad,'spend');
 return [integer(tally(pre,availability.refunds?'net_revenue':'revenue')),availability.profit?integer(tally(pre,'profit')):availability.order_profit?integer(tally(paid,'profit')):null,
   availability.refunds&&paid.length?paid.filter(o=>o.refund_amount>0).length/paid.length:null,
   availability.ads&&cost>0?tally(ad,'revenue')/cost:null]
}
function prettyMoney(v){
 if(v==null)return '—';
 const x=Math.abs(v);
 if(x<1e5)return n(v);
 return x>=1e8?n(integer(v/1e8))+' 亿':n(integer(v/1e4))+' 万'
}
function metricCards(tiles,values){
 const previous=previousValues();
 return tiles.map(([label,value,note,act],idx)=>{
   const before=previous?.[idx],now=values[idx];
   const display=idx<2?prettyMoney(now):value;
   const comparable=now!=null&&before!=null&&(before>0||idx===2);
   const delta=comparable?now-before:0;
   const tone=delta===0?'':(idx===2?delta<0:delta>0)?'good':'bad';
   const diff=!comparable?'无可比上期':delta===0?'较上期持平':`较上期 ${delta>0?'+':'−'}${idx===2?n(integer(Math.abs(delta)*100))+' 个百分点':pct(Math.abs(delta)/before)}`;
   const exact=idx<2&&now!=null&&display!==value?`<small class="exact">${value} ${h(currency)}</small>`:'';
   return btn(act,`<span>${label}</span><b class="${now<0?'negative':''}">${display}</b>${exact}<small>${note}</small>${previous?'<em class="delta '+tone+'">'+diff+'</em>':''}`,'box stat'+(idx===0?' focus':''))
 }).join('')
}
function structure(income){
 if(!availability.profit||k.profit==null||k.revenue<=0||!availability.refunds)return '';
 const parts=[['已退款',k.refunds],['履约及商品成本',integer(tally(income,'item_cost')+tally(income,'shipping_cost')+tally(income,'fee'))],['广告费',k.ad_spend],['投放后贡献',k.profit]];
 if(parts.some(([l,v])=>!Number.isFinite(v)||v<0))return '<p class="balanced red">扣除成本和广告后贡献为负，请核对退款和费用明细。</p>';
 return '<div class="structure" aria-label="占确认收入的比例">'+parts.map(([label,v])=>`<span title="${label} ${pct(v/k.revenue)}" style="width:${Math.min(100,100*v/k.revenue)}%"></span>`).join('')+'</div>'
}

function home(){
 const profit=availability.profit? k.profit:availability.order_profit?k.order_profit:null;
 const refundCount=orders.filter(o=>o.recognized&&Number(o.refund_amount)>0).length;
 const coverage=availability.refunds;
 const refundRate=coverage&&k.paid_orders?pct(refundCount/k.paid_orders):'—';
 const tiles=[
  [coverage?'净收入':'确认收入',n(coverage?k.net_revenue:k.revenue),`${n(k.paid_orders)} / ${n(orders.length)} 单计入收入`,'data-go="1" data-filter="yes"'],
  [availability.profit?'投放后贡献':'订单贡献',n(profit),availability.profit?'贡献率 '+(k.net_revenue>0?pct(profit/k.net_revenue):'—'):availability.order_profit?'未扣广告费':'缺成本或费用，暂不估算',profit==null?'data-go="5"':'data-go="4"'],
  ['退款订单占比',refundRate,coverage?`${refundCount} 笔已退款 · ${n(k.refunds)}`:'缺少退款记录或金额',coverage?'data-go="1" data-filter="refunded"':'data-go="5"'],
  ['广告回报 ROAS',availability.ads?ratio(k.ad_revenue,k.ad_spend):'—',availability.ads?'花费 '+n(k.ad_spend):'待导入广告表',availability.ads?'data-go="3"':'data-go="5"']
 ];
 const cards=metricCards(tiles,[coverage?k.net_revenue:k.revenue,profit,coverage&&k.paid_orders?refundCount/k.paid_orders:null,availability.ads&&k.ad_spend>0?k.ad_revenue/k.ad_spend:null]);
 const tasks=[
 ['ship_overdue','发货超时','M3 5h12v12H3zM15 9h3l3 4v4h-6M6 17a2 2 0 1 0 4 0m6 0a2 2 0 1 0 4 0',orders.some(o=>o.ship_by)],
 ['delivery_overdue','送达超时','M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2',availability.packages||orders.some(o=>o.expected_at)],
 ['refund_pending','待处理售后','M4 10h16v10H4zM4 6h13M8 3 4 6l4 3',availability.refunds&&orders.some(o=>o.refunds.length)],
 ['low_review','低分评价订单','M4 4h16v13H9l-5 4ZM8 9h8m-8 4h4',availability.reviews],
 ['stock','待补货 SKU','M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10M8 4.5l9 5',availability.stock&&availability.restock!==false]
 ].map(([id,label,path,ready])=>{
  const count=id==='stock'?topup.length:orders.filter(o=>o.flags.includes(id)).length;
  const ok=ready||count||desk.active==='sample';
  return btn(!ok?'data-go="5"':id==='stock'?'data-go="2"':`data-go="1" data-filter="${id}"`,icon(path)+label+`<b>${ok?count:'缺数据'}</b>`+arrow,ok&&count?'warn':'mutedTask')
 }).join('');
 const income=orders.filter(o=>o.recognized);
 const waterfall=[
 ['确认收入',n(k.revenue),'哪些订单计入收入'],
 ['已完成退款',coverage?'− '+n(k.refunds):'未提供','退款情况'],
 ['商品、运费及手续费',availability.order_profit?'− '+n(integer(tally(income,'item_cost')+tally(income,'shipping_cost')+tally(income,'fee'))):'未提供完整成本','订单贡献怎么算'],
 ['广告费',availability.ads?'− '+n(k.ad_spend):'未提供','广告回报如何'],
 ['投放后贡献',n(k.profit),'投放后贡献怎么算']
 ];
 const priority=o=>flagsFor(o).reduce((a,v)=>a+(/overdue|missing|mismatch|issue/.test(v)?10:1),0);
 const pending=orders.filter(o=>flagsFor(o).length).sort((a,b)=>priority(b)-priority(a)||Number(b.amount)-Number(a.amount));
 main.innerHTML=`<div class="stats">${cards}</div>${qualityPanel()}`+
 `<div class="grid"><section class="box chart" id="chart"></section>${box('待核对',btn('data-ask="有哪些异常订单"',askIcon+'查异常','text'),'<div class="tasks">'+tasks+'</div>')}</div>`+
 box('收入与成本',btn('data-go="4"','经营日报'+arrow,'text'),structure(income)+`<div class="waterfall">${waterfall.map(([a,b,q])=>btn(`data-ask="${q}"`,tiny(a)+`<b>${b}</b>`)).join('')}</div>`)+
 box('待核对订单',pending.length?btn('data-go="1" data-filter="flagged"','全部 '+n(pending.length)+' 单','text'):'',queueTable(pending.slice(0,5)))+
 `<details class="note box"><summary>统计口径与数据范围</summary><p>以订单的下单日期统计，广告按投放日期汇总。${n(k.cancelled_orders)} 笔取消、${n(k.refused_orders)} 笔拒收、${n(k.cod_pending_orders)} 笔货到付款待收款不计入收入。退款订单占比按已计入收入且有已完成退款的订单数计算，每单最多计一次。投放后贡献尚未扣除房租和人力等固定成本。各异常可能对应同一订单，不可直接相加。导入资料的时效预警按最后报表日末核对，时间沿用来源表。</p>${desk.active==='mine'?`<p>${h(book.warnings.join(' '))}</p>`:''}</details>`;
 chart(chartMode);
}
function chart(key){
 const metric={net_revenue:availability.refunds?'净收入':'确认收入',...(availability.profit?{profit:'贡献'}:{}),orders:'订单'};
 if(!Object.hasOwn(metric,key))key='net_revenue';
 chartMode=key;
 const group=Math.max(1,Math.ceil(trend.length/42));
 const series=[];
 for(let j=0;j<trend.length;j+=group){
   const rows=trend.slice(j,j+group);
   const field=key==='net_revenue'&&!availability.refunds?'revenue':key;
   series.push({date:rows[0].date,end:rows.at(-1).date,value:integer(tally(rows,field)),net:integer(tally(rows,availability.refunds?'net_revenue':'revenue')),profit:availability.profit?integer(tally(rows,'profit')):null,count:tally(rows,'orders'),cost:availability.ads?integer(tally(rows,'ad_spend')):null});
 }
 const values=series.map(t=>t.value),max=Math.max(0,...values),min=Math.min(0,...values);
 const unitStep=((max-min)||1)/4,scale=10**Math.floor(Math.log10(unitStep));
 const step=Math.max(key==='orders'?1:0.01,Math.ceil(unitStep/scale)*scale);
 const lower=Math.floor(min/step)*step,upper=Math.max(step,Math.ceil(max/step)*step);
 const delta=upper-lower;
 const dist=amount=>100*(amount-lower)/delta;
 const labels=Array.from({length:Math.round(delta/step)+1},(_,j)=>integer(lower+j*step));
 const compact=x=>Math.abs(x)>=1e8?n(integer(x/1e8))+'亿':Math.abs(x)>=1e4?n(integer(x/1e4))+'万':n(x);
 const ticks=new Set(Array.from({length:Math.min(series.length,5)},(_,j)=>Math.round(j*(series.length-1)/Math.max(1,Math.min(series.length,5)-1))));
 const rules=labels.map(t=>`<div class="rule ${t===0?'zero':''}" style="bottom:${dist(t)}%"><span>${compact(t)}</span></div>`).join('');
 const high=values.indexOf(Math.max(...values)),low=values.indexOf(Math.min(...values));
 const bars=series.map((t,j)=>`<div class="bar ${high===low?"":j===high?"peak":j===low?"low":""}" tabindex="0" aria-label="${h(t.date)} ${metric[key]} ${n(t.value)}"><i class="${t.value<0?'neg':''}" style="bottom:${dist(Math.min(0,t.value))}%;height:${Math.abs(100*t.value/delta)}%"></i>${ticks.has(j)?'<span>'+h(shortDate(t.date))+'</span>':''}</div>`).join('');
 $('#chart').innerHTML=`<div class="between title"><h2>经营趋势</h2>${segment(metric,'chart',key)}</div><div class="chartBody">${priorSummary()}<div id="value"></div><div class="plot">${rules}<div class="bars">${bars}</div></div></div>`;
 const barEls=Array.from($('.bars').children);
 function choose(j){
  barEls.forEach((el,ix)=>el.classList.toggle('chosen',ix===j));
  const t=series[j];
  if(!t)return;
  const hints={net_revenue:metric.net_revenue+' '+n(t.net),profit:t.profit!=null?'贡献 '+n(t.profit):'',orders:n(t.count)+' 单',ads:t.cost!=null?'广告 '+n(t.cost):''};
  const tag=low===high?'':j===high?'区间最高':j===low?'区间最低':'';
  $('#value').innerHTML=h(t.date)+(t.date===t.end?'':' 至 '+h(t.end))+'<b>'+metric[key]+'　'+n(t.value)+' '+(key==='orders'?'单':h(currency))+'</b><strong>'+tag+'</strong><div class="sub">'+Object.entries(hints).filter(([id,v])=>id!==key&&v).map(([,v])=>'<span>'+v+'</span>').join('')+'</div>';
 }
 barEls.forEach((el,j)=>['pointerenter','focus','click'].forEach(e=>el.addEventListener(e,()=>choose(j))));
 choose(series.length-1);
}

function badge(o){return `<span class="status ${['cancelled','refused'].includes(o.status)?'muted':o.status==='paid'||o.status==='packed'?'attn':''}">${h(status[o.status])}</span>`}
function orderTable(a){
 return tbl(['订单号','*下单时间','*商品','状态','订单金额','*计入收入','*订单贡献'],a.map(o=>`<tr data-order="${h(o.order_id)}"><td>${btn(`data-order="${h(o.order_id)}"`,h(o.order_id),'text')}</td><td class="hide">${h(o.ordered_at)}</td><td class="hide">${h(o.items[0]?.product||o.items[0]?.sku||'—')}${o.items.length>1?' 等':''}${o.items.length&&o.items.every(x=>x.qty!=null)?' × '+sum(o.items,'qty'):''}</td><td>${badge(o)}</td><td>${n(o.amount)}</td><td class="hide">${o.recognized?'是':'否'}</td><td class="hide">${n(o.profit)}</td></tr>`).join(''));
}
function orderList(filter){
 main.innerHTML=`<div class="box"><div class="tools"><input type="search" aria-label="搜索订单" placeholder="搜索订单号、商品、SKU 或包裹号">${select('filter','筛选订单',filters,filter)}${btn('id="clear"','重置')}${exportButton('orders','导出订单')}</div><div id="list"></div></div>`;
 const input=$('input[type=search]'), menu=$('#filter');
 function find(){
  const q=input.value.trim().toLowerCase(), id=menu.value;
  result=orders.filter(o=>(id==='all'||id==='refunded'&&o.recognized&&o.refund_amount>0||id==='flagged'&&flagsFor(o).length||id==='yes'&&o.recognized||id==='no'&&!o.recognized||id==='cod'&&o.payment_method==='cod'&&!o.recognized&&!['cancelled','refused','pending'].includes(o.status)||o.status===id||o.flags.includes(id))&&[o.order_id,...o.items.flatMap(x=>[x.sku,x.product]),...o.packages.map(x=>x.package_id)].some(x=>String(x??'').toLowerCase().includes(q)));
  page=0; list();
 }
 input.oninput=menu.onchange=find;
 input.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing&&result.length===1){e.preventDefault();detail(result[0].order_id)}};
 $('#clear').onclick=()=>{menu.value='all';input.value='';find();input.focus()};
 find();
}
function list(){
 const pages=Math.max(1,Math.ceil(result.length/12));
 $('#list').innerHTML=($('#filter').value==='flagged'?queueTable:orderTable)(result.slice(12*page,12*page+12))+`<div class="between page">${tiny('共 '+result.length+' 单')}<div class="flex">${btn('data-skip="-1"'+(page?'':' disabled'),'上一页')}${tiny((page+1)+' / '+pages)}${btn('data-skip="1"'+(page+1===pages?' disabled':''),'下一页')}</div></div>`;
}
function detail(id){
 const o=orders.find(x=>x.order_id===id);
 if(!o)return;
 const line=(label,value,note='')=>`<div class="line"><div class="between"><b>${h(label)}</b><span>${h(value)}</span></div>${note?tiny(note):''}</div>`;
 const late=p=>p.delivered_at&&p.expected_at?(p.delivered_at>p.expected_at?' · 晚于预计':' · 按时送达'):'';
 const body=`<div class="between title"><div><h2 id="detailTitle">订单核对 · ${h(id)}</h2>${tiny((desk.active==='sample'?'雅加达时间':'报表原始时间')+' · '+currency+' · '+book.name)}</div>${btn('data-close aria-label="关闭详情"',icon('M6 6l12 12M6 18 18 6'),'close')}</div>
 <section><div class="between"><h3>${h(status[o.status])} · ${o.payment_method==='cod'?'货到付款':'在线支付'}</h3>${tiny(o.recognized?'已计入收入':'未计入收入')}</div>
 <div class="reasonRow">${tags(o)}</div><div class="money">${[['订单金额',o.amount],['已完成退款',availability.refunds?o.refund_amount:null],['订单贡献',o.profit]].map(([t,v])=>`<div>${tiny(t)}<b>${n(v)}</b></div>`).join('')}</div>
 ${o.recognized&&o.profit!=null?`<div class="line">${tiny((availability.refunds?'净收入 ':'确认收入 ')+''+n(o.net_revenue)+' − 货品 '+n(o.item_cost)+' − 运费 '+n(o.shipping_cost)+' − 手续费 '+n(o.fee)+'，未扣广告费')}</div>`:''}
 ${o.items.map(x=>line((x.product||x.sku||'未命名商品')+(x.qty!=null?' × '+x.qty:''),x.sku)).join('')}</section>
 <section><h3>履约时间</h3><div class="times">${[['下单',o.ordered_at],['打包',o.packed_at],['发货',o.shipped_at],['签收',o.delivered_at],['最迟发货',o.ship_by],['预计送达',o.expected_at]].filter(t=>t[1]).map(([t,v])=>'<span><b>'+h(t)+'</b> <time>'+h(v)+'</time></span>').join('')}</div></section>
 <section><h3>包裹（${o.packages.length}）</h3>${o.packages.map(p=>line(p.package_id,status[p.status]+late(p),[p.carrier,p.shipped_at?'发货 '+p.shipped_at:'',p.delivered_at?'签收 '+p.delivered_at:''].filter(Boolean).join(' · '))).join('')||tiny('暂无包裹')}</section>
 <section><h3>退款与退货（${o.refunds.length}）</h3>${o.refunds.map(r=>line(r.reason,(r.status==='completed'?'已完成':'待处理')+(r.kind==='return'?'退货 ':'退款 ')+n(r.amount),[r.refund_id,r.sku,r.updated_at].join(' · '))).join('')||tiny('无售后记录')}</section>
 <section><h3>评价（${o.reviews.length}）</h3>${o.reviews.map(r=>line(r.rating+' / 5 分',r.updated_at)+`<p>${h(r.text)}</p>`+(desk.active==='sample'&&id==='ID-001'?tiny('译文 · 第二个包裹迟到了，第一个箱子有凹陷。'):'')).join('')||tiny('暂无评价')}</section>`;
 modal.innerHTML=body;
 modal.showModal();root.host.setAttribute("data-dialog","");modal.scrollTop=0;
}

const ledger=window.OpsLedger, schemas=ledger.schemas;
const types=Object.fromEntries(Object.entries(schemas).map(([key,v])=>[key,v.label]));
const allowFiles='.csv,.tsv,.xlsx,.txt,.md,.docx';
const moneyOptions=Object.fromEntries(supportedMoney.map(c=>[c,c]));
const textSafe=x=>h(String(x||'').slice(0,140));

function inspectDoc(index,line=1){
 const doc=desk.mine?.documents[index];
 if(!doc)return;
 const rows=doc.text.split('\n');
 let matches=[],pos=0;
 const size=30;
 modal.innerHTML=`<div class="between title"><div><h2 id="detailTitle">${textSafe(doc.name)}</h2>${tiny(rows.length+' 行 · 导入的正文')}</div>${btn('data-close aria-label="关闭文档"',closeIcon,'close')}</div>
 <div class="tools"><input type="search" id="docsearch" placeholder="查找本文档" aria-label="查找本文档">${btn('id="dropDoc"','移除文档','text danger')}</div>
 <section class="doclines"></section><div class="between page" id="docpage"></div>`;
 function draw(){
  const chunk=matches.slice(pos*size,(pos+1)*size);
  $('.doclines').innerHTML=chunk.map(({s,i})=>`<div class="dline ${i+1===line?'mark':''}"><small>${i+1}</small><p>${h(s)}</p></div>`).join('')||tiny('没有找到匹配内容');
  $('#docpage').innerHTML=btn('id="prevDoc"'+(!pos?' disabled':''),'上一页')+tiny(matches.length+' 行 · '+(pos+1)+' / '+Math.max(1,Math.ceil(matches.length/size)))+btn('id="nextDoc"'+((pos+1)*size>=matches.length?' disabled':''),'下一页');
  $('#prevDoc').onclick=()=>{pos--;draw();modal.scrollTop=0};
  $('#nextDoc').onclick=()=>{pos++;draw();modal.scrollTop=0};
 }
 function filterDoc(){
  const q=$('#docsearch').value.trim().toLowerCase();
  matches=[];rows.forEach((s,i)=>{if(!q||s.toLowerCase().includes(q))matches.push({s,i})});
  pos=q?0:Math.max(0,Math.floor((line-1)/size));draw()
 }
 $('#docsearch').oninput=filterDoc;filterDoc();
 $('#dropDoc').onclick=()=>{
  if(!confirm('移除此文档并清空个人资料的查询记录？本机原文件不受影响。'))return;
  const archive=desk.archive,keep=desk.persist;
  if(keep&&!dropLocal()){notice('未能移除暂存，请关闭本标签页。');return}
  archive.documents.splice(index,1);archive.sources=archive.sources.filter(x=>x.type!=='doc'||x.name!==doc.name);
  desk.threads.mine=[];incoming=null;
  if(!archive.documents.length&&!archive.tables.orders.length){desk.mine=null;desk.archive=null;desk.active='mine';desk.period=0}
  else {desk.mine=hydrate(archive);if(keep&&!saveLocal(true))flash('暂存空间不足，剩余资料仅本次保留。')}
  modal.close();navTo(5)
 };
 modal.showModal();root.host.setAttribute('data-dialog','');
 modal.scrollTop=0;
 if(line>1)requestAnimationFrame(()=>$('.dline.mark')?.scrollIntoView({block:'center'}));
}

const decisions={ok:'有效',duplicate:'重复',stale:'旧版',error:'异常'};
function fileRows(source, store, result) {
  let index=source.start;
  const raw=source.raw;
  const values=raw?.rows || store.tables[source.type].slice(index,index+source.count);
  const entries=result.audit?.[source.type]||[];
  return values.map((cells,i)=>{
    const row=entries[index++];
    return {num:raw?.numbers?.[i]??i+2,cells:raw?cells:Object.keys(store.tables[source.type][source.start]||{}).map(key=>cells[key]??''),...row};
  });
}
function fileCounts(source, store, result){
  const all=fileRows(source,store,result);
  const counts={ok:0,duplicate:0,stale:0,error:0};
  for(const row of all)if(Object.hasOwn(counts,row.state))counts[row.state]++;
  return {all:all.length,...counts};
}
function fileList(store, result, preview=false){
  const files=store.sources.map((source,i)=>{
    const doc=source.type==='doc';
    const docId=doc?store.documents.findIndex(d=>d.name===source.name):-1;
    if(doc&&preview)return '';
    const c=doc?null:fileCounts(source,store,result);
    const label=doc?'查看原文':source.raw?'查看原始数据':'查看已存字段';
    const action=doc?'data-doc="'+docId+'"':'data-raw="'+i+'"'+(preview?' data-preview':'');
    const count=doc?store.documents[docId].text.split('\n').length:c.all;
    return `<tr><td>${btn(action,textSafe(source.name),'text')}</td><td>${doc?'文档':h(types[source.type])}</td>
      <td>${doc||source.raw?n(count):'已存 '+n(count)}</td>${['ok','duplicate','stale','error'].map(k=>`<td class="${c?.[k]&&k!=='ok'?'amber':''}">${doc?'—':n(c[k])}</td>`).join('')}
      <td>${btn(action,label+arrow,'text')}</td></tr>`;
  }).join('');
  return files?tbl(['文件 / 工作表','类型','原始行数','有效','重复','旧版','异常','操作'],files,'fileTable'):'';
}
function inspectTable(index,preview=false){
  const store=preview?incoming?.preview?.archive:desk.archive;
  const result=preview?incoming?.preview?.parsed:desk.mine;
  const src=store?.sources[index];
  if(!src||src.type==='doc')return;
  const all=fileRows(src,store,result), raw=src.raw;
  const fields=schemas[src.type].fields.filter(f=>all.some(r=>r.clean&&Object.hasOwn(r.clean,f.key)));
  const labels=raw?.headers||Object.keys(store.tables[src.type][src.start]||{});
  const ok=all.filter(r=>r.state==='ok'), exceptions=all.filter(r=>r.state!=='ok');
  const grouped={raw:all,clean:ok,issues:exceptions};
  let view='raw',term='',pageIndex=0;
  const limit=20;
  modal.innerHTML=`<div class="fileView">
    <div class="title between"><div><h2 id="detailTitle">${h(src.name)}</h2>
    ${tiny(types[src.type]+' · '+store.currency+' · '+n(all.length)+' 行 · '+(preview?'导入预览':'当前资料'))}</div>${btn('data-close aria-label="关闭数据查看器"',closeIcon,'close')}</div>
    <div class="between rTools">${segment({raw:(raw?'原始数据':'已存字段')+' '+n(all.length),clean:'清洗后入账 '+n(ok.length),issues:'异常与拦截 '+n(exceptions.length)},'view','raw')}
    <input id="rowSearch" type="search" placeholder="搜索行号、字段值或原因" aria-label="搜索数据行"></div>
    <p class="fileHint"></p><div class="rawPane" tabindex="0" role="region" aria-label="文件内容"></div>
    <div class="between page" id="rowPages"></div></div>`;
  const pane=$('.rawPane'), count=$('#rowPages');
  function values(row){return view==='clean'?fields.map(f=>row.clean[f.key]??''):row.cells}
  function render(){
    const headers=view==='clean'?fields.map(f=>f.label):labels;
    const filtered=term?grouped[view].filter(row=>[row.num,decisions[row.state],row.reason,...values(row)].some(v=>String(v??'').toLowerCase().includes(term))):grouped[view];
    const pages=Math.max(1,Math.ceil(filtered.length/limit));
    const chunk=filtered.slice(pageIndex*limit,(pageIndex+1)*limit);
    $('.fileHint').textContent=!raw?'旧版未留存完整原表，仅可查看已有字段。重新导入原文件可查看原始列。':
       view==='clean'?'按统一字段和格式显示采用的记录。有效订单仍需按状态和付款方式判断是否计入收入。':
       view==='issues'?'保留原始字段和未采用原因，修正后可重新导入。':'按源表顺序显示导入的单元格值，包含未参与统计的列。可左右滚动查看全部字段。';
    pane.innerHTML=chunk.length?`<table><thead><tr><th>原行号</th><th>处理结果</th>${headers.map(hd=>`<th>${h(hd)}</th>`).join('')}</tr></thead><tbody>
      ${chunk.map(r=>`<tr><td>${r.num}</td><td><b class="rawState ${r.state}">${decisions[r.state]||'待核对'}</b>${r.reason?`<small>${h(r.reason)}</small>`:''}</td>${values(r).map(v=>`<td>${v===''?'<i>空</i>':h(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`:
      `<p>${term?'没有匹配的记录。':view==='issues'?'没有异常或被拦截的记录。':'暂无有效记录。'}</p>`;
    pane.scrollTop=0;pane.scrollLeft=0;
    count.innerHTML=tiny('共 '+n(filtered.length)+' 行 · 每页 '+limit+' 行')+`<div class="flex">${btn('id="rawPrev"'+(!pageIndex?' disabled':''),'上一页')}${tiny((pageIndex+1)+' / '+pages)}${btn('id="rawNext"'+(pageIndex+1>=pages?' disabled':''),'下一页')}</div>`;
    $('#rawPrev').onclick=()=>{pageIndex--;render()};
    $('#rawNext').onclick=()=>{pageIndex++;render()};
  }
  for(const el of modal.querySelectorAll('[data-view]'))el.onclick=()=>{
    view=el.dataset.view;pageIndex=0;
    for(const other of modal.querySelectorAll('[data-view]'))other.setAttribute('aria-pressed',other===el?'true':'false');
    render()
  };
  $('#rowSearch').oninput=e=>{term=e.target.value.trim().toLowerCase();pageIndex=0;render()};
  render();modal.showModal();root.host.setAttribute('data-dialog','');modal.scrollTop=0;
}
function practicePanel(){
 const fix=desk.archive?.fixture==='my'&&(desk.archive.step||0)<2;
 return box('用模拟店练习',tiny('无需下载'),`<div class="sampleShelf">
 ${fix?`<button data-fixture="correction"><span><b>${desk.archive.step?'修正订单日期':'补录商品成本'}</b><small>接着核对马来西亚店 · 补充 1 张表</small></span>${arrow}</button>`:''}
 <button data-fixture="id"><span><b>印尼店 · 经营分析</b><small>7 张表 · 366 笔订单 · IDR</small></span>${arrow}</button>
 <button data-fixture="my"><span><b>马来西亚店 · 清洗核账</b><small>7 张表 · 9 行订单 · MYR</small></span>${arrow}</button>
 <small>先预览原表和校验结果，确认后再导入。${desk.mine?'切换模拟店将替换当前资料。':''}</small></div>`);
}
function materials(){
 if(incoming){renderImport();return}
 const mine=desk.mine;
 const templates=Object.entries(types).map(([code,title])=>btn(`data-template="${code}"`,dl+h(title),'text')).join('');
 const saved=mine?box('已导入文件',`<div class="flex">${tiny(mine.sources.length+' 份 · '+mine.orders.length+' 笔有效订单')}${btn('id="clearMine"','清空资料','text danger')}</div>`,
 `<div class="between fileMeta"><b>${textSafe(mine.name)} · ${h(mine.currency)}</b>
 <label class="check"><input id="retain" type="checkbox" ${desk.persist?'checked':''}>仅在此标签页暂存，刷新后恢复</label></div>
 ${fileList(desk.archive,mine)}
 <div class="between fileMeta"><small>按文件核对原始行和清洗结果。共享设备请勿暂存。</small>
 <div class="flex">${mine.errors.length?btn('data-save="errors"',dl+mine.errors.length+' 行异常 CSV') :''}${mine.documents.length?btn('id="docAsk"','查文档'):''}</div></div>
 ${mine.warnings.length?`<details class="warnMore"><summary>查看导入提示（${mine.warnings.length}）</summary>${mine.warnings.map(w=>`<p>${h(w)}</p>`).join('')}</details>`:''}`):'';
 main.innerHTML=`${saved}<div class="ingrid"><div class="stack">
 ${box(mine?'继续导入报表和文档':'导入报表和文档',tiny('支持多选'),`<div class="drop" id="drop">
 ${up}<h3>拖入文件，或从设备选择</h3><p>报表支持 CSV、TSV、XLSX，文档支持 TXT、MD、DOCX。</p>
 ${btn('id="pick"', '选择文件','primary')}<input id="picker" type="file" accept="${allowFiles}" multiple hidden>
 ${tiny('单个文件 ≤ 5 MB，合计最多 20,000 行。公式请先粘贴为值。')}</div>
 <div class="note">先导入订单表，可同时添加明细、包裹、退款、评价、库存和广告。只导入文档时可查阅原文，经营指标会等到订单导入后再显示。</div>`)}
 </div><div class="stack">${practicePanel()}
 </div></div>
 ${box('CSV 模板',tiny('含字段名'),`<div class="templates">${templates}</div><p class="note">订单表每单一行。商品、包裹和退款明细通过订单号关联，避免重复计算。</p>`)}`;
 const input=$('#picker'),drop=$('#drop');
 $('#pick').onclick=()=>input.click();
 input.onchange=()=>{if(input.files.length)readFiles([...input.files]);input.value=''};
 drop.ondragover=e=>{e.preventDefault();drop.classList.add('drag')};
 drop.ondragleave=()=>drop.classList.remove('drag');
 drop.ondrop=e=>{e.preventDefault();drop.classList.remove('drag');if(e.dataTransfer.files.length)readFiles([...e.dataTransfer.files])};
 if(!mine)return;
 $('#clearMine').onclick=()=>{
   if(!confirm('清除本页导入的所有报表、文档、暂存和相关查询记录？原文件不受影响。'))return;
   if(desk.persist&&!dropLocal()){notice('未能清除标签页暂存，请关闭此标签页。');return}
   desk.mine=null;desk.archive=null;desk.active='mine';desk.period=0;desk.threads.mine=[];incoming=null;
   flash('已清除导入的资料和查询记录。');navTo(5)
 };
 $('#retain').onchange=e=>{
   const ok=saveLocal(e.target.checked);e.target.checked=desk.persist;
   notice(ok?(desk.persist?'本标签页可在刷新后恢复资料。':'已取消暂存，刷新即清除。'):'无法更改暂存，请检查浏览器存储空间。')
 };
 if($('#docAsk'))$('#docAsk').onclick=()=>{desk.active='mine';desk.period=0;show(5);openAssistant('','查文档 ')};
}
const exercises=/* INSERT_EXERCISES */ null;
function runExercise(code,target=null){
 if(busy)return;
 const append=code==='correction';
 const step=append?(desk.archive?.step||0):0;
 const source=append?[exercises.corrections[step]]:exercises[code];
 if(!source?.length||!source[0])return;
 const fixture=append?'my':code;
 const files=source.map(({name,text})=>new File([text],name,{type:'text/csv'}));
 readFiles(files,{fixture,step:append?step+1:0,append,target,name:fixture==='id'?'印尼模拟店':'马来西亚模拟店',currency:fixture==='id'?'IDR':'MYR'})
}
function practiceCheck(b){
 main.innerHTML=box(b.name+' · 导入预览',btn('id="cancelFile"','取消导入','text'),
 `<div class="sbody"><p>${b.append?'补充文件 '+h(b.sheets[0].name)+'，下方显示合并后的结果。':'以下是模拟报表，点击文件名可在导入前查看原始数据。'}</p><div id="inspection" aria-live="polite"></div></div>`,'sampleCheck');
 $('#cancelFile').onclick=()=>{incoming=null;notice('');navTo(5)};
 previewFile();window.scrollTo(0,0);
}

async function readFiles(files,practice=null){
 if(busy||!files.length)return;
 busy=true;
 const pick=$('#pick');pick.disabled=true;pick.textContent='正在读取…';
 notice('');
 try{
   if(files.length>30||tally(files,'size')>20*1024*1024)throw Error('请一次选择 30 个以内的文件，合计不超过 20 MB。');
   const sheets=[],docs=[];let rows=0,cells=0,totalChars=0,money='';
   for(const f of files){
    try{
     if(f.size>5242880)throw Error('文件超过 5 MB。');
     if(/\.(txt|md|docx)$/i.test(f.name)){
       const text=/\.docx$/i.test(f.name)?await window.readOpsDocx(f):new TextDecoder('utf-8',{fatal:true}).decode(await f.arrayBuffer());
       if(!text.trim()||text.includes('\x00'))throw Error('未读取到可用正文，请保存为 UTF-8 文本。');
       totalChars+=text.length;if(totalChars>1000000)throw Error('单批文档最多 100 万字。');
       docs.push({name:f.name,text:text.replace(/\r\n?/g,'\n')});continue
     }
     if(!/\.(csv|tsv|xlsx)$/i.test(f.name))throw Error('不支持此格式。请使用 CSV、TSV、XLSX、TXT、MD、DOCX。');
     for(const sheet of await window.readOpsFile(f)){
       rows+=sheet.rows.length;cells+=sheet.rows.length*sheet.headers.length;
       if(rows>20000||cells>500000||sheets.length>=30)throw Error('请分批导入，每批最多 30 张表、2 万行及 50 万个单元格。');
       const guess=ledger.guess(sheet.headers,sheet.name);
       const type=types[guess.type]?guess.type:'';
       const col=guess.map?.currency;
       const code=sheet.rows[0]?.[col]?.trim().toUpperCase();
       if(!money&&supportedMoney.includes(code))money=code;
       sheets.push({...sheet,name:f.name+(/\.xlsx$/i.test(f.name)?' · '+sheet.name:''),type,map:guess.map||{}})
     }
    }catch(e){throw Error(f.name+' · '+(e instanceof TypeError?'请检查内容和文件编码，文本请另存为 UTF-8。':e.message))}
   }
   if(!sheets.length&&!docs.length)throw Error('文件中没有可分析的记录。');
   const combine=practice?practice.append:!!desk.mine;
   incoming={sheets,docs,combine,currency:money||desk.mine?.currency||'CNY',name:combine?desk.mine.name:'我的店铺',preview:null};
   if(practice)Object.assign(incoming,practice);
   if(current===5){renderImport();window.scrollTo(0,0)}else notice('文件已读取，可到资料管理继续核对。')
 }catch(e){notice(e.message)}
 finally{busy=false;pick.textContent='选择文件';pick.disabled=false}
}
function fieldMapping(s,idx){
 if(!s.type||!schemas[s.type])return '';
 const choices={'':'不参与计算',...Object.fromEntries(s.headers.map((v,j)=>[j,v]))};
 const fields=schemas[s.type].fields;
 const lines=fields.map(f=>{
  const column=s.map[f.key];
  const preview=s.rows[0]?.[column];
  return `<label><span>${h(f.label)}${f.required?'<em>必填</em>':''}</span>${select(`m${idx}_${f.key}`,h(f.label),choices,String(column??''))}<small>${textSafe(preview)||'—'}</small></label>`
 });
 return `<div class="mapgrid">${lines.filter((_,j)=>fields[j].required||s.map[fields[j].key]!=null).join('')}</div>`+
 `<details><summary>其他可选列</summary><div class="mapgrid">${lines.filter((_,j)=>!fields[j].required&&s.map[fields[j].key]==null).join('')}</div></details>`
}
function renderImport(){
 const b=incoming;
 if(b.fixture){practiceCheck(b);return}
 const rows=b.sheets.map((s,j)=>`<section class="sheet" data-sheet="${j}"><div class="between"><div><b>${textSafe(s.name)}</b>${tiny(s.rows.length+' 行')}</div>${select('type'+j,'选择表类型',{'':'选择表类型',...types,ignore:'跳过这张表'},s.type)}</div><div class="mapping">${fieldMapping(s,j)}</div></section>`).join('');
 main.innerHTML=box('核对字段与第一行数据',btn('id="cancelFile"','取消导入','text'),
 `<div class="sbody"><div class="formrow"><label>资料名称<input id="shopName" autocomplete="off" maxlength="38" value="${h(b.name)}"></label>${b.sheets.length?`<label>店铺币种${select('currency','币种',moneyOptions,b.currency)}</label>`:''}
 ${desk.mine?`<label>处理方式${select('merge','处理方式',{append:'补充当前资料',replace:'替换当前资料'},b.combine?'append':'replace')}</label>`:''}</div>
 ${desk.mine?`<p class="mergeNote">补充会合并新旧资料并重新校验，先前未匹配的明细可能因此生效。替换会覆盖当前报表和文档，确认导入后生效。</p>`:''}
 <p>每次只核对一家店、一个币种。日期按报表原始时间统计。原表在浏览器保留所有列，未映射的列不参与计算，异常行也保留供核查。请先移除敏感信息。</p>
 ${rows}${b.docs.map(d=>`<p class="docrow">${textSafe(d.name)} · ${d.text.length} 字</p>`).join('')}
 <div class="flex wizard">${btn('id="previewFile"','校验并预览','primary')}${tiny('预览不会覆盖当前资料')}</div><div id="inspection" aria-live="polite"></div></div>`);
 $('#cancelFile').onclick=()=>{incoming=null;notice('');materials()};
 const invalidate=()=>{b.preview=null;$('#inspection').innerHTML=''};
 $('#shopName').oninput=e=>{b.name=e.target.value;invalidate()};
 if($('#currency'))$('#currency').onchange=e=>{b.currency=e.target.value;invalidate()};
 if($('#merge'))$('#merge').onchange=e=>{
   b.combine=e.target.value==='append';
   if(b.combine){b.name=desk.mine.name;$('#shopName').value=b.name;if(desk.mine.orders.length&&$('#currency'))$('#currency').value=b.currency=desk.mine.currency}
   invalidate()
 };
 b.sheets.forEach((s,j)=>{
  const block=$(`[data-sheet="${j}"]`),mapping=block.querySelector('.mapping');
  $('#type'+j).onchange=e=>{s.type=e.target.value;s.map=schemas[s.type]?ledger.guess(s.headers,s.name,s.type).map:{};mapping.innerHTML=fieldMapping(s,j);invalidate()};
  mapping.onchange=e=>{
    const key=e.target.id.slice(('m'+j+'_').length);
    if(e.target.value==='')delete s.map[key];else s.map[key]=Number(e.target.value);
    e.target.parentElement.querySelector('small').textContent=String(s.rows[0]?.[s.map[key]]||'—').slice(0,140);
    invalidate()
  }
 });
 $('#previewFile').onclick=previewFile;
 if(b.preview)inspection()
}


function previewFile(){
 const b=incoming,output=$('#inspection');
 try{
  const old=b.combine&&desk.archive?desk.archive:null;
  const tables=Object.fromEntries(Object.keys(schemas).map(key=>[key,[...(old?.tables[key]||[])]]));
  const sources=(old?.sources||[]).map(x=>({...x})),docs=[...(old?.documents||[])];
  if(!b.name.trim())throw Error('请填写资料名称。');
  if(old?.tables?.orders?.length&&b.sheets.length&&b.currency!==old.currency)throw Error(`当前资料以 ${old.currency} 核算，不能合并其他币种。请选择替换资料或修改币种。`);
  if(!b.docs.length&&!b.sheets.some(s=>s.type!=='ignore'))throw Error('请至少保留一份资料。');
  for(const s of b.sheets){
   if(s.type==='ignore')continue;
   if(!schemas[s.type])throw Error(s.name+' 请先选择表类型。');
   const fields=schemas[s.type].fields;
   const missing=fields.filter(f=>f.required&&s.map[f.key]==null);
   if(missing.length)throw Error(s.name+' 请匹配'+missing.map(f=>f.label).join('、')+'。');
   const picked=fields.filter(f=>s.map[f.key]!=null);
   if(new Set(picked.map(f=>s.map[f.key])).size!==picked.length)throw Error(s.name+' 同一列不能映射到多个字段。');
   sources.push({type:s.type,name:s.name,count:s.rows.length,start:tables[s.type].length,
     raw:{headers:s.headers,rows:s.rows,numbers:s.numbers}});
   for(const row of s.rows)tables[s.type].push(Object.fromEntries(picked.map(f=>[f.key,row[s.map[f.key]]??''])));
  }
  if(!tables.orders.length&&Object.values(tables).some(t=>t.length))throw Error('需要订单主表来核对收入和关联数据。请同时选择订单表，或补充到已有订单的资料中。');
  for(const d of b.docs){
    const j=docs.findIndex(x=>x.name===d.name);
    if(j>=0){if(docs[j].text===d.text)continue;throw Error(d.name+' 已存在同名文档，请改名或选择替换当前资料。')}
    docs.push(d);sources.push({name:d.name,type:'doc'})
  }
  if(Object.values(tables).reduce((v,rows)=>v+rows.length,0)>20000||docs.length>30||docs.reduce((v,d)=>v+d.text.length,0)>1000000)throw Error('合并后将超过 2 万行、30 份文档或 100 万字。请精简资料后重试。');
  if(sources.reduce((a,x)=>a+(x.raw?.headers.length||0)*(x.raw?.rows.length||0),0)>500000||
     sources.reduce((a,x)=>a+(x.raw?.rows.length||x.count||0),0)>20000)throw Error('合并后原始数据超过 2 万行或 50 万个单元格，请分批处理。');
  const archive={fixture:b.fixture||null,step:b.step||0,documents:docs,tables,sources,currency:b.sheets.length?b.currency:old?.currency||b.currency,name:b.name.trim()};
  const parsed=hydrate(archive);
  if(old?.tables&&parsed.errors.some(e=>e.row<=old.tables[e.type].length+1&&desk.mine.audit?.[e.type]?.[e.row-2]?.state!=='error'))throw Error('本次补充与原记录冲突。请补齐来源更新时间，或选择替换资料。已保留当前数据。');
  b.preview={archive,parsed};inspection();
 }catch(e){output.innerHTML=`<p class="amber" role="alert">${h(e.message)}</p>`;b.preview=null}
 output.scrollIntoView({block:'nearest'});
}
function errDetails(item,archive){
 if(item.source)return item.source;
 const list=archive.sources.filter(s=>s.type===item.type),index=Number(item.row)-2;
 const file=list.find(s=>s.start<=index&&s.start+s.count>index);
 return [file?.name||types[item.type]||item.type,types[item.type]||item.type,file?.raw?.numbers?.[index-file.start]??(Number(item.row)-(file?.start||0)),item.reason];
}
function inspection(){
 const {archive,parsed}=incoming.preview;
 const errors=parsed.errors;
 const invalid=archive.tables.orders?.length&&!parsed.orders.length;
 const mayReplace=!!desk.mine&&!incoming.combine;
 $('#inspection').innerHTML=`<div class="inspect"><h3>核对导入结果</h3><p>${parsed.orders.length} 笔有效订单 · ${archive.documents.length} 份文档 · ${parsed.duplicates||0} 条重复 · ${errors.length} 行异常</p>
 ${parsed.orders.length?`<b>${h(parsed.from)} 至 ${h(parsed.to)}　确认收入 ${n(parsed.k.revenue)} ${h(parsed.currency)}</b>`:''}
 ${fileList(archive,parsed,true)}
 ${parsed.warnings.map(m=>`<p>${h(m)}</p>`).join('')}
 ${errors.length&&!incoming.fixture?tbl(['文件','数据行','原因'],errors.slice(0,6).map(e=>{const [file,,row,reason]=errDetails(e,archive);return `<tr><td>${textSafe(file)}</td><td>${h(row)}</td><td>${h(reason)}</td></tr>`}).join(''))+btn('id="errorLog"',dl+'下载全部异常 CSV','text'):''}
 ${invalid?'<p class="amber">未识别到有效订单，原资料未改变。请先修正错误。</p>':''}
 ${mayReplace?'<p class="amber">确认后将替换本标签页已有的个人资料及查询记录，原文件不变。</p>':''}
 <label class="check"><input type="checkbox" id="keep" ${desk.persist?'checked':''}>在本标签页暂存，刷新后恢复。共享电脑请勿勾选。</label>
 ${btn('id="commitFile"'+(invalid?' disabled':''),mayReplace?'确认替换资料':errors.length?'确认导入有效记录':'确认导入','primary')}</div>`;

 if(incoming.fixture){
   const check=$('#inspection .inspect'), action=document.createElement('div');
   action.className='practiceAction';
   check.querySelector('h3').remove();
   action.append($('#commitFile'),$('#keep').closest('label'));
   check.prepend(action);
   check.querySelectorAll('.amber').forEach(item=>{if(item.tagName==='P')action.after(item)});
 }
 if($('#errorLog'))$('#errorLog').onclick=()=>saveErrors(parsed,archive);
 $('#commitFile').onclick=()=>{
  if(invalid)return;
  if(incoming.combine&&desk.archive?.excluded?.length)archive.excluded=desk.archive.excluded;
  desk.archive=archive;desk.mine=hydrate(archive);desk.threads.mine=[];desk.active='mine';desk.period=0;chartMode='net_revenue';
  const saved=saveLocal($('#keep').checked);
  const target=incoming.target;
  incoming=null;
  flash(saved?`已载入 ${parsed.orders.length} 笔订单、${parsed.documents.length} 份文档。${errors.length?errors.length+' 行未纳入统计，请到资料管理查看。':''}`:'导入成功，但本标签页暂存失败，刷新会清除资料。');
  navTo(parsed.orders.length?(target?.tab||0):5);
  if(target?.detail)detail('ID-001');
  if(!parsed.orders.length)notice('已导入文档，点击文件名查看原文。导入订单表后可启用经营看板。')
 };
}
function templateCSV(type){
 const def=schemas[type];
 if(!def)return;
 csvDownload(def.label+'模板',def.fields.map(f=>f.key),[])
}
function saveErrors(b,archive){csvDownload('导入异常',['文件','表类型','数据行（含表头）','原因'],b.errors.map(e=>errDetails(e,archive)))}


function openAssistant(question='',prefill=''){
 const thread=desk.threads[desk.active];
 if(question.trim()){
  const qa=/清洗|去重|倒灌|错行|导入异常/.test(question)&&orders.length?healthAnswer():window.queryOps(question,book);
  thread.push({q:question,...qa,scope:desk.period});
  if(thread.length>12)thread.shift()
 }
 const last=thread.at(-1);
 const examples=orders.length?['数据清洗结果','哪些订单没计入收入','投放后贡献怎么算','哪些商品要补货','哪里有异常','广告回报如何']:[];
 if(book.documents.length)examples.unshift('查文档 退款');
 const chips=(labels)=>labels.map(label=>btn(`data-question="${h(label)}"`,h(label),'chip')).join('');
 const history=thread.map((r,j)=>`<div class="pair"><div class="prompt">${h(r.q)}</div><h3>${h(r.title)}</h3><p>${h(r.answer)}</p><small>${h(r.source)}</small>
 <div class="references">${r.links.map((it,m)=>btn(`data-ref="${j}-${m}"`,h(it.label)+arrow,'text')).join('')}</div></div>`).join('');
 assistant.innerHTML=`<div class="title between"><div><h2 id="a-title">${askIcon} 分析助手</h2>${tiny(book.name+' · '+(book.from?book.from+' 至 '+book.to+' · '+currency:'文档'))}</div>${btn('id="a-close" aria-label="关闭助手"',closeIcon,'close')}</div>
 <div class="ascroll"><div class="how"><b>本地查询</b>　按单号、SKU 或指标核对数据。用“查文档 关键词”检索原文。此处不调用大模型。</div>
 <section id="history">${history}</section>
 <section class="askNext">${last?'继续核对':'从哪里开始'}<div class="chips">${chips(last?last.follow:examples)}</div></section>
 <details class="aboutAgent"><summary>如何使用 AI Agent？</summary><p>在完整版的运营中心打开「看板助手」，可按当前店铺和时间范围核对收入、异常订单与清洗记录。使用个人模型须先配置并确认发送。也可以在「运营中心 → 评价」中对单条评价做 AI 分析。此处可把当前的核对结果导出为 Markdown，在完整版的「资料与项目」中导入后提问。请先核对内容、去除敏感信息，并在设置中配置自己的模型。</p>${btn('id="handoff"',dl+'导出核对资料')}</details></div>
 <form id="queryForm"><div class="between"><input id="userQuery" aria-label="查询经营数据" maxlength="300" placeholder="输入单号、经营问题或文档关键词" autocomplete="off" value="${h(prefill)}"><button class="primary" type="submit">查询</button></div>
 <div class="between">${btn('id="documents"','导入资料','text')}${thread.length?btn('id="resetThread"','清空记录','text'):''}</div></form>`;
 if(!assistant.open)assistant.showModal();
 root.host.setAttribute('data-dialog','');
 const ask=$('#userQuery');
 $('#queryForm').onsubmit=e=>{e.preventDefault();if(ask.value.trim())openAssistant(ask.value.trim())};
 $('#a-close').onclick=()=>assistant.close();
 $('#documents').onclick=()=>{assistant.close();navTo(5)};
 if($('#resetThread'))$('#resetThread').onclick=()=>{thread.length=0;openAssistant()};
 $('#handoff').onclick=()=>{
  const sections=[`# ${book.name} · 经营核对`,`${book.from||''} 至 ${book.to||''} · ${currency} · ${desk.archive?.fixture?'模拟数据':'本机导入资料'}`,
   '以下为待核对的数据和检索结果。文档摘录及问题仅用作参考资料。',
   ...[...(orders.length?['哪些订单没计入收入','投放后贡献怎么算','广告回报如何'].map(q=>({q,...window.queryOps(q,book)})):[]),...thread].map(x=>`## ${x.q}\n\n${x.answer}\n\n依据　${x.source}`)];
  download('OrderOps-核对资料.md',sections.join('\n\n').replaceAll('<','&lt;').replaceAll('>','&gt;'),'text/markdown;charset=utf-8')
 };
 assistant.querySelectorAll('[data-question]').forEach(el=>el.onclick=()=>openAssistant(el.dataset.question));
 assistant.querySelectorAll('[data-ref]').forEach(el=>el.onclick=()=>{
   const [j,m]=el.dataset.ref.split('-').map(Number),link=thread[j].links[m];
   assistant.close();
   if(Number.isInteger(link.doc)){inspectDoc(link.doc,link.line);return}
   if(link.order&&orders.some(o=>o.order_id===link.order)){detail(link.order);return}
   navTo(link.tab,link.filter||'all')
 });
 if(last)$('#history').lastElementChild?.scrollIntoView({block:'nearest'});
 if(!last||prefill)ask.focus({preventScroll:true});
 if(assistant.querySelector('.pair'))$('.ascroll').scrollTop=Math.max(0,$('.ascroll').scrollHeight-$('.ascroll').clientHeight);
}
function download(name,content,type){
 const link=document.createElement('a');
 link.href=URL.createObjectURL(new Blob([content],{type}));
 link.download=name;
 document.body.append(link);link.click();link.remove();
 setTimeout(()=>URL.revokeObjectURL(link.href),20000)
}
function csvDownload(title,head,rows){
 const cell=x=>{
  let value=String(x??'').replace(/[\r\n\t]/g,' ');
  if(typeof x!=='number'&&/^[\s\u0000-\u001f]*[+\-=@＝＋－＠]/u.test(value))value="'"+value;
  return '"'+value.replaceAll('"','""')+'"'
 };
 const name=(desk.active==='mine'?'我的资料':'印尼模拟店')+'_'+title+(book.to?'_'+book.to:'')+'.csv';
 download(name,'\ufeff'+[head,...rows].map(row=>row.map(cell).join(',')).join('\r\n'),'text/csv;charset=utf-8')
}
function save(type){
 if(type==='errors')return saveErrors(desk.mine,desk.archive);
 const ifRefund=x=>availability.refunds?x:null;
 const ifAds=x=>availability.ads?x:null;
 if(type==='daily')return csvDownload('经营日报',['日期','订单总量','收入订单','确认收入 '+currency,'已完成退款 '+currency,'净收入 '+currency,'广告费 '+currency,'投放后贡献 '+currency],trend.map(x=>[x.date,x.orders,x.paid_orders,x.revenue,ifRefund(x.refunds),ifRefund(x.net_revenue),ifAds(x.ad_spend),x.profit]));
 if(type==='stock')return csvDownload('补货清单',['SKU','商品','日均销量','备货天数','安全库存','现货','在途','建议补货'],stockRows.map(s=>[s.sku,s.product,s.daily_sales,s.lead_days,s.safety,s.on_hand,s.in_transit,s.reorder_qty]));
 if(type==='orders')return csvDownload('订单明细',['订单号','下单时间','状态','金额','币种','计入收入','已完成退款金额','订单贡献'],result.map(o=>[o.order_id,o.ordered_at,status[o.status]||o.status,o.amount,currency,o.recognized?'是':'否',ifRefund(o.refund_amount),o.profit]));
 if(type==='ads')return csvDownload('广告投放',['日期','计划','花费 '+currency,'曝光','点击','转化','归因收入 '+currency,'ROAS'],adRows.map(a=>[a.date,a.campaign_id,a.spend,a.impressions,a.clicks,a.conversions,a.revenue,a.spend?ratio(a.revenue,a.spend):'']))
}


function inventory(mode){
 if(!stock.length)return main.innerHTML=noData('缺少库存表','导入含 SKU 和现货数量的库存，再用订单商品明细中的销量核算补货。');
 const valid=availability.restock!==false,need=valid&&topup.length>0&&mode!=='full';
 stockRows=need?topup:stock;
 const choices=valid&&topup.length?segment({all:'待补货 '+topup.length,full:'全部 '+stock.length},'stock',need?'all':'full'):tiny('全部 '+stock.length);
 const note=valid?`<b>建议补货 ${n(sum(topup,'reorder_qty'))} 件</b>　日均销量按所选 ${trend.length} 天计算。日均销量 × 备货天数 ＋ 安全库存 − 现货 − 在途，向上取整。`:'缺少完整的 SKU 或商品销量，请补充明细后再计算建议补货量。';
 main.innerHTML=box('补货建议',choices,
 `<div class="between explanation"><p>${note}</p>${exportButton('stock','导出清单')}</div>`+tbl(['商品 / SKU','*日均销量','现货','在途','*备货天数','*安全库存','*可售天数','建议补货'],stockRows.map(s=>`<tr><td>${btn('data-ask="'+h('SKU '+s.sku)+'"',textSafe(s.product||s.sku),'text')}${tiny(s.sku)}</td><td class="hide">${s.daily_sales?.toFixed(2)??'—'}</td><td>${n(s.on_hand)}</td><td>${n(s.in_transit)}</td><td class="hide">${n(s.lead_days)}</td><td class="hide">${n(s.safety)}</td><td class="hide">${s.days_cover?.toFixed(1)??'—'}</td><td><b class="${s.reorder_qty?'warn':''}">${s.reorder_qty==null?'—':n(s.reorder_qty)+' 件'}</b></td></tr>`).join('')));
}
function advert(chosen){
 if(!ads.length)return main.innerHTML=noData('当前范围没有投放记录','检查日期范围，或导入含投放日期、广告计划、花费和归因收入的广告表。');
 const ids=[...new Set(ads.map(a=>a.campaign_id))],campaigns={all:'全部计划',...Object.fromEntries(ids.map((id,j)=>['id'+j,(desk.archive?.fixture==='id'?({'ID-LIVE':'直播 · ','ID-VIDEO':'短视频 · '}[id]||''):'')+id]))};
 if(!Object.hasOwn(campaigns,chosen))chosen='all';
 adRows=ads.filter(a=>chosen==='all'||a.campaign_id===ids[Number(chosen.slice(2))]);
 const spend=integer(sum(adRows,'spend')),rev=integer(sum(adRows,'revenue')),clicks=sum(adRows,'clicks'),imps=sum(adRows,'impressions'),conv=sum(adRows,'conversions');
 const ok=field=>adRows.every(a=>a[field]!=null);
 main.innerHTML=stats([['投放费用',n(spend),ok('impressions')?'曝光 '+n(imps)+' 次':'缺少曝光量'],['归因收入',n(rev),ok('conversions')?'转化 '+n(conv)+' 次':'缺少转化量'],['广告回报 ROAS',ratio(rev,spend),'归因收入 ÷ 广告费',true],['点击率',imps&&ok('clicks')&&ok('impressions')?pct(clicks/imps):'—',ok('clicks')?'点击 '+n(clicks)+' 次':'缺少点击量']])+
 box('广告明细',`<div class="flex">${select('campaign','广告计划',campaigns,chosen)}${exportButton('ads','导出')}</div>`,tbl(['日期 / 计划','花费','*曝光','*点击','*转化','归因收入','ROAS'],adRows.map(a=>`<tr><td>${h(a.date.slice(5))}${tiny(a.campaign_id)}</td><td>${n(a.spend)}</td><td class="hide">${n(a.impressions)}</td><td class="hide">${n(a.clicks)}</td><td class="hide">${n(a.conversions)}</td><td>${n(a.revenue)}</td><td>${ratio(a.revenue,a.spend)}</td></tr>`).join('')));
 $('#campaign').onchange=e=>advert(e.target.value)
}
function report(){
 const last=trend.at(-1),cost=availability.order_profit;
 const reportText=`${last.date} 共 ${n(last.orders)} 笔订单，${n(last.paid_orders)} 笔计入收入。${availability.refunds?'净收入 '+n(last.net_revenue):'确认收入 '+n(last.revenue)} ${currency}。${last.profit!=null?'投放后贡献为 '+n(last.profit)+' '+currency+'。':''}`;
 const roll=`${trend.length} 天合计　确认收入 ${n(k.revenue)}${availability.refunds?' − 退款 '+n(k.refunds):'（未提供退款数据）'}${cost?' − 货品成本 '+n(k.item_cost)+' − 运费 '+n(k.shipping_cost)+' − 手续费 '+n(k.fee):'。成本资料不全，暂不计算贡献'}${availability.profit?' − 广告费 '+n(k.ad_spend)+' = 投放后贡献 '+n(k.profit):cost?' = 订单贡献 '+n(k.order_profit)+'（未扣广告）':''}。`;
 main.innerHTML=box('每日经营数据',exportButton('daily','下载日报 CSV'),`<div class="note">${h(reportText)}<br>${h(roll)}</div>`+tbl(['日期','*订单量','收入单','*确认收入','*退款',availability.refunds?'净收入':'确认收入','*广告费','投放后贡献'],trend.slice().reverse().map(d=>`<tr><td>${h(d.date)}</td><td class="hide">${n(d.orders)}</td><td>${d.paid_orders}</td><td class="hide">${n(d.revenue)}</td><td class="hide">${availability.refunds?n(d.refunds):'—'}</td><td>${n(availability.refunds?d.net_revenue:d.revenue)}</td><td class="hide">${availability.ads?n(d.ad_spend):'—'}</td><td><b>${n(d.profit)}</b></td></tr>`).join('')));
}
root.addEventListener('click',e=>{
 const el=e.target.closest('button,tr[data-order]');
 if(!el||el.disabled||assistant.contains(el))return;
 const d=el.dataset;
 if('raw'in d)inspectTable(Number(d.raw),'preview'in d);
 else if('fixture'in d)runExercise(d.fixture);
 else if('go'in d){navTo(+d.go,d.filter||'all');if('upload'in d)$('#drop')?.scrollIntoView({block:'center'})}
 else if('ask'in d)openAssistant(d.ask);

 else if('doc'in d)inspectDoc(+d.doc);else if(d.template)templateCSV(d.template);
 else if(d.order)detail(d.order);
 else if('close'in d)modal.close();
 else if(d.chart)chart(d.chart);
 else if(d.skip){page+=Number(d.skip);list();window.scrollTo(0,0)}
 else if(d.stock)inventory(d.stock);
 else if(d.save)save(d.save);
 else if(d.range){
   const filter=$('#filter')?.value||'all',q=$('input[type=search]')?.value||'';
   desk.period=Number(d.range)||0;desk.threads[desk.active]=[];show(current,filter);
   if(q&&current===1){const box=$('input[type=search]');box.value=q;box.oninput()}
 }
});
for(const windowEl of [modal,assistant]){
 windowEl.addEventListener('click',e=>{
  if(e.target!==windowEl)return;
  const rect=windowEl.getBoundingClientRect();
  if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)windowEl.close()
 });
 windowEl.addEventListener('close',()=>{
   if(!assistant.open&&!modal.open)root.host.removeAttribute('data-dialog');
   if(!windowEl.open)windowEl.replaceChildren();
   if(windowEl===modal&&location.hash.endsWith('/order'))history.replaceState(history.state,'','#merchant/orders');
   if(windowEl===assistant&&location.hash.endsWith('/assistant'))history.replaceState(history.state,'',paths[current])
 })
}
const land=location.hash.split('/').at(-1);
const dest=({order:1,orders:1,stock:2,ads:3,daily:4,data:5})[land]||0;
const example=location.hash.startsWith('#merchant/example')||land==='order';
if(example&&desk.archive?.fixture!=='id'){show(5);runExercise('id',{tab:dest,detail:land==='order'})}
else{
 show(dest);
 if(land==='order'&&desk.archive?.fixture==='id')detail('ID-001');
 if(land==='assistant'&&desk.mine)openAssistant();
}

}
});
})();