<div align="center">
  <h1>KenEasy Gemini MCP Auto Helper</h1>

  <p>
    <b>专为 Google Gemini + MCP 工具打造的免手操自动化助手。</b><br>
    自动放行工具权限、智能续接长任务、锁定 Gemini 4 模型，并支持切屏与最小化后台安全挂机。
  </p>

  <p>
    <a href="https://chromewebstore.google.com/detail/keneasy-gemini-mcp-auto-h/dbhnboponfjmdpmkdnbbkdnibghhgmga?hl=zh_CN">
      <img src="assets/cta-chrome-store-zh.svg" alt="Chrome 商店 · 一键免费安装" height="58">
    </a>
  </p>

  <p>
    <b>简体中文</b> · <a href="README.md">English</a>
    · <a href="https://chromewebstore.google.com/detail/keneasy-gemini-mcp-auto-h/dbhnboponfjmdpmkdnbbkdnibghhgmga?hl=zh_CN">Chrome 应用商店</a>
    · <a href="CHANGELOG.md">更新日志</a>
    · <a href="PRIVACY.md">隐私说明</a>
    · <a href="https://github.com/ngiken/KenEasy-Gemini-MCP-Auto-Helper/issues">问题反馈</a>
  </p>

  <p>
    <img alt="Version" src="https://img.shields.io/badge/version-v4.3.0-16a34a?logo=googlechrome&logoColor=white">
    <img alt="Manifest" src="https://img.shields.io/badge/manifest-v3-00aeec">
    <img alt="License" src="https://img.shields.io/badge/license-MIT-27c499">
  </p>

  <br>
  <img src="assets/hero-banner-zh.png" alt="KenEasy Gemini MCP Auto Helper 在 Google Gemini 中的实际运行界面" width="100%">
</div>

---

## 为什么用它？

在 Google Gemini 里跑 Desktop Commander 或多步代码任务时，最烦的就是每隔几十秒就要切回来点一次 **「始终允许」** 或 **「继续」**。装上它之后，重复点击全部自动完成，同时自带防卡死和多层安全刹车。

- **MCP 权限自动放行** — 自动点击 **「始终允许」**（可选回退「允许一次」），解放双手跑完长任务。
- **智能续接与报错自愈** — 自动点击「继续」按钮，AI 漏弹建议时自动补发续接，并自动重试临时网络/工具报错。
- **Gemini 4 与思考等级锁定** — 锁定常用模型（`Auto`、`4 Hydrogen`、`4 Neon`、`4 Carbon`、`4 Argon`）与思考等级（`Low / Medium / High / XHigh`），偏离自动切回，不可用时立刻停机提醒。
- **后台切屏保活** — 切去写代码、开会或最小化窗口都不中断；MCP 超时卡死自动终止并发送自定义续接话术，同时弹出桌面通知。
- **多重安全护栏** — 遇到限流报错、完工信号、重复空转或 `git push` / 删除 / 发布等高风险动作立刻暂停，绝不刷爆额度。

---

## 1 分钟快速安装

### 方式一：Chrome 官方应用商店一键安装（推荐 · 最方便）

