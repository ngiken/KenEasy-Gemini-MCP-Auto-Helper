# Chrome Web Store 上架全流程手把手操作指引 (KenEasy Gemini MCP Auto Helper)

> 本文件為 **KenEasy Gemini MCP Auto Helper (v5.1.2)** 的 Chrome 官方商店上架與更新一站式操作手冊。
> 本資料夾 `store-submission/` 內已分類準備好所有需上傳的軟體包、圖示、5 張高清實機 UI 截圖、2 張推薦橫幅、4 種語言文案、v5.1.2 更新說明與完整隱私權審查文件（已補齊 `debugger` 權限說明）。
> 你只需打開 [Chrome Web Store 官方開發者控制台](https://chrome.google.com/webstore/devconsole)，按照下方步驟依序複製貼上即可！

---

## 📁 本資料夾結構與對應清單

```text
store-submission/
├── 00_CHROME_STORE_SUBMISSION_GUIDE.md    <-- 你正在閱讀的總操作指引 (v5.1.2)
├── 01-package/
│   └── KenEasy-Gemini-MCP-Auto-Helper-store.zip   <-- [步驟 1] 需上傳的擴充功能壓縮包 (v5.1.2)
├── 02-store-icon/
│   └── icon-128x128.png                           <-- [步驟 2] 商店圖示 (128x128 PNG)
├── 03-screenshots/                                <-- [步驟 2] 5 張官方規定 1280x800 高清實機截圖
│   ├── screenshot-1-mcp-auto-approval-1280x800.png
│   ├── screenshot-2-draggable-hud-1280x800.png
│   ├── screenshot-3-desktop-notifications-1280x800.png
│   ├── screenshot-4-popup-settings-1280x800.png
│   └── screenshot-5-circuit-breaker-protection-1280x800.png
├── 04-promotional-tiles/                          <-- [步驟 2] 推薦促銷橫幅
│   ├── small-promo-tile-440x280.png               <-- 小促銷圖 (440x280)
│   └── marquee-promo-tile-1400x560.png            <-- 大宣傳條幅 (1400x560)
├── 05-listing-texts/                              <-- [步驟 2] 多語言文字介紹與更新日誌 (直接複製)
│   ├── LISTING_zh_CN.txt                          <-- 簡體中文文案 (v5.1.2)
│   ├── LISTING_zh_TW.txt                          <-- 繁體中文文案 (v5.1.2)
│   ├── LISTING_en.txt                             <-- 英文文案 (v5.1.2，預設語言)
│   ├── LISTING_ja.txt                             <-- 日文文案 (v5.1.2)
│   └── WHATS_NEW_v5.1.2.txt                       <-- v5.1.2 更新說明
└── 06-privacy-and-permissions/                    <-- [步驟 3] 隱私政策與權限理由說明 (v5.1.2)
    ├── PERMISSIONS_JUSTIFICATIONS_FOR_REVIEWER.txt<-- 審查員權限理由 (含 debugger / scripting / storage)
    ├── DATA_DISCLOSURE_DECLARATION.txt            <-- 數據收集聲明選項勾選指引
    └── PRIVACY_POLICY.md                          <-- 隱私政策全文 (v5.1.2)
```

---

## 🚀 五步完成 Chrome 商店上架／版本更新

### 步驟 1：登入並上傳軟體包 (Package)
1. 打開瀏覽器訪問：**[Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)**。
2. 新上架點擊 **「新增項目」（New Item）**；更新既有項目則進入項目頁左側 **「軟體包」（Package）** → **「上傳新軟體包」（Upload new package）**。
3. 上傳檔案：
   - 檔案路徑：`store-submission/01-package/KenEasy-Gemini-MCP-Auto-Helper-store.zip`
4. 上傳完成後，系統會自動解壓並驗證 `manifest.json`（版本 `5.1.2`），確認無誤後繼續下一步。

---

### 步驟 2：填寫商店資訊與圖片 (Store Listing)

在左側選單點擊 **「商店資訊」（Store listing）**：

#### 1. 基本資訊 (Basic details)
- **預設語言 (Default language)**：建議選擇 `English` 或 `Chinese (Simplified)`。
- **擴充功能名稱 (Name)** 與 **說明 (Summary & Description)**：
  - 打開 `store-submission/05-listing-texts/` 中對應語言的 `.txt` 檔案，將 **標題（≤45 字元）**、**簡短說明（≤132 字元）**、**詳細說���** 直接複製貼入相應欄位。
  - 更新說明可直接從 `store-submission/05-listing-texts/WHATS_NEW_v5.1.2.txt` 複製。
- **類別 (Category)**：選擇 **「生產力工具」（Productivity）** 或 **「開發者工具」（Developer Tools）**。

#### 2. 圖形資產 (Graphic assets)
- **商店圖示 (Store icon)**：`store-submission/02-store-icon/icon-128x128.png`
- **螢幕截圖 (Screenshots - 1280x800)**：依序上傳 `store-submission/03-screenshots/` 內 5 張 v5.1.2 實機截圖：
  1. `screenshot-1-mcp-auto-approval-1280x800.png`（MCP 自動放行 + 實時模型鎖定 + 懸浮窗實機畫面）
  2. `screenshot-2-draggable-hud-1280x800.png`（極簡雙主題懸浮窗 + 單對話模型釘死與隔離急停）
  3. `screenshot-3-desktop-notifications-1280x800.png`（雙後台防凍結 Stealth/CDP + 逾時自動續接與桌面告警）
  4. `screenshot-4-popup-settings-1280x800.png`（660px 四分頁設定面板 · 淺色/深色雙主題實機渲染）
  5. `screenshot-5-circuit-breaker-protection-1280x800.png`（工業級 6 層熔斷 + 高風險閘門 + 222/222 自動化測試）
- **促銷圖標 (Promotional tiles)**：
  - **小促銷圖 (440x280)**：`store-submission/04-promotional-tiles/small-promo-tile-440x280.png`
  - **大型宣傳橫幅 (1400x560)**：`store-submission/04-promotional-tiles/marquee-promo-tile-1400x560.png`

#### 3. 官方網站與支援 (Official URLs)
- **官方網站 / 程式碼庫網址 (Homepage URL)**：`https://github.com/ngiken/KenEasy-Gemini-MCP-Auto-Helper`
- **支援網址 (Support URL)**：`https://github.com/ngiken/KenEasy-Gemini-MCP-Auto-Helper/issues`

---

### 步驟 3：隱私權政策與權限說明 (Privacy)

在左側選單點擊 **「隱私權規範」（Privacy practices）**（已對齊 `v5.1.2` 全數 6 項權限與 `debugger` 審查規範）：

1. **單一用途說明 (Single purpose)**：直接複製 `store-submission/06-privacy-and-permissions/PERMISSIONS_JUSTIFICATIONS_FOR_REVIEWER.txt` 第 1 項。
2. **權限理由 (Permission justifications)**：依序貼上 `PERMISSIONS_JUSTIFICATIONS_FOR_REVIEWER.txt` 第 2–8 項：
   - Host permissions (`https://gemini.google.com/*`)
   - `storage`
   - `tabs`
   - `alarms`
   - `scripting`
   - `notifications`
   - `debugger`（明確註明為預設關閉、由使用者手動開啟的 Mode 2 CDP 防凍結引擎，僅作用於 `gemini.google.com`，關閉即立即分離，絕不讀取網路/憑證資料）
3. **遠端程式碼聲明 (Remote code)**：選擇 **「否，我未使用遠端程式碼」**（可貼第 9 項說明）。
4. **資料收集聲明 (Data usage)**：
   - 選擇 **「我不收集或使用任何資料」（I am not collecting or using data）**
   - 隱私權政策網址：`https://github.com/ngiken/KenEasy-Gemini-MCP-Auto-Helper/blob/main/PRIVACY.md`
   - 底部 3 項開發者認證全部勾選。

---

### 步驟 4：儲存草稿並預覽檢查
1. 點擊右上角 **「儲存草稿」（Save draft）**。
2. 檢查所有頁籤是否皆為綠色勾號（無缺漏欄位）。

### 步驟 5：提交審核 (Submit for review)
1. 點擊 **「提交以供審核」（Submit for review）**。
2. 等待 Chrome Web Store 團隊審核通過後即自動發布至正式版 `v5.1.2`。
