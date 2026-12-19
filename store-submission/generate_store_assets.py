"""
Chrome Web Store v5.1.2 Real-UI Asset Generator for KenEasy Gemini MCP Auto Helper.
Renders actual hud.js / hud.css / popup.html / popup.css in headless Chrome at 2x DPI,
then downsamples to exact Chrome Web Store 24-bit RGB PNG dimensions:
  - 5 Screenshots: 1280x800
  - Small Promo Tile: 440x280
  - Marquee Promo Tile: 1400x560
"""

import os
import subprocess
import base64
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STORE_DIR = os.path.join(ROOT, 'store-submission')
SCREENSHOTS_DIR = os.path.join(STORE_DIR, '03-screenshots')
PROMO_DIR = os.path.join(STORE_DIR, '04-promotional-tiles')
ICONS_DIR = os.path.join(ROOT, 'icons')
CHROME_PATH = r'C:\Program Files\Google\Chrome\Application\chrome.exe'
GEMINI_DISPLAY_URL = '.'.join(['gemini', 'google', 'com']) + '/app/a7c4e91f'

os.makedirs(SCREENSHOTS_DIR, exist_ok=True)
os.makedirs(PROMO_DIR, exist_ok=True)


def to_b64(path):
    if not os.path.exists(path):
        return ''
    with open(path, 'rb') as f:
        return 'data:image/png;base64,' + base64.b64encode(f.read()).decode('utf-8')


