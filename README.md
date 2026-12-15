# OrderOps · 经营看板与订单核对

[打开网站](https://moxianyu6975-cpu.github.io/) · [查看清洗案例](https://moxianyu6975-cpu.github.io/cleaning.html) · [下载练习报表](https://moxianyu6975-cpu.github.io/OrderOps-MYR.zip)

一张订单表有 9 行，为什么只有 2 单计入收入？OrderOps 可以逐行查看判断依据，补入成本或更正日期后重新计算看板。网页在浏览器中运行，无需注册或设置模型密钥。

## 第一次使用

1. 从首页点「进入运营中心」，工作区默认为空。
2. 选择「马来西亚店 · 清洗核账」。点开 01 订单表，分别查看原始数据、清洗后入账和异常与拦截。9 行中保留 5 条，另外有 1 条重复、1 条过旧、2 条错误。
3. 确认导入，查看经营概览。回到「资料管理」，依次补成本、修正订单日期，每次先预览再确认。

| 操作 | 净收入（MYR） | 投放后贡献（MYR） |
| --- | ---: | ---: |
| 导入首批七张表 | 170 | 缺成本，暂不计算 |
| 补齐成本 | 170 | 60 |
| 更正订单日期 | 210 | 78 |

清空练习资料后，可另选印尼模拟店，核对拆包、部分退款、库存与广告，导出经营日报。印尼练习表使用模拟数据，金额以印尼盾计。

## 使用自己的资料

支持 CSV、TSV、XLSX 报表和 TXT、MD、DOCX 文档。先用脱敏副本核对表头、日期、币种和原始行。已有资料时追加文件默认选择补充，主动选择替换并确认才会覆盖。

公开版通过本地规则计算和检索，文件内容留在当前浏览器中。不要向仓库提交真实报表。使用共享电脑时请关闭本机暂存并在离开前清空资料。Python 服务、用户账号、私有数据库和付费模型均未随此站点发布。

## 本地运行与修改

下载仓库后可直接打开 `index.html`。也可在仓库根目录执行 `python -m http.server 8080 --bind 127.0.0.1`，访问 [本地首页](http://127.0.0.1:8080/)。

- [src/merchant.js](src/merchant.js) 包含表格读取、校验去重、经营计算、原始行查看与分析助手。
- [src/merchant.css](src/merchant.css) 管理运营中心样式。
- [src/exercises.json](src/exercises.json) 和 [src/snapshot.json](src/snapshot.json) 提供练习表和演示快照。
- `src/shell.html.in` 包含页面模板、已构建的历史案例组件和内嵌附件。
- `cleaning.html` 和 `OrderOps-MYR.zip` 是独立清洗案例与合成练习包。

修改源文件后使用 Python 3.9 或更新版本运行以下命令。构建只用标准库，生成的首页可离线打开。

```sh
python build.py
python build.py --check
```

提交时请同步更新 `index.html`。GitHub Pages 直接从 `main` 分支根目录发布。

## 资料来源与使用范围

案例和依赖的来源、改动、署名及许可见 [第三方声明](THIRD_PARTY.md)。Olist 历史订单案例及其派生资料适用 CC BY-NC-SA 4.0。
