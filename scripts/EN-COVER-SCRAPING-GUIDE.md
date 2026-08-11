# 英文期刊封面抓取 Runbook

目标：给缺封面的**外文期刊**（18567 本，大头 Wiley 1559 / T&F+Routledge ~2400 / SAGE ~1100 / OUP / 剑桥 …）补封面。

> 已验证结论：**下载封面不难，难在拿到"刊 → 封面地址"的映射。** 分两类平台处理。

---

## A. Atypon 平台（T&F、SAGE 等）—— 有统一封面 URL ✅ 已验证

**封面直链（统一）**：`https://<host>/action/showCoverImage?journalCode=<code>`
- T&F host：`www.tandfonline.com`，已实测能下（Node fetch 可，curl 被 Cloudflare 403）。
- SAGE host：`journals.sagepub.com`，同为 Atypon，`showCoverImage?journalCode=` 同理（待验证）。
- 封面约 200×285，够做详情页缩略图。

**难点**：需要 `journalCode` ↔ ISSN/刊名 的映射。三条获取途径，按优先级：

1. **KBART 题录清单（推荐，一步到位）**
   - 出版商给图书馆的 holdings 文件，含 `publication_title / print_identifier(ISSN) / online_identifier(eISSN) / title_url`。
   - `title_url` 形如 `https://www.tandfonline.com/toc/<code>/current` 或 `/journals/<code>` → 正则抽 `<code>`。
   - 入口：NISO KBART Registry（`sites.google.com/niso.org/kbart-registry`）或各社 Librarian Resources。可能需处理证书/登录。
   - 有了 KBART → 直接用**我已有的缺失 ISSN 集**匹配 → 得到 code → 批量 `showCoverImage`。

2. **浏览列表页收割 —— ✅ 本会话已用此法拿下 T&F 全量 2050 张**
   - 关键：`showPublications` 支持 **`pageSize` 参数**，一页可列上千本（curl 被 Cloudflare 403，**必须真实浏览器**）。
   - T&F 共 4247 本 → 用 `pageSize=1000` 翻 5 页（`startPage=0..4`；`pageSize=5000` 会 60s 超时，别贪大）：
     `https://www.tandfonline.com/action/showPublications?pubType=journal&pageSize=1000&startPage=<0..4>`
   - 每页抽取 JS（取 `/journals/<code>` 链接的 code+刊名，拼 showCoverImage）：
     ```js
     () => { const seen=new Set(),rows=[];
       document.querySelectorAll('a[href*="/journals/"]').forEach(a=>{
         const m=a.getAttribute('href').match(/\/journals\/([a-z0-9]+)(?:$|\?|#)/i); if(!m)return;
         const code=m[1], name=(a.textContent||'').trim();
         if(!name||name.length<3||/open select|about this|issue|browse|list of/i.test(name)||seen.has(code))return;
         seen.add(code); rows.push({title:name,url:`https://www.tandfonline.com/action/showCoverImage?journalCode=${code}`,page:`https://www.tandfonline.com/journals/${code}`});
       }); return {count:rows.length,rows}; }
     ```
   - 各页存 `tf-p0.json..tf-p4.json`，合并去重后交给下载器。

3. 收割结果 → **并发下载器**（专为数千本，比 match-harvest 快十倍，可断点续跑）：
   ```bash
   MIN_W=180 MIN_BYTES=3000 CONC=12 node scripts/download-en-covers.js scripts/out/harvest-tf-all.json
   ```
   - 产物 `scripts/out/journal-covers-cn-batch/{ISSN}.{jpg|png}` + `en-batch-matched.json`。
   - ⚠️ **占位图坑**：T&F 对无封面的刊返回统一"无封面"占位图（本会话是 4675 字节那张）。下载后按**相同字节大小聚类**揪出占位图删除：
     `node -e "const m=require('./scripts/out/en-batch-matched.json');const c={};m.forEach(x=>c[x.bytes]=(c[x.bytes]||0)+1);console.log(Object.entries(c).sort((a,b)=>b[1]-a[1]).slice(0,5))"` → 出现次数异常多的字节大小即占位图。

**SAGE（journals.sagepub.com）—— ❌ Cloudflare 全页人机校验，自动化浏览器过不去。** 同为 Atypon、URL 结构应一致（`showPublications?pageSize=` + `showCoverImage?journalCode=`），但需**交互式登录会话**或 KBART 才能取列表。

## B. Wiley（onlinelibrary.wiley.com）—— 无 Atypon 统一 URL ❌ 更难

- 封面按期藏在 CMS，无 `showCoverImage` 式统一直链。
- 途径同样优先 **Wiley KBART**（`onlinelibrary.wiley.com/library-info/resources/discovery`）拿 ISSN↔journal-URL，再逐刊进 journal 首页用浏览器读当期封面 `<img>`（类似中文的单刊发现）。命中率与工作量都比 Atypon 差，建议排在 T&F/SAGE 之后。

## C. 已验证可直接下的英文封面（本会话已入库）

光学门户(opticsjournal.net)顺带抓到的英文刊已在 `journal-covers-cn-batch/`：Advanced Photonics、Photonics Research、Chinese Optics Letters、High Power Laser Science and Engineering、Journal of Biomedical Optics、Neurophotonics 等；T&F 已下 Accounting 系列 5 本。

## D. 推荐执行顺序

1. 先拿 **T&F + SAGE KBART** → 用缺失 ISSN 匹配 code → `showCoverImage` 批量下（预期净得一两千张，投入产出最高）。
2. 再啃 **Wiley**（KBART + 逐刊浏览器读封面）。
3. 长尾无封面的，走小程序通用兜底图，不强求。

> 下载脚本、质量门（竖版/尺寸）、匹配逻辑与中文完全共用 `scripts/match-harvest-covers.js`；差异只在"怎么拿到 code 清单"。
