# OrderOps 浏览器版第三方声明

本页列出随网页分发的示例资料、软件组件及相应许可。各项许可分别适用于所注明的内容。复制网页或拆分其中的资源时，请一并保留适用的来源说明和许可文本。

## 示例资料

### 巴西订单与评价

来源为 Olist 发布的 [Brazilian E-Commerce Public Dataset by Olist](https://www.kaggle.com/datasets/olistbr/brazilian-ecommerce)，采用 [CC BY-NC-SA 4.0 署名、非商业性使用、相同方式共享](https://creativecommons.org/licenses/by-nc-sa/4.0/)。

本页按品类汇总了 2017 年的送达日期，筛选了 2017 年 11 月的评价记录，并选取了个别订单和评价供核对。派生表只保留部分字段，日期格式已统一。页面含中文说明和译文。上述派生资料沿用 CC BY-NC-SA 4.0。未经另行授权，请勿将这部分资料用于商业用途。分享改编资料时，请注明 Olist、来源、所作修改和相同许可。

### 英国零售统计

英国国家统计局（Office for National Statistics）于 2024 年 9 月 20 日发布 [Retail sales, Great Britain: August 2024](https://www.ons.gov.uk/businessindustryandtrade/retailindustry/bulletins/retailsales/august2024)。本页收录当期 [原始 PDF](https://www.ons.gov.uk/businessindustryandtrade/retailindustry/bulletins/retailsales/august2024/pdf)，并根据第 5 页的线上零售数据编写了中文摘要。该摘要由 OrderOps 制作，未经 ONS 官方翻译或背书。

Contains public sector information licensed under the [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/).

### 印尼店铺练习表

来源为 Malvintnw 的 [Indonesian Digital MSME and E-Commerce Sales Performance Dataset](https://huggingface.co/datasets/Malvintnw/Indonesian_Digital_MSME_and_E-Commerce_Sales_Performance_Dataset)，[生成脚本与版本](https://huggingface.co/datasets/Malvintnw/Indonesian_Digital_MSME_and_E-Commerce_Sales_Performance_Dataset/blob/ad9fb3e813e00c11d4b1198a7954660af9c1e56c/fetch_msme_sales.py)。

原始数据由脚本生成。示例选取其中 366 笔标有 TikTok Shop 渠道的模拟订单，保留部分交易字段，重新编排日期、编号和商品，并补充了模拟的履约、成本、库存、售后、评价和广告数据。示例仅供练习，不代表任何店铺的真实业绩。

```text
MIT License — Malvintnw, 2026
Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the “Software”), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```

### 其他练习材料

马来西亚清洗练习包（OrderOps-MYR.zip）和资料检索验收样本由项目构造。它们与 Olist、ONS 和印尼店铺数据分别使用。

## 网页组件

### React 19.2.0、React DOM 19.2.0 和 Scheduler 0.27.0

[React 项目](https://github.com/facebook/react) 的三个组件共用以下许可文本。

```text
MIT License

Copyright (c) Meta Platforms, Inc. and affiliates.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Lucide React 0.468.0

[Lucide](https://github.com/lucide-icons/lucide) 图标包含源自 [Feather](https://github.com/feathericons/feather) 的部分。以下为 lucide-react 随包声明。

```text
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2022.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

## 构建工具

以下声明适用于构建时生成并随包分发的相关辅助代码。

### Vite

```text
MIT License

Copyright (c) 2019-present, VoidZero Inc. and Vite contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

### Rollup

```text
The MIT License (MIT)

Copyright (c) 2017 [these people](https://github.com/rollup/rollup/graphs/contributors)

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
```
