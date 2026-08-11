# 中文期刊封面抓取 Runbook（交接给 Codex）

目标：给 `scripts/out/journals.import.json` 里**尚无封面的中文期刊**批量补当期封面，落到
`scripts/out/journal-covers-cn-batch/{ISSN}.{jpg|png}`。方法已在会话中验证，命中的都是官方竖版真封面。

> 核心思路：**用能渲染 JS 的浏览器**去"一页列很多刊封面"的**中文期刊门户**收割「刊名→封面URL」，
> 再用现成脚本按刊名匹配到缺失 ISSN 下载。中文刊封面大多是 JS 注入的，curl 抓不到，**必须用浏览器**。

---

## 0. 现成资产（都在仓库里，直接用，别重写）

- `scripts/out/journals.import.json` —— 全量期刊 26496 条（每行一个 JSON，字段含 `issn/eissn/title/alt_title/abbr/publisher`）。
- `scripts/out/journal-covers/` —— 已下载封面（文件名即 ISSN）。
- ⚠️ **判断"缺不缺"以 `miniprogram/images/journals/manifest.json`（台账）为准**，不要只看 `journal-covers/`：
  后续批次（cn-cnki / cn-pilot / cn-batch / en-benjamins 等目录）入了台账但没有回填主目录，
  只按主目录算会把已上线的封面再算成缺失（2026-07-10 实测虚高 2041 vs 实际 111）。
- `scripts/match-harvest-covers.js` —— 收割结果 → 匹配缺失 ISSN → 下载 + 校验竖版尺寸 → 存盘。**主力脚本。**
- `scripts/discover-cn-covers.js` —— 已知官网时的单刊封面发现（Magtech端点/HTML/当期子页 + 竖版过滤 + 重试）。门户没覆盖到的刊用它补。

## 1. 先算出还缺哪些（每轮抓完重算，避免重复）

```bash
node -e "
const fs=require('fs');
const J=fs.readFileSync('scripts/out/journals.import.json','utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l));
const have=new Set(fs.readdirSync('scripts/out/journal-covers').map(f=>f.replace(/\.(jpg|jpeg|png|webp|gif)$/i,'')));
const cjk=/[一-鿿]/;
const miss=J.filter(j=>!have.has(j.issn)&&!have.has(j.eissn)&&cjk.test(j.title||''));
console.log('缺封面中文刊:', miss.length);
fs.writeFileSync('scripts/out/cn-missing.jsonl', miss.map(j=>JSON.stringify(j)).join('\n')+'\n');
"
```

## 2. 门户收割（主力路径）—— 浏览器逐个门户跑

对每个门户：**打开列表页 → 滚到底触发懒加载 → 用下面这段 JS 抽取「刊名→封面URL」→ 存成 harvest JSON**。

通用抽取 JS（在浏览器 evaluate 里跑，结果存文件）：

```js
() => {
  const seen = new Set();
  const rows = [...document.querySelectorAll('a img')].map(i => {
    const a = i.closest('a');
    let url = i.getAttribute('data-src') || i.getAttribute('data-original') || i.getAttribute('data-echo') || i.currentSrc || i.src || '';
    if (url && url[0] === '/') url = location.origin + url;           // 相对路径补全
    const title = (a?.getAttribute('title') || a?.textContent || i.alt || '').trim();
    return { title, url, page: a?.href || '' };
  }).filter(x => x.url && x.title && x.title.length > 2
        && !/default|logo|icon|guide|banner|alliance|spacer|blank|\/NV_SKIN\//i.test(x.url));
  return rows.filter(x => { const k = x.page || x.url; if (seen.has(k)) return false; seen.add(k); return true; });
}
```

把返回的数组存成 `scripts/out/harvest-<门户名>.json`（形如 `[{title,url,page}]` 或 `{rows:[...]}` 都行）。

**已验证 / 待抓门户清单：**

| 门户 | 列表页 URL | 覆盖 | 状态 |
|------|-----------|------|------|
| 中国光学期刊网 | `https://www.opticsjournal.net/J/Index` | 光学/激光/材料类 96 本 | ✅ 已抓 33 |
| 科学出版社/中国科学 | `https://www.sciengine.com`（进各刊需下钻） | 中国科学系列、科学通报等 | ⬜ 待抓 |
| 中华医学会杂志社 | `https://www.yiigle.com`（中华系列期刊门户） | 大量「中华*杂志」 | ⬜ 待抓 |
| 中科院/高校 Magtech 平台 | 各刊官网 | 逐刊 | 用第 3 节 |

> 门户页 DOM 不一样时，只需调整选择器：先 `document.querySelectorAll('img').length` 看有多少图，
> 再用 `.filter(i=>i.naturalHeight>i.naturalWidth*1.15 && i.naturalHeight>150)` 找竖版封面，回溯它的 `alt`/最近 `a[title]` 当刊名。
> 封面常是懒加载：真 URL 在 `data-src`/`data-original` 里，不是 `src`。

## 3. 匹配 + 下载（对每个 harvest 文件跑一次或一起跑）

```bash
node scripts/match-harvest-covers.js scripts/out/harvest-optics.json scripts/out/harvest-xxx.json
# 封面小于 240px 的门户（如 T&F 200px）放宽阈值：
MIN_W=180 MIN_BYTES=3000 node scripts/match-harvest-covers.js scripts/out/harvest-xxx.json
```

