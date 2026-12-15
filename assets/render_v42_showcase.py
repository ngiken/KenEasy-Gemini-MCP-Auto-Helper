"""
Clean v4.2.0 Real-UI Showcase Asset Generator for KenEasy Gemini MCP Auto Helper.
Renders actual hud.js / hud.css / popup.html / popup.css in headless Chrome at 2x DPI
and composes clean, minimal, product-first documentation visuals in EN & ZH.
"""

import os
import shutil
import subprocess
import base64
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS_DIR = os.path.join(ROOT, 'assets')
ICONS_DIR = os.path.join(ROOT, 'icons')
CHROME_PATH = r'C:\Program Files\Google\Chrome\Application\chrome.exe'


def to_data_uri(path):
    with open(path, 'rb') as f:
        return 'data:image/png;base64,' + base64.b64encode(f.read()).decode('utf-8')


def get_icon_b64(name='icon128.png'):
    p = os.path.join(ICONS_DIR, name)
    return to_data_uri(p) if os.path.exists(p) else ''


def render_html_file(html_path, output_png, width, height, dpr=2, budget_ms=1500, resize_to_logical=False):
    os.makedirs(ASSETS_DIR, exist_ok=True)
    cmd = [
        CHROME_PATH,
        '--headless=new',
        '--disable-gpu',
        '--hide-scrollbars',
        f'--virtual-time-budget={budget_ms}',
        f'--window-size={width},{height}',
        f'--force-device-scale-factor={dpr}',
        f'--screenshot={os.path.abspath(output_png)}',
        os.path.abspath(html_path),
    ]
    res = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace')
    if not os.path.exists(output_png):
        raise RuntimeError(f'Chrome failed to render {output_png}: {res.stderr}')

    with Image.open(output_png) as src:
        src.load()
        im = src.copy()

    if resize_to_logical and im.size != (width, height):
        im = im.resize((width, height), Image.Resampling.LANCZOS)
    im.save(output_png, 'PNG', optimize=True)
    w, h = im.size
    im.close()
    print(f'Rendered {os.path.basename(output_png)}: {w}x{h} ({os.path.getsize(output_png):,} bytes)')


def render_inline_html(html_content, output_png, width, height, dpr=2, resize_to_logical=True):
    tmp = os.path.join(ROOT, '_tmp_v42_render.html')
    try:
        with open(tmp, 'w', encoding='utf-8') as f:
            f.write(html_content)
        render_html_file(tmp, output_png, width, height, dpr=dpr, budget_ms=1200, resize_to_logical=resize_to_logical)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)


def build_popup_harness(lang='en', theme='dark'):
    with open(os.path.join(ROOT, 'popup.html'), 'r', encoding='utf-8') as f:
        raw_html = f.read()

    mock_chrome = f"""
<style>
  html, body {{
    max-height: none !important;
    overflow: hidden !important;
  }}
</style>
<script>
(function() {{
  const theme = {theme!r};
  const lang = {lang!r};
  const globalSettings = {{
    settingsVersion: 14,
    language: lang,
    theme: theme,
    enabled: true,
    autoAllow: true,
    preferAlwaysAllow: true,
    fallbackSingleAllow: true,
    autoContinue: true,
    autoTypeContinueWhenNoChip: true,
    autoClickFollowUpCards: false,
    missingChipContinueDelayMs: 4000,
    missingChipContinuePrompt: lang === 'en' ? 'Continue' : '继续',
    autoErrorRecoverEnabled: true,
    autoBranchOnRepeatedError: false,
    errorBranchThreshold: 10,
    maxErrorBranchesPerTask: 2,
    backgroundMode: true,
    preventTabDiscard: true,
    silentAudioKeepalive: true,
    onboardingCompleted: true,
    showHud: true,
    hudMinimized: false,
    modelLockEnabled: true,
    preferredModel: '4 Neon',
    preferredThinkingLevel: 'High',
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
    stallAutoRecoverPrompt: '继续，刚才mcp连接断开了',
    customAlwaysAllowKeywords: [],
    customContinueKeywords: []
  }};
  const today = new Date();
  const dateKey = today.getFullYear() + '-' + String(today.getMonth()+1).padStart(2,'0') + '-' + String(today.getDate()).padStart(2,'0');
  const chatOverride = {{ autoContinue: true }};
  const effectiveSettings = Object.assign({{}}, globalSettings, chatOverride);
  const tabState = {{
    conversationKey: 'chat:a7c4e91f',
    settings: effectiveSettings,
    globalSettings: globalSettings,
    chatOverride: chatOverride,
    hasChatOverride: false,
    isNonChatPage: false,
    stallAlertActive: false,
    stallElapsedMs: 0,
    detectedModel: '4 Neon',
    detectedThinkingLevel: 'High',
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


def build_hud_capture_html(lang='en', theme='dark', panel=None, show_wait=False):
    is_en = (lang == 'en')
    bg = '#ffffff' if theme == 'light' else '#191919'
    h = 620 if panel else (540 if show_wait else 480)
    wait_ms = 72000 if show_wait else 0
    wait_lbl = 'Connecting Desktop Commander' if is_en else '正在连接 Desktop Commander'
    logs_js = (
        """[
          { time: '14:22:08', message: 'Auto-approved "Always allow" (Desktop Commander)' },
          { time: '14:21:41', message: 'Locked model verified: 4 Neon · High' },
          { time: '14:20:55', message: 'Auto-clicked "Continue" (3/10)' }
        ]"""
        if is_en
        else """[
          { time: '14:22:08', message: '自动放行「始终允许」(Desktop Commander)' },
          { time: '14:21:41', message: '模型锁定已校验：4 Neon · High' },
          { time: '14:20:55', message: '自动点击「继续」 (3/10)' }
        ]"""
    )
    status_text = 'Monitoring' if is_en else '监控中'
    panel_cmd = f"hud.setActivePanel({panel!r});" if panel else ""

    return f"""<!DOCTYPE html>
