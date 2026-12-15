"""
Clean, Zero-Personal-Data Full-Bleed Gemini Viewport Showcase Generator (v4.2.0).
Renders a faithful Google Gemini web viewport with a 100% generic open-source demo prompt
and mounts the REAL v4.2.0 hud.js + hud.css floating control panel and toast stack.
"""

import os
import shutil
import subprocess
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS_DIR = os.path.join(ROOT, 'assets')
STORE_S1 = os.path.join(
    ROOT, 'store-submission', '03-screenshots', 'screenshot-1-mcp-auto-approval-1280x800.png'
)
CHROME_PATH = r'C:\Program Files\Google\Chrome\Application\chrome.exe'


def render_html(html, out_png, width, height, dpr=2, downsample=False):
    tmp = os.path.join(ROOT, '_tmp_clean_hero.html')
    try:
        with open(tmp, 'w', encoding='utf-8') as f:
            f.write(html)
        cmd = [
            CHROME_PATH,
            '--headless=new',
            '--disable-gpu',
            '--hide-scrollbars',
            '--virtual-time-budget=1500',
            f'--window-size={width},{height}',
            f'--force-device-scale-factor={dpr}',
            f'--screenshot={os.path.abspath(out_png)}',
            os.path.abspath(tmp),
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace')
        if not os.path.exists(out_png):
            raise RuntimeError(f'Chrome failed to render {out_png}: {res.stderr}')

        with Image.open(out_png) as src:
            src.load()
            im = src.convert('RGB')
        if downsample and im.size != (width, height):
            im = im.resize((width, height), Image.Resampling.LANCZOS)
        im.save(out_png, 'PNG', optimize=True)
        print(f'Rendered {os.path.relpath(out_png, ROOT)}: {im.size} {im.mode} ({os.path.getsize(out_png):,} bytes)')
        im.close()
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def build_viewport_html(lang='en', width=1440, height=840):
    copy = {
        'en': {
            'user_msg': 'Use Desktop Commander to check demo-app/tests and run npm test, then fix any failing unit tests.',
            'thinking': 'Show thinking',
            'used_tool': 'Used Desktop Commander',
            'ai_p1': 'I found one failing assertion in <code>demo-app/tests/math.test.js</code>. I will apply the fix and re-run the test suite.',
            'mcp_head': 'Desktop Commander wants to run a tool',
            'mcp_fn': 'write_file · demo-app/src/format.js',
            'mcp_desc': 'Allow Gemini to use this MCP tool in the current conversation?',
            'btn_deny': 'Deny',
            'btn_once': 'Allow once',
            'btn_always': 'Always allow',
            'ai_p2': 'Updated <code>demo-app/src/format.js</code>. Shall I run <code>npm test</code> to verify all 24 unit tests pass?',
            'chip_yes': '↪ Continue',
            'chip_alt': 'Show diff first',
            'composer_ph': 'Ask Gemini',
            'tools_lbl': 'Tools',
            'model_lbl': '4 Neon',
            'disclaimer': 'Gemini can make mistakes, so double-check it.',
            'toast_t': 'Auto-approved "Always allow"',
            'toast_d': 'Desktop Commander · write_file',
            'hud_status': 'Monitoring',
        },
        'zh-CN': {
            'user_msg': '用 Desktop Commander 检查 demo-app/tests 并运行 npm test，如果发现单元测试失败请直接修复。',
            'thinking': '显示思考过程',
            'used_tool': '已使用 Desktop Commander',
            'ai_p1': '在 <code>demo-app/tests/math.test.js</code> 中定位到 1 处断言失败，我将修复对应函数并重新运行测试套件。',
            'mcp_head': 'Desktop Commander 请求调用工具',
            'mcp_fn': 'write_file · demo-app/src/format.js',
            'mcp_desc': '是否允许 Gemini 在当前对话中使用此 MCP 工具？',
            'btn_deny': '拒绝',
            'btn_once': '允许一次',
            'btn_always': '始终允许',
            'ai_p2': '已更新 <code>demo-app/src/format.js</code>。是否继续执行 <code>npm test</code> 验证全部 24 项单元测试？',
            'chip_yes': '↪ 继续',
            'chip_alt': '先查看改动 diff',
            'composer_ph': '问问 Gemini',
            'tools_lbl': '工具',
            'model_lbl': '4 Neon',
            'disclaimer': 'Gemini 可能会出错，因此请核实其回答。',
            'toast_t': '已自动放行「始终允许」',
            'toast_d': 'Desktop Commander · write_file',
            'hud_status': '监控中',
        },
    }[lang]

    chat_w = 720 if width >= 1400 else 650
    chat_shift = -80 if width >= 1400 else -95

    return f"""<!DOCTYPE html>
<html lang="{lang}">
<head>
<meta charset="UTF-8" />
<link rel="stylesheet" href="hud.css" />
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  html, body {{
    width: {width}px;
    height: {height}px;
    background: #131314;
    color: #e3e3e3;
    font-family: "Google Sans", "Segoe UI", -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }}

  .workspace {{
    width: 100%;
    height: 100%;
    display: grid;
    grid-template-columns: 68px 1fr;
    background: #131314;
    position: relative;
  }}

  /* Authentic collapsed Gemini left icon rail — zero personal history */
  .rail {{
    background: #1e1f20;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    padding: 18px 0 22px;
  }}
  .rail-top, .rail-bottom {{
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 18px;
  }}
  .rail-btn {{
    width: 40px;
    height: 40px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #c4c7c5;
  }}
  .rail-btn.new-chat {{
    background: #282a2c;
    color: #e3e3e3;
    margin-top: 8px;
  }}

  /* Main Gemini Canvas */
  .main {{
    position: relative;
    display: flex;
    flex-direction: column;
    height: 100%;
    background: #131314;
  }}

  .topbar {{
    height: 64px;
    padding: 0 24px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-shrink: 0;
  }}
  .wordmark {{
    font-size: 20px;
    font-weight: 400;
    color: #c4c7c5;
    letter-spacing: -0.01em;
  }}
  .topbar-right {{
    display: flex;
    align-items: center;
    gap: 14px;
  }}
  .avatar {{
    width: 32px;
    height: 32px;
    border-radius: 50%;
    background: #2d2f31;
    border: 1px solid rgba(255, 255, 255, 0.14);
    display: flex;
    align-items: center;
    justify-content: center;
    color: #9aa0a6;
  }}

  /* Centered conversation stream shifted slightly left so real HUD never overlaps text */
  .stream {{
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 8px 24px 0;
    overflow: hidden;
  }}
  .stream-inner {{
    width: {chat_w}px;
    transform: translateX({chat_shift}px);
    display: flex;
    flex-direction: column;
    gap: 24px;
  }}

  .user-row {{
    display: flex;
    justify-content: flex-end;
  }}
  .user-bubble {{
    max-width: 560px;
    background: #282a2c;
    color: #e3e3e3;
    padding: 13px 18px;
    border-radius: 20px 20px 4px 20px;
    font-size: 14.5px;
    line-height: 1.55;
  }}

  .model-row {{
    display: flex;
    align-items: flex-start;
    gap: 16px;
  }}
  .spark-wrap {{
    width: 28px;
    height: 28px;
    flex-shrink: 0;
    margin-top: 2px;
  }}
  .model-body {{
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 14px;
    font-size: 14.5px;
    line-height: 1.65;
    color: #e3e3e3;
  }}
  .model-body code {{
    background: #1e1f20;
    border: 1px solid rgba(255, 255, 255, 0.08);
    color: #a8c7fa;
    padding: 1px 6px;
    border-radius: 5px;
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: 12.5px;
  }}

  .meta-toggles {{
    display: flex;
    align-items: center;
    gap: 12px;
    font-size: 12.5px;
    color: #9aa0a6;
  }}
  .meta-pill {{
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 4px 10px;
    border-radius: 999px;
    background: #1e1f20;
    border: 1px solid rgba(255, 255, 255, 0.08);
    color: #c4c7c5;
    font-size: 12px;
  }}

  /* Authentic Material 3 MCP Approval Card */
  .mcp-card {{
    background: #1e1f20;
    border: 1px solid rgba(255, 255, 255, 0.12);
    border-radius: 16px;
    padding: 16px 18px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }}
  .mcp-head-row {{
    display: flex;
    align-items: center;
    gap: 10px;
  }}
  .mcp-icon {{
    width: 28px;
    height: 28px;
    border-radius: 8px;
    background: #282a2c;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #a8c7fa;
    flex-shrink: 0;
  }}
  .mcp-title {{
    font-size: 13.5px;
    font-weight: 500;
    color: #e3e3e3;
  }}
  .mcp-fn {{
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: 12px;
    color: #9aa0a6;
    margin-top: 1px;
  }}
  .mcp-desc {{
    font-size: 13px;
    color: #c4c7c5;
  }}
  .mcp-actions {{
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 2px;
  }}
  .m3-btn {{
    padding: 8px 16px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 500;
  }}
  .m3-text {{
    color: #a8c7fa;
    background: transparent;
  }}
  .m3-outlined {{
    color: #e3e3e3;
    border: 1px solid rgba(255, 255, 255, 0.18);
  }}
  .m3-filled {{
    background: #a8c7fa;
    color: #062e6f;
    font-weight: 600;
    box-shadow: 0 0 0 2px #131314, 0 0 0 4px rgba(168, 199, 250, 0.45);
  }}

  .followup-row {{
    display: flex;
    align-items: center;
    gap: 10px;
    margin-top: 2px;
  }}
  .chip {{
    padding: 8px 16px;
    border-radius: 12px;
    font-size: 13px;
    background: #1e1f20;
    border: 1px solid rgba(255, 255, 255, 0.12);
    color: #e3e3e3;
  }}
  .chip.primary {{
    background: #202b3d;
    border-color: rgba(168, 199, 250, 0.5);
    color: #d2e3fc;
  }}

  /* Authentic Bottom Gemini Composer */
  .composer-area {{
    padding: 12px 24px 16px;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    flex-shrink: 0;
  }}
  .composer {{
    width: {chat_w}px;
    transform: translateX({chat_shift}px);
    background: #1e1f20;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 28px;
    padding: 16px 20px 12px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }}
  .composer-input {{
    font-size: 15px;
    color: #9aa0a6;
  }}
  .composer-bar {{
    display: flex;
    align-items: center;
    justify-content: space-between;
  }}
  .bar-left, .bar-right {{
    display: flex;
    align-items: center;
    gap: 10px;
  }}
  .c-icon {{
    width: 34px;
    height: 34px;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    color: #c4c7c5;
  }}
  .c-pill {{
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-radius: 999px;
    font-size: 13px;
    color: #c4c7c5;
    background: rgba(255, 255, 255, 0.04);
  }}
  .c-model {{
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 500;
    color: #e3e3e3;
    background: rgba(255, 255, 255, 0.06);
  }}
  .disclaimer {{
    width: {chat_w}px;
    transform: translateX({chat_shift}px);
    text-align: center;
    font-size: 11.5px;
    color: #8e918f;
  }}

  /* Place REAL v4.2.0 HUD & Toast naturally in viewport */
  #gmah-hud {{
    position: fixed !important;
    right: 22px !important;
    bottom: 24px !important;
    left: auto !important;
    top: auto !important;
    z-index: 40 !important;
  }}
  #gmah-toast-stack {{
    position: fixed !important;
    top: 66px !important;
    right: 22px !important;
    z-index: 45 !important;
    width: 274px !important;
  }}
</style>
</head>
<body>
  <div class="workspace">
    <aside class="rail">
      <div class="rail-top">
        <div class="rail-btn">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>
        </div>
        <div class="rail-btn new-chat">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>
        </div>
      </div>
      <div class="rail-bottom">
        <div class="rail-btn">
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09c-.66 0-1.25.4-1.51 1Z"/></svg>
        </div>
      </div>
    </aside>

    <main class="main">
      <header class="topbar">
        <span class="wordmark">Gemini</span>
        <div class="topbar-right">
          <div class="avatar">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="4"/><path d="M4 20c0-4 3.6-6 8-6s8 2 8 6"/></svg>
          </div>
        </div>
      </header>

      <section class="stream">
        <div class="stream-inner">
          <div class="user-row">
            <div class="user-bubble">{copy['user_msg']}</div>
          </div>

          <div class="model-row">
            <div class="spark-wrap">
              <svg width="26" height="26" viewBox="0 0 28 28" fill="none">
                <defs>
                  <linearGradient id="gspark" x1="2" y1="2" x2="26" y2="26" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stop-color="#4285F4"/>
                    <stop offset="55%" stop-color="#9B72CB"/>
                    <stop offset="100%" stop-color="#D96570"/>
                  </linearGradient>
                </defs>
                <path d="M14 2C14.8 9.2 18.8 13.2 26 14C18.8 14.8 14.8 18.8 14 26C13.2 18.8 9.2 14.8 2 14C9.2 13.2 13.2 9.2 14 2Z" fill="url(#gspark)"/>
              </svg>
            </div>
            <div class="model-body">
              <div class="meta-toggles">
                <span>{copy['thinking']} ⌄</span>
                <span class="meta-pill">⚙ {copy['used_tool']} ⌄</span>
              </div>

              <p>{copy['ai_p1']}</p>

              <div class="mcp-card">
                <div class="mcp-head-row">
                  <div class="mcp-icon">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
                  </div>
                  <div>
                    <div class="mcp-title">{copy['mcp_head']}</div>
                    <div class="mcp-fn">{copy['mcp_fn']}</div>
                  </div>
                </div>
                <div class="mcp-desc">{copy['mcp_desc']}</div>
                <div class="mcp-actions">
                  <span class="m3-btn m3-text">{copy['btn_deny']}</span>
                  <span class="m3-btn m3-outlined">{copy['btn_once']}</span>
                  <span class="m3-btn m3-filled">{copy['btn_always']}</span>
                </div>
              </div>

              <p>{copy['ai_p2']}</p>

              <div class="followup-row">
                <span class="chip primary">{copy['chip_yes']}</span>
                <span class="chip">{copy['chip_alt']}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      <footer class="composer-area">
        <div class="composer">
          <div class="composer-input">{copy['composer_ph']}</div>
          <div class="composer-bar">
            <div class="bar-left">
              <div class="c-icon">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
              </div>
              <span class="c-pill">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/><line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/><line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/></svg>
                {copy['tools_lbl']}
              </span>
            </div>
            <div class="bar-right">
              <span class="c-model">{copy['model_lbl']} ⌄</span>
              <div class="c-icon">
                <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/></svg>
              </div>
            </div>
          </div>
        </div>
        <div class="disclaimer">{copy['disclaimer']}</div>
      </footer>
    </main>
  </div>

  <script src="defaults.js"></script>
  <script src="hud.js"></script>
  <script>
    (function() {{
      const D = window.GMAH_DEFAULTS;
      const s = D.mergeSettings({{
        language: {lang!r},
        theme: 'dark',
        enabled: true,
        autoAllow: true,
        autoContinue: true,
        backgroundMode: true,
        silentAudioKeepalive: true,
        onboardingCompleted: true,
        stallAlertEnabled: true,
        stallAutoRecoverEnabled: true,
        modelLockEnabled: true,
        preferredModel: '4 Neon',
        preferredThinkingLevel: 'High',
        showHud: true,
        hudMinimized: false
      }});
      const hud = window.GMAH_HUD.createHud({{}});
      hud.mount();
      hud.update({{
        conversationKey: 'chat:demo0001',
        settings: s,
        globalSettings: s,
        chatOverride: {{}},
        hasChatOverride: false,
        isNonChatPage: false,
        isGenerating: false,
        silentAudioState: 'playing',
        stallAlertActive: false,
        stallRecoveryActive: false,
        stallElapsedMs: 0,
        detectedModel: '4 Neon',
        detectedThinkingLevel: 'High',
        pageAllowCount: 6,
        pageContinueCount: 2,
        taskContinueCount: 2,
        lastStatusText: {copy['hud_status']!r},
        stats: {{ date: D.getTodayKey(), allowCount: 12, continueCount: 4 }},
        circuitBreaker: {{ tripped: false, reasonCode: null, reason: '' }},
        logs: []
      }});
      hud.showToast({{
        tone: 'success',
        title: {copy['toast_t']!r},
        detail: {copy['toast_d']!r},
        durationMs: 10000
      }});
    }})();
  </script>
</body>
</html>
"""


def main():
    hero_en = os.path.join(ASSETS_DIR, 'hero-banner.png')
    hero_zh = os.path.join(ASSETS_DIR, 'hero-banner-zh.png')

    render_html(build_viewport_html('en', 1440, 840), hero_en, 1440, 840, dpr=2, downsample=False)
    render_html(build_viewport_html('zh-CN', 1440, 840), hero_zh, 1440, 840, dpr=2, downsample=False)

    shutil.copyfile(hero_en, os.path.join(ASSETS_DIR, 'banner.png'))
    shutil.copyfile(hero_en, os.path.join(ASSETS_DIR, 'github-preview.png'))
    print('Synced assets/banner.png and assets/github-preview.png')

    # Exact 1280x800 RGB for Chrome Web Store Screenshot 1
    render_html(build_viewport_html('en', 1280, 800), STORE_S1, 1280, 800, dpr=2, downsample=True)


if __name__ == '__main__':
    main()