- 产物：`scripts/out/journal-covers-cn-batch/{ISSN}.{jpg|png}` + `scripts/out/cn-batch-matched.json`（含 issn/title/cover_url/page_url/尺寸，供接入 sources 用）。
- 脚本内置质量门：**竖版 `h≥w*1.15`、宽≥`MIN_W`、≥`MIN_BYTES` 字节**——自动剔除横幅广告/图标误报。
- 匹配靠**归一化刊名**（title/alt_title/abbr）。匹配不上的会记为 `no-issn-match`，多为门户刊名与库里写法不同，可在 harvest 里手工订正 title 再跑。
- ⚠️ 每次运行会**覆盖** `cn-batch-matched.json`。要保留全量就把所有 harvest 文件**一次性**传进去合并跑；封面文件本身不会丢。

## 4. 门户没覆盖的刊 → 单刊官网发现

编辑 `scripts/discover-cn-covers.js` 顶部 `SEED` 数组，填 `{issn,title,homepage}`（官网可 WebSearch「刊名 官网」得到），然后：

```bash
node scripts/discover-cn-covers.js                    # 跑内置 SEED
node scripts/discover-cn-covers.js seeds.json         # 或跑外部 [{issn,title,homepage}]
```

**已验证的封面 URL 模式（发现时优先试）：**
- 老版 Magtech：`{host}/catalog/cover/current` 直出图（wulixb.iphy.ac.cn、mtxb.com.cn、crad.ict.ac.cn）。
- `/fileup/{ISSN}/COVER/{时间戳}.jpg`（sioc-journal.cn 化学学报、ams.org.cn 金属学报、cjmenet.com.cn 机械工程学报）——时间戳每刊不同，须从渲染后页面读。
- 地学平台：首页 HTML 里 `data.geophy.cn/.../catalogfile/YYYYMM.jpg`（ysxb.ac.cn）。
- opticsjournal：`/Post/images/...` 或 `/upload/issue/mXXXXX/年/期/N_pic_small.jpg`。

## 5. 坑（务必知道）

- **必须用会渲染 JS 的浏览器**：多数中文刊封面是 JS 注入，静态 curl 抓 HTML 会得到 `{{basePath}}` 模板占位符或空。
- **横幅误报**：有的页把广告横图也标了 cover 关键词 → 靠竖版比例过滤挡掉（已在脚本里）。
- **站点抖动**：中文刊官网常超时，`discover-cn-covers.js` 已内置重试；门户收割失败就换时段重跑。
- **medsci 兜底不要用**：`fetch-journal-covers-batch.js --strategy medsci-search` 按刊名搜 medsci.cn，但只有 100px 缩略图、命中约 20%，对详情页无价值。
- **别碰 miniprogram/manifest**：抓取阶段只往 `scripts/out/` 落地。接入小程序是后续独立步骤（`build-journal-cover-thumbnails.ps1` + `upload-cloud-assets.ps1`）。

## 6. CNKI 封面 CDN 批量兜底（2026-07-07 已验证，一次清掉 1910 本）

中文刊最高效的兜底：**CNKI 封面 CDN 无验证直出** `https://c61.cnki.net/CJFD/big/{pykm}.jpg`（约 277x392 竖版、多为当期、右下角有细小知网水印）。难点只在 ISSN→pykm 刊码映射：

- 映射数据集：`scripts/out/cnki-journal-info-2023-11-30.csv`（GitHub doublessay/cnki-journal-info 爬的 CNKI 期刊导航 10860 行，含 ISSN/曾用刊名/code 列）。
- 主力脚本：`node scripts/download-cnki-covers.js` —— 自动算缺失 → ISSN 精确匹配（其次归一化刊名）→ 并发下载 + 质量门 + 占位图字节聚类检测 → `scripts/out/journal-covers-cn-cnki/{ISSN}.jpg` + `cn-cnki-matched.json`。
- 2097-* 新号更名刊在 CSV 里查**曾用刊名列**（如 中国卫生资源→健康发展与政策研究 WSZY）。CSV 没有的刊可按拼音缩写猜 code 探测，但**必须逐张肉眼核对刊名**（曾踩坑：SHWX 是本 IT 杂志不是上海文学，真码 SHWE）。
- navi.cnki.net / kns / oversea 全部有滑块验证，浏览器和 curl 都进不去；**不要尝试绕过验证**，CDN 本身是开放的。
- 已知盲区：中华医学会系列不在 CJFD（走 medjournals.cn 详情页，封面在 cmasnew.s3 桶）；sciengine 平台刊（原子核物理评论等）封面 JS 注入且静态页只有 errorcover.png 占位（discover 脚本已加拦截）；个别刊 c61 只有小图（兵工学报 102x145，走官网浏览器抓）；纯文学刊部分无码（花城/长城/山花 未解决）。

## 7. 一轮完整流程（Codex 照抄）

1. `node -e "...第1节..."` 生成 `cn-missing.jsonl`，看还缺多少。
2. 浏览器打开一个门户列表页 → 滚到底 → 跑第 2 节 JS → 存 `harvest-<门户>.json`。
3. `node scripts/match-harvest-covers.js scripts/out/harvest-*.json`。
4. 抽查尺寸（竖版、够大即可），重算第 1 节看缺口下降。
5. 门户扫完后，剩下的零散刊用第 4 节 `discover-cn-covers.js` 逐刊补。
