# MiraResearch 桌面版

用 Electron 把 [`../web`](../web) 静态网页版（参考文献生成、期刊分级查询，示例数据）原样封装成 Windows / macOS / Linux 桌面应用，不改动网页版本身的功能与代码。

## 目录结构

- `main.js` — Electron 主进程：在本地回环地址启动一个只读静态文件服务（逻辑与 [`../web/server.js`](../web/server.js) 一致），再用 `BrowserWindow` 加载。
- `scripts/prepare-web.js` — 从指定 git ref（分支 / `HEAD` / `vX.Y.Z` 标签）用 `git archive` 提取当时的 `web/` 目录内容到 `desktop/web/`（该目录被 `.gitignore` 忽略，属于构建期生成产物），并在 ref 为 `vX.Y.Z` 标签时同步 `package.json` 的 `version`。
- `build/icon.ico` / `icon.icns` / `icon.png` — 应用图标（品牌蓝 `#176dff` → `#0a4dd8` 渐变）。
- `package.json` 的 `build` 字段 — [electron-builder](https://www.electron.build/) 配置：Windows 产出 NSIS 安装向导 `.exe`，macOS 产出 `.dmg`，Linux 产出 `.AppImage` 与 `.deb`。

## 本地开发/构建

```powershell
cd desktop
npm install

# 用当前工作区的 web/ 内容跑起来看看
npm start

# 只构建 Windows 安装包（本机可直接验证）
node scripts/prepare-web.js HEAD
npm run dist:win

# 构建某个历史版本（如 v1.0.0）的安装包
node scripts/prepare-web.js v1.0.0
npm run dist:win
```

产物在 `desktop/dist/`。macOS `.dmg`、Linux `.AppImage`/`.deb` 无法在 Windows 本机构建，由 [`.github/workflows/desktop-release.yml`](../.github/workflows/desktop-release.yml) 在 GitHub Actions 的 macOS / Linux runner 上构建，并自动上传为对应 tag 的 GitHub Release 附件。

## 触发跨平台构建与发布

GitHub 仓库 → Actions → **Desktop Release** → Run workflow，填入要构建的 tag（如 `v1.0.1`），会为 Windows / macOS / Linux 三端各构建一次并上传到该 tag 的 Release。新打 `vX.Y.Z` 标签并 push 时也会自动触发。

## 已知限制

- 安装包未做代码签名，Windows SmartScreen / macOS Gatekeeper 可能提示"未知发布者"，属预期行为（无付费开发者证书）。