<html lang="{lang}">
<head>
  <meta charset="UTF-8" />
  <link rel="stylesheet" href="hud.css" />
  <style>
    html, body {{
      margin: 0; padding: 0;
      width: 310px; height: {h}px;
      background: transparent;
      overflow: hidden;
    }}
    body {{
      background: {bg};
      display: flex;
      align-items: flex-start;
      justify-content: center;
      padding-top: 16px;
    }}
    #gmah-hud {{
      position: relative !important;
      left: auto !important; top: auto !important;
      right: auto !important; bottom: auto !important;
    }}
    #gmah-hud .gmah-card {{
      max-height: none !important;
      box-shadow: none !important;
    }}
  </style>
</head>
<body>
  <script src="defaults.js"></script>
  <script src="hud.js"></script>
  <script>
    (function() {{
      const D = window.GMAH_DEFAULTS;
      const globalSettings = D.mergeSettings({{
        language: {lang!r},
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
      const chatOverride = {{ autoContinue: true }};
      const effectiveSettings = D.resolveEffectiveSettings(globalSettings, chatOverride);
      const hud = window.GMAH_HUD.createHud({{
        onClearLogs: function() {{}},
        onInspectButtons: function() {{ return [{{ text: 'Always allow' }}, {{ text: 'Continue' }}]; }}
      }});
      hud.mount();
      hud.update({{
        conversationKey: 'chat:a7c4e91f',
        settings: effectiveSettings,
        globalSettings: globalSettings,
        chatOverride: chatOverride,
        hasChatOverride: true,
        isNonChatPage: false,
        isGenerating: false,
        silentAudioState: 'playing',
        stallAlertActive: false,
        stallRecoveryActive: false,
        stallElapsedMs: {wait_ms},
        stallConnectingLabel: {wait_lbl!r},
        detectedModel: '4 Neon',
        detectedThinkingLevel: 'High',
        pageAllowCount: 14,
        pageContinueCount: 3,
        taskContinueCount: 3,
        lastStatusText: {status_text!r},
        stats: {{ date: D.getTodayKey(), allowCount: 24, continueCount: 7 }},
        circuitBreaker: {{ tripped: false, reasonCode: null, reason: '' }},
        logs: {logs_js}
      }});
      {panel_cmd}
    }})();
  </script>
</body>
</html>
"""


def trim_card_png(src_png, dst_png, pad=18):
    """Trim uniform studio background around a rendered HUD/Popup card nicely."""
    im = Image.open(src_png).convert('RGB')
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
        box = (
            max(0, min_x - pad),
            max(0, min_y - pad),
            min(w, max_x + pad + 1),
            min(h, max_y + pad + 1),
        )
        im = im.crop(box)
    im.save(dst_png, 'PNG', optimize=True)
    im.close()


def render_hero_showcase(lang='en', output_png=None):
    icon_b64 = get_icon_b64('icon128.png')
    display_url = '.'.join(['gemini', 'google', 'com']) + '/app/a7c4e91f'

    copy = {
        'en': {
            'title': 'KenEasy Gemini MCP Auto Helper',
            'sub': 'Auto-approve MCP permissions, auto-continue long tasks, lock your Gemini 4 model, and stay awake in the background.',
            'tab': 'Google Gemini — Auth Refactor',
            'sidebar_new': 'New chat',
            'sidebar_1': 'Auth middleware refactor',
            'sidebar_2': 'Fix CI flaky tests',
            'sidebar_3': 'SQLite migration plan',
            'model_pill': '4 Neon · High',
            'model_lock': 'Locked',
            'user_msg': 'Use Desktop Commander to update auth.js, then run the full test suite and fix any failures.',
            'ai_intro': 'I will update <code>src/auth.js</code> first. Please approve the MCP tool call:',
            'mcp_title': 'Desktop Commander · write_file',
            'mcp_sub': 'Allows Gemini to write changes to src/auth.js',
            'btn_deny': 'Deny',
            'btn_once': 'Allow once',
            'btn_always': 'Always allow',
            'hit_allow': 'Auto-clicked',
            'ai_next': 'Updated <code>src/auth.js</code> (14 lines changed). Ready to run <code>npm test</code> next?',
            'chip_cont': '↪ Continue',
            'chip_other': 'Show diff first',
            'hit_cont': 'Auto-continued',
            'prompt_ph': 'Ask Gemini',
            'toast_t': 'Auto-approved "Always allow"',
            'toast_d': 'Desktop Commander · write_file',
            'hud_status': 'Monitoring',
        },
        'zh-CN': {
            'title': 'KenEasy Gemini MCP Auto Helper',
            'sub': '自动放行 MCP 工具权限、智能续接长任务、锁定 Gemini 4 模型，并支持切屏与最小化后台保活。',
            'tab': 'Google Gemini — 鉴权模块重构',
            'sidebar_new': '发起新对话',
            'sidebar_1': '鉴权模块重构与测试',
            'sidebar_2': '排查 CI 偶发失败',
            'sidebar_3': '数据库迁移方案',
            'model_pill': '4 Neon · High',
            'model_lock': '已锁定',
            'user_msg': '用 Desktop Commander 修改 auth.js，然后跑完整个测试套件并顺手修掉报错。',
            'ai_intro': '我将先修改 <code>src/auth.js</code>，请确认本次 MCP 工具调用权限：',
            'mcp_title': 'Desktop Commander · write_file',
            'mcp_sub': '允许 Gemini 将改动写入本地文件 src/auth.js',
            'btn_deny': '拒绝',
            'btn_once': '允许一次',
            'btn_always': '始终允许',
            'hit_allow': '自动放行',
            'ai_next': '已更新 <code>src/auth.js</code>（修改 14 行）。接下来直接运行 <code>npm test</code> 吗？',
            'chip_cont': '↪ 继续',
            'chip_other': '先看改动 diff',
            'hit_cont': '自动续接',
            'prompt_ph': '向 Gemini 提问',
            'toast_t': '已自动放行「始终允许」',
            'toast_d': 'Desktop Commander · write_file',
            'hud_status': '监控中',
        },
    }[lang]

    html = f"""<!DOCTYPE html>
<html lang="{lang}">
<head>
<meta charset="UTF-8" />
<link rel="stylesheet" href="hud.css" />
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    width: 1440px;
    height: 840px;
    background: linear-gradient(155deg, #f7f8fc 0%, #eef2f9 55%, #f4f6fb 100%);
    font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: #18181b;
    padding: 34px 44px 36px;
    display: flex;
    flex-direction: column;
    gap: 22px;
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }}

  .hero-header {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 24px;
  }}
  .brand-block {{
    display: flex;
    align-items: center;
    gap: 14px;
  }}
  .brand-logo {{
    width: 44px; height: 44px;
    border-radius: 11px;
    box-shadow: 0 4px 14px rgba(15, 23, 42, 0.14);
  }}
  .title-line {{
    display: flex;
    align-items: center;
    gap: 10px;
  }}
  .title-line h1 {{
    font-size: 24px;
    font-weight: 750;
    letter-spacing: -0.025em;
    color: #111827;
  }}
  .v-pill {{
    font-size: 12px;
    font-weight: 600;
    padding: 2px 9px;
    border-radius: 999px;
    background: #111827;
    color: #ffffff;
  }}
  .subtitle {{
    margin-top: 3px;
    font-size: 14.5px;
    color: #52525b;
  }}
  .meta-pills {{
    display: flex;
    gap: 8px;
    flex-shrink: 0;
  }}
  .meta-pill {{
    font-size: 12px;
    font-weight: 500;
    color: #3f3f46;
    background: #ffffff;
    border: 1px solid rgba(15, 23, 42, 0.1);
    padding: 5px 11px;
    border-radius: 999px;
  }}

  .browser {{
    flex: 1;
    background: #131314;
    border-radius: 16px;
    border: 1px solid rgba(15, 23, 42, 0.16);
    box-shadow: 0 28px 65px rgba(15, 23, 42, 0.22), 0 6px 18px rgba(15, 23, 42, 0.08);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    position: relative;
  }}

  .chrome-tabs {{
    height: 38px;
    background: #202124;
    display: flex;
    align-items: flex-end;
    padding: 0 14px;
    gap: 10px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  }}
  .win-dots {{
    display: flex;
    gap: 7px;
    align-items: center;
    height: 100%;
    padding-right: 8px;
  }}
  .win-dots span {{
    width: 11px; height: 11px; border-radius: 50%;
  }}
  .wd-r {{ background: #ff5f57; }}
  .wd-y {{ background: #febc2e; }}
  .wd-g {{ background: #28c840; }}

  .chrome-tab {{
    height: 30px;
    background: #2b2d30;
    color: #e8eaed;
    border-radius: 9px 9px 0 0;
    padding: 0 14px;
    font-size: 12px;
    display: flex;
    align-items: center;
    gap: 8px;
  }}
  .tab-star {{ color: #8ab4f8; font-size: 13px; }}
  .tab-audio {{
    font-size: 11px;
    color: #81c995;
    background: rgba(129, 201, 149, 0.14);
    padding: 1px 6px;
    border-radius: 999px;
  }}

  .chrome-omnibar {{
    height: 36px;
    background: #2b2d30;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 14px;
    gap: 12px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  }}
  .url-box {{
    flex: 1;
    max-width: 720px;
    height: 24px;
    background: #1d1e21;
    border-radius: 999px;
    padding: 0 14px;
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: #9aa0a6;
  }}
  .toolbar-right {{
    display: flex;
    align-items: center;
    gap: 8px;
  }}
  .ext-pin {{
    display: flex;
    align-items: center;
    gap: 6px;
    background: rgba(138, 180, 248, 0.12);
    border: 1px solid rgba(138, 180, 248, 0.28);
    padding: 2px 8px 2px 4px;
    border-radius: 999px;
    font-size: 11px;
    color: #c2d7ff;
  }}
  .ext-pin img {{ width: 17px; height: 17px; border-radius: 4px; }}

  .gemini-app {{
    flex: 1;
    display: grid;
    grid-template-columns: 224px 1fr;
    position: relative;
    background: #131314;
    overflow: hidden;
  }}

  .g-sidebar {{
    background: #1b1c1d;
    border-right: 1px solid rgba(255, 255, 255, 0.06);
    padding: 16px 12px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }}
  .g-new-btn {{
    padding: 9px 12px;
    border-radius: 999px;
    background: #282a2c;
    color: #e3e3e3;
    font-size: 12.5px;
    font-weight: 500;
  }}
  .g-nav-list {{
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 6px;
  }}
  .g-nav-item {{
    padding: 8px 12px;
    border-radius: 999px;
    font-size: 12.5px;
    color: #9aa0a6;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }}
  .g-nav-item.active {{
    background: #004a77;
    color: #c2e7ff;
    font-weight: 500;
  }}

  .g-main {{
    position: relative;
    display: flex;
    flex-direction: column;
    padding: 14px 28px 18px;
  }}

  .g-topbar {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 14px;
  }}
  .g-brand-row {{
    display: flex;
    align-items: center;
    gap: 10px;
  }}
  .g-wordmark {{
    font-size: 17px;
    font-weight: 500;
    color: #e3e3e3;
  }}
  .g-model-chip {{
    display: inline-flex;
    align-items: center;
    gap: 7px;
    padding: 4px 11px;
    border-radius: 999px;
    background: #1e1f20;
    border: 1px solid rgba(138, 180, 248, 0.34);
    font-size: 12px;
    color: #e3e3e3;
  }}
  .g-lock-tag {{
    font-size: 10.5px;
    font-weight: 600;
    color: #6bc9a4;
    background: rgba(45, 170, 126, 0.16);
    padding: 1px 6px;
    border-radius: 999px;
  }}

  .g-chat {{
    width: 680px;
    margin-left: 34px;
    display: flex;
    flex-direction: column;
    gap: 18px;
    flex: 1;
  }}
  .g-user {{
    align-self: flex-end;
    max-width: 520px;
    background: #282a2c;
    color: #e3e3e3;
    padding: 12px 16px;
    border-radius: 18px 18px 4px 18px;
    font-size: 13.5px;
    line-height: 1.5;
  }}
  .g-model {{
    display: flex;
    gap: 14px;
    align-items: flex-start;
  }}
  .g-spark {{
    width: 28px; height: 28px;
    border-radius: 50%;
    background: linear-gradient(135deg, #4285f4, #9b72cb);
    color: #ffffff;
    font-size: 14px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    margin-top: 2px;
  }}
  .g-model-body {{
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 12px;
    color: #e3e3e3;
    font-size: 13.5px;
    line-height: 1.55;
  }}
  .g-model-body code {{
    background: #26282b;
    color: #a8c7fa;
    padding: 1px 6px;
    border-radius: 5px;
    font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
    font-size: 12px;
  }}

  .mcp-card {{
    background: #1e1f20;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 14px;
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }}
  .mcp-card-top {{
    display: flex;
    align-items: center;
    justify-content: space-between;
  }}
  .mcp-name {{
    font-size: 13px;
    font-weight: 600;
    color: #f1f3f4;
  }}
  .mcp-desc {{
    font-size: 12px;
    color: #9aa0a6;
    margin-top: 2px;
  }}
  .hit-badge {{
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: 11px;
    font-weight: 600;
    padding: 3px 9px;
    border-radius: 999px;
  }}
  .hit-green {{
    color: #6bc9a4;
    background: rgba(45, 170, 126, 0.16);
    border: 1px solid rgba(45, 170, 126, 0.36);
  }}
  .hit-blue {{
    color: #8ab4f8;
    background: rgba(66, 133, 244, 0.16);
    border: 1px solid rgba(138, 180, 248, 0.36);
  }}

  .mcp-btns {{
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }}
  .g-btn {{
    padding: 7px 14px;
    border-radius: 999px;
    font-size: 12px;
    font-weight: 500;
  }}
  .g-btn-ghost {{
    background: transparent;
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: #c4c7c5;
  }}
  .g-btn-primary {{
    background: #a8c7fa;
    color: #062e6f;
    font-weight: 600;
    box-shadow: 0 0 0 3px rgba(45, 170, 126, 0.42);
  }}

  .g-chips {{
    display: flex;
    align-items: center;
    gap: 9px;
    margin-top: 2px;
  }}
  .g-chip {{
    padding: 6px 14px;
    border-radius: 999px;
    font-size: 12.5px;
  }}
  .g-chip-active {{
    background: #233044;
    border: 1px solid #8ab4f8;
    color: #d2e3fc;
    font-weight: 600;
    box-shadow: 0 0 0 3px rgba(138, 180, 248, 0.22);
  }}
  .g-chip-muted {{
    background: #1e1f20;
    border: 1px solid rgba(255, 255, 255, 0.12);
    color: #9aa0a6;
  }}

  .g-composer {{
    width: 680px;
    margin-left: 34px;
    background: #1e1f20;
    border: 1px solid rgba(255, 255, 255, 0.1);
    border-radius: 26px;
    padding: 13px 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: #9aa0a6;
    font-size: 13.5px;
  }}
  .g-send-circle {{
    width: 30px; height: 30px;
    border-radius: 50%;
    background: #2d2f31;
    color: #c4c7c5;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 14px;
  }}

  #gmah-hud {{
    position: absolute !important;
    right: 22px !important;
    bottom: 20px !important;
    left: auto !important;
    top: auto !important;
    z-index: 30 !important;
  }}
  #gmah-toast-stack {{
    position: absolute !important;
    top: 16px !important;
    right: 22px !important;
    z-index: 35 !important;
    width: 274px !important;
  }}
</style>
</head>
<body>
  <header class="hero-header">
    <div class="brand-block">
      <img src="{icon_b64}" class="brand-logo" alt="icon" />
      <div>
        <div class="title-line">
          <h1>{copy['title']}</h1>
          <span class="v-pill">v4.2.0</span>
        </div>
        <p class="subtitle">{copy['sub']}</p>
      </div>
    </div>
    <div class="meta-pills">
      <span class="meta-pill">Chrome · Edge (MV3)</span>
      <span class="meta-pill">100% Local · Zero Tracking</span>
    </div>
  </header>

  <main class="browser">
    <div class="chrome-tabs">
      <div class="win-dots"><span class="wd-r"></span><span class="wd-y"></span><span class="wd-g"></span></div>
      <div class="chrome-tab">
        <span class="tab-star">✦</span>
        <span>{copy['tab']}</span>
        <span class="tab-audio">🔊</span>
      </div>
    </div>
    <div class="chrome-omnibar">
      <div class="url-box"><span>🔒</span><span>{display_url}</span></div>
      <div class="toolbar-right">
        <div class="ext-pin"><img src="{icon_b64}" alt="ext" /><span>MCP Helper</span></div>
      </div>
    </div>

    <div class="gemini-app">
      <aside class="g-sidebar">
        <div class="g-new-btn">＋ {copy['sidebar_new']}</div>
        <div class="g-nav-list">
          <div class="g-nav-item active">{copy['sidebar_1']}</div>
          <div class="g-nav-item">{copy['sidebar_2']}</div>
          <div class="g-nav-item">{copy['sidebar_3']}</div>
        </div>
      </aside>

      <section class="g-main" id="gemini-stage">
        <div class="g-topbar">
          <div class="g-brand-row">
            <span class="g-wordmark">Gemini</span>
            <span class="g-model-chip">
              <span>{copy['model_pill']}</span>
              <span class="g-lock-tag">🔒 {copy['model_lock']}</span>
            </span>
          </div>
        </div>

        <div class="g-chat">
          <div class="g-user">{copy['user_msg']}</div>

          <div class="g-model">
            <div class="g-spark">✦</div>
            <div class="g-model-body">
              <p>{copy['ai_intro']}</p>

              <div class="mcp-card">
                <div class="mcp-card-top">
                  <div>
                    <div class="mcp-name">{copy['mcp_title']}</div>
                    <div class="mcp-desc">{copy['mcp_sub']}</div>
                  </div>
                  <span class="hit-badge hit-green">✓ {copy['hit_allow']}</span>
                </div>
                <div class="mcp-btns">
                  <span class="g-btn g-btn-ghost">{copy['btn_deny']}</span>
                  <span class="g-btn g-btn-ghost">{copy['btn_once']}</span>
                  <span class="g-btn g-btn-primary">{copy['btn_always']}</span>
                </div>
              </div>

              <p>{copy['ai_next']}</p>

              <div class="g-chips">
                <span class="g-chip g-chip-active">{copy['chip_cont']}</span>
                <span class="g-chip g-chip-muted">{copy['chip_other']}</span>
                <span class="hit-badge hit-blue">⚡ {copy['hit_cont']}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="g-composer">
          <span>{copy['prompt_ph']}</span>
          <span class="g-send-circle">↑</span>
        </div>
      </section>
    </div>
  </main>

  <script src="defaults.js"></script>
  <script src="hud.js"></script>
  <script>
    (function() {{
      const D = window.GMAH_DEFAULTS;
      const stage = document.getElementById('gemini-stage');
      const globalSettings = D.mergeSettings({{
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
      const hudEl = document.getElementById('gmah-hud');
      if (hudEl && stage) stage.appendChild(hudEl);
      hud.update({{
        conversationKey: 'chat:a7c4e91f',
        settings: globalSettings,
        globalSettings: globalSettings,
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
        pageAllowCount: 14,
        pageContinueCount: 3,
        taskContinueCount: 3,
        lastStatusText: {copy['hud_status']!r},
        stats: {{ date: D.getTodayKey(), allowCount: 24, continueCount: 7 }},
        circuitBreaker: {{ tripped: false, reasonCode: null, reason: '' }},
        logs: []
      }});
      hud.showToast({{
        tone: 'success',
        title: {copy['toast_t']!r},
        detail: {copy['toast_d']!r},
        durationMs: 10000
      }});
      const toastEl = document.getElementById('gmah-toast-stack');
      if (toastEl && stage) stage.appendChild(toastEl);
    }})();
  </script>
</body>
</html>
"""
    render_inline_html(html, output_png, width=1440, height=840, dpr=2, resize_to_logical=False)


def render_hud_showcase(lang, output_png, hud_light_png, hud_dark_png):
    copy = {
        'en': {
            'kicker': 'FLOATING HUD · ON-PAGE CONTROL',
            'title': 'Control everything right on Gemini — Light & Dark',
            'sub': 'Hold the header to drag anywhere. Switch per-chat overrides, lock Gemini 4 models, or watch live MCP wait timers without leaving the chat.',
            'c1_lbl': 'Paper Light · Per-chat scope & live MCP wait timer',
            'c2_lbl': 'Charcoal Dark · Activity logs & instant emergency stop',
            'f1': 'Per-chat vs Global isolation',
            'f2': 'Gemini 4 + Thinking Level lock',
            'f3': 'Zero-glitch drag & saved position',
            'f4': '4 Languages · Instant theme switch',
        },
        'zh-CN': {
            'kicker': '页面悬浮窗 · 零跳转实时控制',
            'title': '直接在 Gemini 页面掌控一切，支持深浅双色',
            'sub': '左键按住标题栏自由拖拽。无需切去设置页，直接做单对话开关、锁定 Gemini 4 模型或查看 MCP 实时连接计时。',
            'c1_lbl': '浅色纸感 · 单对话作用域 + 实时连接计时',
            'c2_lbl': '深色炭灰 · 实时动作日志 + 一键紧急停止',
            'f1': '本对话 / 全局独立隔离',
            'f2': 'Gemini 4 + 思考等级锁定',
            'f3': '按住自由拖拽 · 记住位置',
            'f4': '中 / 繁 / EN / 日 实时切换',
        },
    }[lang]

    html = f"""<!DOCTYPE html>
<html lang="{lang}">
<head>
<meta charset="UTF-8" />
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    width: 1440px;
    height: 780px;
    background: linear-gradient(160deg, #f8f9fc 0%, #eff2f8 100%);
    font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: #18181b;
    padding: 36px 48px 34px;
    display: flex;
    flex-direction: column;
    gap: 24px;
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }}
  .head {{ display: flex; flex-direction: column; gap: 6px; }}
  .kicker {{ font-size: 11.5px; font-weight: 700; letter-spacing: 0.08em; color: #2563eb; }}
  .head h2 {{ font-size: 26px; font-weight: 750; letter-spacing: -0.025em; color: #111827; }}
  .head p {{ font-size: 14.5px; color: #52525b; max-width: 960px; }}

  .panels {{
    flex: 1;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 24px;
    min-height: 0;
  }}
  .stage-card {{
    border-radius: 16px;
    padding: 18px 22px 22px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    border: 1px solid rgba(15, 23, 42, 0.1);
    overflow: hidden;
  }}
  .stage-light {{
    background: #ffffff;
    box-shadow: 0 14px 36px rgba(15, 23, 42, 0.07);
  }}
  .stage-dark {{
    background: #141517;
    border-color: rgba(15, 23, 42, 0.25);
    box-shadow: 0 18px 42px rgba(15, 23, 42, 0.16);
  }}
  .stage-lbl {{
    font-size: 12.5px;
    font-weight: 600;
    color: #52525b;
    display: flex;
    align-items: center;
    gap: 8px;
  }}
  .stage-dark .stage-lbl {{ color: #a1a1aa; }}
  .dot-l {{ width: 8px; height: 8px; border-radius: 50%; background: #e4e4e7; border: 1px solid #a1a1aa; }}
  .dot-d {{ width: 8px; height: 8px; border-radius: 50%; background: #3f3f46; border: 1px solid #71717a; }}

  .shot-wrap {{
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 0;
  }}
  .shot-wrap img {{
    max-height: 100%;
    max-width: 100%;
    width: auto;
    height: auto;
    border-radius: 11px;
  }}
  .stage-light .shot-wrap img {{
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.11), 0 0 0 1px rgba(15, 23, 42, 0.08);
  }}
  .stage-dark .shot-wrap img {{
    box-shadow: 0 14px 38px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.09);
  }}

  .pills {{
    display: grid;
    grid-template-columns: repeat(4, 1fr);
    gap: 12px;
  }}
  .pill {{
    background: #ffffff;
    border: 1px solid rgba(15, 23, 42, 0.09);
    border-radius: 10px;
    padding: 10px 14px;
    font-size: 12.5px;
    font-weight: 600;
    color: #27272a;
    text-align: center;
  }}
</style>
</head>
<body>
  <div class="head">
    <span class="kicker">{copy['kicker']}</span>
    <h2>{copy['title']}</h2>
    <p>{copy['sub']}</p>
  </div>

  <div class="panels">
    <div class="stage-card stage-light">
      <div class="stage-lbl"><span class="dot-l"></span>{copy['c1_lbl']}</div>
      <div class="shot-wrap"><img src="{to_data_uri(hud_light_png)}" alt="HUD Light" /></div>
    </div>
    <div class="stage-card stage-dark">
      <div class="stage-lbl"><span class="dot-d"></span>{copy['c2_lbl']}</div>
      <div class="shot-wrap"><img src="{to_data_uri(hud_dark_png)}" alt="HUD Dark" /></div>
    </div>
  </div>

  <div class="pills">
    <div class="pill">{copy['f1']}</div>
    <div class="pill">{copy['f2']}</div>
    <div class="pill">{copy['f3']}</div>
    <div class="pill">{copy['f4']}</div>
  </div>
</body>
</html>
"""
    render_inline_html(html, output_png, width=1440, height=780, dpr=2, resize_to_logical=False)


def render_popup_showcase(lang, output_png, popup_light_png, popup_dark_png):
    copy = {
        'en': {
            'kicker': 'EXTENSION DASHBOARD · 660PX 2-COLUMN UI',
            'title': 'Clean Notion-style control panel — zero clutter',
            'sub': 'Manage per-chat toggles, Gemini 4 model & thinking level presets, visual keyword groups, and safety limits from one clear panel.',
            'lbl_light': 'Light Mode (Paper)',
            'lbl_dark': 'Dark Mode (Charcoal)',
        },
        'zh-CN': {
            'kicker': '扩展控制面板 · 660PX 宽屏双栏设计',
            'title': '清爽 Notion 风格设置面板，一看就懂',
            'sub': '集中管理单对话独立开关、Gemini 4 模型与思考等级锁定、可视化关键词分组及安全熔断阈值，所有改动即时生效。',
            'lbl_light': '浅色模式 (Paper)',
            'lbl_dark': '深色模式 (Charcoal)',
        },
    }[lang]

    html = f"""<!DOCTYPE html>
<html lang="{lang}">
<head>
<meta charset="UTF-8" />
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    width: 1440px;
    height: 920px;
    background: linear-gradient(160deg, #f8f9fc 0%, #eff2f8 100%);
    font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: #18181b;
    padding: 34px 42px 34px;
    display: flex;
    flex-direction: column;
    gap: 22px;
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }}
  .head {{ display: flex; flex-direction: column; gap: 6px; }}
  .kicker {{ font-size: 11.5px; font-weight: 700; letter-spacing: 0.08em; color: #2563eb; }}
  .head h2 {{ font-size: 26px; font-weight: 750; letter-spacing: -0.025em; color: #111827; }}
  .head p {{ font-size: 14.5px; color: #52525b; max-width: 960px; }}

  .grid {{
    flex: 1;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 24px;
    align-items: start;
    min-height: 0;
  }}
  .col {{
    display: flex;
    flex-direction: column;
    gap: 10px;
    height: 100%;
    min-height: 0;
  }}
  .tag {{
    font-size: 12.5px;
    font-weight: 600;
    color: #52525b;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }}
  .frame {{
    flex: 1;
    border-radius: 14px;
    overflow: hidden;
    border: 1px solid rgba(15, 23, 42, 0.12);
    box-shadow: 0 20px 46px rgba(15, 23, 42, 0.12);
    background: #ffffff;
  }}
  .frame.dark {{
    background: #191919;
    border-color: rgba(15, 23, 42, 0.28);
    box-shadow: 0 22px 50px rgba(15, 23, 42, 0.22);
  }}
  .frame img {{
    display: block;
    width: 100%;
    height: auto;
  }}
</style>
</head>
<body>
  <div class="head">
    <span class="kicker">{copy['kicker']}</span>
    <h2>{copy['title']}</h2>
    <p>{copy['sub']}</p>
  </div>
  <div class="grid">
    <div class="col">
      <div class="tag"><span>☀️ {copy['lbl_light']}</span><span>660px</span></div>
      <div class="frame"><img src="{to_data_uri(popup_light_png)}" alt="Popup Light" /></div>
    </div>
    <div class="col">
      <div class="tag"><span>🌙 {copy['lbl_dark']}</span><span>660px</span></div>
      <div class="frame dark"><img src="{to_data_uri(popup_dark_png)}" alt="Popup Dark" /></div>
    </div>
  </div>
</body>
</html>
"""
    render_inline_html(html, output_png, width=1440, height=920, dpr=2, resize_to_logical=False)


def render_safety_workflow(lang='en', output_png=None):
    icon_b64 = get_icon_b64('icon128.png')
    copy = {
        'en': {
            'kicker': 'BACKGROUND RELIABILITY & SAFETY GUARDRAILS',
            'title': 'Runs quietly in the background — stops the instant anything looks risky',
            'sub': 'Keep Gemini working while you switch windows or minimize Chrome, protected by stall auto-recovery and multi-layer circuit breakers.',
            's1_num': '01',
            's1_t': 'Stay Awake in Background',
            's1_d': 'Optional silent Web Audio keepalive + MV3 heartbeats prevent Chrome from freezing hidden Gemini tabs.',
            's1_pill_1': '🔊 Inaudible Keepalive',
            's1_pill_2': 'Minimized Click Escalation',
            's1_pill_3': 'Auto-Reconnect on Stall',
            's2_num': '02',
            's2_t': 'Desktop Stall Alerts & Resume',
            's2_d': 'If an MCP tool hangs past your limit (default 5 min), get a native OS alert or let the helper stop & send your resume prompt.',
            'toast_app': 'Google Chrome · now',
            'toast_t': 'Gemini stalled for 5 minutes',
            'toast_m': 'MCP tool waiting too long. Click to jump straight back to this tab.',
            's3_num': '03',
            's3_t': 'Built-in Safety & Circuit Breakers',
            's3_d': 'Never wastes quota or runs runaway commands. Every chat has its own isolated Emergency Stop.',
            'g1': 'Quota / Rate-Limit Instant Stop',
            'g2': 'High-Risk Action Gate (git push / delete)',
            'g3': 'Per-Task Cap & Completion Cue Detection',
            'g4': 'Human-Like Pacing & Per-Chat E-Stop',
        },
        'zh-CN': {
            'kicker': '后台稳定挂机 · 多重安全护栏',
            'title': '切屏最小化照常干活，遇到风险与限流立刻刹车',
            'sub': '切去写代码、开会或最小化窗口都不中断；连接卡死自动提醒并续接，同时内置多层熔断保护你的额度与代码安全。',
            's1_num': '01',
            's1_t': '后台切屏防休眠保活',
            's1_d': '可选无声 Web Audio 保活音轨 + 后台心跳，彻底防止 Chrome 5 分钟冻结标签页。',
            's1_pill_1': '🔊 完全无声保活',
            's1_pill_2': '最小化窗口精准点击',
            's1_pill_3': '卡死自动终止并续接',
            's2_num': '02',
            's2_t': '卡死桌面提醒与一键唤醒',
            's2_d': 'MCP 工具超时无响应（默认 5 分钟）时自动弹系统桌面通知，点击直接切回对应标签页。',
            'toast_app': 'Google Chrome · 刚刚',
            'toast_t': 'Gemini 连接已等待超过 5 分钟',
            'toast_m': '检测到 MCP 工具长时间无新进展，点击此处立即回到对应对话。',
            's3_num': '03',
            's3_t': '多重防刷额度与高风险停机',
            's3_d': '绝不死循环刷额度，也不会帮你乱点危险操作；每个对话都支持独立紧急停止。',
            'g1': '检测到限流 / 额度耗尽立刻熔断',
            'g2': '高风险操作停机闸门（git push / 删除）',
            'g3': '单次继续上限 & 完工信号自动停手',
            'g4': '拟人操作节奏 & 单对话隔离急停',
        },
    }[lang]

    html = f"""<!DOCTYPE html>
<html lang="{lang}">
<head>
<meta charset="UTF-8" />
<style>
  * {{ box-sizing: border-box; margin: 0; padding: 0; }}
  body {{
    width: 1440px;
    height: 620px;
    background: linear-gradient(160deg, #f8f9fc 0%, #eff2f8 100%);
    font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: #18181b;
    padding: 36px 48px 38px;
    display: flex;
    flex-direction: column;
    gap: 26px;
    overflow: hidden;
    -webkit-font-smoothing: antialiased;
  }}
  .head {{ display: flex; flex-direction: column; gap: 6px; }}
  .kicker {{ font-size: 11.5px; font-weight: 700; letter-spacing: 0.08em; color: #2563eb; }}
  .head h2 {{ font-size: 26px; font-weight: 750; letter-spacing: -0.025em; color: #111827; }}
  .head p {{ font-size: 14.5px; color: #52525b; max-width: 980px; }}

  .cards {{
    flex: 1;
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 20px;
  }}
  .card {{
    background: #ffffff;
    border: 1px solid rgba(15, 23, 42, 0.1);
    border-radius: 16px;
    padding: 24px 24px 22px;
    box-shadow: 0 12px 32px rgba(15, 23, 42, 0.06);
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    gap: 16px;
  }}
  .card-top {{ display: flex; flex-direction: column; gap: 8px; }}
  .num {{
    font-size: 12px;
    font-weight: 700;
    color: #2563eb;
    background: #eff6ff;
    border: 1px solid #dbeafe;
    width: fit-content;
    padding: 2px 9px;
    border-radius: 999px;
  }}
  .card h3 {{ font-size: 18px; font-weight: 700; color: #111827; letter-spacing: -0.015em; }}
  .card p {{ font-size: 13.5px; color: #52525b; line-height: 1.55; }}

  .pill-list {{ display: flex; flex-direction: column; gap: 9px; }}
  .soft-pill {{
    background: #f4f6fa;
    border: 1px solid rgba(15, 23, 42, 0.07);
    border-radius: 10px;
    padding: 10px 13px;
    font-size: 13px;
    font-weight: 600;
    color: #1f2937;
    display: flex;
    align-items: center;
    justify-content: space-between;
  }}
  .dot-ok {{
    width: 8px; height: 8px; border-radius: 50%; background: #10b981;
  }}

  .os-toast {{
    background: #18191c;
    color: #f4f4f5;
    border-radius: 12px;
    padding: 15px 16px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    box-shadow: 0 14px 30px rgba(15, 23, 42, 0.22);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }}
  .toast-head {{
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: #a1a1aa;
  }}
  .toast-body {{
    display: flex;
    gap: 12px;
    align-items: flex-start;
  }}
  .toast-body img {{
    width: 34px; height: 34px; border-radius: 8px; flex-shrink: 0;
  }}
  .toast-t {{ font-size: 13px; font-weight: 700; color: #ffffff; margin-bottom: 3px; }}
  .toast-m {{ font-size: 12px; color: #d4d4d8; line-height: 1.45; }}

  .guard-list {{ display: flex; flex-direction: column; gap: 9px; }}
  .guard-item {{
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 9px 12px;
    border-radius: 10px;
    background: #f8fafc;
    border: 1px solid rgba(15, 23, 42, 0.07);
    font-size: 12.5px;
    font-weight: 600;
    color: #1f2937;
  }}
  .g-check {{
    width: 18px; height: 18px;
    border-radius: 50%;
    background: #dcfce7;
    color: #15803d;
    font-size: 11px;
    font-weight: 800;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }}
</style>
</head>
<body>
  <div class="head">
    <span class="kicker">{copy['kicker']}</span>
    <h2>{copy['title']}</h2>
    <p>{copy['sub']}</p>
  </div>

  <div class="cards">
    <div class="card">
      <div class="card-top">
        <span class="num">{copy['s1_num']}</span>
        <h3>{copy['s1_t']}</h3>
        <p>{copy['s1_d']}</p>
      </div>
      <div class="pill-list">
        <div class="soft-pill"><span>{copy['s1_pill_1']}</span><span class="dot-ok"></span></div>
        <div class="soft-pill"><span>{copy['s1_pill_2']}</span><span class="dot-ok"></span></div>
        <div class="soft-pill"><span>{copy['s1_pill_3']}</span><span class="dot-ok"></span></div>
      </div>
    </div>

    <div class="card">
      <div class="card-top">
        <span class="num">{copy['s2_num']}</span>
        <h3>{copy['s2_t']}</h3>
        <p>{copy['s2_d']}</p>
      </div>
      <div class="os-toast">
        <div class="toast-head">
          <span>{copy['toast_app']}</span>
          <span>✕</span>
        </div>
        <div class="toast-body">
          <img src="{icon_b64}" alt="ext" />
          <div>
            <div class="toast-t">{copy['toast_t']}</div>
            <div class="toast-m">{copy['toast_m']}</div>
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-top">
        <span class="num">{copy['s3_num']}</span>
        <h3>{copy['s3_t']}</h3>
        <p>{copy['s3_d']}</p>
      </div>
      <div class="guard-list">
        <div class="guard-item"><span class="g-check">✓</span><span>{copy['g1']}</span></div>
        <div class="guard-item"><span class="g-check">✓</span><span>{copy['g2']}</span></div>
        <div class="guard-item"><span class="g-check">✓</span><span>{copy['g3']}</span></div>
        <div class="guard-item"><span class="g-check">✓</span><span>{copy['g4']}</span></div>
      </div>
    </div>
  </div>
</body>
</html>
"""
    render_inline_html(html, output_png, width=1440, height=620, dpr=2, resize_to_logical=False)


def main():
    os.makedirs(ASSETS_DIR, exist_ok=True)
    tmp_files = []
    try:
        # 1. Hero Showcase (EN + ZH)
        hero_en = os.path.join(ASSETS_DIR, 'hero-banner.png')
        hero_zh = os.path.join(ASSETS_DIR, 'hero-banner-zh.png')
        render_hero_showcase('en', hero_en)
        render_hero_showcase('zh-CN', hero_zh)
        shutil.copyfile(hero_en, os.path.join(ASSETS_DIR, 'banner.png'))
        shutil.copyfile(hero_en, os.path.join(ASSETS_DIR, 'github-preview.png'))

        # 2. Capture real HUD & Popup raw screenshots for EN and ZH
        for lang, suffix in [('en', ''), ('zh-CN', '-zh')]:
            # Popup captures
            p_light_html = os.path.join(ROOT, f'_tmp_popup_{lang}_light.html')
            p_dark_html = os.path.join(ROOT, f'_tmp_popup_{lang}_dark.html')
            p_light_png = os.path.join(ASSETS_DIR, f'_raw_popup_{lang}_light.png')
            p_dark_png = os.path.join(ASSETS_DIR, f'_raw_popup_{lang}_dark.png')
            tmp_files.extend([p_light_html, p_dark_html, p_light_png, p_dark_png])

            with open(p_light_html, 'w', encoding='utf-8') as f:
                f.write(build_popup_harness(lang=lang, theme='light'))
            with open(p_dark_html, 'w', encoding='utf-8') as f:
                f.write(build_popup_harness(lang=lang, theme='dark'))

            popup_h = 740 if lang == 'en' else 700
            render_html_file(p_light_html, p_light_png, width=660, height=popup_h, dpr=2, budget_ms=1500)
            render_html_file(p_dark_html, p_dark_png, width=660, height=popup_h, dpr=2, budget_ms=1500)

            if lang == 'en':
                shutil.copyfile(p_light_png, os.path.join(ASSETS_DIR, 'notion-popup-light.png'))
                shutil.copyfile(p_dark_png, os.path.join(ASSETS_DIR, 'notion-popup-dark.png'))

            # HUD captures
            h_light_html = os.path.join(ROOT, f'_tmp_hud_{lang}_light.html')
            h_dark_html = os.path.join(ROOT, f'_tmp_hud_{lang}_dark.html')
            h_light_raw = os.path.join(ASSETS_DIR, f'_raw_hud_{lang}_light.png')
            h_dark_raw = os.path.join(ASSETS_DIR, f'_raw_hud_{lang}_dark.png')
            h_light_trim = os.path.join(ASSETS_DIR, f'_trim_hud_{lang}_light.png')
            h_dark_trim = os.path.join(ASSETS_DIR, f'_trim_hud_{lang}_dark.png')
            tmp_files.extend([h_light_html, h_dark_html, h_light_raw, h_dark_raw, h_light_trim, h_dark_trim])

            with open(h_light_html, 'w', encoding='utf-8') as f:
                f.write(build_hud_capture_html(lang=lang, theme='light', panel=None, show_wait=True))
            with open(h_dark_html, 'w', encoding='utf-8') as f:
                f.write(build_hud_capture_html(lang=lang, theme='dark', panel='logs', show_wait=False))

            render_html_file(h_light_html, h_light_raw, width=310, height=540, dpr=2, budget_ms=1200)
            render_html_file(h_dark_html, h_dark_raw, width=310, height=620, dpr=2, budget_ms=1200)
            trim_card_png(h_light_raw, h_light_trim, pad=2)
            trim_card_png(h_dark_raw, h_dark_trim, pad=2)

            if lang == 'en':
                shutil.copyfile(h_light_trim, os.path.join(ASSETS_DIR, 'notion-hud-light.png'))
                shutil.copyfile(h_dark_trim, os.path.join(ASSETS_DIR, 'notion-hud-dark.png'))

            # Compose HUD showcase
            hud_out = os.path.join(ASSETS_DIR, 'hud-drag-demo.png' if lang == 'en' else 'hud-showcase-zh.png')
            render_hud_showcase(lang, hud_out, h_light_trim, h_dark_trim)

            # Compose Popup showcase
            popup_out = os.path.join(ASSETS_DIR, 'popup-demo.png' if lang == 'en' else 'popup-showcase-zh.png')
            render_popup_showcase(lang, popup_out, p_light_png, p_dark_png)
            if lang == 'en':
                shutil.copyfile(popup_out, os.path.join(ASSETS_DIR, 'notion-ui-preview.png'))

            # Compose Safety & Background showcase
            safety_out = os.path.join(ASSETS_DIR, 'notification-toggle-demo.png' if lang == 'en' else 'safety-workflow-zh.png')
            render_safety_workflow(lang, safety_out)

        print('All v4.2.0 showcase assets generated successfully!')
    finally:
        for p in tmp_files:
            if os.path.exists(p):
                os.remove(p)


if __name__ == '__main__':
    main()

