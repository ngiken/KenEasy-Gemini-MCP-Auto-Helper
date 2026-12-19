(function (root) {
  'use strict';

  const D =
    root.GMAH_DEFAULTS ||
    (typeof require === 'function' ? require('../defaults.js') : null);
  const C =
    root.GMAH_DOM_CACHE ||
    (typeof require === 'function' ? require('./dom-cache.js') : null);
  const Q =
    root.GMAH_DOM_QUERIES ||
    (typeof require === 'function' ? require('./dom-queries.js') : null);

  const VALID_HANDOFF_MODES = ['off', 'semi', 'auto'];
  const HANDOFF_TURN_PRESETS = [10, 15, 20, 30];
  const HANDOFF_START_MARKER = '=== HANDOFF START ===';
  const HANDOFF_END_MARKER = '=== HANDOFF END ===';
  const HANDOFF_SESSION_KEY = 'gmah_pending_handoff_v1';
  const HANDOFF_PAYLOAD_TTL_MS = 180000;
  const HANDOFF_HARD_TIMEOUT_MS = 600000;
  const HANDOFF_IDLE_TIMEOUT_MS = 180000;
  const HANDOFF_INCOMPLETE_WAIT_MS = 45000;
  const GEMINI_ORIGIN = 'https://' + 'gemini.google.com';
  const TOOL_CALL_SELECTOR = '.tool-call, .tool-execution, .mcp-status, .mcp-tool-call, tool-call, mcp-tool-call';
  const NEW_CHAT_BUTTON_SELECTOR = [
    'a[data-test-id="new-chat-button"]',
    'button[data-test-id="new-chat-button"]',
    '[data-test-id="new-chat-button"] a',
    '[data-test-id="new-chat-button"] button',
    'a[aria-label*="New chat" i]',
    'button[aria-label*="New chat" i]',
    'a[aria-label*="新对话"]',
    'button[aria-label*="新对话"]',
    'a[aria-label*="新對話"]',
    'button[aria-label*="新對話"]',
    'a[aria-label*="新しいチャット"]',
    'button[aria-label*="新しいチャット"]'
  ].join(',');

  function buildFreshChatUrl(currentHref, doc) {
    let authUser = '';
    if (typeof currentHref === 'string' && currentHref) {
      try {
        const parsed = new URL(currentHref, GEMINI_ORIGIN);
        authUser = parsed.searchParams.get('authuser') || '';
        const pathMatch = (parsed.pathname || '').match(/^\/u\/(\d+)(?:\/|$)/i);
        if (pathMatch) {
          return authUser
            ? `${GEMINI_ORIGIN}/u/${pathMatch[1]}/app?authuser=${encodeURIComponent(authUser)}`
            : `${GEMINI_ORIGIN}/u/${pathMatch[1]}/app`;
        }
      } catch (_) {
        const m = currentHref.match(/\/u\/(\d+)(?:\/|$|\?|#)/i);
        if (m) return `${GEMINI_ORIGIN}/u/${m[1]}/app`;
      }
    }
    // Check in-page account-scoped links if current URL omitted /u/<n>
    if (doc && typeof doc.querySelector === 'function') {
      try {
        const scopedLink = doc.querySelector('a[href*="/u/"][href*="/app"]');
        const href = scopedLink && scopedLink.getAttribute ? scopedLink.getAttribute('href') : '';
        const dm = href && href.match(/\/u\/(\d+)(?:\/|$|\?|#)/i);
        if (dm) {
          return authUser
            ? `${GEMINI_ORIGIN}/u/${dm[1]}/app?authuser=${encodeURIComponent(authUser)}`
            : `${GEMINI_ORIGIN}/u/${dm[1]}/app`;
        }
      } catch (_) {}
    }
    if (authUser) {
      return `${GEMINI_ORIGIN}/app?authuser=${encodeURIComponent(authUser)}`;
    }
    return `${GEMINI_ORIGIN}/app`;
  }

  function findNativeNewChatButton(doc, win) {
    if (!doc || typeof doc.querySelectorAll !== 'function') return null;
    let nodes = [];
    try {
      nodes = Array.from(doc.querySelectorAll(NEW_CHAT_BUTTON_SELECTOR));
    } catch (_) {
      return null;
    }
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      if (!el || el.isConnected === false || el.disabled === true || el.hidden === true) continue;
      if (el.id === 'gmah-hud' || (el.getAttribute && el.getAttribute('data-gmah-ignore') === 'true')) continue;
      if (el.getAttribute && (el.getAttribute('aria-disabled') === 'true' || el.getAttribute('aria-hidden') === 'true')) {
        continue;
      }
      if (typeof el.closest === 'function') {
        try {
          if (el.closest('#gmah-hud, [data-gmah-ignore="true"], model-response, user-query')) continue;
        } catch (_) {}
      }
      const tag = (el.tagName || '').toUpperCase();
      if (tag === 'A' && el.getAttribute) {
        const href = el.getAttribute('href') || '';
        if (href) {
          try {
            const u = new URL(href, GEMINI_ORIGIN);
            if (!/^\/(?:u\/\d+\/)?app\/?$/i.test(u.pathname || '')) continue;
          } catch (_) {
            if (!/^\/?(?:u\/\d+\/)?app\/?(?:\?|#|$)/i.test(href)) continue;
          }
        }
      }
      if (win && typeof win.getComputedStyle === 'function') {
        try {
          const st = win.getComputedStyle(el);
          if (st && (st.display === 'none' || st.visibility === 'hidden' || st.pointerEvents === 'none')) continue;
        } catch (_) {}
      }
      return el;
    }
    return null;
  }

  function hasCompleteHandoffText(currentText, expectedText) {
    const norm = (s) => String(s || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
    const compact = (s) => norm(s).replace(/\s+/g, '');
    const cur = norm(currentText);
    const exp = norm(expectedText);
    if (!cur || !exp) return false;
    if (cur === exp || cur.includes(exp)) return true;
    const curCompact = compact(cur);
    const expCompact = compact(exp);
    if (curCompact && expCompact && (curCompact === expCompact || curCompact.includes(expCompact))) {
      return true;
    }
    const expUpper = exp.toUpperCase();
    const curUpper = cur.toUpperCase();
    if (expUpper.includes(HANDOFF_START_MARKER) && expUpper.includes(HANDOFF_END_MARKER)) {
      if (!curUpper.includes(HANDOFF_START_MARKER) || !curUpper.includes(HANDOFF_END_MARKER)) {
        return false;
      }
      const startIdx = curUpper.indexOf(HANDOFF_START_MARKER);
      const endIdx = curUpper.lastIndexOf(HANDOFF_END_MARKER);
      if (endIdx > startIdx) {
        const expStartIdx = expUpper.indexOf(HANDOFF_START_MARKER);
        const expEndIdx = expUpper.lastIndexOf(HANDOFF_END_MARKER);
        const expInnerLen = Math.max(1, expEndIdx - expStartIdx - HANDOFF_START_MARKER.length);
        const curInnerLen = endIdx - startIdx - HANDOFF_START_MARKER.length;
        if (curInnerLen >= Math.floor(expInnerLen * 0.85)) {
          return true;
        }
      }
    }
    const tail = exp.slice(-Math.min(32, exp.length));
    const tailCompact = compact(tail);
    return (
      cur.length >= Math.floor(exp.length * 0.88) &&
      (cur.includes(tail) || (tailCompact.length >= 8 && curCompact.includes(tailCompact)))
    );
  }

  function copyTextBestEffort(text, doc, win) {
    if (typeof text !== 'string' || !text) return false;
    const execFallback = () => {
      if (!doc || typeof doc.createElement !== 'function' || typeof doc.execCommand !== 'function') {
        return false;
      }
      const host = doc.body || doc.documentElement;
      if (!host || typeof host.appendChild !== 'function') return false;
      let ta = null;
      try {
        ta = doc.createElement('textarea');
        ta.value = text;
        if (ta.style) {
          ta.style.position = 'fixed';
          ta.style.left = '-9999px';
          ta.style.top = '0';
          ta.style.opacity = '0';
        }
        if (typeof ta.setAttribute === 'function') {
          ta.setAttribute('readonly', '');
          ta.setAttribute('data-gmah-ignore', 'true');
        }
        host.appendChild(ta);
        if (typeof ta.focus === 'function') ta.focus();
        if (typeof ta.select === 'function') ta.select();
        return Boolean(doc.execCommand('copy'));
      } catch (_) {
        return false;
      } finally {
        if (ta) {
          try {
            if (typeof ta.remove === 'function') ta.remove();
            else if (ta.parentNode && typeof ta.parentNode.removeChild === 'function') {
              ta.parentNode.removeChild(ta);
            }
          } catch (_) {}
        }
      }
    };

    try {
      if (
        win &&
        win.navigator &&
        win.navigator.clipboard &&
        typeof win.navigator.clipboard.writeText === 'function'
      ) {
        const p = win.navigator.clipboard.writeText(text);
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            execFallback();
          });
        }
        return true;
      }
    } catch (_) {}
    return execFallback();
  }

  function detectCompletedHandoffTurn(turns, userQueries) {
    if (!Array.isArray(turns) || turns.length === 0) return null;
    if (!Array.isArray(userQueries) || userQueries.length === 0) return null;
    if (Q && typeof Q.hasPendingUserQueryAfterLatestTurn === 'function' && Q.hasPendingUserQueryAfterLatestTurn(turns, userQueries)) {
      return null;
    }
    if (Q && typeof Q.isLatestTurnEmpty === 'function' && Q.isLatestTurnEmpty(turns)) {
      return null;
    }
    // Read full multi-paragraph <user-query> raw text (getLatestUserQueryText only reads the first <p> and lowercases!)
    const latestQueryRaw = readTextNoReflow(userQueries[userQueries.length - 1]).trim();
    const latestQueryUpper = latestQueryRaw.toUpperCase();
    if (
      !latestQueryRaw ||
      !latestQueryUpper.includes(HANDOFF_START_MARKER) ||
      !latestQueryUpper.includes(HANDOFF_END_MARKER)
    ) {
      return null;
    }
    // Never confuse a new chat that starts WITH a pasted continuation message for a summary-request turn
    if (
      /以下是上一个对话整理的结构化交接单|Here is the structured handoff from the previous chat|前のチャットからの引き継ぎ内容です/i.test(
        latestQueryRaw
      )
    ) {
      return null;
    }
    const latestReply = Q && typeof Q.getLatestResponseText === 'function' ? Q.getLatestResponseText(turns) : '';
    const latestReplyUpper = latestReply.toUpperCase();
    if (
      !latestReply ||
      !latestReplyUpper.includes(HANDOFF_START_MARKER) ||
      !latestReplyUpper.includes(HANDOFF_END_MARKER)
    ) {
      return null;
    }
    const extracted = extractHandoffSummaryBlock(latestReply);
    if (!extracted || extracted.length < 40) return null;
    return { summaryText: extracted };
  }

  function sanitizeHandoffMode(val, fallback) {
    const fb = VALID_HANDOFF_MODES.indexOf(fallback) >= 0 ? fallback : 'semi';
    if (typeof val !== 'string') return fb;
    const clean = val.trim().toLowerCase();
    return VALID_HANDOFF_MODES.indexOf(clean) >= 0 ? clean : fb;
  }

  function sanitizeHandoffTurnThreshold(val, fallback) {
    const fb = typeof fallback === 'number' && Number.isFinite(fallback) ? fallback : 15;
    if (D && typeof D.clampNumber === 'function') {
      return D.clampNumber(val, fb, 5, 100);
    }
    const n = Number(val);
    if (!Number.isFinite(n)) return fb;
    return Math.min(100, Math.max(5, Math.round(n)));
  }

  function sanitizeHandoffPressureThreshold(val, fallback) {
    const fb = typeof fallback === 'number' && Number.isFinite(fallback) ? fallback : 75;
    if (D && typeof D.clampNumber === 'function') {
      return D.clampNumber(val, fb, 30, 98);
    }
    const n = Number(val);
    if (!Number.isFinite(n)) return fb;
    return Math.min(98, Math.max(30, Math.round(n)));
  }

  function sanitizeMcpMentionName(val, fallback) {
    const fb = typeof fallback === 'string' ? fallback : '';
    if (typeof val !== 'string') return fb;
    const cleaned = val
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/[\r\n]+/g, ' ')
      .trim()
      .replace(/^@+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    return cleaned.slice(0, 80);
  }

  function formatMcpMentionTag(mcpName) {
    const clean = sanitizeMcpMentionName(mcpName, '');
    return clean ? `@${clean}` : '';
  }

  function extractMcpMentionsFromText(rawText) {
    if (typeof rawText !== 'string' || !rawText.trim()) return [];
    const found = [];
    const seen = new Set();
    // Match @ASCII multi-word names (e.g. "@Desktop Commander", "@My Local MCP") without swallowing trailing CJK prose,
    // OR single-token CJK/Unicode names (e.g. "@本地工具").
    const re =
      /(?:^|[\s（(\[「『【,，;；:：])@(?:([A-Za-z0-9][A-Za-z0-9_\-.]{0,40}(?:\s+[A-Za-z0-9][A-Za-z0-9_\-]{0,32}){0,2})|([\u4e00-\u9fff\u3040-\u30ffA-Za-z0-9_\-]{1,40}))/g;
    let m;
    while ((m = re.exec(rawText)) !== null) {
      const candidate = sanitizeMcpMentionName(m[1] || m[2] || '', '');
      if (!candidate) continue;
      // Avoid matching email handles or code paths like @scope/pkg
      const afterIdx = m.index + m[0].length;
      const nextChar = rawText[afterIdx] || '';
      if (nextChar === '/' || nextChar === '.') continue;
      const key = candidate.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        found.push(candidate);
      }
    }
    return found;
  }

  function queryToolCallNodesOnce(doc, searchRoots) {
    if (!doc) return [];
    const roots = Array.isArray(searchRoots) && searchRoots.length > 0 ? searchRoots : [doc];
    if (C && typeof C.queryAllFromRoots === 'function') {
      try {
        return C.queryAllFromRoots(roots, TOOL_CALL_SELECTOR, []);
      } catch (_) {
        return [];
      }
    }
    if (typeof doc.querySelectorAll === 'function') {
      try {
        return Array.from(doc.querySelectorAll(TOOL_CALL_SELECTOR));
      } catch (_) {
        return [];
      }
    }
    return [];
  }

  function readTextNoReflow(node) {
    if (!node) return '';
    if (typeof node.textContent === 'string') return node.textContent;
    if (typeof node.innerText === 'string') return node.innerText;
    return '';
  }

  function detectConversationMcpName(doc, searchRoots, turns, userQueries, settings, preQueriedToolNodes) {
    const explicit = sanitizeMcpMentionName(settings && settings.handoffMcpName, '');
    if (explicit) return explicit;

    const counts = new Map();
    const tally = (names, weight) => {
      if (!Array.isArray(names) || names.length === 0) return;
      for (const n of names) {
        const key = n.toLowerCase();
        const prev = counts.get(key) || { name: n, score: 0 };
        prev.score += weight;
        if (n.length > prev.name.length) prev.name = n;
        counts.set(key, prev);
      }
    };

    const queries = Array.isArray(userQueries) ? userQueries : [];
    for (let i = 0; i < queries.length; i++) {
      const txt = readTextNoReflow(queries[i]);
      tally(extractMcpMentionsFromText(txt), 3);
    }

    const turnList = Array.isArray(turns) ? turns : [];
    // Inspect up to the latest 30 turns to keep scanning O(1)-bounded on giant 20k-node chats
    const startTurnIdx = Math.max(0, turnList.length - 30);
    for (let i = startTurnIdx; i < turnList.length; i++) {
      const txt = readTextNoReflow(turnList[i]);
      tally(extractMcpMentionsFromText(txt), 1);
    }

    const toolEls = Array.isArray(preQueriedToolNodes)
      ? preQueriedToolNodes
      : queryToolCallNodesOnce(doc, searchRoots);
    const toolLimit = Math.min(toolEls.length, 40);
    for (let j = 0; j < toolLimit; j++) {
      const tTxt = String((toolEls[j] && toolEls[j].textContent) || '').trim();
      if (tTxt && tTxt.length <= 80 && !/gemini|show thinking|显示思路|顯示思路/i.test(tTxt)) {
        const cleanedTool = sanitizeMcpMentionName(
          tTxt.replace(/^(?:calling|running|using|工具|调用|調用)[:：\s]*/i, ''),
          ''
        );
        if (cleanedTool) tally([cleanedTool], 2);
      }
    }

    if (counts.size === 0) return '';
    let best = null;
    for (const entry of counts.values()) {
      if (!best || entry.score > best.score) best = entry;
    }
    return best ? best.name : '';
  }

  function estimateContextPressure(doc, searchRoots, turns, userQueries, preQueriedToolNodes) {
    const queries = Array.isArray(userQueries) ? userQueries : [];
    const turnList = Array.isArray(turns) ? turns : [];
    const turnCount = queries.length > 0 ? queries.length : turnList.length;

    let totalChars = 0;
    let cjkChars = 0;
    const countCjk = (txt) => {
      let c = 0;
      for (let k = 0; k < txt.length; k++) {
        const code = txt.charCodeAt(k);
        if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3040 && code <= 0x30ff)) c += 1;
      }
      return c;
    };

    for (let i = 0; i < queries.length; i++) {
      const txt = readTextNoReflow(queries[i]);
      totalChars += txt.length;
      cjkChars += countCjk(txt);
    }
    for (let i = 0; i < turnList.length; i++) {
      const txt = readTextNoReflow(turnList[i]);
      totalChars += txt.length;
      cjkChars += countCjk(txt);
    }

    const toolEls = Array.isArray(preQueriedToolNodes)
      ? preQueriedToolNodes
      : queryToolCallNodesOnce(doc, searchRoots);
    const toolCallsCount = toolEls.length;

    const asciiChars = Math.max(0, totalChars - cjkChars);
    const textTokens = Math.round(cjkChars * 0.72 + asciiChars * 0.28);
    const toolTokens = toolCallsCount * 2200;
    const estimatedTokens = textTokens + toolTokens;
    // Practical effective attention budget (~160k tokens before noticeable context degradation)
    const effectiveBudgetTokens = 160000;
    const pressurePct = Math.min(99, Math.max(1, Math.round((estimatedTokens / effectiveBudgetTokens) * 100)));

    return {
      turnCount,
      estimatedTokens,
      toolCallsCount,
      pressurePct
    };
  }

  function buildHandoffSummaryPrompt(opts) {
    const o = opts || {};
    const lang = D && typeof D.resolveLanguage === 'function' ? D.resolveLanguage(o.lang) : 'zh-CN';
    const turnCount = Math.max(0, Number(o.turnCount) || 0);
    const mcpName = sanitizeMcpMentionName(o.mcpName, '');
    const mcpHint = mcpName
      ? (lang === 'en'
          ? `Active MCP / tool target: @${mcpName} (preserve this exact @handle in the handoff so the next chat can re-bind @${mcpName}).`
          : lang === 'ja'
            ? `対象 MCP / ツール: @${mcpName}（次のチャットで再接続できるよう @${mcpName} を引き継ぎ票に残してください）。`
            : `当前使用的 MCP 工具为 @${mcpName}（请在交接单中明确保留 @${mcpName}，方便新对话继续调用）。`)
      : '';

    if (lang === 'en') {
      return [
        `We have reached ${turnCount} turns in this chat. Stop making new edits or tool calls and produce a structured handoff note for a brand-new chat to continue seamlessly.`,
        mcpHint,
        'Rules:',
        `- Output ONLY the content between ${HANDOFF_START_MARKER} and ${HANDOFF_END_MARKER}, with no intro or outro chatter.`,
        '- Keep exact file paths, function/symbol names, commands, and config values.',
        '- Explicitly record failed/rejected approaches so the next chat does not repeat mistakes.',
        '',
        HANDOFF_START_MARKER,
        '1. Core Goal & Constraints: User objective, tech stack, and non-negotiable rules.',
        '2. Completed Work & Exact Changes: Modified/created files, key changes, and verification results.',
        '3. Decisions & Pitfalls to Avoid: Why current design was chosen; what failed or was rejected.',
        '4. Current Exact State: Where we stopped, latest test/error output, and any uncommitted/temp artifacts.',
        '5. Immediate Next Steps: Ordered steps (1, 2, 3...) for the new chat to execute first.',
        '6. Context Anchors: Key directories, commands, module/function names, and MCP mentions.',
        HANDOFF_END_MARKER
      ].filter(Boolean).join('\n');
    }

    if (lang === 'ja') {
      return [
        `この会話は ${turnCount} ターンに達しました。新しい編集やツール実行は停止し、次の新規チャットへ引き継ぐための構造化ハンドオフノートを作成してください。`,
        mcpHint,
        'ルール：',
        `- ${HANDOFF_START_MARKER} と ${HANDOFF_END_MARKER} の間のみを出力し、前置きや結びの挨拶は省いてください。`,
        '- ファイルパス、関数名、コマンド、設定値は省略せず正確に残してください。',
        '- 試行して失敗・却下した案も必ず記録し、次のチャットで同じ遠回りをしないようにしてください。',
        '',
        HANDOFF_START_MARKER,
        '1. 核心目的と制約：目的・技術スタック・絶対守るべき制約。',
        '2. 完了作業と変更点：追加・修正したファイル、要旨、検証結果。',
        '3. 判断理由と失敗回避：採用理由と、失敗・不採用となったアプローチ。',
        '4. 現在の正確な状態：現在の到達点、直近のテスト/エラー結果。',
        '5. 次の即時ステップ：新チャットで最初に行う手順（1, 2, 3...）。',
        '6. 重要アンカー：関連ディレクトリ、実行コマンド、主要シンボル・MCP名。',
        HANDOFF_END_MARKER
      ].filter(Boolean).join('\n');
    }

    const isTrad = lang === 'zh-TW';
    if (isTrad) {
      return [
        `目前對話已達 ${turnCount} 輪。請停止新的修改或工具操作，將本次對話的有效進展整理為「新對話交接單」，供下一個全新對話無縫接手。`,
        mcpHint,
        '輸出要求：',
        `- 只輸出 ${HANDOFF_START_MARKER} 與 ${HANDOFF_END_MARKER} 之間的內容，不要多餘寒暄；`,
        '- 保留所有精確檔案路徑、函式/變數名、執行指令與設定值，不要空泛概括；',
        '- 必須記錄已嘗試但失敗或被否決的方案，避免下一個對話重複踩坑。',
        '',
        HANDOFF_START_MARKER,
        '1. 【核心目標與硬約束】：使用者目標、技術棧與不可違反的規則。',
        '2. 【已完成工作與精確改動】：逐條列出已修改/新增的檔案路徑、關鍵改動與驗證狀態。',
        '3. 【關鍵決策與避坑紀錄】：為何採用目前方案；哪些方案已試過但失敗/被否決。',
        '4. 【目前精確狀態】：目前停在哪一步、最新測試/報錯輸出是什麼。',
        '5. 【下一步立即執行】：按順序列出新對話接手後馬上要做的 1、2、3 步。',
        '6. 【關鍵上下文錨點】：常用目錄、指令、關鍵模組/介面與 MCP 提及。',
        HANDOFF_END_MARKER
      ].filter(Boolean).join('\n');
    }

    return [
      `当前对话已达 ${turnCount} 轮。请停止新的修改或工具操作，将本次对话的全部有效进展整理成一份「新对话交接单」，用于无缝移交给下一个全新对话继续完成任务。`,
      mcpHint,
      '要求：',
      `- 只输出 ${HANDOFF_START_MARKER} 与 ${HANDOFF_END_MARKER} 之间的内容，不要多余寒暄；`,
      '- 保留所有精确文件路径、函数/变量名、命令和配置值，不要泛泛而谈；',
      '- 必须记录已经尝试过但失败或被否决的方案，避免下一个对话重复踩坑。',
      '',
      HANDOFF_START_MARKER,
      '1. 【核心目标与硬约束】：用户原始需求、技术栈与不可违反的规则。',
      '2. 【已完成工作与精确改动】：逐条列出已修改/新建的文件路径、关键改动及验证状态。',
      '3. 【关键决策与避坑记录】：为什么采用当前方案；哪些方案已试过但失败/被否决。',
      '4. 【当前精确状态】：目前停在哪一步、最新测试/报错输出是什么。',
      '5. 【下一步立即执行】：按顺序列出新对话接手后马上要做的 1、2、3 步。',
      '6. 【关键上下文锚点】：常用目录、命令、关键模块/接口与 MCP 提及。',
      HANDOFF_END_MARKER
    ].filter(Boolean).join('\n');
  }

  function extractHandoffSummaryBlock(rawReplyText) {
    if (typeof rawReplyText !== 'string') return '';
    const trimmed = rawReplyText.trim();
    if (!trimmed) return '';
    const lower = trimmed.toLowerCase();
    const startMarkerLower = HANDOFF_START_MARKER.toLowerCase();
    const endMarkerLower = HANDOFF_END_MARKER.toLowerCase();
    const startIdx = lower.indexOf(startMarkerLower);
    if (startIdx >= 0) {
      const afterStart = trimmed.slice(startIdx + HANDOFF_START_MARKER.length);
      const endIdx = afterStart.toLowerCase().indexOf(endMarkerLower);
      const body = endIdx >= 0 ? afterStart.slice(0, endIdx) : afterStart;
      const cleanBody = body.replace(/^\s*```[a-zA-Z0-9_-]*\s*|\s*```\s*$/g, '').trim();
      if (cleanBody) return cleanBody;
    }
    return trimmed;
  }

  function formatHandoffContinuationMessage(summaryText, mcpName, lang) {
    const cleanSummary = extractHandoffSummaryBlock(summaryText) || String(summaryText || '').trim();
    const cleanMcp = sanitizeMcpMentionName(mcpName, '');
    const prefix = cleanMcp ? `@${cleanMcp} ` : '';
    const code = D && typeof D.resolveLanguage === 'function' ? D.resolveLanguage(lang) : 'zh-CN';

    if (!cleanSummary) {
      if (prefix) {
        return code === 'en'
          ? `${prefix}Please continue the previous task.`
          : code === 'ja'
            ? `${prefix}前回の作業を引き継いで進めてください。`
            : `${prefix}请继续刚才的任务。`;
      }
      return '';
    }

    if (code === 'en') {
      return `${prefix}Here is the structured handoff from the previous chat. Read it carefully and immediately continue from Step 5 without repeating rejected mistakes:\n\n${HANDOFF_START_MARKER}\n${cleanSummary}\n${HANDOFF_END_MARKER}`;
    }
    if (code === 'ja') {
      return `${prefix}前のチャットからの引き継ぎ内容です。失敗・却下案を避けつつ、直ちに次のステップから作業を続けてください：\n\n${HANDOFF_START_MARKER}\n${cleanSummary}\n${HANDOFF_END_MARKER}`;
    }
    return `${prefix}以下是上一个对话整理的结构化交接单。请先完整阅读，避开已踩坑/被否决方案，然后直接按「下一步立即执行」继续推进：\n\n${HANDOFF_START_MARKER}\n${cleanSummary}\n${HANDOFF_END_MARKER}`;
  }

  function appendTextAfterMention(inputEl, bodyText, doc, win) {
    if (!inputEl || !bodyText) return false;
    const cleanBody = String(bodyText).trim();
    if (!cleanBody) return false;
    const tag = (inputEl.tagName || '').toUpperCase();
    if (tag === 'TEXTAREA' || tag === 'INPUT') {
      const cur = String(inputEl.value || '');
      const sep = cur && !/\s$/.test(cur) ? '\n' : '';
      inputEl.value = `${cur}${sep}${cleanBody}`;
      if (typeof inputEl.dispatchEvent === 'function' && win && typeof win.Event === 'function') {
        try {
          inputEl.dispatchEvent(new win.Event('input', { bubbles: true }));
          inputEl.dispatchEvent(new win.Event('change', { bubbles: true }));
        } catch (_) {}
      }
      return true;
    }
    try {
      if (typeof inputEl.focus === 'function') {
        try { inputEl.focus({ preventScroll: true }); } catch (_) { inputEl.focus(); }
      }
      const readNow = () => (Q && typeof Q.readPromptInputText === 'function' ? Q.readPromptInputText(inputEl) : String(inputEl.textContent || ''));
      const hasNewline = /\r?\n/.test(cleanBody);
      // 1. For single-line text only, try synchronous execCommand('insertText') at collapsed end of last paragraph.
      //    For multiline text in Quill .ql-editor, skip execCommand (Chrome/Quill frequently drops lines after the first \n)
      //    and append clean <p> paragraphs directly while keeping the existing @MCP mention paragraph intact.
      if (!hasNewline && doc && typeof doc.execCommand === 'function') {
        try {
          if (win && typeof win.getSelection === 'function' && typeof doc.createRange === 'function') {
            const range = doc.createRange();
            const lastChild = inputEl.lastElementChild;
            range.selectNodeContents(lastChild || inputEl);
            range.collapse(false);
            const sel = win.getSelection();
            if (sel) {
              sel.removeAllRanges();
              sel.addRange(range);
            }
          }
          if (doc.execCommand('insertText', false, `\n${cleanBody}`) && hasCompleteHandoffText(readNow(), cleanBody)) {
            return true;
          }
        } catch (_) {}
      }
      // 2. Direct <p> paragraph append: preserves existing @MCP mention chip/paragraph while inserting every line cleanly
      if (inputEl.classList && typeof inputEl.classList.remove === 'function') {
        try { inputEl.classList.remove('ql-blank'); } catch (_) {}
      }
      if (doc && typeof doc.createElement === 'function' && typeof inputEl.appendChild === 'function') {
        const lines = cleanBody.split(/\r?\n/);
        for (let li = 0; li < lines.length; li++) {
          const p = doc.createElement('p');
          if (lines[li]) {
            p.textContent = lines[li];
          } else {
            p.appendChild(doc.createElement('br'));
          }
          inputEl.appendChild(p);
        }
      } else {
        const cur = String(inputEl.textContent || '');
        inputEl.textContent = cur ? `${cur}\n${cleanBody}` : cleanBody;
      }
      if (win && typeof win.getSelection === 'function' && doc && typeof doc.createRange === 'function') {
        try {
          const range = doc.createRange();
          const lastChild = inputEl.lastElementChild;
          range.selectNodeContents(lastChild || inputEl);
          range.collapse(false);
          const sel = win.getSelection();
          if (sel) {
            sel.removeAllRanges();
            sel.addRange(range);
          }
        } catch (_) {}
      }
      if (typeof inputEl.dispatchEvent === 'function' && win) {
        try {
          const beforeEv =
            typeof win.InputEvent === 'function'
              ? new win.InputEvent('beforeinput', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data: cleanBody })
              : null;
          if (beforeEv) inputEl.dispatchEvent(beforeEv);
          const ev =
            typeof win.InputEvent === 'function'
              ? new win.InputEvent('input', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data: cleanBody })
              : typeof win.Event === 'function'
                ? new win.Event('input', { bubbles: true, composed: true })
                : null;
          if (ev) inputEl.dispatchEvent(ev);
          if (typeof win.Event === 'function') {
            inputEl.dispatchEvent(new win.Event('compositionend', { bubbles: true, composed: true }));
          }
          if (typeof win.KeyboardEvent === 'function') {
            inputEl.dispatchEvent(new win.KeyboardEvent('keyup', { key: cleanBody.slice(-1) || ' ', bubbles: true, composed: true }));
          }
          if (typeof win.Event === 'function') {
            inputEl.dispatchEvent(new win.Event('change', { bubbles: true, composed: true }));
          }
        } catch (_) {}
      }
      return true;
    } catch (_) {
      return false;
    }
  }

  const MENTION_OVERLAY_SELECTOR =
    '[role="listbox"], [role="menu"], .cdk-overlay-pane, mat-autocomplete, .mat-mdc-autocomplete-panel, .mention-menu, .mentions-menu';
  const MENTION_OPTION_IN_OVERLAY_SELECTOR =
    '[role="option"], [role="menuitem"], [role="menuitemradio"], mat-option, .mdc-list-item, button';

  function findOpenMentionOption(doc, searchRoots, mcpName) {
    const clean = sanitizeMcpMentionName(mcpName, '').toLowerCase();
    if (!clean || !doc) return null;
    const roots = Array.isArray(searchRoots)
      ? searchRoots
      : (C && typeof C.collectSearchRoots === 'function' ? C.collectSearchRoots(doc.body || doc, []) : [doc]);

    // Strict scoping: ONLY inspect options inside an open overlay/listbox/autocomplete menu,
    // or explicit [role="option"] / mat-option elements — NEVER arbitrary page <button>s!
    const candidates = [];
    const seen = new Set();
    const pushUnique = (list) => {
      for (let i = 0; i < list.length; i++) {
        const el = list[i];
        if (el && !seen.has(el)) {
          seen.add(el);
          candidates.push(el);
        }
      }
    };

    if (C && typeof C.queryAllFromRoots === 'function') {
      const overlays = C.queryAllFromRoots(roots, MENTION_OVERLAY_SELECTOR, []);
      for (let i = 0; i < overlays.length; i++) {
        const ov = overlays[i];
        if (!ov || (C.isIgnoredAncestor && C.isIgnoredAncestor(ov))) continue;
        if (typeof ov.querySelectorAll === 'function') {
          try {
            pushUnique(ov.querySelectorAll(MENTION_OPTION_IN_OVERLAY_SELECTOR));
          } catch (_) {}
        }
      }
      pushUnique(C.queryAllFromRoots(roots, '[role="option"], mat-option', []));
    }

    for (let i = 0; i < candidates.length; i++) {
      const n = candidates[i];
      if (!n || (C && typeof C.isIgnoredAncestor === 'function' && C.isIgnoredAncestor(n))) continue;
      // Never click inside navigation/sidebar/header/chat turns
      if (typeof n.closest === 'function') {
        try {
          if (n.closest('nav, aside, header, model-response, user-query, bard-mode-switcher')) continue;
        } catch (_) {}
      }
      if (C && typeof C.isElementVisible === 'function' && !C.isElementVisible(n, doc.defaultView || null, doc, { relaxHiddenLayout: true })) {
        continue;
      }
      const txt = String((n.textContent || n.innerText) || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (!txt || txt.length > 90) continue;
      if (txt === clean || txt === `@${clean}` || txt.includes(clean)) {
        return n;
      }
    }
    return null;
  }

  class HandoffFlowsMixin {
    getHandoffMode() {
      const eff = this.settings || {};
      const g = this.globalSettings || eff;
      const raw = eff.handoffMode !== undefined ? eff.handoffMode : g.handoffMode;
      if (typeof raw === 'string' && raw.trim()) {
        return sanitizeHandoffMode(raw, 'semi');
      }
      if (eff.autoHandoffEnabled === true) return 'auto';
      if (eff.autoHandoffEnabled === false) return 'off';
      return 'semi';
    }

    getHandoffTurnThreshold() {
      const eff = this.settings || {};
      return sanitizeHandoffTurnThreshold(
        eff.handoffTurnThreshold,
        D && D.DEFAULT_SETTINGS ? D.DEFAULT_SETTINGS.handoffTurnThreshold : 15
      );
    }

    getHandoffPressureThreshold() {
      const eff = this.settings || {};
      return sanitizeHandoffPressureThreshold(
        eff.handoffPressureThreshold,
        D && D.DEFAULT_SETTINGS ? D.DEFAULT_SETTINGS.handoffPressureThreshold : 75
      );
    }

    getEffectiveHandoffMcpName(turns, userQueries, searchRoots, preQueriedToolNodes) {
      const explicit = sanitizeMcpMentionName(this.settings && this.settings.handoffMcpName, '');
      if (explicit) return explicit;
      if (this.detectedHandoffMcpName) return this.detectedHandoffMcpName;
      const detected = detectConversationMcpName(
        this.doc,
        searchRoots,
        turns,
        userQueries,
        this.settings,
        preQueriedToolNodes
      );
      if (detected) {
        this.detectedHandoffMcpName = detected;
      }
      return detected || '';
    }

    refreshHandoffMetrics(turns, userQueries, searchRoots) {
      const turnList = Array.isArray(turns) ? turns : [];
      const queryList = Array.isArray(userQueries) ? userQueries : [];
      const mode = this.getHandoffMode();
      const turnLimit = this.getHandoffTurnThreshold();
      const pressureLimit = this.getHandoffPressureThreshold();
      const extraTurns = this.handoffDeferredTurns || 0;
      const effectiveTurnLimit = turnLimit + extraTurns;
      const explicitMcp = sanitizeMcpMentionName(this.settings && this.settings.handoffMcpName, '');
      const cacheKey = `${turnList.length}|${queryList.length}|${this.lastMutationAt || 0}|${explicitMcp}`;

      let info;
      let mcpName;
      if (this._handoffMetricsCache && this._handoffMetricsCache.key === cacheKey) {
        info = this._handoffMetricsCache.info;
        mcpName = this._handoffMetricsCache.mcpName;
      } else {
        // Only query tool-call nodes once when turns/mutations actually changed (0 QSA on idle scans!)
        const toolNodes =
          turnList.length > 0 ? queryToolCallNodesOnce(this.doc, searchRoots) : [];
        info = estimateContextPressure(this.doc, searchRoots, turnList, queryList, toolNodes);
        mcpName = this.getEffectiveHandoffMcpName(turnList, queryList, searchRoots, toolNodes);
        this._handoffMetricsCache = { key: cacheKey, info, mcpName };
      }

      this.handoffTurnCount = info.turnCount;
      this.handoffEstimatedTokens = info.estimatedTokens;
      this.handoffPressurePct = info.pressurePct;
      this.detectedHandoffMcpName = mcpName;

      const reached =
        mode !== 'off' &&
        (info.turnCount >= effectiveTurnLimit || info.pressurePct >= pressureLimit);

      const wasActive = Boolean(this.handoffPromptActive);
      if (reached && !wasActive && !this.handoffDismissedForTurnCount) {
        this.handoffPromptActive = true;
        if (mode === 'semi' && typeof this.onActionToast === 'function') {
          try {
            this.onActionToast({
              title: this.tr('hudToastHandoffReadyTitle', {
                turns: info.turnCount,
                pct: info.pressurePct
              }),
              detail: this.tr('hudToastHandoffReadyDetail'),
              tone: 'warn',
              durationMs: 6500
            });
          } catch (_) {}
        }
      } else if (!reached) {
        this.handoffPromptActive = false;
      }
      return {
        mode,
        turnCount: info.turnCount,
        turnLimit: effectiveTurnLimit,
        baseTurnLimit: turnLimit,
        pressurePct: info.pressurePct,
        pressureLimit,
        estimatedTokens: info.estimatedTokens,
        mcpName,
        reached
      };
    }

    setPendingNewChatHandoff(payload) {
      if (!payload || typeof payload !== 'object') return false;
      const now = this.safeNow();
      if (payload.expiresAt && now > payload.expiresAt) return false;
      if (!payload.summaryText && !payload.mcpName) return false;
      this.pendingNewChatHandoff = Object.assign({}, payload);
      return true;
    }

    restorePendingHandoffFromStorage() {
      const now = this.safeNow();
      try {
        const ss = this.win && this.win.sessionStorage;
        if (ss && typeof ss.getItem === 'function') {
          const raw = ss.getItem(HANDOFF_SESSION_KEY);
          if (raw) {
            if (typeof ss.removeItem === 'function') ss.removeItem(HANDOFF_SESSION_KEY);
            const parsed = JSON.parse(raw);
            if (parsed && (!parsed.expiresAt || now <= parsed.expiresAt)) {
              this.pendingNewChatHandoff = parsed;
              return true;
            }
          }
        }
      } catch (_) {}
      return false;
    }

    deferHandoffByTurns(deltaTurns) {
      const step = Math.max(1, Math.min(50, Math.round(Number(deltaTurns) || 5)));
      this.handoffDeferredTurns = (this.handoffDeferredTurns || 0) + step;
      this.handoffPromptActive = false;
      this.handoffDismissedForTurnCount = 0;
      this.addLog(`⏭️ 已将换新对话提醒延后 ${step} 轮`);
      this.emitState();
    }

    dismissHandoffPrompt() {
      this.handoffPromptActive = false;
      this.handoffDismissedForTurnCount = this.handoffTurnCount || 0;
      this.emitState();
    }

    triggerManualHandoff(opts) {
      if (!this.doc) return { action: 'noop', reason: 'no_doc' };
      const o = opts || {};
      const now = this.safeNow();
      const roots = C && typeof C.collectSearchRoots === 'function'
        ? C.collectSearchRoots(this.doc.body || this.doc, [])
        : [this.doc];
      const turns = Q && typeof Q.getAssistantTurns === 'function' ? Q.getAssistantTurns(this.doc, roots) : [];
      const queries = Q && typeof Q.getUserQueries === 'function' ? Q.getUserQueries(this.doc, roots) : [];
      const info = this.refreshHandoffMetrics(turns, queries, roots);
      const mcpName = sanitizeMcpMentionName(o.mcpName, '') || info.mcpName || '';
      const promptText = buildHandoffSummaryPrompt({
        lang: this.settings ? this.settings.language : 'zh-CN',
        turnCount: info.turnCount,
        mcpName
      });

      const initialFp = Q && typeof Q.computeResponseFingerprint === 'function' ? Q.computeResponseFingerprint(turns) : '';
      this.handoffFlow = {
        phase: 'filling_summary',
        startedAt: now,
        phaseAt: now,
        lastActivityAt: now,
        lastObservedFp: initialFp,
        promptText,
        mcpName,
        sourceTurnCount: turns.length,
        sourceTurnFp: initialFp,
        summaryOnly: Boolean(o.summaryOnly),
        manual: o.manual !== false,
        summaryText: '',
        navigated: false,
        mentionApplied: false,
        mentionAttempts: 0,
        sendRetryCount: 0,
        bgFillRetried: false
      };
      this.handoffPromptActive = false;
      this.setStatus('hudStatusHandoffSummarizing');
      this.addLog(`📦 正在生成新对话交接总结${mcpName ? `（含 @${mcpName}）` : ''}...`);
      this.emitState();
      return this.stepHandoffFlow(now, turns, roots, queries);
    }

    navigateToFreshChatForHandoff(summaryText, mcpName, manualFlag) {
      const cleanSummary = extractHandoffSummaryBlock(summaryText) || String(summaryText || '').trim();
      const cleanMcp = sanitizeMcpMentionName(mcpName, '');
      const now = this.safeNow();
      const currentHref = (this.win && this.win.location && this.win.location.href) || this.lastUrl || '';
      const freshUrl = buildFreshChatUrl(currentHref, this.doc);
      const sourceConversationKey =
        this.conversationKey ||
        (D && typeof D.extractConversationKey === 'function' ? D.extractConversationKey(currentHref) : '') ||
        '';
      const nativeNewChatBtn = findNativeNewChatButton(this.doc, this.win);

      const sourceChatOverride =
        typeof this.getCurrentChatOverride === 'function' ? Object.assign({}, this.getCurrentChatOverride()) : {};
      delete sourceChatOverride.emergencyStopped;
      delete sourceChatOverride.updatedAt;
      const inheritedChatOverride =
        D && typeof D.sanitizeChatOverride === 'function'
          ? D.sanitizeChatOverride(sourceChatOverride)
          : sourceChatOverride;
      // Preserve effective per-chat model/thinking-level if they differ from global defaults
      if (
        this.settings &&
        this.settings.preferredModel &&
        !inheritedChatOverride.preferredModel &&
        (!this.globalSettings || this.settings.preferredModel !== this.globalSettings.preferredModel)
      ) {
        inheritedChatOverride.preferredModel = this.settings.preferredModel;
      }
      if (
        this.settings &&
        this.settings.preferredThinkingLevel &&
        !inheritedChatOverride.preferredThinkingLevel &&
        (!this.globalSettings || this.settings.preferredThinkingLevel !== this.globalSettings.preferredThinkingLevel)
      ) {
        inheritedChatOverride.preferredThinkingLevel = this.settings.preferredThinkingLevel;
      }

      const payload = {
        summaryText: cleanSummary,
        mcpName: cleanMcp,
        lang: this.settings ? this.settings.language : 'zh-CN',
        preferredModel: this.settings ? this.settings.preferredModel || '' : '',
        preferredThinkingLevel: this.settings ? this.settings.preferredThinkingLevel || '' : '',
        inheritedChatOverride:
          D && typeof D.hasChatOverrideChanges === 'function' && D.hasChatOverrideChanges(inheritedChatOverride)
            ? inheritedChatOverride
            : null,
        manual: Boolean(manualFlag || (this.handoffFlow && this.handoffFlow.manual)),
        sourceConversationKey: nativeNewChatBtn ? sourceConversationKey : '',
        fallbackFreshUrl: freshUrl,
        navigatedViaButton: Boolean(nativeNewChatBtn),
        createdAt: now,
        expiresAt: now + HANDOFF_PAYLOAD_TTL_MS
      };
      this.pendingNewChatHandoff = payload;

      try {
        if (this.win && this.win.sessionStorage && typeof this.win.sessionStorage.setItem === 'function') {
          this.win.sessionStorage.setItem(HANDOFF_SESSION_KEY, JSON.stringify(payload));
        }
      } catch (_) {}

      const formattedClip = formatHandoffContinuationMessage(cleanSummary, cleanMcp, payload.lang);
      copyTextBestEffort(formattedClip, this.doc, this.win);

      if (typeof chrome !== 'undefined' && chrome.storage) {
        if (chrome.storage.local && typeof chrome.storage.local.set === 'function') {
          try {
            chrome.storage.local.set({ [HANDOFF_SESSION_KEY]: payload }, () => {
              void (chrome.runtime && chrome.runtime.lastError);
            });
          } catch (_) {}
        }
        if (chrome.storage.session && typeof chrome.storage.session.set === 'function') {
          try {
            chrome.storage.session.set({ [HANDOFF_SESSION_KEY]: payload }, () => {
              void (chrome.runtime && chrome.runtime.lastError);
            });
          } catch (_) {}
        }
      }

      if (typeof this.onHandoffNavigate === 'function') {
        try {
          this.onHandoffNavigate(payload);
        } catch (_) {}
      }

      this.addLog(`🚀 已复制交接单并正在开启新对话${cleanMcp ? `（@${cleanMcp}）` : ''}...`);
      this.emitState();

      // Clear any stale data-gmah-sent-at stamp on a SPA-reused Send button before entering the new chat
      if (typeof this.clearReusedSendButtonGuard === 'function') {
        this.clearReusedSendButtonGuard();
      }
      // Prefer clicking Gemini's native in-page "New chat" button so Angular SPA stays 100%
      // inside the exact current Google account (never jumps to default/primary account!).
      if (nativeNewChatBtn) {
        try {
          this.clickFn(nativeNewChatBtn, this.win, 1, this.randomFn);
          if (C && typeof C.isBackgroundOrUnfocused === 'function' && C.isBackgroundOrUnfocused(this.doc, this.win)) {
            this.triggerMainWorldClick(nativeNewChatBtn, 1, 'new_chat', 'New chat', {
              handoff: true,
              manual: Boolean(payload.manual)
            });
          }
          return;
        } catch (_) {}
      }

      if (this.win && this.win.location) {
        try {
          if (typeof this.win.location.assign === 'function') {
            this.win.location.assign(freshUrl);
          } else {
            this.win.location.href = freshUrl;
          }
        } catch (_) {}
      }
    }

    applyHandoffInheritedOverride(payload) {
      if (!payload || payload.overrideApplied) return false;
      payload.overrideApplied = true;
      if (typeof this.updateChatOverride !== 'function') return false;

      const patch = {};
      if (payload.inheritedChatOverride && typeof payload.inheritedChatOverride === 'object') {
        const cleaned =
          D && typeof D.sanitizeChatOverride === 'function'
            ? D.sanitizeChatOverride(payload.inheritedChatOverride)
            : Object.assign({}, payload.inheritedChatOverride);
        delete cleaned.emergencyStopped;
        delete cleaned.updatedAt;
        Object.assign(patch, cleaned);
      }

      // Also honor explicit payload preferredModel / preferredThinkingLevel if they differ from current settings
      const curModel = this.settings && this.settings.preferredModel ? this.settings.preferredModel : '';
      const curLevel = this.settings && this.settings.preferredThinkingLevel ? this.settings.preferredThinkingLevel : '';
      if (
        !patch.preferredModel &&
        typeof payload.preferredModel === 'string' &&
        payload.preferredModel.trim() &&
        payload.preferredModel.trim() !== curModel
      ) {
        patch.preferredModel = payload.preferredModel.trim();
      }
      if (
        !Object.prototype.hasOwnProperty.call(patch, 'preferredThinkingLevel') &&
        typeof payload.preferredThinkingLevel === 'string' &&
        payload.preferredThinkingLevel.trim() &&
        payload.preferredThinkingLevel.trim() !== curLevel
      ) {
        patch.preferredThinkingLevel = payload.preferredThinkingLevel.trim();
      }

      // Respect global OFF switches: never resurrect a feature that the user turned OFF globally
      if (this.globalSettings) {
        const boolKeys = Array.isArray(D && D.CHAT_OVERRIDE_KEYS) ? D.CHAT_OVERRIDE_KEYS : [];
        for (const k of boolKeys) {
          if (patch[k] === true && this.globalSettings[k] === false) {
            delete patch[k];
          }
        }
        if (patch.handoffMode && patch.handoffMode !== 'off' && this.globalSettings.handoffMode === 'off') {
          delete patch.handoffMode;
        }
      }

      const hasChanges =
        D && typeof D.hasChatOverrideChanges === 'function'
          ? D.hasChatOverrideChanges(patch)
          : Object.keys(patch).length > 0;
      if (!hasChanges) return false;

      // Apply ONLY to this new conversation (tab-local `landing` on /app, which migrates cleanly
      // to `chat:<newId>` on first send) — NEVER mutates globalSettings!
      this.updateChatOverride(patch, true);
      if (patch.preferredModel) {
        this.addLog(
          `🎯 新对话已继承原对话设定（模型：${patch.preferredModel}${patch.preferredThinkingLevel ? ` · ${patch.preferredThinkingLevel}` : ''}，全局默认不受影响）`
        );
      } else {
        this.addLog('🎛️ 新对话已继承原对话独立设定（全局默认不受影响）');
      }
      return true;
    }

    consumePendingNewChatHandoff(now, turns, searchRoots, userQueries) {
      const payload = this.pendingNewChatHandoff;
      if (!payload) return null;
      if (
        !payload.manual &&
        (!this.settings || !this.settings.enabled || this.settings.handoffMode === 'off')
      ) {
        this.pendingNewChatHandoff = null;
        return null;
      }
      if (payload.expiresAt && now > payload.expiresAt) {
        this.pendingNewChatHandoff = null;
        return null;
      }

      // If we clicked the native in-page "New chat" button, wait until Angular SPA actually leaves
      // the source conversation (or falls back to URL navigation after 2.5s) before pasting!
      if (payload.sourceConversationKey) {
        const curHref = (this.win && this.win.location && this.win.location.href) || this.lastUrl || '';
        const curKey =
          this.conversationKey ||
          (D && typeof D.extractConversationKey === 'function' ? D.extractConversationKey(curHref) : '') ||
          '';
        const stillOnOldChat =
          Boolean(curKey && curKey === payload.sourceConversationKey) &&
          Array.isArray(turns) &&
          turns.length > 0;
        if (stillOnOldChat) {
          if (now - (payload.createdAt || now) < 2500) {
            return { action: 'wait', reason: 'handoff_awaiting_new_chat_nav', retryInMs: 400 };
          }
          // SPA button click did not leave old chat within 2.5s -> fall back to account-preserving URL navigation
          const fallbackUrl = payload.fallbackFreshUrl || buildFreshChatUrl(curHref, this.doc);
          payload.sourceConversationKey = '';
          if (this.win && this.win.location) {
            try {
              if (typeof this.win.location.assign === 'function') this.win.location.assign(fallbackUrl);
              else this.win.location.href = fallbackUrl;
            } catch (_) {}
          }
          return { action: 'wait', reason: 'handoff_fallback_nav', retryInMs: 600 };
        }
        payload.sourceConversationKey = '';
        if (typeof this.clearReusedSendButtonGuard === 'function') {
          this.clearReusedSendButtonGuard(searchRoots);
        }
      }

      // Apply source conversation's inherited per-chat settings to the fresh chat BEFORE aligning model & sending
      if (!payload.overrideApplied) {
        this.applyHandoffInheritedOverride(payload);
      }

      if (!payload.reusedSendCleared) {
        payload.reusedSendCleared = true;
        if (typeof this.clearReusedSendButtonGuard === 'function') {
          this.clearReusedSendButtonGuard(searchRoots);
        }
      }

      if (this.isGenerating || (Q && typeof Q.hasPendingUserQueryAfterLatestTurn === 'function' && Q.hasPendingUserQueryAfterLatestTurn(turns, userQueries))) {
        return { action: 'wait', reason: 'handoff_new_chat_busy', retryInMs: 600 };
      }

      // If a preferred model & thinking level are locked, let ModelGuard align first before sending handoff
      if (
        this.settings &&
        this.settings.modelLockEnabled &&
        this.settings.preferredModel &&
        typeof this.stepModelGuard === 'function'
      ) {
        if (!payload.modelAlignStartedAt) payload.modelAlignStartedAt = now;
        const alignElapsed = now - payload.modelAlignStartedAt;
        if (alignElapsed < 12000) {
          if (this.modelGuard) {
            const activeModelStep = this.stepModelGuard(now, turns, searchRoots, { bypassDefer: true });
            if (activeModelStep) return activeModelStep;
          }
          if (typeof this.detectCurrentModelInfo === 'function') {
            this.detectCurrentModelInfo(searchRoots);
          }
          const modelMatches = Boolean(
            this.detectedModel &&
              D &&
              typeof D.isModelNameMatch === 'function' &&
              D.isModelNameMatch(this.detectedModel, this.settings.preferredModel)
          );
          const rawLvl = (this.settings.preferredThinkingLevel || '').trim();
          const targetLvl =
            rawLvl && D && typeof D.normalizeThinkingLevelForModel === 'function'
              ? D.normalizeThinkingLevelForModel(this.settings.preferredModel, rawLvl)
              : rawLvl;
          const levelCoolingDown = Boolean(this.thinkingLevelCooldownUntil > 0 && now < this.thinkingLevelCooldownUntil);
          const thinkingMatches = Boolean(
            !targetLvl ||
              levelCoolingDown ||
              (this.detectedThinkingLevel && this.detectedThinkingLevel.toLowerCase() === targetLvl.toLowerCase()) ||
              (this.detectedModel && D && typeof D.isThinkingLevelMatch === 'function' && D.isThinkingLevelMatch(this.detectedModel, targetLvl))
          );
          if (!modelMatches || !thinkingMatches) {
            const modelStep = this.stepModelGuard(now, turns, searchRoots, { bypassDefer: true });
            if (modelStep) return modelStep;
          }
        }
      }

      const inputEl = Q && typeof Q.findPromptInput === 'function' ? Q.findPromptInput(this.doc, this.win, searchRoots) : null;
      if (!inputEl) {
        return { action: 'wait', reason: 'handoff_awaiting_input', retryInMs: 500 };
      }

      const mcpName = sanitizeMcpMentionName(payload.mcpName, '') || this.getEffectiveHandoffMcpName(turns, userQueries, searchRoots);
      const formattedMsg = formatHandoffContinuationMessage(payload.summaryText, mcpName, payload.lang || (this.settings && this.settings.language));
      const formattedBodyNoPrefix = formatHandoffContinuationMessage(payload.summaryText, '', payload.lang || (this.settings && this.settings.language));
      const isBg = Boolean(C && typeof C.isBackgroundOrUnfocused === 'function' && C.isBackgroundOrUnfocused(this.doc, this.win));

      if (mcpName && !payload.mentionHandled) {
        const mentionTag = formatMcpMentionTag(mcpName);
        const curInput = Q && typeof Q.readPromptInputText === 'function' ? Q.readPromptInputText(inputEl) : '';
        if (!payload.mentionTypedAt && !curInput.includes(mentionTag)) {
          this.fillInputFn(inputEl, mentionTag, this.doc, this.win);
          const afterMentionType = Q && typeof Q.readPromptInputText === 'function' ? Q.readPromptInputText(inputEl) : '';
          if (!afterMentionType) {
            this.triggerMainWorldFillPrompt(inputEl, mentionTag, false, { handoff: true, manual: Boolean(payload.manual) });
          }
          payload.mentionTypedAt = now;
          return { action: 'handoff_mention_type', mcpName, retryInMs: 450 };
        }
        const mentionOpt = findOpenMentionOption(this.doc, searchRoots, mcpName);
        if (mentionOpt) {
          this.clickFn(mentionOpt, this.win, 1, this.randomFn);
          payload.mentionHandled = true;
          payload.mentionBoundViaMenu = true;
          return { action: 'handoff_mention_pick', mcpName, retryInMs: 450 };
        }
        if (payload.mentionTypedAt && now - payload.mentionTypedAt < 900) {
          return { action: 'wait', reason: 'handoff_mention_menu_wait', retryInMs: 300 };
        }
        payload.mentionHandled = true;
        payload.mentionBoundViaMenu = Boolean(
          typeof inputEl.querySelector === 'function' &&
            inputEl.querySelector('.mention-chip, [data-mention], [contenteditable="false"]')
        );
      }

      const targetTextForVerify = payload.mentionBoundViaMenu && formattedBodyNoPrefix ? formattedBodyNoPrefix : formattedMsg;
      const curBeforeFill = Q && typeof Q.readPromptInputText === 'function' ? Q.readPromptInputText(inputEl) : '';
      const hasFullTextNow = hasCompleteHandoffText(curBeforeFill, targetTextForVerify);
      const alreadyFilledAndSettled = Boolean(payload.filledAt && hasFullTextNow);
      const needsAsyncSettle = Boolean(this.onMainWorldFillPrompt || this.cdpState === 'active' || isBg);

      if (!alreadyFilledAndSettled) {
        // If we already tried filling >= 2 times in mention-append mode and Quill dropped the appended body,
        // fall back to full composer replacement so the complete handoff summary is NEVER lost!
        if (payload.mentionBoundViaMenu && (payload.fillAttempts || 0) >= 2 && !hasFullTextNow) {
          payload.mentionBoundViaMenu = false;
        }
        const useAppendMode = Boolean(payload.mentionBoundViaMenu && formattedBodyNoPrefix);
        const textToInsert = useAppendMode ? formattedBodyNoPrefix : formattedMsg;
        const isRetryAfterRevert = Boolean(payload.filledAt && !hasFullTextNow);
        const sendBtnNow = Q && typeof Q.findSendButton === 'function' ? Q.findSendButton(this.doc, this.win, searchRoots) : null;

        if (useAppendMode) {
          appendTextAfterMention(inputEl, textToInsert, this.doc, this.win);
          const afterAppendText = Q && typeof Q.readPromptInputText === 'function' ? Q.readPromptInputText(inputEl) : '';
          if (isBg || isRetryAfterRevert || !sendBtnNow || !hasCompleteHandoffText(afterAppendText, textToInsert)) {
            this.triggerMainWorldFillPrompt(inputEl, textToInsert, false, {
              handoff: true,
              manual: Boolean(payload.manual),
              appendAfterMention: true
            });
          }
        } else {
          this.fillInputFn(inputEl, textToInsert, this.doc, this.win);
          const afterFillText = Q && typeof Q.readPromptInputText === 'function' ? Q.readPromptInputText(inputEl) : '';
          if (isBg || isRetryAfterRevert || !sendBtnNow || !hasCompleteHandoffText(afterFillText, textToInsert)) {
            this.triggerMainWorldFillPrompt(inputEl, textToInsert, false, {
              handoff: true,
              manual: Boolean(payload.manual)
            });
          }
        }

        const verifiedImmediately = hasCompleteHandoffText(
          Q && typeof Q.readPromptInputText === 'function' ? Q.readPromptInputText(inputEl) : '',
          textToInsert
        );
        payload.fillAttempts = (payload.fillAttempts || 0) + 1;

        // Hard safety gate: NEVER send if full handoff text isn't verified in the editor yet!
        // In real browser (onMainWorldFillPrompt / CDP / background), ALWAYS wait 1 settle tick (450ms)
        // after filling so Quill's MutationObserver commits the full multiline body before Send clicks!
        if (!verifiedImmediately || needsAsyncSettle) {
          if (!payload.filledAt) payload.filledAt = now;
          if (!verifiedImmediately && payload.fillAttempts >= 5) {
            this.pendingNewChatHandoff = null;
            this.addLog('⚠️ 未能将完整交接单写入新对话输入框（完整内容已复制到剪贴板，请直接 Ctrl+V 粘贴）');
            this.emitState();
            return { action: 'noop', reason: 'handoff_fill_failed' };
          }
          return {
            action: 'wait',
            reason: (!verifiedImmediately || isRetryAfterRevert)
              ? 'handoff_fill_retry'
              : (sendBtnNow ? 'handoff_fill_settle' : 'handoff_awaiting_send'),
            retryInMs: 450
          };
        }
      }

      // Final pre-send verification: confirm the composer STILL holds the complete handoff text (never bare @MCP!)
      const finalTargetText = payload.mentionBoundViaMenu && formattedBodyNoPrefix ? formattedBodyNoPrefix : formattedMsg;
      const finalComposerText = Q && typeof Q.readPromptInputText === 'function' ? Q.readPromptInputText(inputEl) : '';
      if (!hasCompleteHandoffText(finalComposerText, finalTargetText)) {
        if ((payload.fillAttempts || 0) < 5) {
          payload.fillAttempts = (payload.fillAttempts || 0) + 1;
          this.triggerMainWorldFillPrompt(inputEl, finalTargetText, false, {
            handoff: true,
            manual: Boolean(payload.manual),
            appendAfterMention: Boolean(payload.mentionBoundViaMenu)
          });
          return { action: 'wait', reason: 'handoff_fill_retry', retryInMs: 450 };
        }
        this.pendingNewChatHandoff = null;
        this.addLog('⚠️ 检测到输入框缺少完整交接正文，已阻止误发（完整内容已复制到剪贴板，请直接 Ctrl+V 粘贴）');
        this.emitState();
        return { action: 'noop', reason: 'handoff_fill_failed' };
      }

      const mustContainMarker = finalTargetText.includes(HANDOFF_START_MARKER) ? HANDOFF_START_MARKER : '';
      const sendBtn = Q && typeof Q.findSendButton === 'function' ? Q.findSendButton(this.doc, this.win, searchRoots) : null;
      const queriesNow = Array.isArray(userQueries) ? userQueries : [];
      if (!sendBtn) {
        if (!payload.filledAt) {
          payload.filledAt = now;
          this.triggerMainWorldFillPrompt(inputEl, finalTargetText, false, {
            handoff: true,
            manual: Boolean(payload.manual),
            appendAfterMention: Boolean(payload.mentionBoundViaMenu)
          });
          return { action: 'wait', reason: 'handoff_awaiting_send', retryInMs: 400 };
        }
        if (now - payload.filledAt < 1800) {
          // Re-nudge Quill/Angular once while waiting if Send button is still disabled
          if (!payload.sendWakeupSent) {
            payload.sendWakeupSent = true;
            if (this.onMainWorldFillPrompt) {
              this.triggerMainWorldFillPrompt(inputEl, finalTargetText, false, {
                handoff: true,
                manual: Boolean(payload.manual),
                appendAfterMention: Boolean(payload.mentionBoundViaMenu)
              });
            } else if (typeof inputEl.dispatchEvent === 'function' && this.win) {
              try {
                if (typeof this.win.InputEvent === 'function') {
                  inputEl.dispatchEvent(new this.win.InputEvent('input', { bubbles: true, cancelable: true, composed: true, inputType: 'insertText', data: ' ' }));
                } else if (typeof this.win.Event === 'function') {
                  inputEl.dispatchEvent(new this.win.Event('input', { bubbles: true, composed: true }));
                }
                if (typeof this.win.Event === 'function') {
                  inputEl.dispatchEvent(new this.win.Event('change', { bubbles: true, composed: true }));
                }
              } catch (_) {}
            }
          }
          return { action: 'wait', reason: 'handoff_awaiting_send', retryInMs: 350 };
        }
        if (this.onMainWorldFillPrompt) {
          this.triggerMainWorldFillPrompt(inputEl, finalTargetText, true, {
            onlyIfStillPresent: true,
            allowRetry: true,
            prevQueryCount: queriesNow.length,
            handoff: true,
            manual: Boolean(payload.manual),
            appendAfterMention: Boolean(payload.mentionBoundViaMenu)
          });
        } else if (Q && typeof Q.dispatchEnterKey === 'function') {
          Q.dispatchEnterKey(inputEl, this.win);
        }
      } else {
        this.dispatchSingleSendClick(sendBtn, inputEl, now, {
          preferMainWorld: Boolean(isBg && this.onMainWorldFillPrompt),
          prevQueryCount: queriesNow.length,
          handoff: true,
          manual: Boolean(payload.manual),
          mustContain: mustContainMarker
        });
      }
      if (typeof this.markPromptSentGuard === 'function') {
        this.markPromptSentGuard(now, 8000);
      }

      const remainingAfterSend = Q && typeof Q.readPromptInputText === 'function' ? Q.readPromptInputText(inputEl) : '';
      if (remainingAfterSend.length > 0) {
        this.pendingPromptSendVerify = {
          promptText: finalTargetText,
          inputEl,
          sentAt: now,
          attempts: 0,
          prevQueryCount: queriesNow.length,
          fp: Q && typeof Q.computeResponseFingerprint === 'function' ? Q.computeResponseFingerprint(turns) : '',
          source: 'handoff',
          handoff: true,
          manual: Boolean(payload.manual),
          appendAfterMention: Boolean(payload.mentionBoundViaMenu)
        };
      }

      this.pendingNewChatHandoff = null;
      this.handoffDeferredTurns = 0;
      this.handoffDismissedForTurnCount = 0;
      this.recordAutomatedAction(now);
      this.lastMutationAt = now;
      try {
        if (this.win && this.win.sessionStorage && typeof this.win.sessionStorage.removeItem === 'function') {
          this.win.sessionStorage.removeItem(HANDOFF_SESSION_KEY);
        }
      } catch (_) {}
      if (typeof chrome !== 'undefined' && chrome.storage) {
        if (chrome.storage.local && typeof chrome.storage.local.remove === 'function') {
          try {
            chrome.storage.local.remove([HANDOFF_SESSION_KEY], () => {
              void (chrome.runtime && chrome.runtime.lastError);
            });
          } catch (_) {}
        }
        if (chrome.storage.session && typeof chrome.storage.session.remove === 'function') {
          try {
            chrome.storage.session.remove([HANDOFF_SESSION_KEY], () => {
              void (chrome.runtime && chrome.runtime.lastError);
            });
          } catch (_) {}
        }
      }
      this.addLog(`🚀 已在新对话中注入并发送交接单${mcpName ? `（@${mcpName}）` : ''}`);
      this.emitState();
      return {
        action: 'handoff_new_chat_sent',
        mcpName,
        pendingRetryInMs: remainingAfterSend.length > 0 ? 1900 : 0
      };
    }

    stepHandoffFlow(now, turns, searchRoots, userQueries, flowOpts) {
      if (!this.doc) return null;
      const opts = flowOpts && typeof flowOpts === 'object' ? flowOpts : {};
      const queries = Array.isArray(userQueries) ? userQueries : (Q && typeof Q.getUserQueries === 'function' ? Q.getUserQueries(this.doc, searchRoots) : []);
      const turnList = Array.isArray(turns) ? turns : (Q && typeof Q.getAssistantTurns === 'function' ? Q.getAssistantTurns(this.doc, searchRoots) : []);
      const isBg = Boolean(C && typeof C.isBackgroundOrUnfocused === 'function' && C.isBackgroundOrUnfocused(this.doc, this.win));

      // 1. If we just landed on a fresh chat with a pending handoff payload, deliver it first
      if (this.pendingNewChatHandoff && !this.handoffFlow) {
        return this.consumePendingNewChatHandoff(now, turnList, searchRoots, queries);
      }

      // 2. Advance active handoff summary generation flow
      if (this.handoffFlow) {
        const hf = this.handoffFlow;
        if (
          !hf.manual &&
          (!this.settings || !this.settings.enabled || this.settings.handoffMode === 'off')
        ) {
          this.handoffFlow = null;
          return null;
        }
        if (hf.phase === 'filling_summary') {
          const inputEl = Q && typeof Q.findPromptInput === 'function' ? Q.findPromptInput(this.doc, this.win, searchRoots) : null;
          if (!inputEl) {
            if (now - hf.phaseAt < 4000) {
              return { action: 'wait', reason: 'handoff_awaiting_input', retryInMs: 500 };
            }
            this.handoffFlow = null;
            return null;
          }
          const existing = Q && typeof Q.readPromptInputText === 'function' ? Q.readPromptInputText(inputEl) : '';
          if (existing && D && typeof D.normalizeText === 'function' && D.normalizeText(existing) !== D.normalizeText(hf.promptText)) {
            this.handoffFlow = null;
            this.addLog('⚠️ 输入框已有未发送草稿，已取消自动交接总结');
            this.emitState();
            return null;
          }
          this.fillInputFn(inputEl, hf.promptText, this.doc, this.win);
          const afterFill = Q && typeof Q.readPromptInputText === 'function' ? Q.readPromptInputText(inputEl) : '';
          if (isBg || !afterFill) {
            this.triggerMainWorldFillPrompt(inputEl, hf.promptText, false, { handoff: true, manual: Boolean(hf.manual) });
          }
          hf.phase = 'sending_summary';
          hf.phaseAt = now;
          hf.lastActivityAt = now;
          return { action: 'handoff_summary_fill', retryInMs: 400 };
        }

        if (hf.phase === 'sending_summary') {
          if (now - hf.phaseAt < 350) {
            return { action: 'wait', reason: 'handoff_send_settle', retryInMs: 250 };
          }
          const inputEl = Q && typeof Q.findPromptInput === 'function' ? Q.findPromptInput(this.doc, this.win, searchRoots) : null;
          // Pre-send draft guard: if user edited the composer during settle wait, abort instead of sending user's draft!
          if (inputEl && Q && typeof Q.readPromptInputText === 'function') {
            const curBeforeSend = Q.readPromptInputText(inputEl);
            if (curBeforeSend && !hasCompleteHandoffText(curBeforeSend, hf.promptText)) {
              this.handoffFlow = null;
              this.addLog('⚠️ 检测到输入框内容已变化（可能正在输入），已取消自动发送交接指令');
              this.emitState();
              return null;
            }
          }
          const sendBtn = Q && typeof Q.findSendButton === 'function' ? Q.findSendButton(this.doc, this.win, searchRoots) : null;
          if (sendBtn) {
            this.dispatchSingleSendClick(sendBtn, inputEl, now, {
              preferMainWorld: Boolean(isBg && this.onMainWorldFillPrompt),
              prevQueryCount: queries.length,
              handoff: true,
              manual: Boolean(hf.manual)
            });
          } else if (now - hf.phaseAt < 2500) {
            if (inputEl && !hf.bgFillRetried) {
              hf.bgFillRetried = true;
              this.triggerMainWorldFillPrompt(inputEl, hf.promptText, false, { handoff: true, manual: Boolean(hf.manual) });
            }
            return { action: 'wait', reason: 'handoff_awaiting_send', retryInMs: 350 };
          } else if (inputEl) {
            if (isBg && this.onMainWorldFillPrompt) {
              this.triggerMainWorldFillPrompt(inputEl, hf.promptText, true, {
                onlyIfStillPresent: true,
                prevQueryCount: queries.length,
                handoff: true,
                manual: Boolean(hf.manual)
              });
            } else if (Q && typeof Q.dispatchEnterKey === 'function') {
              Q.dispatchEnterKey(inputEl, this.win);
            }
          }
          if (typeof this.markPromptSentGuard === 'function') {
            this.markPromptSentGuard(now, 8000);
          }
          hf.phase = 'awaiting_summary';
          hf.phaseAt = now;
          hf.lastActivityAt = now;
          hf.sentQueryCount = queries.length;
          this.recordAutomatedAction(now);
          this.lastMutationAt = now;
          const remSummaryText = inputEl && Q && typeof Q.readPromptInputText === 'function' ? Q.readPromptInputText(inputEl) : '';
          this.addLog('📤 已发送结构化交接总结指令，等待 Gemini 输出交接单...');
          this.emitState();
          return {
            action: 'handoff_summary_sent',
            retryInMs: 1200,
            pendingRetryInMs: remSummaryText.length > 0 ? 2300 : 0
          };
        }

        if (hf.phase === 'awaiting_summary') {
          // Immediately release handoff lock if response was stopped ("You stopped this response") so the engine never stalls for 3-10 min!
          if (opts.userStoppedNotice || this.manualStopBlocked) {
            this.handoffFlow = null;
            this.addLog('⏹️ 交接总结已中止，已退出交接等待并恢复正常监控');
            this.emitState();
            return null;
          }
          const hasNewTurn = turnList.length > (hf.sourceTurnCount || 0);
          const curFp = Q && typeof Q.computeResponseFingerprint === 'function' ? Q.computeResponseFingerprint(turnList) : '';
          const fpChanged = Boolean(hf.sourceTurnFp && curFp && curFp !== hf.sourceTurnFp);
          const pendingQuery = Boolean(
            Q && typeof Q.hasPendingUserQueryAfterLatestTurn === 'function' && Q.hasPendingUserQueryAfterLatestTurn(turnList, queries)
          );
          const latestEmpty = Boolean(Q && typeof Q.isLatestTurnEmpty === 'function' && Q.isLatestTurnEmpty(turnList));
          const latestReply = Q && typeof Q.getLatestResponseText === 'function' ? Q.getLatestResponseText(turnList) : '';

          // If a transient error ("An error occurred" / "Try again") appeared while idle, yield immediately so stepErrorRecovery can click Try again!
          if (
            !this.isGenerating &&
            !opts.isWaiting &&
            !pendingQuery &&
            now - hf.phaseAt >= 1500 &&
            typeof this.detectTransientError === 'function' &&
            this.detectTransientError(turnList, searchRoots, queries)
          ) {
            return null;
          }

          // Track active generation / streaming progress so long Gemini Thinking summaries never falsely time out at 2 minutes
          if (this.isGenerating || opts.isWaiting || pendingQuery || (curFp && curFp !== hf.lastObservedFp)) {
            hf.lastActivityAt = now;
            if (curFp) hf.lastObservedFp = curFp;
          }
          if (this.lastMutationAt > (hf.lastActivityAt || 0)) {
            hf.lastActivityAt = this.lastMutationAt;
          }

          // If the handoff summary prompt is still sitting unsent in the composer after 2.2s, retry sending cleanly (single channel!)
          if (
            !this.isGenerating &&
            !pendingQuery &&
            !hasNewTurn &&
            !(Q && typeof Q.findStopButton === 'function' && Q.findStopButton(this.doc, this.win, searchRoots, false)) &&
            queries.length <= (hf.sentQueryCount || 0) &&
            now - hf.phaseAt >= 2200 &&
            (hf.sendRetryCount || 0) < 2
          ) {
            const inputEl = Q && typeof Q.findPromptInput === 'function' ? Q.findPromptInput(this.doc, this.win, searchRoots) : null;
            const curInput = inputEl && Q && typeof Q.readPromptInputText === 'function' ? Q.readPromptInputText(inputEl) : '';
            if (curInput && curInput.includes(HANDOFF_START_MARKER)) {
              hf.sendRetryCount = (hf.sendRetryCount || 0) + 1;
              hf.phaseAt = now;
              hf.lastActivityAt = now;
              const retrySendBtn = Q && typeof Q.findSendButton === 'function' ? Q.findSendButton(this.doc, this.win, searchRoots) : null;
              if (retrySendBtn) {
                this.dispatchSingleSendClick(retrySendBtn, inputEl, now, {
                  attempt: 1,
                  allowRetry: true,
                  preferMainWorld: true,
                  prevQueryCount: queries.length,
                  handoff: true,
                  manual: Boolean(hf.manual)
                });
              } else if (this.onMainWorldFillPrompt) {
                this.triggerMainWorldFillPrompt(inputEl, hf.promptText, true, {
                  onlyIfStillPresent: true,
                  allowRetry: true,
                  prevQueryCount: queries.length,
                  handoff: true,
                  manual: Boolean(hf.manual)
                });
              } else if (Q && typeof Q.dispatchEnterKey === 'function') {
                Q.dispatchEnterKey(inputEl, this.win);
              }
              if (typeof this.markPromptSentGuard === 'function') {
                this.markPromptSentGuard(now, 8000);
              }
              this.addLog(`🔁 交接总结指令滞留输入框，自动补发 (${hf.sendRetryCount}/2)`);
              this.emitState();
              return { action: 'handoff_summary_send_retry', retryInMs: 1200 };
            }
          }

          const hardTimedOut = now - hf.startedAt > HANDOFF_HARD_TIMEOUT_MS;
          const idleTimedOut =
            !this.isGenerating &&
            !opts.isWaiting &&
            now - (hf.lastActivityAt || hf.phaseAt) > HANDOFF_IDLE_TIMEOUT_MS &&
            now - hf.phaseAt > 120000;
          if (hardTimedOut || idleTimedOut) {
            this.handoffFlow = null;
            this.addLog('⚠️ 等待交接总结超时，已退出交接流程');
            this.emitState();
            return null;
          }

          if (this.isGenerating || opts.isWaiting || pendingQuery || (!hasNewTurn && !fpChanged) || latestEmpty) {
            return { action: 'wait', reason: 'handoff_awaiting_reply', retryInMs: 800 };
          }
          // Strictly wait for BOTH === HANDOFF START === and === HANDOFF END === markers before copying/navigating,
          // so a brief streaming pause after an intro line or unclosed START marker never truncates the summary!
          const latestReplyUpper = String(latestReply || '').toUpperCase();
          const hasStartMarker = latestReplyUpper.includes(HANDOFF_START_MARKER);
          const hasEndMarker = latestReplyUpper.includes(HANDOFF_END_MARKER);
          const sinceLastActivity = now - (hf.lastActivityAt || hf.phaseAt);
          if (!(hasStartMarker && hasEndMarker)) {
            if (sinceLastActivity < HANDOFF_INCOMPLETE_WAIT_MS) {
              return { action: 'wait', reason: 'handoff_reply_incomplete', retryInMs: 800 };
            }
            if (String(latestReply || '').trim().length < 60) {
              return { action: 'wait', reason: 'handoff_reply_incomplete', retryInMs: 1000 };
            }
          }
          if (this.lastMutationAt > 0 && now - this.lastMutationAt < Math.max(1500, (this.settings && this.settings.idleSettleMs) || 1800)) {
            return { action: 'wait', reason: 'handoff_reply_settling', retryInMs: 600 };
          }
          const extracted = extractHandoffSummaryBlock(latestReply);
          if (!extracted) {
            return { action: 'wait', reason: 'handoff_awaiting_reply', retryInMs: 800 };
          }
          const wasManualFlow = Boolean(hf.manual);
          hf.summaryText = extracted;
          this.lastHandoffSummaryText = extracted;
          this.handoffNavigatedFp = curFp || '__navigated__';
          this.handoffFlow = null;

          if (hf.summaryOnly) {
            copyTextBestEffort(
              formatHandoffContinuationMessage(extracted, hf.mcpName, this.settings && this.settings.language),
              this.doc,
              this.win
            );
            this.addLog('✅ 交接总结已生成并尝试复制到剪贴板');
            this.emitState();
            return { action: 'handoff_summary_ready', summaryText: extracted };
          }

          this.navigateToFreshChatForHandoff(extracted, hf.mcpName, wasManualFlow);
          return { action: 'handoff_navigating', summaryText: extracted, mcpName: hf.mcpName };
        }
      }

      // 3. Check self-healing completed handoff turn & automatic trigger when mode === 'auto'
      const metrics = this.refreshHandoffMetrics(turnList, queries, searchRoots);
      const curFp = Q && typeof Q.computeResponseFingerprint === 'function' ? Q.computeResponseFingerprint(turnList) : '';
      const isInitialStaleChat = Boolean(
        (this.suppressInitialContinueUntil > 0 && now < this.suppressInitialContinueUntil) ||
          (this.initialStaleTurnFp && curFp && curFp === this.initialStaleTurnFp)
      );
      const pendingQueryNow = Boolean(
        Q && typeof Q.hasPendingUserQueryAfterLatestTurn === 'function' && Q.hasPendingUserQueryAfterLatestTurn(turnList, queries)
      );
      if (
        metrics.mode === 'auto' &&
        turnList.length > 0 &&
        this.settings &&
        this.settings.enabled &&
        !this.isGenerating &&
        !opts.isWaiting &&
        !opts.mcpApprovalPending &&
        !opts.userStoppedNotice &&
        !this.modelGuard &&
        !this.manualStopBlocked &&
        !isInitialStaleChat &&
        !pendingQueryNow &&
        !(this.circuitBreaker && this.circuitBreaker.tripped)
      ) {
        // Self-healing: if a summary prompt was already sent and Gemini already finished outputting
        // === HANDOFF START === ... === HANDOFF END === (even if in-memory handoffFlow was lost),
        // immediately copy and navigate to a fresh chat instead of stalling or re-sending!
        const completedHandoff = detectCompletedHandoffTurn(turnList, queries);
        if (completedHandoff && this.handoffNavigatedFp !== curFp) {
          if (this.lastMutationAt > 0 && now - this.lastMutationAt < Math.max(1500, (this.settings.idleSettleMs) || 1800)) {
            return { action: 'wait', reason: 'handoff_reply_settling', retryInMs: 600 };
          }
          this.lastHandoffSummaryText = completedHandoff.summaryText;
          this.handoffNavigatedFp = curFp || '__navigated__';
          this.navigateToFreshChatForHandoff(completedHandoff.summaryText, metrics.mcpName, false);
          return { action: 'handoff_navigating', summaryText: completedHandoff.summaryText, mcpName: metrics.mcpName, recovered: true };
        }

        const alreadyAutoTriedOnTurn = Boolean(this.handoffAutoTriggeredFp && curFp && curFp === this.handoffAutoTriggeredFp);
        if (metrics.reached && !alreadyAutoTriedOnTurn) {
          if (this.lastMutationAt > 0 && now - this.lastMutationAt < Math.max(1800, (this.settings.idleSettleMs) || 1800)) {
            return { action: 'wait', reason: 'handoff_auto_settling', retryInMs: 600 };
          }
          this.handoffAutoTriggeredFp = curFp || '__triggered__';
          return this.triggerManualHandoff({ summaryOnly: false, manual: false });
        }
      }

      return null;
    }
  }

  function installHandoffMethods(proto) {
    for (const name of Object.getOwnPropertyNames(HandoffFlowsMixin.prototype)) {
      if (name !== 'constructor') {
        proto[name] = HandoffFlowsMixin.prototype[name];
      }
    }
  }

  const exportsObj = {
    VALID_HANDOFF_MODES,
    HANDOFF_TURN_PRESETS,
    HANDOFF_START_MARKER,
    HANDOFF_END_MARKER,
    HANDOFF_SESSION_KEY,
    HANDOFF_PAYLOAD_TTL_MS,
    HANDOFF_HARD_TIMEOUT_MS,
    HANDOFF_IDLE_TIMEOUT_MS,
    HANDOFF_INCOMPLETE_WAIT_MS,
    buildFreshChatUrl,
    findNativeNewChatButton,
    hasCompleteHandoffText,
    copyTextBestEffort,
    detectCompletedHandoffTurn,
    sanitizeHandoffMode,
    sanitizeHandoffTurnThreshold,
    sanitizeHandoffPressureThreshold,
    sanitizeMcpMentionName,
    formatMcpMentionTag,
    extractMcpMentionsFromText,
    detectConversationMcpName,
    estimateContextPressure,
    buildHandoffSummaryPrompt,
    extractHandoffSummaryBlock,
    formatHandoffContinuationMessage,
    appendTextAfterMention,
    findOpenMentionOption,
    HandoffFlowsMixin,
    installHandoffMethods
  };

  root.GMAH_HANDOFF_FLOWS = exportsObj;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exportsObj;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);