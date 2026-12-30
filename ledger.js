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

  // Parse bundled examples with the same CSV reader as local uploads.
  window.readOpsExample = ({name,text}) => {
    const out=tables();
    delimited(new TextEncoder().encode(text),false,out.sheet(name.replace(/\.csv$/i,'')));
    return out.result()[0];
  };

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
    "impressions": "展示量|展示次数|曝光|曝光次数|展现量|展现数|曝光数|impression|views",
    "clicks": "点击次数|点击数|点击|click",
    "conversions": "转化数|转化次数|成交订单数|订单数|conversion|purchases|orders",
    "revenue": "归因销售额|广告收入|成交金额|归因成交金额|广告成交金额|转化金额|attributed revenue|attributed sales|conversion value|sales|gross revenue",
    "review_id": "评价ID|评价单号|评论ID|评论编号|评价号|review no|comment id",
    "rating": "星级|评价星级|评价分数|评价评分|分数|review score|score|stars|star rating",
    "text": "评论内容|评价|评论|买家评价|评价正文|review|review text|review comment message|comment|content|review content",
    "item_cost": "货品总成本|商品成本合计|采购总成本|goods cost|product cost|订单商品成本|商品总成本|订单货品成本|货品成本|商品成本|成本合计|total item cost|total cost of goods|cost of goods sold|cogs|total goods cost",
    "refund_amount": "已退款金额|已完成退款|已完成退款合计|退款总额|refund total|total refunded|退款金额|已退金额|累计退款金额|完成退款金额|退款合计|completed refund|refunded amount|order refund amount"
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
    if(currency==='IDR'){
      if(/^\d{1,3}\.\d{3}$/.test(text))fail('千位点含义不明，请改成无分隔符的整数，或用 125.000,00 表示 125000');
      if(/^(?:\d{1,3}(?:\.\d{3})+|\d+),\d{1,2}$/.test(text)||/^\d{1,3}(?:\.\d{3}){2,}$/.test(text))
        text=text.replaceAll('.','').replace(',','.');
    }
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
          const text=clean(raw[f.key])||clean(raw._carry?.[f.key]);
          if (!text) {
            if (f.required) fail('必填');
            continue;
          }
          obj[f.key]=parseValue(type,f.key,text,currency);
        }
        label='';
        // The previous total applies only to its original quantity and unit price.
        // Compare parsed cents, so a formatting-only correction keeps that total.
        if (type==='orders' && raw._carry?.item_cost && raw._previous!=null) {
          const previous=rawRows[raw._previous];
          const oldValue=key=>clean(previous[key])||clean(previous._carry?.[key]);
          if ((clean(raw.qty) && obj.qty!==Number(oldValue('qty'))) ||
              (clean(raw.unit_cost) && (!oldValue('unit_cost') || obj.unit_cost!==cents(oldValue('unit_cost'),currency)))) {
            delete obj.item_cost;
          }
        }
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
          audit[entry.row-2]={state:'stale',winner:collision?null:candidates[0].row,reason:collision?'版本较早，且最新记录有冲突':'同一编号已有更新的记录'};
        }
        else if (collision || signature(entry)!==base) conflict(entry);
        else if (entry!==candidates[0]) {
          ctx.duplicates++;
          audit[entry.row-2]={state:'duplicate',winner:candidates[0].row,reason:'同一编号的相同记录只采用一次'};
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
    const locked=new Map(opts.costLocks||[]),costLocks=[];
    let incompleteSku=false;
    for (const order of data.orders) {
      const flags=new Set();
      const priorAlerts=totals.alerts;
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
      const detailCosts=order.items.length>0;
      if (!detailCosts && (order.product || order.sku || order.unit_cost!=null)) {
        order.items.push({sku:order.sku||'',product:order.product||'',qty:order.qty??null,unit_cost:order.unit_cost??null});
      }
      const missing=[];
      let cost=order.items.length ? 0 : null;
      for (const line of order.items) {
        line.product ||= stockBySku.get(line.sku)?.product||line.sku||'';
        if(line.unit_cost==null && line.sku && (detailCosts || order.item_cost==null)){
          const key=JSON.stringify([order.order_id,line.line_id||'',line.sku]);
          line.unit_cost=locked.get(key)??stockBySku.get(line.sku)?.unit_cost??null;
          if(line.unit_cost!=null){
            costLocks.push([key,line.unit_cost]);
            line.cost_source='首次关联库存单价';
          }
        }
        if (line.unit_cost==null || line.qty==null) cost=null;
        else if (cost!=null) cost=safeNumber(cost+line.unit_cost*line.qty);
        if (recognized && line.sku && line.qty) sales.set(line.sku,(sales.get(line.sku)||0)+line.qty);
      }
      if (recognized && (!order.items.length || order.items.some(i=>!i.sku||!i.qty))) incompleteSku=true;
      if (detailCosts && order.item_cost!=null && cost!==order.item_cost)
        notes.add('有商品明细的订单使用明细核算，缺少成本时需补全明细。');
      if (!detailCosts && order.item_cost!=null) cost=order.item_cost;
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
        refund_amount:fromCents(deducted),flags:[...flags],alert_count:totals.alerts-priorAlerts,missing_costs:missing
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
      const plan=window.OpsDecisions.supply(sold,lead,days,s);
      if(!plan)fail('补货数量超出计算范围，请检查销量与备货天数。');
      const reorder=plan.target;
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
      margin:availability.profit && totals.net_revenue>0 ? ratio(totals.order_profit-totals.ad_spend,totals.net_revenue) : null,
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
    return {k,orders,stock,ads,trend,...ctx,from,to,asOf,days,currency,availability,costLocks};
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