👉 **[前往 Chrome Web Store 一键安装](https://chromewebstore.google.com/detail/keneasy-gemini-mcp-auto-h/dbhnboponfjmdpmkdnbbkdnibghhgmga?hl=zh_CN)** — 点一下直接装好并自动接收更新，不用解压也不用开开发者模式。

### 方式二：本地开发者模式手动安装（v4.3.0）

1. **点击直接下载并解压**安装包：
   - **[下载 v4.3.0 手动安装完整包 (.zip)](https://github.com/ngiken/KenEasy-Gemini-MCP-Auto-Helper/releases/download/v4.3.0/KenEasy-Gemini-MCP-Auto-Helper-v4.3.0-manual-install.zip)**
   - [下载纯净扩展包 (.zip)](https://github.com/ngiken/KenEasy-Gemini-MCP-Auto-Helper/releases/download/v4.3.0/KenEasy-Gemini-MCP-Auto-Helper-v4.3.0-store.zip)
2. 打开浏览器扩展页 **`chrome://extensions/`**（Edge 为 **`edge://extensions/`**），开启右上角 **开发者模式**，点击左上角 **加载已解压的扩展程序**。
3. 选中解压后包含 `manifest.json` 的文件夹，然后打开或刷新 **Google Gemini** 即可开始使用。

---

## 实际界面预览

### 1. 页面悬浮窗（深浅双色 · 自由拖拽）
左键按住标题栏可拖到任意位置。不用跳出聊天页，直接做 **单对话 / 全局** 开关隔离、锁定 Gemini 4 模型、查看 MCP 连接耗时与实时操作日志。

<p align="center">
  <img src="assets/hud-showcase-zh.png" alt="浅色纸感与深色炭灰双主题悬浮窗实拍" width="100%">
</p>

### 2. 660px 宽屏双栏控制面板
点击浏览器右上角扩展图标即可展开清爽的 Notion 风格仪表盘：单对话独立控制、模型预设、可视化关键词管理和一键急救按钮一目了然，原生支持 **简体中文 / 繁體中文 / English / 日本語** 实时切换。

<p align="center">
  <img src="assets/popup-showcase-zh.png" alt="660px 双栏 Notion 风格设置面板深浅双色实拍" width="100%">
</p>

### 3. 后台防休眠与多层安全护栏
切屏、最小化也能稳稳跑完；一旦 MCP 卡死或触发限流风险，自动自愈或立刻熔断并弹出系统桌面提醒。

<p align="center">
  <img src="assets/safety-workflow-zh.png" alt="后台防休眠保活、超时桌面提醒与多层安全护栏说明" width="100%">
</p>

---

## 核心功能一览

| 功能模块 | 实际作用 |
| :--- | :--- |
| **MCP 权限自动放行** | 优先点击「始终允许」，严格过滤拒绝、取消、删除等危险按钮。 |
| **智能继续与自愈** | 自动点击确认类「继续」按钮，缺失推荐芯片时自动补发，临时报错自动点击重试。 |
| **Gemini 4 模型锁定** | 发生模型漂移自动切回设定模型与思考等级；额度耗尽或不可用时亮红 `ERR` 角标并停机报警。 |
| **单对话隔离控制** | 每个对话可独立开关功能或单独 **紧急停止**，完全不影响其他正在跑的标签页。 |
| **后台保活与卡死续接** | 可选无声保活防止 Chrome 后台 5 分钟冻结；卡死超时（默认 5 分钟）自动终止并发送续接文字。 |
| **安全熔断与高风险闸门** | 单次/每日上限、流式停稳等待、完工信号识别、空转检测、拟人节奏，以及高风险操作暂停确认。 |
| **可视化关键词管理** | 5 大分组透明展示，支持搜索、点击关闭/启用默认词、删除、新增及一键恢复默认。 |

---

## 隐私与安全

- **100% 本地运行** — 仅在 Google Gemini 页面内运行，不依赖任何第三方云端服务。
- **零数据收集** — 不上传聊天记录、不打点追踪、不采集任何个人数据。
- 详细权限说明见 [PRIVACY.md](PRIVACY.md)。

---

## 常见问题

<details>
<summary><b>为什么 Gemini 标签页上会出现 🔊 音频图标？</b></summary>

Chrome 会自动冻结切到后台超过 5 分钟的普通网页，导致 Gemini 和 MCP 任务停摆。开启 **静音防休眠保活** 后，扩展会播放人耳完全听不到的极低电平无声信号，防止标签页被冻结，且绝不影响听歌或看视频。随时关闭该开关，🔊 图标会立刻消失。
</details>

<details>
<summary><b>会不会误点「删除」「拒绝」或者自动帮我执行 git push？</b></summary>

不会。引擎内置了严格的否定/破坏词黑名单（屏蔽删除、拒绝、取消、问卷等），默认隔离底部推荐建议卡片，并配备 **高风险操作停机闸门**——遇到 `git commit`、`git push`、删除或发布等提示会自动暂停，等待你人工确认。
</details>

<details>
<summary><b>怎么只暂停或紧急停止当前这一个对话？</b></summary>

在页面悬浮窗顶部保持默认的 **「本对话」** 作用域，直接点开关或 **「紧急停止」** 即可，其他标签页会照常运行。如果需要一次性叫停所有页面，在扩展弹窗里点击 **「停止全部对话」** 即可。
</details>

<details>
<summary><b>安装后页面上看不到悬浮窗怎么办？</b></summary>

1. 安装或更新后，请先刷新一下已经打开的 Google Gemini 标签页。
2. 点击浏览器右上角扩展图标，确认总开关与「在 Gemini 页面显示悬浮窗」均已开启。
3. 如果之前把悬浮窗拖到了屏幕边缘，在弹窗里点击 **「复位悬浮窗」** 即可一键回到右下角。
</details>

<details>
<summary><b>怎么切换语言和浅色 / 深色主题？</b></summary>

直接在悬浮窗标题栏或扩展弹窗顶部点击语言切换和 `☀ / ☾` 图标，悬浮窗与设置面板会立即同步生效。
</details>

---

## v4.3.0 主要更新

- **MCP 安全护栏与高风险停机闸门**：新增 MCP 审批互斥锁（授权期间绝不抢跑报错重试或续接）、空回复防重发保护、默认隔离底部推荐建议卡片，以及高风险操作停机闸门（遇 `git commit` / `git push` / 删除 / 发布 / 建库暂停确认，含第 6 组可视化关键词管理）。
- **思考等级持久锁定**：设定好的思考等级（`Low / Medium / High / XHigh`）不再因切过 `Auto` / `4 Carbon` 或重开对话与弹窗而重置回「不限」。
- **彻底真关闭与静音防休眠状态统一**：修复 Popup 关开关的异步竞态，全局关闭任意开关同步清掉各对话残留覆写；悬浮窗静音防休眠统一显示开启 / 已关闭，不再混显「已暂停」。

完整历史版本记录请查看 [CHANGELOG.md](CHANGELOG.md)。

---

## 社区与开源协议

- 友情链接：[LINUX DO](https://linux.do)
- 开源协议：[MIT License](LICENSE)