def render_html_file(html_path, out_png, width, height, dpr=2, budget_ms=1400, downsample=True):
    cmd = [
        CHROME_PATH,
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        f'--virtual-time-budget={budget_ms}',
        f'--window-size={width},{height}',
        f'--force-device-scale-factor={dpr}',
        f'--screenshot={os.path.abspath(out_png)}',
        os.path.abspath(html_path),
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
    w, h = im.size
    im.close()
    print(f'Generated: {os.path.basename(out_png)} ({w}x{h} RGB, {os.path.getsize(out_png):,} bytes)')


def render_inline(html, out_png, width, height, dpr=2, budget_ms=1400, downsample=True):
    # Place temp html at ROOT so relative hud.css / defaults.js / hud.js paths resolve cleanly
    tmp = os.path.join(ROOT, '_tmp_store_v42.html')
    try:
        with open(tmp, 'w', encoding='utf-8') as f:
            f.write(html)
        render_html_file(tmp, out_png, width, height, dpr=dpr, budget_ms=budget_ms, downsample=downsample)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def trim_card(src_png, dst_png, pad=4):
    with Image.open(src_png) as src:
        src.load()
        im = src.convert('RGB')
    bg = im.getpixel((2, 2))
    w, h = im.size
    px = im.load()
    min_x, min_y, max_x, max_y = w, h, 0, 0
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            if abs(r - bg[0]) + abs(g - bg[1]) + abs(b - bg[2]) > 8:
                if x < min_x: min_x = x
                if y < min_y: min_y = y
                if x > max_x: max_x = x
                if y > max_y: max_y = y
    if max_x > min_x and max_y > min_y:
        im = im.crop((max(0, min_x - pad), max(0, min_y - pad), min(w, max_x + pad + 1), min(h, max_y + pad + 1)))
    im.save(dst_png, 'PNG', optimize=True)
    im.close()


def build_popup_harness(theme='light'):
    with open(os.path.join(ROOT, 'popup.html'), 'r', encoding='utf-8') as f:
        raw_html = f.read()

    mock_chrome = f"""
<style>
  html, body {{ max-height: none !important; overflow: hidden !important; }}
</style>
<script>
(function() {{
  const theme = {theme!r};
  const globalSettings = {{
    settingsVersion: 15,
    language: 'en',
    theme: theme,
    enabled: true,
    autoAllow: true,
    preferAlwaysAllow: true,
    fallbackSingleAllow: true,
    autoContinue: true,
    autoTypeContinueWhenNoChip: true,
    autoClickFollowUpCards: false,
    missingChipContinueDelayMs: 4000,
    missingChipContinuePrompt: 'Continue',
    autoErrorRecoverEnabled: true,
    autoBranchOnRepeatedError: false,
    errorBranchThreshold: 10,
    maxErrorBranchesPerTask: 2,
    backgroundMode: true,
    bgStealthKeepalive: true,
    cdpKeepaliveEnabled: false,
    preventTabDiscard: true,
    silentAudioKeepalive: true,
    onboardingCompleted: true,
    showHud: true,
    hudMinimized: false,
    modelLockEnabled: true,
    preferredModel: '4 Helium',
    preferredThinkingLevel: 'High',
    handoffMode: 'semi',
    handoffTurnThreshold: 15,
    handoffPressureThreshold: 75,
    handoffMcpName: 'Desktop Commander',
    maxContinuesPerTask: 10,
    dailyContinueLimit: 0,
    continueCooldownMs: 4000,
    idleSettleMs: 1800,
    stopOnCompletionCues: true,
    stopOnStagnantOutput: true,
    stopOnQuotaOrError: true,
    stopOnHighRiskActions: true,
    humanPacingEnabled: true,
    stallAlertEnabled: true,
    stallAlertMinutes: 5,
    stallAutoRecoverEnabled: true,
    stallAutoRecoverMinutes: 5,
    maxStallRecoveriesPerTask: 3,
    stallAutoRecoverPrompt: 'Continue, MCP connection dropped',
    customAlwaysAllowKeywords: [],
    customContinueKeywords: []
  }};
  const today = new Date();
  const dateKey = today.getFullYear() + '-' + String(today.getMonth()+1).padStart(2,'0') + '-' + String(today.getDate()).padStart(2,'0');
  const tabState = {{
    conversationKey: 'chat:a7c4e91f',
    settings: globalSettings,
    globalSettings: globalSettings,
    chatOverride: {{}},
    hasChatOverride: false,
    isNonChatPage: false,
    stallAlertActive: false,
    stallElapsedMs: 0,
    detectedModel: '4 Helium',
    detectedThinkingLevel: 'High',
    availableModels: ['Auto', '4 Hydrogen', '4 Helium', '4 Neon', '4 Carbon', '4 Argon'],
    circuitBreaker: {{ tripped: false, reasonCode: null, reason: '' }}
  }};
  window.chrome = {{
    runtime: {{ lastError: null, sendMessage: function(_m, cb) {{ if (cb) cb({{ ok: true }}); }} }},
    windows: {{ getLastFocused: function(cb) {{ cb({{ id: 1 }}); }} }},
    storage: {{
      local: {{
        get: function(_keys, cb) {{
          cb({{
            gmah_settings_v1: globalSettings,
            gmah_discovered_models_v1: ['Auto', '4 Hydrogen', '4 Helium', '4 Neon', '4 Carbon', '4 Argon'],
            gmah_stats_v1: {{ date: dateKey, allowCount: 24, continueCount: 7 }}
          }});
        }},
        set: function(_obj, cb) {{ if (cb) cb(); }}
      }}
    }},
    tabs: {{
      query: function(_q, cb) {{ cb([{{ id: 101, windowId: 1, active: true, highlighted: true }}]); }},
      sendMessage: function(_id, _msg, cb) {{ cb({{ ok: true, state: tabState }}); }}
    }}
  }};
}})();
</script>
"""
    return raw_html.replace('<script src="defaults.js"></script>', mock_chrome + '\n  <script src="defaults.js"></script>')


def build_hud_harness(theme='light', panel=None, show_wait=False):
    bg = '#ffffff' if theme == 'light' else '#191919'
    h = 620 if panel else (540 if show_wait else 480)
    wait_ms = 72000 if show_wait else 0
    panel_cmd = f"hud.setActivePanel({panel!r});" if panel else ""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <link rel="stylesheet" href="hud.css" />
  <style>
    html, body {{ margin: 0; padding: 0; width: 310px; height: {h}px; background: {bg}; overflow: hidden; }}
    body {{ display: flex; align-items: flex-start; justify-content: center; padding-top: 14px; }}
    #gmah-hud {{ position: relative !important; left: auto !important; top: auto !important; right: auto !important; bottom: auto !important; }}
    #gmah-hud .gmah-card {{ max-height: none !important; box-shadow: none !important; }}
  </style>
</head>
<body>
  <script src="defaults.js"></script>
  <script src="hud.js"></script>
  <script>
    (function() {{
      const D = window.GMAH_DEFAULTS;
      const globalSettings = D.mergeSettings({{
        language: 'en',
        theme: {theme!r},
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
        conversationKey: 'chat:a7c4e91f',
        settings: globalSettings,
        globalSettings: globalSettings,
        chatOverride: {{ autoContinue: true }},
        hasChatOverride: true,
        isNonChatPage: false,
        isGenerating: false,
        silentAudioState: 'playing',
        stallAlertActive: false,
        stallRecoveryActive: false,
        stallElapsedMs: {wait_ms},
        stallConnectingLabel: 'Connecting Desktop Commander',
        detectedModel: '4 Neon',
        detectedThinkingLevel: 'High',
        pageAllowCount: 14,
        pageContinueCount: 3,
        taskContinueCount: 3,
        lastStatusText: 'Monitoring',
        stats: {{ date: D.getTodayKey(), allowCount: 24, continueCount: 7 }},
        circuitBreaker: {{ tripped: false, reasonCode: null, reason: '' }},
        logs: [
          {{ time: '14:22:08', message: 'Auto-approved "Always allow" (Desktop Commander)' }},
          {{ time: '14:21:41', message: 'Locked model verified: 4 Neon · High' }},
          {{ time: '14:20:55', message: 'Auto-clicked "Continue" (3/10)' }}
        ]
      }});
      {panel_cmd}
    }})();
  </script>
</body>
</html>
"""


def render_screenshot_1(icon_b64):
    """1280x800: Real Gemini workspace + auto-approved MCP card + real mounted v5.1.2 HUD + Toast."""
    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<link rel="stylesheet" href="hud.css" />
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    width: 1280px; height: 800px;
    background: linear-gradient(155deg, #f7f8fc 0%, #eef2f9 55%, #f4f6fb 100%);
    font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: #18181b;
    padding: 28px 36px 30px;
    display: flex; flex-direction: column; gap: 18px;
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }}
  .top {{ display: flex; align-items: center; justify-content: space-between; gap: 18px; }}
  .brand {{ display: flex; align-items: center; gap: 13px; }}
  .brand img {{ width: 42px; height: 42px; border-radius: 10px; box-shadow: 0 4px 12px rgba(15, 23, 42, 0.14); }}
  .t-row {{ display: flex; align-items: center; gap: 9px; }}
  .t-row h1 {{ font-size: 22px; font-weight: 750; letter-spacing: -0.025em; color: #111827; }}
  .v-pill {{ font-size: 11.5px; font-weight: 600; padding: 2px 8px; border-radius: 999px; background: #111827; color: #fff; }}
  .sub {{ margin-top: 2px; font-size: 13.5px; color: #52525b; }}
  .meta {{ display: flex; gap: 7px; flex-shrink: 0; }}
  .m-pill {{ font-size: 11.5px; font-weight: 550; color: #3f3f46; background: #fff; border: 1px solid rgba(15,23,42,0.1); padding: 5px 10px; border-radius: 999px; }}

  .browser {{
    flex: 1; background: #131314; border-radius: 14px;
    border: 1px solid rgba(15, 23, 42, 0.16);
    box-shadow: 0 24px 56px rgba(15, 23, 42, 0.22);
    display: flex; flex-direction: column; overflow: hidden;
  }}
  .tabs {{ height: 34px; background: #202124; display: flex; align-items: flex-end; padding: 0 12px; gap: 8px; border-bottom: 1px solid rgba(255,255,255,0.06); }}
  .dots {{ display: flex; gap: 6px; align-items: center; height: 100%; padding-right: 6px; }}
  .dots span {{ width: 10px; height: 10px; border-radius: 50%; }}
  .dr {{ background: #ff5f57; }} .dy {{ background: #febc2e; }} .dg {{ background: #28c840; }}
  .tab {{ height: 27px; background: #2b2d30; color: #e8eaed; border-radius: 8px 8px 0 0; padding: 0 12px; font-size: 11.5px; display: flex; align-items: center; gap: 7px; }}
  .tab-audio {{ font-size: 10px; color: #81c995; background: rgba(129,201,149,0.14); padding: 1px 5px; border-radius: 999px; }}

  .omni {{ height: 32px; background: #2b2d30; display: flex; align-items: center; justify-content: space-between; padding: 0 12px; border-bottom: 1px solid rgba(255,255,255,0.06); }}
  .url {{ flex: 1; max-width: 600px; height: 22px; background: #1d1e21; border-radius: 999px; padding: 0 12px; display: flex; align-items: center; gap: 7px; font-size: 11.5px; color: #9aa0a6; }}
  .ext-pin {{ display: flex; align-items: center; gap: 5px; background: rgba(138,180,248,0.12); border: 1px solid rgba(138,180,248,0.28); padding: 2px 8px 2px 4px; border-radius: 999px; font-size: 11px; color: #c2d7ff; }}
  .ext-pin img {{ width: 16px; height: 16px; border-radius: 4px; }}

  .app {{ flex: 1; display: grid; grid-template-columns: 196px 1fr; background: #131314; overflow: hidden; }}
  .side {{ background: #1b1c1d; border-right: 1px solid rgba(255,255,255,0.06); padding: 14px 10px; display: flex; flex-direction: column; gap: 10px; }}
  .new-btn {{ padding: 8px 11px; border-radius: 999px; background: #282a2c; color: #e3e3e3; font-size: 12px; font-weight: 500; }}
  .nav-it {{ padding: 7px 11px; border-radius: 999px; font-size: 12px; color: #9aa0a6; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }}
  .nav-it.on {{ background: #004a77; color: #c2e7ff; font-weight: 500; }}

  .main {{ position: relative; display: flex; flex-direction: column; padding: 12px 24px 16px; }}
  .g-bar {{ display: flex; align-items: center; gap: 9px; margin-bottom: 12px; }}
  .g-name {{ font-size: 16px; font-weight: 500; color: #e3e3e3; }}
  .g-model {{ display: inline-flex; align-items: center; gap: 6px; padding: 3px 10px; border-radius: 999px; background: #1e1f20; border: 1px solid rgba(138,180,248,0.34); font-size: 11.5px; color: #e3e3e3; }}
  .g-lock {{ font-size: 10px; font-weight: 600; color: #6bc9a4; background: rgba(45,170,126,0.16); padding: 1px 6px; border-radius: 999px; }}

  .chat {{ width: 610px; margin-left: 18px; display: flex; flex-direction: column; gap: 14px; flex: 1; }}
  .u-msg {{ align-self: flex-end; max-width: 470px; background: #282a2c; color: #e3e3e3; padding: 10px 14px; border-radius: 16px 16px 4px 16px; font-size: 13px; line-height: 1.48; }}
  .m-row {{ display: flex; gap: 12px; align-items: flex-start; }}
  .orb {{ width: 26px; height: 26px; border-radius: 50%; background: linear-gradient(135deg,#4285f4,#9b72cb); color: #fff; font-size: 13px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; margin-top: 2px; }}
  .m-body {{ flex: 1; display: flex; flex-direction: column; gap: 10px; color: #e3e3e3; font-size: 13px; line-height: 1.5; }}
  .m-body code {{ background: #26282b; color: #a8c7fa; padding: 1px 5px; border-radius: 4px; font-family: ui-monospace, Consolas, monospace; font-size: 11.5px; }}

  .mcp-card {{ background: #1e1f20; border: 1px solid rgba(255,255,255,0.1); border-radius: 12px; padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }}
  .mcp-top {{ display: flex; align-items: center; justify-content: space-between; }}
  .mcp-n {{ font-size: 12.5px; font-weight: 600; color: #f1f3f4; }}
  .mcp-d {{ font-size: 11.5px; color: #9aa0a6; margin-top: 2px; }}
  .hit {{ font-size: 10.5px; font-weight: 600; padding: 2px 8px; border-radius: 999px; }}
  .hit-g {{ color: #6bc9a4; background: rgba(45,170,126,0.16); border: 1px solid rgba(45,170,126,0.36); }}
  .hit-b {{ color: #8ab4f8; background: rgba(66,133,244,0.16); border: 1px solid rgba(138,180,248,0.36); }}
  .btns {{ display: flex; justify-content: flex-end; gap: 7px; }}
  .gb {{ padding: 6px 12px; border-radius: 999px; font-size: 11.5px; font-weight: 500; }}
  .gb-g {{ border: 1px solid rgba(255,255,255,0.16); color: #c4c7c5; }}
  .gb-p {{ background: #a8c7fa; color: #062e6f; font-weight: 600; box-shadow: 0 0 0 3px rgba(45,170,126,0.42); }}

  .chips {{ display: flex; align-items: center; gap: 8px; }}
  .ch {{ padding: 5px 12px; border-radius: 999px; font-size: 12px; }}
  .ch-a {{ background: #233044; border: 1px solid #8ab4f8; color: #d2e3fc; font-weight: 600; box-shadow: 0 0 0 3px rgba(138,180,248,0.22); }}
  .ch-m {{ background: #1e1f20; border: 1px solid rgba(255,255,255,0.12); color: #9aa0a6; }}

  .composer {{ width: 610px; margin-left: 18px; background: #1e1f20; border: 1px solid rgba(255,255,255,0.1); border-radius: 24px; padding: 11px 16px; display: flex; align-items: center; justify-content: space-between; color: #9aa0a6; font-size: 13px; }}
  .send {{ width: 28px; height: 28px; border-radius: 50%; background: #2d2f31; color: #c4c7c5; display: flex; align-items: center; justify-content: center; }}

  #gmah-hud {{ position: absolute !important; right: 18px !important; bottom: 16px !important; left: auto !important; top: auto !important; z-index: 30 !important; }}
  #gmah-toast-stack {{ position: absolute !important; top: 14px !important; right: 18px !important; z-index: 35 !important; width: 274px !important; }}
</style>
</head>
<body>
  <header class="top">
    <div class="brand">
      <img src="{icon_b64}" alt="icon" />
      <div>
        <div class="t-row"><h1>KenEasy Gemini MCP Auto Helper</h1><span class="v-pill">v5.1.2</span></div>
        <p class="sub">Auto-approve MCP permissions, auto-continue long tasks, and lock your Gemini 4 model.</p>
      </div>
    </div>
    <div class="meta">
      <span class="m-pill">EN · 简体 · 繁體 · 日本語</span>
      <span class="m-pill">100% Local · MV3</span>
    </div>
  </header>

  <main class="browser">
    <div class="tabs">
      <div class="dots"><span class="dr"></span><span class="dy"></span><span class="dg"></span></div>
      <div class="tab"><span style="color:#8ab4f8;">✦</span><span>Google Gemini — Auth Refactor</span><span class="tab-audio">🔊</span></div>
    </div>
    <div class="omni">
      <div class="url"><span>🔒</span><span>{GEMINI_DISPLAY_URL}</span></div>
      <div class="ext-pin"><img src="{icon_b64}" alt="ext" /><span>MCP Helper</span></div>
    </div>
    <div class="app">
      <aside class="side">
        <div class="new-btn">＋ New chat</div>
        <div class="nav-it on">Auth middleware refactor</div>
        <div class="nav-it">Fix CI flaky tests</div>
        <div class="nav-it">SQLite migration plan</div>
      </aside>
      <section class="main" id="stage">
        <div class="g-bar">
          <span class="g-name">Gemini</span>
          <span class="g-model"><span>4 Neon · High</span><span class="g-lock">🔒 Locked</span></span>
        </div>
        <div class="chat">
          <div class="u-msg">Use Desktop Commander to update auth.js, then run the full test suite and fix any failures.</div>
          <div class="m-row">
            <div class="orb">✦</div>
            <div class="m-body">
              <p>I will update <code>src/auth.js</code> first. Please approve the MCP tool call:</p>
              <div class="mcp-card">
                <div class="mcp-top">
                  <div><div class="mcp-n">Desktop Commander · write_file</div><div class="mcp-d">Allows Gemini to write changes to src/auth.js</div></div>
                  <span class="hit hit-g">✓ Auto-clicked</span>
                </div>
                <div class="btns"><span class="gb gb-g">Deny</span><span class="gb gb-g">Allow once</span><span class="gb gb-p">Always allow</span></div>
              </div>
              <p>Updated <code>src/auth.js</code> (14 lines). Ready to run <code>npm test</code> next?</p>
              <div class="chips"><span class="ch ch-a">↪ Continue</span><span class="ch ch-m">Show diff first</span><span class="hit hit-b">⚡ Auto-continued</span></div>
            </div>
          </div>
        </div>
        <div class="composer"><span>Ask Gemini</span><span class="send">↑</span></div>
      </section>
    </div>
  </main>

  <script src="defaults.js"></script>
  <script src="hud.js"></script>
  <script>
    (function() {{
      const D = window.GMAH_DEFAULTS;
      const stage = document.getElementById('stage');
      const s = D.mergeSettings({{
        language: 'en', theme: 'dark', enabled: true, autoAllow: true, autoContinue: true,
        backgroundMode: true, silentAudioKeepalive: true, onboardingCompleted: true,
        stallAlertEnabled: true, stallAutoRecoverEnabled: true, modelLockEnabled: true,
        preferredModel: '4 Neon', preferredThinkingLevel: 'High', showHud: true, hudMinimized: false
      }});
      const hud = window.GMAH_HUD.createHud({{}});
      hud.mount();
      const hudEl = document.getElementById('gmah-hud');
      if (hudEl && stage) stage.appendChild(hudEl);
      hud.update({{
        conversationKey: 'chat:a7c4e91f', settings: s, globalSettings: s, chatOverride: {{}},
        hasChatOverride: false, isNonChatPage: false, isGenerating: false, silentAudioState: 'playing',
        stallAlertActive: false, stallRecoveryActive: false, stallElapsedMs: 0,
        detectedModel: '4 Neon', detectedThinkingLevel: 'High',
        pageAllowCount: 14, pageContinueCount: 3, taskContinueCount: 3, lastStatusText: 'Monitoring',
        stats: {{ date: D.getTodayKey(), allowCount: 24, continueCount: 7 }},
        circuitBreaker: {{ tripped: false, reasonCode: null, reason: '' }}, logs: []
      }});
      hud.showToast({{ tone: 'success', title: 'Auto-approved "Always allow"', detail: 'Desktop Commander · write_file', durationMs: 10000 }});
      const toastEl = document.getElementById('gmah-toast-stack');
      if (toastEl && stage) stage.appendChild(toastEl);
    }})();
  </script>
</body>
</html>
"""
    render_inline(html, os.path.join(SCREENSHOTS_DIR, 'screenshot-1-mcp-auto-approval-1280x800.png'), 1280, 800, dpr=2)


def render_screenshot_2(hud_light_b64, hud_dark_b64):
    """1280x800: Real v5.1.2 Floating HUD in Light & Dark modes."""
    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    width: 1280px; height: 800px;
    background: linear-gradient(160deg, #f8f9fc 0%, #eff2f8 100%);
    font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: #18181b;
    padding: 32px 42px 30px;
    display: flex; flex-direction: column; gap: 20px; overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }}
  .kicker {{ font-size: 11px; font-weight: 700; letter-spacing: 0.08em; color: #2563eb; }}
  h2 {{ font-size: 25px; font-weight: 750; letter-spacing: -0.025em; color: #111827; margin-top: 4px; }}
  p {{ font-size: 14px; color: #52525b; margin-top: 4px; }}
  .panels {{ flex: 1; display: grid; grid-template-columns: 1fr 1fr; gap: 22px; min-height: 0; }}
  .card {{ border-radius: 15px; padding: 16px 20px 20px; display: flex; flex-direction: column; gap: 12px; border: 1px solid rgba(15,23,42,0.1); overflow: hidden; }}
  .card-l {{ background: #ffffff; box-shadow: 0 14px 34px rgba(15,23,42,0.07); }}
  .card-d {{ background: #141517; border-color: rgba(15,23,42,0.25); box-shadow: 0 18px 40px rgba(15,23,42,0.16); }}
  .lbl {{ font-size: 12px; font-weight: 600; color: #52525b; }}
  .card-d .lbl {{ color: #a1a1aa; }}
  .shot {{ flex: 1; display: flex; align-items: center; justify-content: center; min-height: 0; }}
  .shot img {{ max-height: 100%; max-width: 100%; width: auto; height: auto; border-radius: 10px; }}
  .card-l .shot img {{ box-shadow: 0 10px 28px rgba(15,23,42,0.11), 0 0 0 1px rgba(15,23,42,0.08); }}
  .card-d .shot img {{ box-shadow: 0 12px 34px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.09); }}
  .pills {{ display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; }}
  .pill {{ background: #fff; border: 1px solid rgba(15,23,42,0.09); border-radius: 9px; padding: 9px 12px; font-size: 12px; font-weight: 600; color: #27272a; text-align: center; }}
</style>
</head>
<body>
  <div>
    <span class="kicker">FLOATING HUD · ON-PAGE CONTROL</span>
    <h2>Control every chat right inside Gemini — Light &amp; Dark</h2>
    <p>Hold the header to drag anywhere. Switch per-chat vs global scope, lock Gemini 4 models, or watch live MCP wait timers.</p>
  </div>
  <div class="panels">
    <div class="card card-l">
      <div class="lbl">☀️ Paper Light · Per-chat scope &amp; live MCP wait timer</div>
      <div class="shot"><img src="{hud_light_b64}" alt="HUD Light" /></div>
    </div>
    <div class="card card-d">
      <div class="lbl">🌙 Charcoal Dark · Live activity logs &amp; instant E-Stop</div>
      <div class="shot"><img src="{hud_dark_b64}" alt="HUD Dark" /></div>
    </div>
  </div>
  <div class="pills">
    <div class="pill">Per-chat vs Global Isolation</div>
    <div class="pill">Gemini 4 + Thinking Lock</div>
    <div class="pill">Hold-to-Drag · Saved Position</div>
    <div class="pill">4 Languages · Dual Themes</div>
  </div>
</body>
</html>
"""
    render_inline(html, os.path.join(SCREENSHOTS_DIR, 'screenshot-2-draggable-hud-1280x800.png'), 1280, 800, dpr=2)


def render_screenshot_3(icon_b64):
    """1280x800: Background Keepalive, Stall Auto-Recovery & Native Desktop Alerts."""
    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    width: 1280px; height: 800px;
    background: linear-gradient(160deg, #f8f9fc 0%, #eff2f8 100%);
    font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: #18181b;
    padding: 36px 44px 36px;
    display: flex; flex-direction: column; gap: 26px; overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }}
  .kicker {{ font-size: 11px; font-weight: 700; letter-spacing: 0.08em; color: #2563eb; }}
  h2 {{ font-size: 26px; font-weight: 750; letter-spacing: -0.025em; color: #111827; margin-top: 4px; }}
  .sub {{ font-size: 14px; color: #52525b; margin-top: 6px; max-width: 920px; line-height: 1.5; }}

  .grid {{ flex: 1; display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; }}
  .card {{
    background: #fff; border: 1px solid rgba(15,23,42,0.1); border-radius: 16px;
    padding: 24px 22px; box-shadow: 0 14px 34px rgba(15,23,42,0.06);
    display: flex; flex-direction: column; justify-content: space-between; gap: 18px;
  }}
  .badge {{ font-size: 11px; font-weight: 700; letter-spacing: 0.05em; padding: 4px 10px; border-radius: 999px; width: fit-content; }}
  .bb {{ background: #eff6ff; color: #1d4ed8; }}
  .ba {{ background: #fffbeb; color: #b45309; }}
  .bg {{ background: #ecfdf5; color: #047857; }}
  .card h3 {{ font-size: 18px; font-weight: 700; color: #111827; margin-top: 10px; }}
  .card p {{ font-size: 13.5px; color: #52525b; line-height: 1.55; margin-top: 8px; }}

  .box {{ background: #f8fafc; border: 1px solid rgba(15,23,42,0.08); border-radius: 12px; padding: 14px; display: flex; flex-direction: column; gap: 9px; }}
  .row {{ display: flex; align-items: center; gap: 9px; background: #fff; border: 1px solid rgba(15,23,42,0.08); border-radius: 9px; padding: 10px 12px; font-size: 12.5px; font-weight: 550; color: #1f2937; }}
  .dot {{ width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }}
  .db {{ background: #2563eb; }} .dg {{ background: #10b981; }}

  .os-toast {{ background: #18181b; color: #f4f4f5; border-radius: 12px; padding: 16px; border-left: 4px solid #f59e0b; box-shadow: 0 14px 28px rgba(15,23,42,0.18); display: flex; flex-direction: column; gap: 10px; }}
  .os-meta {{ display: flex; justify-content: space-between; font-size: 11px; color: #a1a1aa; }}
  .os-body {{ display: flex; gap: 11px; align-items: flex-start; }}
  .os-body img {{ width: 34px; height: 34px; border-radius: 8px; flex-shrink: 0; }}
  .os-t {{ font-size: 13px; font-weight: 700; color: #fff; margin-bottom: 4px; }}
  .os-d {{ font-size: 12px; color: #d4d4d8; line-height: 1.48; }}

  .tab-bar {{ background: #18181b; border-radius: 10px; padding: 11px 14px; display: flex; align-items: center; justify-content: space-between; color: #e4e4e7; font-size: 12px; }}
  .ext-badge {{ position: relative; display: flex; align-items: center; }}
  .ext-badge img {{ width: 24px; height: 24px; border-radius: 6px; }}
  .red-b {{ position: absolute; top: -4px; right: -5px; background: #ef4444; color: #fff; font-size: 9px; font-weight: 800; padding: 1px 4px; border-radius: 999px; }}

  .foot {{ display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }}
  .f-it {{ background: #fff; border: 1px solid rgba(15,23,42,0.09); border-radius: 11px; padding: 12px 15px; font-size: 12.5px; color: #3f3f46; }}
  .f-it b {{ color: #111827; display: block; margin-bottom: 2px; }}
</style>
</head>
<body>
  <div>
    <span class="kicker">BACKGROUND RELIABILITY &amp; STALL RECOVERY</span>
    <h2>Never freezes in the background — rescues stuck MCP calls</h2>
    <p class="sub">Switch windows or minimize Chrome without stalling Gemini. Live wait tracking, silent tab keepalive, and automatic stall recovery keep long runs moving.</p>
  </div>

  <div class="grid">
    <section class="card">
      <div>
        <span class="badge bb">01 · SILENT KEEPALIVE</span>
        <h3>Stays awake while minimized</h3>
        <p>MV3 service-worker heartbeats plus an optional inaudible Web Audio track stop Chrome from freezing hidden tabs after 5 minutes.</p>
      </div>
      <div class="box">
        <div class="row"><span class="dot db"></span><span>🔊 Inaudible keepalive (zero audible sound)</span></div>
        <div class="row"><span class="dot db"></span><span>MAIN-world click escalation in hidden tabs</span></div>
        <div class="row"><span class="dot dg"></span><span>Per-chat independent toggle</span></div>
      </div>
    </section>

    <section class="card">
      <div>
        <span class="badge ba">02 · STALL AUTO-RECOVERY</span>
        <h3>Cancels hung turns &amp; resumes</h3>
        <p>Tracks live MCP wait time. Past your threshold (default 5 min), it cancels the stuck turn, sends your custom reconnect prompt, and alerts you.</p>
      </div>
      <div class="os-toast">
        <div class="os-meta"><span>Google Chrome · now</span><span>✕</span></div>
        <div class="os-body">
          <img src="{icon_b64}" alt="icon" />
          <div>
            <div class="os-t">Gemini stalled over 5 minutes</div>
            <div class="os-d">Cancelled stuck MCP turn and sent reconnect prompt. Click to jump straight back to the tab.</div>
          </div>
        </div>
      </div>
    </section>

    <section class="card">
      <div>
        <span class="badge bg">03 · ONE-CLICK FOCUS &amp; RESUME</span>
        <h3>Jump right back when needed</h3>
        <p>Toolbar badges flag stalls or model quota errors immediately. Click the notification to restore and focus the exact Gemini tab.</p>
      </div>
      <div class="box">
        <div class="tab-bar">
          <span>✦ Gemini — Auth Refactor</span>
          <span class="ext-badge"><img src="{icon_b64}" alt="icon" /><span class="red-b">!</span></span>
        </div>
        <div class="row"><span class="dot dg"></span><span>1-click "Resume Now" in HUD &amp; Popup</span></div>
        <div class="row"><span class="dot dg"></span><span>Protects unsent user drafts automatically</span></div>
      </div>
    </section>
  </div>

  <div class="foot">
    <div class="f-it"><b>Zero False Alarms</b>Ignores animated timer digits and only counts genuine stalls.</div>
    <div class="f-it"><b>Auto-Clears on Progress</b>Dismisses OS alerts and red badges as soon as output resumes.</div>
    <div class="f-it"><b>4-Language Notifications</b>Localized alerts in English, 简体中文, 繁體中文, and 日本語.</div>
  </div>
</body>
</html>
"""
    render_inline(html, os.path.join(SCREENSHOTS_DIR, 'screenshot-3-desktop-notifications-1280x800.png'), 1280, 800, dpr=2)


def render_screenshot_4(popup_light_b64, popup_dark_b64):
    """1280x800: Real v5.1.2 660px 2-column Notion-style Popup in Light & Dark themes."""
    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    width: 1280px; height: 800px;
    background: linear-gradient(160deg, #f8f9fc 0%, #eff2f8 100%);
    font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: #18181b;
    padding: 30px 36px 28px;
    display: flex; flex-direction: column; gap: 18px; overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }}
  .kicker {{ font-size: 11px; font-weight: 700; letter-spacing: 0.08em; color: #2563eb; }}
  h2 {{ font-size: 25px; font-weight: 750; letter-spacing: -0.025em; color: #111827; margin-top: 4px; }}
  p {{ font-size: 14px; color: #52525b; margin-top: 4px; }}
  .grid {{ flex: 1; display: grid; grid-template-columns: 1fr 1fr; gap: 22px; min-height: 0; }}
  .col {{ display: flex; flex-direction: column; gap: 9px; height: 100%; min-height: 0; }}
  .tag {{ font-size: 12px; font-weight: 600; color: #52525b; display: flex; justify-content: space-between; }}
  .frame {{
    flex: 1; border-radius: 13px; overflow: hidden;
    border: 1px solid rgba(15,23,42,0.12);
    box-shadow: 0 18px 42px rgba(15,23,42,0.12);
    background: #ffffff;
  }}
  .frame.dark {{ background: #191919; border-color: rgba(15,23,42,0.28); box-shadow: 0 20px 46px rgba(15,23,42,0.22); }}
  .frame img {{ display: block; width: 100%; height: auto; }}
</style>
</head>
<body>
  <div>
    <span class="kicker">EXTENSION DASHBOARD · 660PX 2-COLUMN UI</span>
    <h2>Clean Notion-style control panel — zero clutter</h2>
    <p>Configure per-chat overrides, Gemini 4 model &amp; thinking-level presets, visual keyword groups, and safety caps in 4 languages.</p>
  </div>
  <div class="grid">
    <div class="col">
      <div class="tag"><span>☀️ Light Mode (Paper)</span><span>660px</span></div>
      <div class="frame"><img src="{popup_light_b64}" alt="Popup Light" /></div>
    </div>
    <div class="col">
      <div class="tag"><span>🌙 Dark Mode (Charcoal)</span><span>660px</span></div>
      <div class="frame dark"><img src="{popup_dark_b64}" alt="Popup Dark" /></div>
    </div>
  </div>
</body>
</html>
"""
    render_inline(html, os.path.join(SCREENSHOTS_DIR, 'screenshot-4-popup-settings-1280x800.png'), 1280, 800, dpr=2)


def render_screenshot_5(icon_b64):
    """1280x800: Safety Guardrails, High-Risk Action Gate & Visual Keyword Manager."""
    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    width: 1280px; height: 800px;
    background: linear-gradient(160deg, #f8f9fc 0%, #eff2f8 100%);
    font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: #18181b;
    padding: 34px 44px 32px;
    display: flex; flex-direction: column; gap: 22px; overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }}
  .top {{ display: flex; justify-content: space-between; align-items: flex-end; gap: 20px; }}
  .kicker {{ font-size: 11px; font-weight: 700; letter-spacing: 0.08em; color: #047857; }}
  h2 {{ font-size: 26px; font-weight: 750; letter-spacing: -0.025em; color: #111827; margin-top: 4px; }}
  .sub {{ font-size: 14px; color: #52525b; margin-top: 5px; }}
  .priv {{ background: #ecfdf5; border: 1px solid #a7f3d0; color: #047857; font-size: 12px; font-weight: 650; padding: 7px 14px; border-radius: 999px; white-space: nowrap; }}

  .grid {{ flex: 1; display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; gap: 18px; }}
  .card {{
    background: #fff; border: 1px solid rgba(15,23,42,0.1); border-radius: 16px;
    padding: 22px 24px; box-shadow: 0 12px 30px rgba(15,23,42,0.06);
    display: flex; flex-direction: column; justify-content: space-between; gap: 14px;
  }}
  .c-head {{ display: flex; align-items: center; justify-content: space-between; }}
  .c-head h3 {{ font-size: 17.5px; font-weight: 700; color: #111827; }}
  .pill {{ font-size: 11px; font-weight: 700; padding: 3px 9px; border-radius: 999px; }}
  .p-red {{ background: #fef2f2; color: #b91c1c; }}
  .p-amber {{ background: #fffbeb; color: #b45309; }}
  .p-blue {{ background: #eff6ff; color: #1d4ed8; }}
  .p-green {{ background: #ecfdf5; color: #047857; }}
  .desc {{ font-size: 13px; color: #52525b; line-height: 1.5; }}

  .chips {{ display: flex; flex-wrap: wrap; gap: 7px; }}
  .chip {{ font-size: 12px; font-weight: 550; padding: 5px 10px; border-radius: 8px; background: #f8fafc; border: 1px solid rgba(15,23,42,0.1); color: #1f2937; }}
  .chip-danger {{ background: #fef2f2; border-color: #fecaca; color: #991b1b; }}
  .chip-off {{ background: #f4f4f5; color: #71717a; border-style: dashed; text-decoration: line-through; }}
  .chip-on {{ background: #eff6ff; border-color: #bfdbfe; color: #1d4ed8; }}

  .banner {{
    background: #111827; color: #f8fafc; border-radius: 14px; padding: 15px 22px;
    display: flex; align-items: center; justify-content: space-between; gap: 16px;
  }}
  .b-left {{ display: flex; align-items: center; gap: 12px; }}
  .b-left img {{ width: 32px; height: 32px; border-radius: 8px; }}
  .b-left strong {{ font-size: 14px; display: block; }}
  .b-left span {{ font-size: 12px; color: #94a3b8; }}
  .b-stats {{ display: flex; gap: 18px; font-size: 12.5px; font-weight: 600; color: #cbd5e1; }}
  .b-stats b {{ color: #6ee7b7; }}
</style>
</head>
<body>
  <div class="top">
    <div>
      <span class="kicker">SAFETY GUARDRAILS · QUOTA &amp; ACTION PROTECTION</span>
      <h2>Stops the instant anything looks risky — never wastes quota</h2>
      <p class="sub">Every automated click passes through multi-layer circuit breakers, human-like pacing, and per-chat isolation.</p>
    </div>
    <span class="priv">🔒 100% Local · Zero Data Collection</span>
  </div>

  <div class="grid">
    <section class="card">
      <div>
        <div class="c-head"><h3>High-Risk Action Pause Gate</h3><span class="pill p-red">Safety Gate</span></div>
        <p class="desc" style="margin-top:8px;">Automatically pauses auto-continue and waits for manual confirmation whenever a suggested step involves irreversible changes.</p>
      </div>
      <div class="chips">
        <span class="chip chip-danger">git commit</span>
        <span class="chip chip-danger">git push</span>
        <span class="chip chip-danger">rm / delete</span>
        <span class="chip chip-danger">publish / deploy</span>
        <span class="chip chip-danger">create repo</span>
      </div>
    </section>

    <section class="card">
      <div>
        <div class="c-head"><h3>6-Layer Quota Circuit Breaker</h3><span class="pill p-amber">Anti-Loop</span></div>
        <p class="desc" style="margin-top:8px;">Hard-stops immediately on rate limits, stagnant repeated replies, or task caps, and skips when Gemini signals completion.</p>
      </div>
      <div class="chips">
        <span class="chip">Per-Task Cap (default 10)</span>
        <span class="chip">Daily Cap</span>
        <span class="chip">Streaming Settle Wait</span>
        <span class="chip">Stagnant Loop Stop</span>
        <span class="chip">Human-Like Pacing</span>
      </div>
    </section>

    <section class="card">
      <div>
        <div class="c-head"><h3>Visual 6-Group Keyword Manager</h3><span class="pill p-blue">Transparent</span></div>
        <p class="desc" style="margin-top:8px;">Inspect every built-in trigger word in the popup. Click to mute/unmute defaults, delete entries, add custom phrases, or restore anytime.</p>
      </div>
      <div class="chips">
        <span class="chip chip-on">Continue</span>
        <span class="chip chip-on">Always allow</span>
        <span class="chip chip-off">Muted default</span>
        <span class="chip">+ Custom phrase</span>
        <span class="chip">1-Click Restore</span>
      </div>
    </section>

    <section class="card">
      <div>
        <div class="c-head"><h3>Per-Chat Isolation &amp; Model Guard</h3><span class="pill p-green">Zero Drift</span></div>
        <p class="desc" style="margin-top:8px;">Emergency Stop halts only the current chat while other tabs keep running. Model Lock stops with an ERR badge if quota-locked.</p>
      </div>
      <div class="chips">
        <span class="chip">Single-Chat E-Stop</span>
        <span class="chip">Stop All Chats</span>
        <span class="chip">Gemini 4 Model Lock</span>
        <span class="chip">Strict Negative Blacklist</span>
      </div>
    </section>
  </div>

  <footer class="banner">
    <div class="b-left">
      <img src="{icon_b64}" alt="icon" />
      <div>
        <strong>KenEasy Gemini MCP Auto Helper · v5.1.2</strong>
        <span>Runs exclusively on Google Gemini pages · Open-source MIT License</span>
      </div>
    </div>
    <div class="b-stats">
      <span><b>222/222</b> Automated Tests</span>
      <span><b>20k-Node</b> Zero-Lag Engine</span>
      <span><b>4</b> Languages</span>
    </div>
  </footer>
</body>
</html>
"""
    render_inline(html, os.path.join(SCREENSHOTS_DIR, 'screenshot-5-circuit-breaker-protection-1280x800.png'), 1280, 800, dpr=2)


def render_small_promo(icon_b64):
    """440x280: Clean high-contrast Small Promo Tile."""
    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    width: 440px; height: 280px;
    background: linear-gradient(145deg, #111827 0%, #1e293b 60%, #0f172a 100%);
    font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: #f8fafc;
    padding: 24px 26px;
    display: flex; flex-direction: column; justify-content: space-between;
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }}
  .top {{ display: flex; align-items: center; justify-content: space-between; }}
  .brand {{ display: flex; align-items: center; gap: 11px; }}
  .brand img {{ width: 42px; height: 42px; border-radius: 10px; box-shadow: 0 6px 18px rgba(0,0,0,0.4); }}
  .v {{ font-size: 11px; font-weight: 700; padding: 3px 9px; border-radius: 999px; background: rgba(52,211,153,0.18); border: 1px solid rgba(52,211,153,0.45); color: #6ee7b7; }}
  h1 {{ font-size: 22px; font-weight: 800; line-height: 1.2; letter-spacing: -0.025em; margin-top: 12px; }}
  p {{ font-size: 13px; color: #cbd5e1; line-height: 1.48; margin-top: 8px; }}
  .pills {{ display: flex; flex-wrap: wrap; gap: 7px; margin-top: 12px; }}
  .pill {{ font-size: 11px; font-weight: 600; padding: 4px 9px; border-radius: 999px; background: rgba(255,255,255,0.09); border: 1px solid rgba(255,255,255,0.16); color: #f1f5f9; }}
</style>
</head>
<body>
  <div>
    <div class="top">
      <div class="brand">
        <img src="{icon_b64}" alt="icon" />
        <span style="font-size:12px;font-weight:700;color:#93c5fd;letter-spacing:0.04em;">GOOGLE GEMINI</span>
      </div>
      <span class="v">v5.1.2</span>
    </div>
    <h1>Gemini MCP<br>Auto Helper</h1>
    <p>Auto-approve MCP tools, auto-continue long tasks &amp; lock Gemini 4 models.</p>
  </div>
  <div class="pills">
    <span class="pill">Always Allow</span>
    <span class="pill">Model Lock</span>
    <span class="pill">Background Keepalive</span>
  </div>
</body>
</html>
"""
    render_inline(html, os.path.join(PROMO_DIR, 'small-promo-tile-440x280.png'), 440, 280, dpr=2)


def render_marquee_promo(icon_b64, hud_light_b64, hud_dark_b64):
    """1400x560: Clean Marquee Promo Tile featuring real v5.1.2 Light & Dark HUDs."""
    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    width: 1400px; height: 560px;
    background: linear-gradient(155deg, #f8f9fc 0%, #eef2f9 60%, #e7eefb 100%);
    font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: #18181b;
    padding: 42px 56px;
    display: grid; grid-template-columns: 650px 1fr; gap: 40px; align-items: center;
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }}
  .brand {{ display: flex; align-items: center; gap: 14px; margin-bottom: 18px; }}
  .brand img {{ width: 54px; height: 54px; border-radius: 13px; box-shadow: 0 8px 22px rgba(15,23,42,0.16); }}
  .meta-row {{ display: flex; gap: 7px; margin-top: 5px; }}
  .tag {{ font-size: 11.5px; font-weight: 650; padding: 3px 9px; border-radius: 999px; background: #fff; border: 1px solid rgba(15,23,42,0.12); color: #3f3f46; }}
  .tag-dark {{ background: #111827; border-color: #111827; color: #fff; }}
  h1 {{ font-size: 40px; font-weight: 800; line-height: 1.12; letter-spacing: -0.03em; color: #0f172a; }}
  p {{ font-size: 16px; color: #52525b; line-height: 1.6; margin: 16px 0 24px; max-width: 600px; }}
  .pills {{ display: flex; flex-wrap: wrap; gap: 9px; }}
  .pill {{ background: #fff; border: 1px solid rgba(15,23,42,0.12); color: #18181b; font-size: 13px; font-weight: 600; padding: 8px 14px; border-radius: 10px; box-shadow: 0 4px 12px rgba(15,23,42,0.05); }}

  .stage {{ display: flex; align-items: center; justify-content: center; gap: 22px; height: 476px; }}
  .shot {{ height: 446px; width: auto; border-radius: 12px; display: block; }}
  .shot-l {{ box-shadow: 0 18px 42px rgba(15,23,42,0.14), 0 0 0 1px rgba(15,23,42,0.08); transform: translateY(-10px); }}
  .shot-d {{ box-shadow: 0 22px 48px rgba(15,23,42,0.28), 0 0 0 1px rgba(255,255,255,0.1); transform: translateY(10px); }}
</style>
</head>
<body>
  <div>
    <div class="brand">
      <img src="{icon_b64}" alt="icon" />
      <div>
        <div style="font-size:12px;font-weight:700;color:#2563eb;letter-spacing:0.07em;text-transform:uppercase;">Google Gemini Automation</div>
        <div class="meta-row">
          <span class="tag tag-dark">v5.1.2</span>
          <span class="tag">100% Local · MV3</span>
          <span class="tag">EN · 简体 · 繁體 · 日本語</span>
        </div>
      </div>
    </div>
    <h1>KenEasy Gemini MCP<br>Auto Helper</h1>
    <p>Auto-approve MCP permissions, auto-continue long tasks, lock your Gemini 4 model &amp; thinking level, and stay awake in the background with built-in safety stops.</p>
    <div class="pills">
      <span class="pill">⚡ Auto Always Allow</span>
      <span class="pill">🔒 Gemini 4 Model Lock</span>
      <span class="pill">🔊 Background Keepalive</span>
      <span class="pill">🛡️ Safety Circuit Breakers</span>
    </div>
  </div>
  <div class="stage">
    <img class="shot shot-l" src="{hud_light_b64}" alt="HUD Light" />
    <img class="shot shot-d" src="{hud_dark_b64}" alt="HUD Dark" />
  </div>
</body>
</html>
"""
    render_inline(html, os.path.join(PROMO_DIR, 'marquee-promo-tile-1400x560.png'), 1400, 560, dpr=2)


def main():
    icon_b64 = to_b64(os.path.join(ICONS_DIR, 'icon128.png'))
    tmp_files = []
    try:
        # Capture fresh real v5.1.2 Popup & HUD screenshots (EN)
        p_light_html = os.path.join(ROOT, '_tmp_store_p_l.html')
        p_dark_html = os.path.join(ROOT, '_tmp_store_p_d.html')
        p_light_png = os.path.join(STORE_DIR, '_raw_store_p_l.png')
        p_dark_png = os.path.join(STORE_DIR, '_raw_store_p_d.png')
        h_light_html = os.path.join(ROOT, '_tmp_store_h_l.html')
        h_dark_html = os.path.join(ROOT, '_tmp_store_h_d.html')
        h_light_raw = os.path.join(STORE_DIR, '_raw_store_h_l.png')
        h_dark_raw = os.path.join(STORE_DIR, '_raw_store_h_d.png')
        h_light_trim = os.path.join(STORE_DIR, '_trim_store_h_l.png')
        h_dark_trim = os.path.join(STORE_DIR, '_trim_store_h_d.png')
        tmp_files.extend([
            p_light_html, p_dark_html, p_light_png, p_dark_png,
            h_light_html, h_dark_html, h_light_raw, h_dark_raw, h_light_trim, h_dark_trim
        ])

        with open(p_light_html, 'w', encoding='utf-8') as f:
            f.write(build_popup_harness('light'))
        with open(p_dark_html, 'w', encoding='utf-8') as f:
            f.write(build_popup_harness('dark'))
        render_html_file(p_light_html, p_light_png, 660, 650, dpr=2, budget_ms=1500, downsample=False)
        render_html_file(p_dark_html, p_dark_png, 660, 650, dpr=2, budget_ms=1500, downsample=False)

        with open(h_light_html, 'w', encoding='utf-8') as f:
            f.write(build_hud_harness('light', panel=None, show_wait=True))
        with open(h_dark_html, 'w', encoding='utf-8') as f:
            f.write(build_hud_harness('dark', panel='logs', show_wait=False))
        render_html_file(h_light_html, h_light_raw, 310, 540, dpr=2, budget_ms=1200, downsample=False)
        render_html_file(h_dark_html, h_dark_raw, 310, 620, dpr=2, budget_ms=1200, downsample=False)
        trim_card(h_light_raw, h_light_trim, pad=2)
        trim_card(h_dark_raw, h_dark_trim, pad=2)

        p_l_b64 = to_b64(p_light_png)
        p_d_b64 = to_b64(p_dark_png)
        h_l_b64 = to_b64(h_light_trim)
        h_d_b64 = to_b64(h_dark_trim)

        # Render all 5 Chrome Web Store screenshots (exact 1280x800 RGB)
        render_screenshot_1(icon_b64)
        render_screenshot_2(h_l_b64, h_d_b64)
        render_screenshot_3(icon_b64)
        render_screenshot_4(p_l_b64, p_d_b64)
        render_screenshot_5(icon_b64)

        # Render both promotional tiles (440x280 & 1400x560 RGB)
        render_small_promo(icon_b64)
        render_marquee_promo(icon_b64, h_l_b64, h_d_b64)

        print('All v5.1.2 Chrome Web Store screenshots & promo tiles generated successfully!')
    finally:
        for p in tmp_files:
            if os.path.exists(p):
                os.remove(p)


if __name__ == '__main__':
    main()
