(function (root) {
  'use strict';

  const D =
    root.GMAH_DEFAULTS ||
    (typeof require === 'function' ? require('./defaults.js') : null);
  const C =
    root.GMAH_DOM_CACHE ||
    (typeof require === 'function' ? require('./src/dom-cache.js') : null);
  const Q =
    root.GMAH_DOM_QUERIES ||
    (typeof require === 'function' ? require('./src/dom-queries.js') : null);
  const K =
    root.GMAH_KEEPALIVE ||
    (typeof require === 'function' ? require('./src/keepalive.js') : null);
  const M =
    root.GMAH_MODEL_GUARD ||
    (typeof require === 'function' ? require('./src/model-guard.js') : null);
  const R =
    root.GMAH_RECOVERY_FLOWS ||
    (typeof require === 'function' ? require('./src/recovery-flows.js') : null);
  const H =
    root.GMAH_HANDOFF_FLOWS ||
    (typeof require === 'function' ? require('./src/handoff-flow.js') : null);

  if (!D || !C || !Q || !K || !M || !R) {
    throw new Error('GMAH dependencies must be loaded before content.js');
  }

  const {
    ShadowRootRegistry,
    registerShadowRegistry,
    unregisterShadowRegistry,
    withScanContext,
    invalidateScanContext,
    isIgnoredAncestor,
    isIgnoredForModelSwitcher,
    isInsideMenu,
    isInsideModalDialog,
    isBackgroundOrUnfocused,
    isNodeDisabled,
    isElementVisible,
    isNodeDisplayed,
    getElementLabel,
    collectSearchRoots,
    queryAllFromRoots,
    containsDeep,
    isNoisyMutationTarget
  } = C;

  const {
    GENERIC_AFFIRMATIVE_CONTINUE_SET,
    GENERIC_SINGLE_ALLOW_SET,
    EXPLICIT_TRUNCATION_CONTINUE_SET,
    STRONG_FOLLOWUP_PROMPT_CUES,
    FOLLOWUP_PROMPT_OVERRIDE_CUES,
    MCP_APPROVAL_SETTLE_MS,
    BG_ALLOW_RETRY_DELAY_MS,
    BG_CONTINUE_RETRY_DELAY_MS,
    BG_LATE_RETRY_DELAY_MS,
    MAX_BG_CLICK_ATTEMPTS,
    MAX_BG_HIDDEN_ATTEMPTS,
    STALL_STOP_SETTLE_MS,
    STALL_SEND_SETTLE_MS,
    STOP_ICON_SELECTOR,
    SEND_ICON_SELECTOR,
    SEND_ICON_TEXT_SET,
    isNonChatGeminiUrl,
    isFreshChatLandingUrl,
    hasActiveToolOrThinking,
    formatTime,
    collectClickableElements,
    hasClickedSiblingButton,
    hasSiblingApprovalContext,
    isFollowUpChipElement,
    hasNegativeSiblingInGroup,
    getAssistantTurns,
    isInsideOlderTurn,
    getUserQueries,
    hasPendingUserQueryAfterLatestTurn,
    isBeforeLatestUserQuery,
    hasUserStoppedResponseNotice,
    computeResponseFingerprint,
    computeContentFingerprint,
    getLatestResponseText,
    isLatestTurnEmpty,
    countUnproductiveTrailingContinues,
    getLatestUserQueryText,
    hasConsecutiveDuplicateUserQuery,
    isSingleOptionContinuationBar,
    isResponseFeedbackToolbarButton,
    isInsideResponseFeedbackToolbar,
    MODIFY_OR_UNDO_BUTTON_RE,
    isFollowUpRecommendationCard,
    extractActionRiskContext,
    detectHighRiskAction,
    resolveClickTarget,
    dispatchHumanHover,
    defaultClickElement,
    findCancelGenerationDialog,
    isStopButtonElement,
    findStopButton,
    isInsideRichTextareaOrInputArea,
    findPromptInput,
    findSendButton,
    readPromptInputText,
    defaultFillPromptInput,
    stripIconGlyphsAndLigatures,
    findStandaloneErrorWithReload,
    findLatestUserQueryEditButton,
    findNativeBranchButton
  } = Q;

  const { SilentAudioKeepalive, WebRtcLoopbackKeepalive, WorkerHeartbeatKeepalive } = K;

  const {
    MODEL_REVERT_WINDOW_MS,
    isUserComposerFocused,
    isGarbledModelText,
    cleanModelTriggerText,
    extractModelLabelFromTrigger,
    hasDropdownArrowIcon,
    isDisallowedModelTrigger,
    hasHiddenModelSwitcherInDom,
    isViewportNarrow,
    findModelSwitcherButton,
    findOpenModelMenu,
    findThinkingLevelSubmenuTrigger,
    findOpenThinkingLevelMenu,
    extractThinkingLevelFromLabel,
    extractUserSelectedModelFromEvent,
    extractVerifiedModelMenuOptionsFromEvent,
    extractUserSelectedThinkingLevelFromEvent,
    dismissModelMenu
  } = M;

  class GmahEngine {
    constructor(options) {
      const opts = options || {};
      this.doc = opts.doc || (typeof document !== 'undefined' ? document : null);
      this.win = opts.win || (typeof window !== 'undefined' ? window : null);
      this.now = typeof opts.now === 'function' ? opts.now : () => Date.now();
      this.randomFn = typeof opts.randomFn === 'function' ? opts.randomFn : Math.random;
      this.clickFn = typeof opts.clickFn === 'function' ? opts.clickFn : defaultClickElement;
      this.fillInputFn = typeof opts.fillInputFn === 'function' ? opts.fillInputFn : defaultFillPromptInput;
      this.onStateChange = typeof opts.onStateChange === 'function' ? opts.onStateChange : null;
      this.onStatsSave = typeof opts.onStatsSave === 'function' ? opts.onStatsSave : null;
      this.onSettingsSave = typeof opts.onSettingsSave === 'function' ? opts.onSettingsSave : null;
      this.onChatOverridesSave = typeof opts.onChatOverridesSave === 'function' ? opts.onChatOverridesSave : null;
      this.onDiscoveredModelsSave = typeof opts.onDiscoveredModelsSave === 'function' ? opts.onDiscoveredModelsSave : null;
      this.onMainWorldClick = typeof opts.onMainWorldClick === 'function' ? opts.onMainWorldClick : null;
      this.onMainWorldFillPrompt = typeof opts.onMainWorldFillPrompt === 'function' ? opts.onMainWorldFillPrompt : null;
      this.onStallAlert = typeof opts.onStallAlert === 'function' ? opts.onStallAlert : null;
      this.onStallResolved = typeof opts.onStallResolved === 'function' ? opts.onStallResolved : null;
      this.onBreakerTrip = typeof opts.onBreakerTrip === 'function' ? opts.onBreakerTrip : null;
      this.onBreakerClear = typeof opts.onBreakerClear === 'function' ? opts.onBreakerClear : null;
      this.onActionToast = typeof opts.onActionToast === 'function' ? opts.onActionToast : null;

      this.lastUrl = this.win && this.win.location ? this.win.location.href : '';
      this.conversationKey =
        typeof D.extractConversationKey === 'function' ? D.extractConversationKey(this.lastUrl) : null;
      this.globalSettings = D.mergeSettings(opts.settings);
      this.chatOverrides =
        typeof D.sanitizeChatOverridesMap === 'function'
          ? D.sanitizeChatOverridesMap(opts.chatOverrides)
          : {};
      this.pendingChatOverrideWrites = new Map();
      this.settings =
        typeof D.resolveEffectiveSettings === 'function'
          ? D.resolveEffectiveSettings(this.globalSettings, this.getCurrentChatOverride())
          : D.mergeSettings(opts.settings);
      this.stats = D.normalizeStats(opts.stats, D.getTodayKey(new Date(this.safeNow())));
      this.mainWorldClickSeq = 0;
      this.mainWorldFillSeq = 0;

      this.clickedElements = new Set();
      this.clickAttempts = new Map(); // el -> { kind, count, lastAttemptAt, label, tier }
      this.initialStaleTurnFp = null;
      this.handledFallbackTurnFps = new Set();
      this.handledContinueTurns = typeof WeakSet === 'function' ? new WeakSet() : null;
      this.handledErrorContainers = typeof WeakSet === 'function' ? new WeakSet() : null;
      this.missingChipContinue = null;
      this.pendingPromptSendVerify = null;

      // Per-page / per-conversation isolated counters (never polluted by other Gemini tabs)
      this.pageAllowCount = 0;
      this.pageContinueCount = 0;

      // Transient UI / server / MCP error auto-recovery & optional >10 auto-branch state
      this.consecutiveErrorCount = 0;
      this.errorContinueSendCount = 0;
      this.errorBranchCount = 0;
      this.lastErrorRecoverAt = 0;
      this.lastErrorTurnFp = null;
      this.lastEmptyTurnRecoverQuery = null;
      this.errorContinueFlow = null;
      this.errorBranchFlow = null;
      this.taskContinueCount = 0;
      this.stagnantCount = 0;
      this.bgNoStopSinceAt = 0;
      this.bgNoStopTurnFp = null;
      this.lastContinueFingerprint = null;
      this.lastContinueContentFingerprint = null;
      this.lastAllowClickAt = 0;
      this.lastAllowClickTurnFp = null;
      this.lastContinueClickAt = 0;
      this.nextAllowCooldownMs = 0;
      this.nextContinueCooldownMs = 0;
      this.nextErrorRecoverCooldownMs = 0;
      this.recentActionTimestamps = [];
      this.humanPreClickDelay = Boolean(opts.humanPreClickDelay);
      this.pendingHumanAction = null; // { kind, el, readyAt, hoverAt, hovered, createdAt }
      this.lastMutationAt = 0;
      this.statusKey = 'hudStatusMonitoring';
      this.statusVars = null;
      this.lastStatusText = this.tr('hudStatusMonitoring');
      this.isGenerating = false;
      this.isNonChatPage = isNonChatGeminiUrl(this.lastUrl);
      this.ignoreStaleInitialContinue = Boolean(opts.ignoreStaleInitialContinue);
      this.suppressInitialContinueUntil = this.ignoreStaleInitialContinue ? this.safeNow() + 2000 : 0;

      // Connection / waiting stall timer & auto-recovery state
      this.stallStartAt = 0;
      this.stallElapsedMs = 0;
      this.stallConnectingLabel = '';
      this.stallFingerprint = null;
      this.stallAlertActive = false;
      this.stallRecovery = null;
      this.stallRecoveryCount = 0;
      this.stallRecoveryBlockedFp = null;
      this.stallRecoveryBaselineFp = null;

      // Default model lock & auto-switch guard state
      this.detectedModel = '';
      this.availableModels =
        typeof D.sanitizeDiscoveredModels === 'function' && Array.isArray(opts.discoveredModels)
          ? D.sanitizeDiscoveredModels(opts.discoveredModels)
          : [];
      this.modelGuard = null;
      this.modelSwitchFailures = 0;
      this.consecutiveModelReverts = 0;
      this.recentModelSwitchTimestamps = [];
      this.lastModelSwitchAt = 0;
      this.lastModelVerifiedAt = 0;
      this.detectedThinkingLevel = '';
      this.lastThinkingLevelVerifiedAt = 0;
      this.thinkingLevelCooldownUntil = 0;
      this.modelUnavailableCooldownUntil = 0;
      this.modelMismatchActive = false;
      this.modelDeferredNarrow = false;
      this.lastViewportResizeAt = 0;
      this.lastNarrowDeferLogAt = 0;
      this.lastModelSuccessTurnFp = null;
      this.lastUserInteractionAt = 0;
      this.composerEmptyFocusSinceAt = 0;
      this.lastHandledHighDemandFp = null;
      this.cdpState = 'off'; // 'off' | 'active' | 'permission_needed'
      this.manualStopBlocked = false;
      this.manualStopAt = 0;
      this.manualStopTurnFp = null;
      this.manualStopUserQueryCount = 0;
      this.recentPromptSendGuardUntil = 0;
      this.lastSendClickAt = 0;
      this.lastSendBtn = null;

      // Auto-summarize & handoff to fresh chat state
      this.handoffFlow = null;
      this.pendingNewChatHandoff = null;
      this.handoffPromptActive = false;
      this.handoffDeferredTurns = 0;
      this.handoffDismissedForTurnCount = 0;
      this.handoffTurnCount = 0;
      this.handoffEstimatedTokens = 0;
      this.handoffPressurePct = 0;
      this.detectedHandoffMcpName = '';
      this.lastHandoffSummaryText = '';
      this.handoffAutoTriggeredFp = null;
      this.handoffNavigatedFp = null;
      this.onHandoffNavigate = typeof opts.onHandoffNavigate === 'function' ? opts.onHandoffNavigate : null;
      this.silentAudioState = 'off';
      this.silentAudio = new SilentAudioKeepalive(this.win, (nextState) => {
        const prevState = this.silentAudioState;
        this.silentAudioState = nextState;
        if (nextState === 'active' && prevState === 'waiting_gesture') {
          this.addLog(this.tr('logSilentAudioOn'));
        }
        this.emitState();
      });

      this.circuitBreaker = {
        tripped: false,
        reasonCode: null,
        reasonKey: null,
        reasonVars: null,
        reason: ''
      };

      this.logs = [];
      this.maxLogs = 40;

      const initOverride = this.getCurrentChatOverride();
      if (initOverride && initOverride.emergencyStopped === true) {
        const reason = this.tr('breakerReasonEmergency');
        this.circuitBreaker = {
          tripped: true,
          reasonCode: 'emergency_stop',
          reasonKey: 'breakerReasonEmergency',
          reasonVars: null,
          reason
        };
        this.statusKey = null;
        this.statusVars = null;
        this.lastStatusText = this.tr('hudStatusBreaker', { reason });
      }
      this.syncDisabledDomFlag();
    }

    safeNow() {
      try {
        const val = typeof this.now === 'function' ? Number(this.now()) : Date.now();
        if (Number.isFinite(val)) return val;
      } catch (_) {}
      return Date.now();
    }

    sanitizeTimestamps(now) {
      if (!Number.isFinite(now)) return;
      if (!Number.isFinite(this.lastMutationAt) || this.lastMutationAt > now) {
        this.lastMutationAt = now;
      }
      if (!Number.isFinite(this.lastAllowClickAt) || this.lastAllowClickAt > now) {
        this.lastAllowClickAt = 0;
      }
      if (!Number.isFinite(this.lastContinueClickAt) || this.lastContinueClickAt > now) {
        this.lastContinueClickAt = 0;
      }
      if (!Number.isFinite(this.bgNoStopSinceAt) || this.bgNoStopSinceAt > now) {
        this.bgNoStopSinceAt = now;
      }
      if (!Number.isFinite(this.stallStartAt) || this.stallStartAt > now) {
        this.stallStartAt = now;
      }
      if (!Number.isFinite(this.suppressInitialContinueUntil) || this.suppressInitialContinueUntil > now + 30000) {
        this.suppressInitialContinueUntil = 0;
      }
      if (Array.isArray(this.recentActionTimestamps)) {
        this.recentActionTimestamps = this.recentActionTimestamps.filter(
          (ts) => Number.isFinite(ts) && ts <= now && ts >= now - 60000
        );
      } else {
        this.recentActionTimestamps = [];
      }
      if (this.stallRecovery) {
        if (!Number.isFinite(this.stallRecovery.startedAt) || this.stallRecovery.startedAt > now) {
          this.stallRecovery.startedAt = now;
        }
        if (!Number.isFinite(this.stallRecovery.phaseAt) || this.stallRecovery.phaseAt > now) {
          this.stallRecovery.phaseAt = now;
        }
        if (
          typeof this.stallRecovery.lastConfirmAt === 'number' &&
          (!Number.isFinite(this.stallRecovery.lastConfirmAt) || this.stallRecovery.lastConfirmAt > now)
        ) {
          this.stallRecovery.lastConfirmAt = now;
        }
      }
      if (!Number.isFinite(this.lastModelSwitchAt) || this.lastModelSwitchAt > now) {
        this.lastModelSwitchAt = 0;
      }
      if (!Number.isFinite(this.lastModelVerifiedAt) || this.lastModelVerifiedAt > now) {
        this.lastModelVerifiedAt = 0;
      }
      if (!Number.isFinite(this.lastUserInteractionAt) || this.lastUserInteractionAt > now) {
        this.lastUserInteractionAt = 0;
      }
      if (!Number.isFinite(this.lastViewportResizeAt) || this.lastViewportResizeAt > now) {
        this.lastViewportResizeAt = 0;
      }
      if (!Number.isFinite(this.lastNarrowDeferLogAt) || this.lastNarrowDeferLogAt > now) {
        this.lastNarrowDeferLogAt = 0;
      }
      if (!Number.isFinite(this.manualStopAt) || this.manualStopAt > now) {
        this.manualStopAt = 0;
      }
      if (!Number.isFinite(this.recentPromptSendGuardUntil) || this.recentPromptSendGuardUntil > now + 30000) {
        this.recentPromptSendGuardUntil = 0;
      }
      if (!Number.isFinite(this.lastSendClickAt) || this.lastSendClickAt > now) {
        this.lastSendClickAt = 0;
      }
      if (
        this.pendingPromptSendVerify &&
        (!Number.isFinite(this.pendingPromptSendVerify.sentAt) || this.pendingPromptSendVerify.sentAt > now)
      ) {
        this.pendingPromptSendVerify.sentAt = now;
      }
      if (!Number.isFinite(this.modelUnavailableCooldownUntil) || this.modelUnavailableCooldownUntil > now + 120000) {
        this.modelUnavailableCooldownUntil = 0;
      }
      if (!Number.isFinite(this.thinkingLevelCooldownUntil) || this.thinkingLevelCooldownUntil > now + 600000) {
        this.thinkingLevelCooldownUntil = 0;
      }
      if (Array.isArray(this.recentModelSwitchTimestamps)) {
        this.recentModelSwitchTimestamps = this.recentModelSwitchTimestamps.filter(
          (ts) => Number.isFinite(ts) && ts <= now && ts >= now - MODEL_REVERT_WINDOW_MS
        );
      } else {
        this.recentModelSwitchTimestamps = [];
      }
      if (this.modelGuard) {
        if (!Number.isFinite(this.modelGuard.startedAt) || this.modelGuard.startedAt > now) {
          this.modelGuard.startedAt = now;
        }
        if (!Number.isFinite(this.modelGuard.phaseAt) || this.modelGuard.phaseAt > now) {
          this.modelGuard.phaseAt = now;
        }
      }
      if (this.missingChipContinue) {
        if (!Number.isFinite(this.missingChipContinue.firstSeenAt) || this.missingChipContinue.firstSeenAt > now) {
          this.missingChipContinue.firstSeenAt = now;
        }
        if (!Number.isFinite(this.missingChipContinue.phaseAt) || this.missingChipContinue.phaseAt > now) {
          this.missingChipContinue.phaseAt = now;
        }
      }
      if (!Number.isFinite(this.lastErrorRecoverAt) || this.lastErrorRecoverAt > now) {
        this.lastErrorRecoverAt = 0;
      }
      if (this.errorContinueFlow) {
        if (!Number.isFinite(this.errorContinueFlow.phaseAt) || this.errorContinueFlow.phaseAt > now) {
          this.errorContinueFlow.phaseAt = now;
        }
      }
      if (this.errorBranchFlow) {
        if (!Number.isFinite(this.errorBranchFlow.startedAt) || this.errorBranchFlow.startedAt > now) {
          this.errorBranchFlow.startedAt = now;
        }
        if (!Number.isFinite(this.errorBranchFlow.phaseAt) || this.errorBranchFlow.phaseAt > now) {
          this.errorBranchFlow.phaseAt = now;
        }
      }
      if (this.handoffFlow) {
        if (!Number.isFinite(this.handoffFlow.startedAt) || this.handoffFlow.startedAt > now) {
          this.handoffFlow.startedAt = now;
        }
        if (!Number.isFinite(this.handoffFlow.phaseAt) || this.handoffFlow.phaseAt > now) {
          this.handoffFlow.phaseAt = now;
        }
        if (!Number.isFinite(this.handoffFlow.lastActivityAt) || this.handoffFlow.lastActivityAt > now) {
          this.handoffFlow.lastActivityAt = now;
        }
      }
      if (this.clickAttempts && this.clickAttempts.size > 0) {
        for (const entry of this.clickAttempts.values()) {
          if (entry && (!Number.isFinite(entry.lastAttemptAt) || entry.lastAttemptAt > now)) {
            entry.lastAttemptAt = now;
          }
        }
      }
    }

    boundTrackingSets(maxCapacity) {
      const cap = typeof maxCapacity === 'number' && maxCapacity > 0 ? maxCapacity : 500;
      if (this.clickedElements && this.clickedElements.size > cap) {
        const excess = this.clickedElements.size - cap;
        let count = 0;
        for (const item of this.clickedElements) {
          this.clickedElements.delete(item);
          if (++count >= excess) break;
        }
      }
      if (this.clickAttempts && this.clickAttempts.size > cap) {
        const excess = this.clickAttempts.size - cap;
        let count = 0;
        for (const key of this.clickAttempts.keys()) {
          this.clickAttempts.delete(key);
          if (++count >= excess) break;
        }
      }
      if (this.handledFallbackTurnFps && this.handledFallbackTurnFps.size > 200) {
        const excess = this.handledFallbackTurnFps.size - 200;
        let count = 0;
        for (const fp of this.handledFallbackTurnFps) {
          this.handledFallbackTurnFps.delete(fp);
          if (++count >= excess) break;
        }
      }
    }

    pruneDisconnectedTrackedNodes() {
      if (this.clickedElements && this.clickedElements.size > 0) {
        for (const el of Array.from(this.clickedElements)) {
          if (!el || el.nodeType !== 1 || el.isConnected === false) {
            this.clickedElements.delete(el);
          }
        }
      }
      if (this.clickAttempts && this.clickAttempts.size > 0) {
        for (const el of Array.from(this.clickAttempts.keys())) {
          if (!el || el.nodeType !== 1 || el.isConnected === false) {
            this.clickAttempts.delete(el);
          }
        }
      }
    }

    trackClicked(el) {
      if (!el) return;
      this.clickedElements.add(el);
      this.boundTrackingSets(500);
    }

    trackClickAttempt(el, data) {
      if (!el) return;
      this.clickAttempts.set(el, data);
      this.boundTrackingSets(500);
    }

    tr(key, vars) {
      const lang = this.settings && this.settings.language;
      return D.t(lang, key, vars);
    }

    setStatus(key, vars) {
      this.statusKey = key;
      this.statusVars = vars || null;
      this.lastStatusText = this.tr(key, vars);
    }

    refreshLocalizedTexts() {
      if (this.circuitBreaker.tripped && this.circuitBreaker.reasonKey) {
        this.circuitBreaker.reason = this.tr(
          this.circuitBreaker.reasonKey,
          this.circuitBreaker.reasonVars
        );
        this.lastStatusText = this.tr('hudStatusBreaker', { reason: this.circuitBreaker.reason });
      } else if (this.statusKey) {
        this.lastStatusText = this.tr(this.statusKey, this.statusVars);
      }
    }

    addLog(message) {
      const entry = {
        time: formatTime(new Date(this.now())),
        message
      };
      this.logs.unshift(entry);
      if (this.logs.length > this.maxLogs) {
        this.logs.length = this.maxLogs;
      }
      return entry;
    }

    clearLogs() {
      this.logs = [];
      this.emitState();
    }

    getCurrentChatOverride() {
      if (!this.conversationKey || !this.chatOverrides) return {};
      const entry = this.chatOverrides[this.conversationKey];
      return entry && typeof entry === 'object' ? entry : {};
    }

    hasChatOverride() {
      const entry = this.getCurrentChatOverride();
      return typeof D.hasChatOverrideChanges === 'function' ? D.hasChatOverrideChanges(entry) : false;
    }

    recomputeEffectiveSettings() {
      this.settings =
        typeof D.resolveEffectiveSettings === 'function'
          ? D.resolveEffectiveSettings(this.globalSettings, this.getCurrentChatOverride())
          : D.mergeSettings(this.globalSettings);
    }

    persistChatOverrides(removedKey) {
      if (!this.onChatOverridesSave) return;
      const sanitized =
        typeof D.sanitizeChatOverridesMap === 'function'
          ? D.sanitizeChatOverridesMap(this.chatOverrides, undefined, this.conversationKey)
          : Object.assign({}, this.chatOverrides);
      this.chatOverrides = sanitized;
      // Keep ephemeral `/app` landing draft overrides strictly tab-local so opening a new
      // `/app` tab NEVER inherits another tab's draft or deletes another tab's `/app` model pick.
      if (this.conversationKey === 'landing' && !removedKey) {
        return;
      }
      this.onChatOverridesSave(sanitized, {
        conversationKey: this.conversationKey,
        override: this.conversationKey ? this.chatOverrides[this.conversationKey] || null : null,
        removedKey: removedKey || null
      });
    }

    getState() {
      const chatOverride = Object.assign({}, this.getCurrentChatOverride());
      return {
        settings: this.settings,
        globalSettings: this.globalSettings,
        conversationKey: this.conversationKey,
        chatOverride,
        hasChatOverride: this.hasChatOverride(),
        chatEmergencyStopped: Boolean(
          chatOverride.emergencyStopped === true ||
            (this.circuitBreaker.tripped && this.circuitBreaker.reasonCode === 'emergency_stop')
        ),
        stats: this.stats,
        pageAllowCount: this.pageAllowCount,
        pageContinueCount: this.pageContinueCount,
        taskContinueCount: this.taskContinueCount,
        isGenerating: this.isGenerating,
        isNonChatPage: this.isNonChatPage,
        stallAlertActive: this.stallAlertActive,
        stallElapsedMs: this.stallElapsedMs,
        stallConnectingLabel: this.stallConnectingLabel,
        stallRecoveryActive: Boolean(this.stallRecovery),
        stallRecoveryCount: this.stallRecoveryCount,
        detectedModel: this.detectedModel || '',
        detectedThinkingLevel: this.detectedThinkingLevel || '',
        availableModels: Array.isArray(this.availableModels) ? this.availableModels.slice() : [],
        modelMismatchActive: Boolean(this.modelMismatchActive),
        modelSwitchingActive: Boolean(this.modelGuard),
        modelDeferredNarrow: Boolean(this.modelDeferredNarrow),
        modelSwitchFailures: this.modelSwitchFailures,
        consecutiveErrorCount: this.consecutiveErrorCount,
        errorBranchCount: this.errorBranchCount,
        errorRecoverActive: Boolean(this.errorContinueFlow || this.errorBranchFlow),
        handoffMode:
          typeof this.getHandoffMode === 'function'
            ? this.getHandoffMode()
            : (this.settings && this.settings.handoffMode) || 'semi',
        handoffTurnCount: this.handoffTurnCount || 0,
        handoffTurnThreshold:
          typeof this.getHandoffTurnThreshold === 'function'
            ? this.getHandoffTurnThreshold()
            : (this.settings && this.settings.handoffTurnThreshold) || 15,
        handoffPressurePct: this.handoffPressurePct || 0,
        handoffPressureThreshold:
          typeof this.getHandoffPressureThreshold === 'function'
            ? this.getHandoffPressureThreshold()
            : (this.settings && this.settings.handoffPressureThreshold) || 75,
        handoffMcpName: (this.settings && this.settings.handoffMcpName) || '',
        detectedHandoffMcpName: this.detectedHandoffMcpName || '',
        handoffPromptActive: Boolean(this.handoffPromptActive),
        handoffFlowActive: Boolean(this.handoffFlow || this.pendingNewChatHandoff),
        silentAudioState: this.silentAudioState || 'off',
        cdpState: this.cdpState || 'off',
        lastStatusText: this.lastStatusText,
        circuitBreaker: Object.assign({}, this.circuitBreaker),
        logs: this.logs.slice()
      };
    }

    emitState() {
      if (this.onStateChange) {
        this.onStateChange(this.getState());
      }
    }

    emitToast(title, detail, tone, durationMs) {
      if (!this.onActionToast || !title) return;
      try {
        this.onActionToast({
          title: String(title),
          detail: detail ? String(detail) : '',
          tone: tone || 'info',
          durationMs: typeof durationMs === 'number' && durationMs > 0 ? durationMs : 3600
        });
      } catch (_) {}
    }

    resetStallMonitor(notifyIfActive, resolvedLog) {
      const wasActive = this.stallAlertActive;
      this.stallStartAt = 0;
      this.stallElapsedMs = 0;
      this.stallConnectingLabel = '';
      this.stallFingerprint = null;
      this.stallAlertActive = false;
      this.stallRecovery = null;
      this.stallRecoveryBlockedFp = null;
      if (wasActive) {
        if (this.statusKey === 'hudStatusStallMinutes' || (this.lastStatusText && this.lastStatusText.startsWith('⚠️'))) {
          this.setStatus('hudStatusMonitoring');
        }
        if (resolvedLog) {
          this.addLog(resolvedLog);
        }
        if (notifyIfActive && this.onStallResolved) {
          this.onStallResolved();
        }
      }
    }

    reconcileBreakerWithSettings() {
      if (!this.circuitBreaker.tripped) return false;
      if (
        this.circuitBreaker.reasonCode === 'daily_limit' &&
        (this.settings.dailyContinueLimit === 0 ||
          this.stats.continueCount < this.settings.dailyContinueLimit)
      ) {
        this.clearBreaker('今日计数已清零或上限已放开，自动解除每日熔断');
        return true;
      }
      if (
        this.circuitBreaker.reasonCode === 'task_limit' &&
        this.taskContinueCount < this.settings.maxContinuesPerTask
      ) {
        this.clearBreaker('单次任务上限已提高，自动解除任务熔断');
        return true;
      }
      if (this.circuitBreaker.reasonCode === 'model_unavailable') {
        const failedModel =
          this.circuitBreaker.reasonVars && typeof this.circuitBreaker.reasonVars.model === 'string'
            ? this.circuitBreaker.reasonVars.model
            : '';
        if (
          !this.settings.modelLockEnabled ||
          !this.settings.preferredModel ||
          (failedModel && failedModel !== this.settings.preferredModel)
        ) {
          this.clearBreaker();
          return true;
        }
      }
      return false;
    }

    syncDisabledDomFlag() {
      if (!this.doc || !this.doc.documentElement) return;
      try {
        const rootEl = this.doc.documentElement;
        const setOrRemove = (attr, blocked) => {
          if (blocked) {
            if (typeof rootEl.setAttribute === 'function') rootEl.setAttribute(attr, '1');
          } else if (typeof rootEl.removeAttribute === 'function') {
            rootEl.removeAttribute(attr);
          }
        };
        const extDisabled = !this.settings.enabled;
        const allowBlocked = Boolean(extDisabled || !this.settings.autoAllow);
        const continueBlocked = Boolean(extDisabled || !this.settings.autoContinue);
        const modelLockBlocked = Boolean(extDisabled || !this.settings.modelLockEnabled);
        setOrRemove('data-gmah-disabled', extDisabled);
        setOrRemove('data-gmah-allow-disabled', allowBlocked);
        setOrRemove('data-gmah-continue-disabled', continueBlocked);
        setOrRemove('data-gmah-model-lock-disabled', modelLockBlocked);
        if (extDisabled || (allowBlocked && continueBlocked && modelLockBlocked)) {
          // Strip any lingering MAIN-world click/fill target tokens so in-flight scripts cannot fire
          if (typeof this.doc.querySelectorAll === 'function') {
            const roots = collectSearchRoots(this.doc.body || this.doc, []);
            const tokens = queryAllFromRoots(roots, '[data-gmah-click-target],[data-gmah-fill-target]', []);
            for (let i = 0; i < tokens.length; i++) {
              try {
                if (tokens[i] && typeof tokens[i].removeAttribute === 'function') {
                  tokens[i].removeAttribute('data-gmah-click-target');
                  tokens[i].removeAttribute('data-gmah-fill-target');
                }
              } catch (_) {}
            }
          }
        }
      } catch (_) {}
    }

    syncSilentAudioKeepalive() {
      if (!this.silentAudio) return 'off';
      const shouldRun = Boolean(
        this.settings &&
          this.settings.enabled &&
          this.settings.backgroundMode &&
          this.settings.silentAudioKeepalive &&
          !this.isNonChatPage &&
          !(this.circuitBreaker && this.circuitBreaker.tripped)
      );
      return this.silentAudio.sync(shouldRun);
    }

    setCdpState(nextState) {
      const normalized =
        nextState === 'active' || nextState === 'permission_needed' ? nextState : 'off';
      if (this.cdpState === normalized) return;
      const prev = this.cdpState;
      this.cdpState = normalized;
      if (normalized === 'active' && prev !== 'active') {
        this.addLog(this.tr('logCdpAttached'));
      } else if (normalized === 'off' && prev === 'active') {
        this.addLog(this.tr('logCdpDetached'));
      }
      this.emitState();
    }

    notifyUserGestureForAudio() {
      if (!this.silentAudio) return 'off';
      const shouldRun = Boolean(
        this.settings &&
          this.settings.enabled &&
          this.settings.backgroundMode &&
          this.settings.silentAudioKeepalive &&
          !this.isNonChatPage &&
          !(this.circuitBreaker && this.circuitBreaker.tripped)
      );
      if (!shouldRun) return this.silentAudio.deactivate();
      return this.silentAudio.onUserGesture();
    }

    stopSilentAudioKeepalive() {
      if (!this.silentAudio) return 'off';
      return this.silentAudio.deactivate();
    }

    applyEffectiveSettingsSideEffects(prevStallAlert) {
      this.refreshLocalizedTexts();
      this.syncDisabledDomFlag();
      this.syncSilentAudioKeepalive();
      if (!this.settings.enabled) {
        this.resetStallMonitor(true);
        this.stallRecovery = null;
        this.stallRecoveryBlockedFp = null;
        this.missingChipContinue = null;
        if (this.pendingPromptSendVerify && !this.pendingPromptSendVerify.manual) {
          this.pendingPromptSendVerify = null;
        }
        this.pendingHumanAction = null;
        this.errorContinueFlow = null;
        this.errorBranchFlow = null;
        if (this.handoffFlow && !this.handoffFlow.manual) {
          this.handoffFlow = null;
        }
        if (this.pendingNewChatHandoff && !this.pendingNewChatHandoff.manual) {
          this.pendingNewChatHandoff = null;
        }
        this.handoffPromptActive = false;
        this.clickAttempts.clear();
        if (this.modelGuard && !this.modelGuard.manual) {
          this.resetModelGuardState(true);
        }
      } else {
        if (!this.settings.autoContinue) {
          this.missingChipContinue = null;
          this.errorContinueFlow = null;
          if (this.stallRecovery && !this.stallRecovery.manual) {
            this.stallRecovery = null;
            this.stallRecoveryBlockedFp = null;
          }
          if (this.pendingHumanAction && this.pendingHumanAction.kind === 'continue') {
            this.pendingHumanAction = null;
          }
          if (
            this.pendingPromptSendVerify &&
            !this.pendingPromptSendVerify.manual &&
            !this.pendingPromptSendVerify.handoff &&
            this.pendingPromptSendVerify.source !== 'manual_stall_recover' &&
            this.pendingPromptSendVerify.source !== 'handoff'
          ) {
            this.pendingPromptSendVerify = null;
          }
          for (const [el, entry] of Array.from(this.clickAttempts.entries())) {
            if (entry && entry.kind === 'continue') {
              this.clickAttempts.delete(el);
            }
          }
        }
        if (!this.settings.autoTypeContinueWhenNoChip) {
          this.missingChipContinue = null;
        }
        if (!this.settings.autoAllow) {
          if (this.pendingHumanAction && this.pendingHumanAction.kind === 'allow') {
            this.pendingHumanAction = null;
          }
          for (const [el, entry] of Array.from(this.clickAttempts.entries())) {
            if (entry && entry.kind === 'allow') {
              this.clickAttempts.delete(el);
            }
          }
        }
        if (!this.settings.autoErrorRecoverEnabled) {
          this.errorContinueFlow = null;
          this.errorBranchFlow = null;
          if (this.pendingPromptSendVerify && this.pendingPromptSendVerify.source === 'error_recover') {
            this.pendingPromptSendVerify = null;
          }
        }
        if (!this.settings.autoBranchOnRepeatedError) {
          this.errorBranchFlow = null;
        }
        if (!this.settings.stallAutoRecoverEnabled && this.stallRecovery && !this.stallRecovery.manual) {
          this.stallRecovery = null;
          this.stallRecoveryBlockedFp = null;
        }
        if ((!this.settings.modelLockEnabled || !this.settings.preferredModel) && this.modelGuard && !this.modelGuard.manual) {
          this.resetModelGuardState(true);
        }
        if (this.settings.handoffMode === 'off') {
          if (this.handoffFlow && !this.handoffFlow.manual) {
            this.handoffFlow = null;
          }
          if (this.pendingNewChatHandoff && !this.pendingNewChatHandoff.manual) {
            this.pendingNewChatHandoff = null;
          }
          this.handoffPromptActive = false;
          if (
            this.pendingPromptSendVerify &&
            !this.pendingPromptSendVerify.manual &&
            (this.pendingPromptSendVerify.handoff || this.pendingPromptSendVerify.source === 'handoff')
          ) {
            this.pendingPromptSendVerify = null;
          }
        }
        if (!this.settings.stallAlertEnabled && this.stallAlertActive) {
          this.stallAlertActive = false;
          if (this.statusKey === 'hudStatusStallMinutes') {
            this.setStatus('hudStatusMonitoring');
          }
          if (this.onStallResolved) {
            this.onStallResolved();
          }
        }
      }
      if (prevStallAlert && !this.settings.stallAlertEnabled) {
        if (this.onStallResolved) {
          this.onStallResolved();
        }
      }
    }

    updateSettings(partial, persist) {
      const prevStallAlert = this.settings ? this.settings.stallAlertEnabled : true;
      const prevGlobal = this.globalSettings ? Object.assign({}, this.globalSettings) : {};
      const prevThinkingLevel = prevGlobal.preferredThinkingLevel || '';
      const prevPreferredModel = prevGlobal.preferredModel || '';
      this.globalSettings = D.mergeSettings(Object.assign({}, this.globalSettings, partial));
      // When the user explicitly disables ANY global feature toggle (Master Switch, Auto-Allow,
      // Auto-Continue, Background Mode, Silent Audio Keepalive, Model Lock, etc.), clear conflicting
      // per-chat `true` overrides so turning it off globally truly stops it across every conversation.
      let overridesPruned = false;
      const prunedFields = [];
      const pruneKeys = Array.isArray(D.CHAT_OVERRIDE_KEYS)
        ? D.CHAT_OVERRIDE_KEYS
        : ['enabled', 'autoAllow', 'autoContinue', 'backgroundMode', 'silentAudioKeepalive', 'modelLockEnabled'];
      const isTargetedPatch = Boolean(partial && typeof partial === 'object' && Object.keys(partial).length <= 3);
      const prunePendingWriteField = (chatKey, field, matchFn) => {
        if (!this.pendingChatOverrideWrites || typeof this.pendingChatOverrideWrites.get !== 'function') return;
        const pEntry = this.pendingChatOverrideWrites.get(chatKey);
        if (!pEntry || !pEntry.override || typeof pEntry.override !== 'object') return;
        if (matchFn(pEntry.override[field])) {
          const nextOv = Object.assign({}, pEntry.override);
          delete nextOv[field];
          if (typeof D.hasChatOverrideChanges === 'function' && !D.hasChatOverrideChanges(nextOv)) {
            this.pendingChatOverrideWrites.delete(chatKey);
          } else {
            this.pendingChatOverrideWrites.set(chatKey, { seq: pEntry.seq, override: nextOv });
          }
        }
      };
      if (partial && typeof partial === 'object' && this.chatOverrides && typeof this.chatOverrides === 'object') {
        for (const key of pruneKeys) {
          if (
            Object.prototype.hasOwnProperty.call(partial, key) &&
            partial[key] === false &&
            (prevGlobal[key] !== false || isTargetedPatch)
          ) {
            prunedFields.push(key);
            for (const chatKey of Object.keys(this.chatOverrides)) {
              const ov = this.chatOverrides[chatKey];
              if (ov && typeof ov === 'object' && ov[key] === true) {
                delete ov[key];
                if (typeof D.hasChatOverrideChanges === 'function' && !D.hasChatOverrideChanges(ov)) {
                  delete this.chatOverrides[chatKey];
                }
                overridesPruned = true;
              }
              prunePendingWriteField(chatKey, key, (v) => v === true);
            }
            if (this.pendingChatOverrideWrites && typeof this.pendingChatOverrideWrites.keys === 'function') {
              for (const chatKey of Array.from(this.pendingChatOverrideWrites.keys())) {
                prunePendingWriteField(chatKey, key, (v) => v === true);
              }
            }
          }
        }
        if (
          Object.prototype.hasOwnProperty.call(partial, 'handoffMode') &&
          partial.handoffMode === 'off' &&
          (prevGlobal.handoffMode !== 'off' || isTargetedPatch)
        ) {
          prunedFields.push('handoffMode');
          for (const chatKey of Object.keys(this.chatOverrides)) {
            const ov = this.chatOverrides[chatKey];
            if (ov && typeof ov === 'object' && ov.handoffMode && ov.handoffMode !== 'off') {
              delete ov.handoffMode;
              if (typeof D.hasChatOverrideChanges === 'function' && !D.hasChatOverrideChanges(ov)) {
                delete this.chatOverrides[chatKey];
              }
              overridesPruned = true;
            }
            prunePendingWriteField(chatKey, 'handoffMode', (v) => Boolean(v && v !== 'off'));
          }
          if (this.pendingChatOverrideWrites && typeof this.pendingChatOverrideWrites.keys === 'function') {
            for (const chatKey of Array.from(this.pendingChatOverrideWrites.keys())) {
              prunePendingWriteField(chatKey, 'handoffMode', (v) => Boolean(v && v !== 'off'));
            }
          }
        }
        // If global thinking level transitioned from unset ('') to a concrete level (e.g. 'High'),
        // clear any stale empty-string per-chat shadows so the new global default takes effect cleanly.
        if (
          !prevThinkingLevel &&
          this.globalSettings.preferredThinkingLevel &&
          Object.prototype.hasOwnProperty.call(partial, 'preferredThinkingLevel')
        ) {
          prunedFields.push('__emptyThinkingShadow');
          for (const chatKey of Object.keys(this.chatOverrides)) {
            const ov = this.chatOverrides[chatKey];
            if (ov && typeof ov === 'object' && ov.preferredThinkingLevel === '') {
              delete ov.preferredThinkingLevel;
              if (typeof D.hasChatOverrideChanges === 'function' && !D.hasChatOverrideChanges(ov)) {
                delete this.chatOverrides[chatKey];
              }
              overridesPruned = true;
            }
          }
        }
      }
      if (
        this.globalSettings.preferredThinkingLevel !== prevThinkingLevel ||
        this.globalSettings.preferredModel !== prevPreferredModel
      ) {
        this.lastModelVerifiedAt = 0;
        this.lastThinkingLevelVerifiedAt = 0;
        this.thinkingLevelCooldownUntil = 0;
      }
      this.recomputeEffectiveSettings();
      this.applyEffectiveSettingsSideEffects(prevStallAlert);
      if (persist && this.onSettingsSave) {
        this.onSettingsSave(this.globalSettings);
      }
      if (persist && (overridesPruned || prunedFields.length > 0) && this.onChatOverridesSave) {
        this.onChatOverridesSave(this.chatOverrides, { pruneFields: prunedFields.slice() });
      }
      if (!this.reconcileBreakerWithSettings()) {
        this.emitState();
      }
    }

    syncConversationKeyFromLocation() {
      const currentHref = this.win && this.win.location ? this.win.location.href : '';
      if (currentHref && currentHref !== this.lastUrl) {
        this.onConversationChange(currentHref);
        return true;
      }
      return false;
    }

    updateChatOverride(partial, persist) {
      this.syncConversationKeyFromLocation();
      if (!this.conversationKey || !partial || typeof partial !== 'object') {
        return this.updateSettings(partial, persist);
      }
      const prevStallAlert = this.settings ? this.settings.stallAlertEnabled : true;
      const prevPrefModel = this.settings ? this.settings.preferredModel : '';
      const prevPrefLevel = this.settings ? this.settings.preferredThinkingLevel : '';
      const current = Object.assign({}, this.getCurrentChatOverride());
      const allowedKeys = Array.isArray(D.CHAT_OVERRIDE_KEYS) ? D.CHAT_OVERRIDE_KEYS : [];
      const stringKeys = Array.isArray(D.CHAT_STRING_OVERRIDE_KEYS) ? D.CHAT_STRING_OVERRIDE_KEYS : [];
      let changed = false;

      for (const key of allowedKeys) {
        if (!Object.prototype.hasOwnProperty.call(partial, key)) continue;
        const val = partial[key];
        if (val === null || val === undefined) {
          if (Object.prototype.hasOwnProperty.call(current, key)) {
            delete current[key];
            changed = true;
          }
        } else if (typeof val === 'boolean') {
          if (val === this.globalSettings[key]) {
            if (Object.prototype.hasOwnProperty.call(current, key)) {
              delete current[key];
              changed = true;
            }
          } else if (current[key] !== val) {
            current[key] = val;
            changed = true;
          }
        }
      }

      for (const key of stringKeys) {
        if (!Object.prototype.hasOwnProperty.call(partial, key)) continue;
        const val = partial[key];
        if (val === null || val === undefined) {
          if (Object.prototype.hasOwnProperty.call(current, key)) {
            delete current[key];
            changed = true;
          }
        } else if (typeof val === 'string') {
          let clean = val.trim();
          if (key === 'handoffMode') {
            const hm = clean.toLowerCase();
            if (hm !== 'off' && hm !== 'semi' && hm !== 'auto') continue;
            clean = hm;
          } else if (key === 'handoffMcpName') {
            clean = clean.replace(/[\r\n]+/g, ' ').trim().replace(/^@+/, '').trim().slice(0, 80);
          } else if (key === 'preferredThinkingLevel') {
            clean =
              typeof D.sanitizeThinkingLevel === 'function'
                ? D.sanitizeThinkingLevel(val)
                : clean;
          } else if (typeof D.sanitizeModelName === 'function') {
            clean = D.sanitizeModelName(val, '');
          }
          const globalVal = typeof this.globalSettings[key] === 'string' ? this.globalSettings[key] : '';
          const shouldPinExplicit =
            (key === 'preferredModel' && Boolean(clean)) ||
            (key === 'preferredThinkingLevel' && Boolean(clean));
          if (!shouldPinExplicit && clean === globalVal) {
            if (Object.prototype.hasOwnProperty.call(current, key)) {
              delete current[key];
              changed = true;
            }
          } else if (key === 'preferredModel' && !clean) {
            if (Object.prototype.hasOwnProperty.call(current, key)) {
              delete current[key];
              changed = true;
            }
          } else if (current[key] !== clean) {
            current[key] = clean;
            changed = true;
          }
        }
      }

      if (Object.prototype.hasOwnProperty.call(partial, 'emergencyStopped')) {
        if (partial.emergencyStopped === true) {
          if (current.emergencyStopped !== true) {
            current.emergencyStopped = true;
            changed = true;
          }
        } else if (current.emergencyStopped) {
          delete current.emergencyStopped;
          changed = true;
        }
      }

      const isTabLocalLanding = this.conversationKey === 'landing';
      if (typeof D.hasChatOverrideChanges === 'function' && D.hasChatOverrideChanges(current)) {
        current.updatedAt = this.safeNow();
        const sanitizedEntry = D.sanitizeChatOverride(current);
        this.chatOverrides[this.conversationKey] = sanitizedEntry;
        if (!isTabLocalLanding && persist && changed && this.pendingChatOverrideWrites && typeof this.pendingChatOverrideWrites.set === 'function') {
          const prevEntry = this.pendingChatOverrideWrites.get(this.conversationKey);
          this.pendingChatOverrideWrites.set(this.conversationKey, {
            seq: ((prevEntry && prevEntry.seq) || 0) + 1,
            override: sanitizedEntry
          });
        }
      } else {
        delete this.chatOverrides[this.conversationKey];
        if (!isTabLocalLanding && persist && changed && this.pendingChatOverrideWrites && typeof this.pendingChatOverrideWrites.set === 'function') {
          const prevEntry = this.pendingChatOverrideWrites.get(this.conversationKey);
          this.pendingChatOverrideWrites.set(this.conversationKey, {
            seq: ((prevEntry && prevEntry.seq) || 0) + 1,
            override: null
          });
        }
      }

      this.recomputeEffectiveSettings();
      if (
        this.settings.preferredModel !== prevPrefModel ||
        this.settings.preferredThinkingLevel !== prevPrefLevel
      ) {
        this.lastModelVerifiedAt = 0;
        this.lastThinkingLevelVerifiedAt = 0;
        this.thinkingLevelCooldownUntil = 0;
      }
      this.applyEffectiveSettingsSideEffects(prevStallAlert);

      if (current.emergencyStopped === true) {
        this.tripBreaker('emergency_stop', null, 'breakerReasonEmergency');
      } else if (
        Object.prototype.hasOwnProperty.call(partial, 'emergencyStopped') &&
        !partial.emergencyStopped &&
        this.circuitBreaker.tripped &&
        this.circuitBreaker.reasonCode === 'emergency_stop'
      ) {
        this.clearBreaker();
      }

      if (persist && changed) {
        this.persistChatOverrides();
      }
      if (!this.reconcileBreakerWithSettings()) {
        this.emitState();
      }
      return this.getCurrentChatOverride();
    }

    clearChatOverride(persist) {
      this.syncConversationKeyFromLocation();
      if (!this.conversationKey) return false;
      const prevStallAlert = this.settings ? this.settings.stallAlertEnabled : true;
      const hadOverride = this.hasChatOverride();
      const wasEmergency = this.circuitBreaker.tripped && this.circuitBreaker.reasonCode === 'emergency_stop';
      delete this.chatOverrides[this.conversationKey];
      if (
        this.conversationKey !== 'landing' &&
        persist &&
        hadOverride &&
        this.pendingChatOverrideWrites &&
        typeof this.pendingChatOverrideWrites.set === 'function'
      ) {
        const prevEntry = this.pendingChatOverrideWrites.get(this.conversationKey);
        this.pendingChatOverrideWrites.set(this.conversationKey, {
          seq: ((prevEntry && prevEntry.seq) || 0) + 1,
          override: null
        });
      }
      this.recomputeEffectiveSettings();
      this.applyEffectiveSettingsSideEffects(prevStallAlert);
      if (persist && hadOverride) {
        this.persistChatOverrides();
      }
      if (wasEmergency) {
        this.clearBreaker(this.tr('logChatOverrideCleared'));
      } else {
        if (hadOverride) this.addLog(this.tr('logChatOverrideCleared'));
        if (!this.reconcileBreakerWithSettings()) {
          this.emitState();
        }
      }
      return hadOverride;
    }

    setChatOverridesMap(rawMap) {
      const prevStallAlert = this.settings ? this.settings.stallAlertEnabled : true;
      const localLandingOverride =
        this.chatOverrides && this.chatOverrides.landing
          ? Object.assign({}, this.chatOverrides.landing)
          : null;
      const sanitizedMap =
        typeof D.sanitizeChatOverridesMap === 'function'
          ? D.sanitizeChatOverridesMap(rawMap, undefined, this.conversationKey)
          : {};
      // Never accept shared storage `landing` drafts from other tabs; preserve this tab's own local `landing` override!
      if (localLandingOverride && typeof D.hasChatOverrideChanges === 'function' && D.hasChatOverrideChanges(localLandingOverride)) {
        sanitizedMap.landing = D.sanitizeChatOverride(localLandingOverride);
      } else {
        delete sanitizedMap.landing;
      }
      if (this.pendingChatOverrideWrites && this.pendingChatOverrideWrites.size > 0) {
        for (const [key, entry] of Array.from(this.pendingChatOverrideWrites.entries())) {
          if (!entry || key === 'landing') continue;
          if (entry.override && typeof D.hasChatOverrideChanges === 'function' && D.hasChatOverrideChanges(entry.override)) {
            sanitizedMap[key] = D.sanitizeChatOverride(entry.override);
          } else {
            delete sanitizedMap[key];
          }
        }
      }
      this.chatOverrides =
        typeof D.sanitizeChatOverridesMap === 'function'
          ? D.sanitizeChatOverridesMap(sanitizedMap, undefined, this.conversationKey)
          : sanitizedMap;
      this.recomputeEffectiveSettings();
      this.applyEffectiveSettingsSideEffects(prevStallAlert);

      const curOverride = this.getCurrentChatOverride();
      if (curOverride.emergencyStopped === true) {
        if (!this.circuitBreaker.tripped || this.circuitBreaker.reasonCode !== 'emergency_stop') {
          this.tripBreaker('emergency_stop', null, 'breakerReasonEmergency');
          return;
        }
      } else if (this.circuitBreaker.tripped && this.circuitBreaker.reasonCode === 'emergency_stop') {
        this.clearBreaker();
        return;
      }

      if (!this.reconcileBreakerWithSettings()) {
        this.emitState();
      }
    }

    clearReusedSendButtonGuard(searchRoots) {
      this.lastSendBtn = null;
      this.lastSendClickAt = 0;
      if (!this.doc) return;
      try {
        const roots = Array.isArray(searchRoots) && searchRoots.length > 0
          ? searchRoots
          : collectSearchRoots(this.doc.body || this.doc, []);
        const stamped = queryAllFromRoots(roots, '[data-gmah-sent-at]', []);
        for (let i = 0; i < stamped.length; i++) {
          const node = stamped[i];
          if (node && typeof node.removeAttribute === 'function') {
            try { node.removeAttribute('data-gmah-sent-at'); } catch (_) {}
          }
        }
      } catch (_) {}
    }

    markPromptSentGuard(now, durationMs) {
      const ts = typeof now === 'number' && Number.isFinite(now) ? now : this.safeNow();
      const dur = typeof durationMs === 'number' && durationMs > 0 ? durationMs : 8000;
      this.recentPromptSendGuardUntil = Math.max(this.recentPromptSendGuardUntil || 0, ts + dur);
      if (this.modelGuard && !this.modelGuard.manual) {
        this.modelGuard = null;
      }
    }

    /**
     * Strictly single-channel Send click executor:
     * Gemini's Send button (`button.send-button`) morphs IN PLACE into the Stop button (`.send-button.stop`)
     * milliseconds after clicking. Never fire isolated `clickFn` + MAIN-world `triggerMainWorldClick`
     * back-to-back on the same Send button, or the second click immediately cancels the new conversation!
     */
    dispatchSingleSendClick(sendBtn, inputEl, now, opts) {
      if (!sendBtn) return { sent: false, reason: 'no_button' };
      const o = opts && typeof opts === 'object' ? opts : {};
      if (isStopButtonElement(sendBtn)) {
        return { sent: false, reason: 'is_stop_button' };
      }
      const ts = typeof now === 'number' && Number.isFinite(now) ? now : this.safeNow();
      if (
        !o.allowRetry &&
        this.lastSendBtn === sendBtn &&
        this.lastSendClickAt > 0 &&
        ts >= this.lastSendClickAt &&
        ts - this.lastSendClickAt < 1800
      ) {
        return { sent: false, reason: 'recently_sent' };
      }
      this.lastSendClickAt = ts;
      this.lastSendBtn = sendBtn;
      const guardOpts = Object.assign({}, o);
      delete guardOpts.attempt;
      delete guardOpts.preferMainWorld;
      // Strictly single-channel Send:
      // - When CDP is active (or on a verified post-send retry with preferMainWorld), use ONLY MAIN-world/CDP.
      // - Otherwise, use ONLY isolated-world clickFn on attempt 1 (never both in the same frame!).
      // If a deeply throttled background tab drops the isolated click, stepPendingPromptSendVerify
      // confirms after 1.8s (zero Stop button, zero generation, text still in composer) and escalates cleanly.
      if ((this.cdpState === 'active' || o.preferMainWorld === true) && this.onMainWorldClick) {
        const triggered = this.triggerMainWorldClick(sendBtn, o.attempt || 1, 'send', 'Send', guardOpts);
        if (triggered) {
          return { sent: true, channel: this.cdpState === 'active' ? 'cdp' : 'main_world' };
        }
      }
      if (typeof sendBtn.setAttribute === 'function') {
        try {
          sendBtn.setAttribute('data-gmah-sent-at', String(Date.now()));
        } catch (_) {}
      }
      this.clickFn(sendBtn, this.win, 1, this.randomFn);
      void inputEl;
      return { sent: true, channel: 'isolated' };
    }

    triggerMainWorldClick(el, attempt, kind, label, guardOpts) {
      if (!el || !this.onMainWorldClick) return false;
      const target = resolveClickTarget(el, attempt);
      if (!target || typeof target.setAttribute !== 'function') return false;
      this.mainWorldClickSeq += 1;
      const token = `gmah_${this.safeNow()}_${this.mainWorldClickSeq}`;
      try {
        target.setAttribute('data-gmah-click-target', token);
      } catch (_) {
        return false;
      }
      try {
        const payload = { token, attempt: Number(attempt) || 2, kind: kind || 'click', label: label || '' };
        if (guardOpts && typeof guardOpts === 'object') payload.guardOpts = guardOpts;
        this.onMainWorldClick(payload);
        return true;
      } catch (_) {
        try {
          if (typeof target.removeAttribute === 'function') target.removeAttribute('data-gmah-click-target');
        } catch (_) {}
        return false;
      }
    }

    triggerMainWorldFillPrompt(el, text, autoSend, guardOpts) {
      if (!this.onMainWorldFillPrompt || typeof text !== 'string' || !text.trim()) return false;
      let token = '';
      if (el && typeof el.setAttribute === 'function') {
        this.mainWorldFillSeq += 1;
        token = `gmah_fill_${this.safeNow()}_${this.mainWorldFillSeq}`;
        try {
          el.setAttribute('data-gmah-fill-target', token);
        } catch (_) {
          token = '';
        }
      }
      try {
        const payload = { token, text, autoSend: Boolean(autoSend) };
        if (guardOpts && typeof guardOpts === 'object') payload.guardOpts = guardOpts;
        this.onMainWorldFillPrompt(payload);
        return true;
      } catch (_) {
        if (el && token && typeof el.removeAttribute === 'function') {
          try { el.removeAttribute('data-gmah-fill-target'); } catch (_) {}
        }
        return false;
      }
    }

    ensureTodayStats() {
      const today = D.getTodayKey(new Date(this.now()));
      if (this.stats.date !== today) {
        this.stats = D.createEmptyStats(today);
        if (this.circuitBreaker.tripped && this.circuitBreaker.reasonCode === 'daily_limit') {
          this.clearBreaker('新的一天已自动重置每日额度计数');
        }
        if (this.onStatsSave) this.onStatsSave(this.stats);
      }
    }

    recordMutation() {
      this.lastMutationAt = this.now();
    }

    nextRandom() {
      try {
        const v = Number(this.randomFn());
        if (Number.isFinite(v)) return Math.max(0, Math.min(1, v));
      } catch (_) {}
      return 0.5;
    }

    nextBellRandom() {
      return (this.nextRandom() + this.nextRandom() + this.nextRandom()) / 3;
    }

    pickRandomDelay(minMs, maxMs) {
      const lo = Math.max(0, Math.round(Number(minMs) || 0));
      const hi = Math.max(lo, Math.round(Number(maxMs) || lo));
      if (hi === lo) return lo;
      return lo + Math.round(this.nextRandom() * (hi - lo));
    }

    pickHumanDelay(minMs, maxMs, extraPauseChance) {
      const lo = Math.max(0, Math.round(Number(minMs) || 0));
      const hi = Math.max(lo, Math.round(Number(maxMs) || lo));
      let delay = hi === lo ? lo : lo + Math.round(this.nextBellRandom() * (hi - lo));
      const chance = typeof extraPauseChance === 'number' ? extraPauseChance : 0.15;
      if (chance > 0 && this.nextRandom() < chance) {
        delay += this.pickRandomDelay(400, 1400);
      }
      return delay;
    }

    recordAutomatedAction(now) {
      this.recentActionTimestamps.push(now);
      const cutoff = now - 300000; // Track rolling 5-minute activity window for anti-bot pacing
      while (this.recentActionTimestamps.length > 0 && this.recentActionTimestamps[0] < cutoff) {
        this.recentActionTimestamps.shift();
      }
    }

    getBurstExtraDelayMs(now) {
      if (!this.settings.humanPacingEnabled) return 0;
      const cutoff300 = now - 300000;
      const cutoff60 = now - 60000;
      const cutoff20 = now - 20000;
      while (this.recentActionTimestamps.length > 0 && this.recentActionTimestamps[0] < cutoff300) {
        this.recentActionTimestamps.shift();
      }
      const in300s = this.recentActionTimestamps.length;
      let in60s = 0;
      let in20s = 0;
      for (let i = in300s - 1; i >= 0; i--) {
        const ts = this.recentActionTimestamps[i];
        if (ts >= cutoff60) in60s += 1;
        else break;
        if (ts >= cutoff20) in20s += 1;
      }
      if (in300s >= 16) {
        return this.pickHumanDelay(7000, 14000, 0.2);
      }
      if (in60s >= 6) {
        return this.pickHumanDelay(4000, 8200, 0.2);
      }
      if (in20s >= 4) {
        return this.pickHumanDelay(2200, 4400, 0.15);
      }
      if (this.humanPreClickDelay && in20s >= 3) {
        return this.pickHumanDelay(1200, 2600, 0.1);
      }
      return 0;
    }

    computeEffectiveAllowCooldownMs(now) {
      const base = this.settings.allowCooldownMs;
      if (!this.settings.humanPacingEnabled) return base;
      const jitter = Math.round(this.nextBellRandom() * Math.min(350, base * 0.45));
      return base + jitter + this.getBurstExtraDelayMs(now);
    }

    computeEffectiveContinueCooldownMs(now) {
      const base = this.settings.continueCooldownMs;
      if (!this.settings.humanPacingEnabled) return base;
      if (this.humanPreClickDelay) {
        const in60s = this.recentActionTimestamps.filter((ts) => ts >= now - 60000).length;
        const maxJitter = in60s >= 2 ? Math.min(2600, Math.max(900, base * 0.55)) : Math.min(1200, base * 0.3);
        const jitter = Math.round(this.nextBellRandom() * maxJitter);
        return base + jitter + this.getBurstExtraDelayMs(now);
      }
      const in20s = this.recentActionTimestamps.filter((ts) => ts >= now - 20000).length;
      const maxJitter = in20s >= 2 ? Math.min(900, base * 0.25) : Math.min(180, base * 0.05);
      const jitter = Math.round(this.nextRandom() * maxJitter);
      return base + jitter + this.getBurstExtraDelayMs(now);
    }

    computeEffectiveErrorRecoverCooldownMs(now) {
      const base = Math.max(1000, Number(this.settings.errorRecoverCooldownMs) || 3500);
      if (!this.settings.humanPacingEnabled || !this.humanPreClickDelay) return base;
      const factor = Math.min(4, 1 + 0.6 * Math.max(0, this.consecutiveErrorCount - 1));
      return Math.round(base * factor) + this.pickHumanDelay(800, 2600, 0.2) + this.getBurstExtraDelayMs(now);
    }

    stepHumanPreClickDelay(kind, el, now, latestText) {
      if (!this.humanPreClickDelay || !this.settings.humanPacingEnabled || !el) {
        return null;
      }
      const curLabel = D.normalizeText(getElementLabel(el));
      const p = this.pendingHumanAction;
      const sameCandidate = Boolean(
        p &&
          p.kind === kind &&
          (p.el === el || (curLabel && p.label && p.label === curLabel))
      );
      if (sameCandidate) {
        p.el = el;
        if (now >= p.readyAt) {
          this.pendingHumanAction = null;
          return null; // Ready to click now!
        }
        if (!p.hovered && now >= p.hoverAt) {
          p.hovered = true;
          dispatchHumanHover(el, this.win, this.randomFn);
        }
        const rem = Math.max(150, Math.min(30000, Math.round(p.readyAt - now)));
        if (kind === 'continue') {
          this.setStatus('hudStatusHumanPacingWait', { secs: (rem / 1000).toFixed(1) });
        }
        this.emitState();
        return {
          action: 'wait',
          reason: 'human_pacing',
          kind,
          retryInMs: Math.min(rem, !p.hovered ? Math.max(150, Math.round(p.hoverAt - now)) : rem)
        };
      }

      // First sight of this candidate button: schedule natural human reaction + reading delay.
      // Avoid double-stacking burst delay on Continue (computeEffectiveContinueCooldownMs already paced it).
      let delayMs;
      if (kind === 'allow') {
        delayMs = this.pickHumanDelay(850, 1900, 0.14) + Math.round(this.getBurstExtraDelayMs(now) * 0.5);
      } else {
        const textLen = typeof latestText === 'string' ? latestText.length : 0;
        const readingBonus = Math.min(1400, Math.round(textLen * 0.9));
        const burstAdd = this.lastContinueClickAt > 0 ? 0 : Math.round(this.getBurstExtraDelayMs(now) * 0.5);
        delayMs = this.pickHumanDelay(1200, 2800, 0.15) + readingBonus + burstAdd;
      }
      const hoverOffset = Math.round(delayMs * (0.45 + this.nextRandom() * 0.2));
      this.pendingHumanAction = {
        kind,
        el,
        label: curLabel,
        createdAt: now,
        hoverAt: now + Math.max(200, hoverOffset),
        readyAt: now + delayMs,
        hovered: false
      };
      if (kind === 'continue') {
        this.setStatus('hudStatusHumanPacingWait', { secs: (delayMs / 1000).toFixed(1) });
      }
      this.emitState();
      return {
        action: 'wait',
        reason: 'human_pacing',
        kind,
        retryInMs: Math.max(150, Math.min(10000, hoverOffset))
      };
    }

    computeRecoveryStopSettleMs(isManual) {
      if (!this.settings.humanPacingEnabled) return STALL_STOP_SETTLE_MS;
      if (this.humanPreClickDelay) {
        return isManual ? this.pickHumanDelay(1500, 2400, 0) : this.pickHumanDelay(2200, 3800, 0.15);
      }
      return isManual ? this.pickRandomDelay(1500, 2400) : this.pickRandomDelay(2000, 3400);
    }

    computeRecoverySendSettleMs(isManual) {
      if (!this.settings.humanPacingEnabled) return STALL_SEND_SETTLE_MS;
      if (this.humanPreClickDelay) {
        return isManual ? this.pickHumanDelay(900, 1700, 0) : this.pickHumanDelay(1200, 2500, 0.15);
      }
      return isManual ? this.pickRandomDelay(900, 1700) : this.pickRandomDelay(1100, 2200);
    }

    tripBreaker(reasonCode, reason, reasonKey, reasonVars) {
      if (this.circuitBreaker.tripped && this.circuitBreaker.reasonCode === reasonCode) {
        return;
      }
      this.resetStallMonitor(true);
      const resolvedReason = reasonKey ? this.tr(reasonKey, reasonVars) : reason;
      this.circuitBreaker = {
        tripped: true,
        reasonCode,
        reasonKey: reasonKey || null,
        reasonVars: reasonVars || null,
        reason: resolvedReason
      };
      this.statusKey = null;
      this.statusVars = null;
      this.lastStatusText = this.tr('hudStatusBreaker', { reason: resolvedReason });
      this.stopSilentAudioKeepalive();
      this.addLog(`🛑 熔断触发: ${resolvedReason}`);
      this.emitToast(
        this.tr('hudToastBreakerTitle'),
        this.tr('hudToastBreakerDetail', { reason: resolvedReason }),
        'danger',
        5200
      );
      if (this.onBreakerTrip) {
        this.onBreakerTrip({
          reasonCode,
          reason: resolvedReason,
          notify: reasonCode !== 'emergency_stop' && Boolean(this.settings.stallAlertEnabled)
        });
      }
      this.emitState();
    }

    emergencyStop(opts) {
      const persist = !opts || opts.persist !== false;
      if (this.conversationKey && !this.isNonChatPage) {
        const cur = Object.assign({}, this.getCurrentChatOverride(), {
          emergencyStopped: true,
          updatedAt: this.safeNow()
        });
        this.chatOverrides[this.conversationKey] =
          typeof D.sanitizeChatOverride === 'function' ? D.sanitizeChatOverride(cur) : cur;
        if (persist) {
          this.persistChatOverrides();
        }
      }
      this.tripBreaker('emergency_stop', null, 'breakerReasonEmergency');
    }

    clearBreaker(logMsg, opts) {
      const prevCode = this.circuitBreaker.reasonCode;
      const persist = !opts || opts.persist !== false;
      if (
        prevCode === 'emergency_stop' &&
        this.conversationKey &&
        this.chatOverrides &&
        this.chatOverrides[this.conversationKey] &&
        this.chatOverrides[this.conversationKey].emergencyStopped
      ) {
        const nextEntry = Object.assign({}, this.chatOverrides[this.conversationKey]);
        delete nextEntry.emergencyStopped;
        if (typeof D.hasChatOverrideChanges === 'function' && D.hasChatOverrideChanges(nextEntry)) {
          nextEntry.updatedAt = this.safeNow();
          this.chatOverrides[this.conversationKey] = D.sanitizeChatOverride(nextEntry);
        } else {
          delete this.chatOverrides[this.conversationKey];
        }
        if (persist) {
          this.persistChatOverrides();
        }
      }
      this.resetStallMonitor(true);
      this.circuitBreaker = {
        tripped: false,
        reasonCode: null,
        reasonKey: null,
        reasonVars: null,
        reason: ''
      };
      if (prevCode === 'task_limit' || prevCode === 'stagnant_output' || prevCode === 'emergency_stop') {
        this.taskContinueCount = 0;
        this.stagnantCount = 0;
        this.lastContinueFingerprint = null;
        this.lastContinueContentFingerprint = null;
      }
      this.stallRecoveryCount = 0;
      this.stallRecoveryBaselineFp = null;
      this.consecutiveErrorCount = 0;
      this.errorContinueSendCount = 0;
      this.errorBranchCount = 0;
      this.lastErrorRecoverAt = 0;
      this.lastErrorTurnFp = null;
      this.lastEmptyTurnRecoverQuery = null;
      this.lastAutomatedQueryText = '';
      this.errorContinueFlow = null;
      this.errorBranchFlow = null;
      this.handledContinueTurns = typeof WeakSet === 'function' ? new WeakSet() : null;
      this.handledErrorContainers = typeof WeakSet === 'function' ? new WeakSet() : null;
      this.resetModelGuardState(true);
      this.modelSwitchFailures = 0;
      this.consecutiveModelReverts = 0;
      this.recentModelSwitchTimestamps = [];
      this.modelUnavailableCooldownUntil = 0;
      this.modelMismatchActive = false;
      this.modelDeferredNarrow = false;
      this.manualStopBlocked = false;
      this.manualStopAt = 0;
      this.manualStopTurnFp = null;
      this.manualStopUserQueryCount = 0;
      this.pendingPromptSendVerify = null;
      this.syncSilentAudioKeepalive();
      this.setStatus('hudStatusMonitoring');
      this.addLog(logMsg || '✅ 已解除熔断并重置本次任务计数');
      if (this.onBreakerClear) {
        this.onBreakerClear();
      }
      this.emitState();
    }

    onUserManualStop() {
      const now = this.safeNow();
      this.manualStopBlocked = true;
      this.manualStopAt = now;
      try {
        const roots = this.doc ? collectSearchRoots(this.doc.body || this.doc, []) : [];
        this.manualStopTurnFp = computeResponseFingerprint(getAssistantTurns(this.doc, roots));
        this.manualStopUserQueryCount = getUserQueries(this.doc, roots).length;
      } catch (_) {
        this.manualStopTurnFp = null;
        this.manualStopUserQueryCount = 0;
      }
      this.lastUserInteractionAt = now;
      this.missingChipContinue = null;
      this.errorContinueFlow = null;
      this.errorBranchFlow = null;
      this.pendingPromptSendVerify = null;
      this.resetStallMonitor(true);
      this.clickAttempts.clear();
      if (this.modelGuard && !this.modelGuard.manual) {
        this.modelGuard = null;
      }
      this.addLog('⏹️ 检测到用户手动停止，已暂停本轮自动继续（发送新消息后恢复）');
      this.emitState();
    }

    onUserManualPrompt() {
      const now = this.safeNow();
      this.manualStopBlocked = false;
      this.manualStopAt = 0;
      this.manualStopTurnFp = null;
      this.manualStopUserQueryCount = 0;
      this.pendingPromptSendVerify = null;
      this.markPromptSentGuard(now, 8000);
      this.resetStallMonitor(true);
      this.stallRecoveryCount = 0;
      this.stallRecoveryBaselineFp = null;
      this.modelSwitchFailures = 0;
      this.consecutiveModelReverts = 0;
      this.modelUnavailableCooldownUntil = 0;
      this.lastUserInteractionAt = now;
      if (this.modelGuard && !this.modelGuard.manual) {
        this.modelGuard = null;
      }
      this.suppressInitialContinueUntil = 0;
      this.initialStaleTurnFp = null;
      this.handoffAutoTriggeredFp = null;
      this.missingChipContinue = null;
      this.consecutiveErrorCount = 0;
      this.errorContinueSendCount = 0;
      this.errorBranchCount = 0;
      this.lastErrorRecoverAt = 0;
      this.lastErrorTurnFp = null;
      this.lastEmptyTurnRecoverQuery = null;
      this.errorContinueFlow = null;
      this.errorBranchFlow = null;
      this.handledContinueTurns = typeof WeakSet === 'function' ? new WeakSet() : null;
      this.handledErrorContainers = typeof WeakSet === 'function' ? new WeakSet() : null;
      this.taskContinueCount = 0;
      this.stagnantCount = 0;
      this.bgNoStopSinceAt = 0;
      this.bgNoStopTurnFp = null;
      this.lastContinueFingerprint = null;
      this.lastContinueContentFingerprint = null;
      this.lastAllowClickTurnFp = null;
      this.clickAttempts.clear();
      this.lastMutationAt = now;

      if (
        this.circuitBreaker.tripped &&
        (this.circuitBreaker.reasonCode === 'task_limit' ||
          this.circuitBreaker.reasonCode === 'stagnant_output')
      ) {
        this.clearBreaker('检测到新消息，自动重置单次任务继续计数');
      } else {
        this.addLog('💬 检测到用户发送新指令，本次继续计数已归零');
        this.emitState();
      }
    }

    onConversationChange(newUrl) {
      const prevUrl = this.lastUrl;
      const prevKey = this.conversationKey;
      const prevStallAlert = this.settings ? this.settings.stallAlertEnabled : true;
      const isNextNonChat = isNonChatGeminiUrl(newUrl);
      // Do NOT suppress continue when transitioning from fresh /app landing page into a brand-new /app/<id> chat
      const isFreshChatCreation = isFreshChatLandingUrl(prevUrl) && !isNextNonChat && !isFreshChatLandingUrl(newUrl);
      this.clearReusedSendButtonGuard();
      this.resetStallMonitor(true);
      this.resetModelGuardState(isFreshChatCreation);
      this.modelSwitchFailures = 0;
      this.consecutiveModelReverts = 0;
      this.recentModelSwitchTimestamps = [];
      this.modelUnavailableCooldownUntil = 0;
      this.thinkingLevelCooldownUntil = 0;
      if (!isFreshChatCreation) {
        this.lastModelVerifiedAt = 0;
        this.lastThinkingLevelVerifiedAt = 0;
      } else {
        // Brand-new chat just created from /app -> /app/<id>: shield in-flight first generation
        // from immediate model-menu popups or stall-stop clicks even if user switches tabs right away!
        this.markPromptSentGuard(this.safeNow(), 8000);
      }
      this.modelMismatchActive = false;
      this.modelDeferredNarrow = false;
      this.lastModelSuccessTurnFp = null;
      this.manualStopBlocked = false;
      this.manualStopAt = 0;
      this.manualStopTurnFp = null;
      this.manualStopUserQueryCount = 0;
      this.stallRecoveryCount = 0;
      this.stallRecoveryBaselineFp = null;
      this.lastUrl = newUrl;
      this.isNonChatPage = isNextNonChat;
      const nextKey =
        typeof D.extractConversationKey === 'function' ? D.extractConversationKey(newUrl) : null;
      const isFreshGemChatCreation = Boolean(
        !isNextNonChat &&
          prevKey &&
          nextKey &&
          prevKey.startsWith('gem:') &&
          prevKey.split(':').length === 2 &&
          nextKey.startsWith(`${prevKey}:`)
      );
      const shouldMigrateFreshOverride = Boolean(
        ((isFreshChatCreation && prevKey === 'landing') || isFreshGemChatCreation) &&
          nextKey &&
          nextKey !== prevKey &&
          this.chatOverrides &&
          this.chatOverrides[prevKey]
      );
      if (shouldMigrateFreshOverride) {
        const inherited = Object.assign({}, this.chatOverrides[prevKey], { updatedAt: this.safeNow() });
        const sanitizedInherited =
          typeof D.sanitizeChatOverride === 'function' ? D.sanitizeChatOverride(inherited) : inherited;
        this.chatOverrides[nextKey] = sanitizedInherited;
        delete this.chatOverrides[prevKey];
        if (this.pendingChatOverrideWrites && typeof this.pendingChatOverrideWrites.set === 'function') {
          const prevNext = this.pendingChatOverrideWrites.get(nextKey);
          this.pendingChatOverrideWrites.set(nextKey, {
            seq: ((prevNext && prevNext.seq) || 0) + 1,
            override: sanitizedInherited
          });
          if (prevKey !== 'landing') {
            const prevDraft = this.pendingChatOverrideWrites.get(prevKey);
            this.pendingChatOverrideWrites.set(prevKey, {
              seq: ((prevDraft && prevDraft.seq) || 0) + 1,
              override: null
            });
          }
        }
        this.conversationKey = nextKey;
        this.persistChatOverrides(prevKey);
      } else {
        // When user manually navigates away from /app to another existing chat, discard any stale
        // tab-local `landing` draft unless a handoff delivery is actively waiting on this tab.
        if (prevKey === 'landing' && nextKey !== 'landing' && !this.pendingNewChatHandoff && this.chatOverrides && this.chatOverrides.landing) {
          delete this.chatOverrides.landing;
        }
        this.conversationKey = nextKey;
      }

      this.recomputeEffectiveSettings();
      this.applyEffectiveSettingsSideEffects(prevStallAlert);

      this.suppressInitialContinueUntil =
        this.ignoreStaleInitialContinue && !isFreshChatCreation ? this.now() + 2000 : 0;
      this.initialStaleTurnFp = null;
      this.missingChipContinue = null;
      this.pendingPromptSendVerify = null;
      this.pendingHumanAction = null;
      this.consecutiveErrorCount = 0;
      this.errorContinueSendCount = 0;
      this.errorBranchCount = 0;
      this.lastErrorRecoverAt = 0;
      this.nextErrorRecoverCooldownMs = 0;
      this.lastErrorTurnFp = null;
      this.lastEmptyTurnRecoverQuery = null;
      this.errorContinueFlow = null;
      this.errorBranchFlow = null;
      this.handledFallbackTurnFps.clear();
      this.handledContinueTurns = typeof WeakSet === 'function' ? new WeakSet() : null;
      this.handledErrorContainers = typeof WeakSet === 'function' ? new WeakSet() : null;
      this.taskContinueCount = 0;
      this.stagnantCount = 0;
      this.bgNoStopSinceAt = 0;
      this.bgNoStopTurnFp = null;
      this.lastContinueFingerprint = null;
      this.lastContinueContentFingerprint = null;
      this.lastAllowClickTurnFp = null;
      this.clickAttempts.clear();
      const sameConversationKey = Boolean(prevKey && nextKey && prevKey === nextKey);
      if (!isFreshChatCreation) {
        this.pageAllowCount = 0;
        this.pageContinueCount = 0;
        this.isGenerating = false;
        this.detectedModel = '';
        this.detectedThinkingLevel = '';
        this.lastThinkingLevelVerifiedAt = 0;
        if (!sameConversationKey) {
          this.handoffFlow = null;
          this.handoffPromptActive = false;
          this.handoffDeferredTurns = 0;
          this.handoffDismissedForTurnCount = 0;
          this.handoffTurnCount = 0;
          this.handoffEstimatedTokens = 0;
          this.handoffPressurePct = 0;
          this.detectedHandoffMcpName = '';
          this.handoffAutoTriggeredFp = null;
          this.handoffNavigatedFp = null;
        }
        this._handoffMetricsCache = null;
        this.logs = [];
        this.setStatus('hudStatusMonitoring');
      }

      const nextOverride = this.getCurrentChatOverride();
      if (nextOverride && nextOverride.emergencyStopped === true) {
        if (!this.circuitBreaker.tripped || this.circuitBreaker.reasonCode !== 'emergency_stop') {
          this.tripBreaker('emergency_stop', null, 'breakerReasonEmergency');
          this.addLog(this.tr('logChatEmergencyRestored'));
          this.emitState();
        } else {
          this.emitState();
        }
        return;
      }

      if (
        this.circuitBreaker.tripped &&
        this.circuitBreaker.reasonCode !== 'daily_limit'
      ) {
        this.clearBreaker(this.tr('logChatChangedClearBreaker'), { persist: false });
      } else {
        this.emitState();
      }
    }

    findAllowCandidate(clickables) {
      const alwaysMatches = [];
      const singleMatches = [];

      const defaultAlways = this.settings.alwaysAllowKeywords || [];
      const customAlways = this.settings.customAlwaysAllowKeywords || [];
      const singleKws = this.settings.singleAllowKeywords || [];
      const denyKws = this.settings.denyBlacklistKeywords || [];

      for (const item of clickables) {
        if (this.clickedElements.has(item.el)) continue;
        if (hasClickedSiblingButton(item.el, this.clickedElements, this.clickAttempts)) continue;
        if (D.containsKeyword(item.label, denyKws)) continue;
        if (
          (MODIFY_OR_UNDO_BUTTON_RE && MODIFY_OR_UNDO_BUTTON_RE.test(item.label)) ||
          isResponseFeedbackToolbarButton(item.el) ||
          isInsideResponseFeedbackToolbar(item.el)
        ) {
          continue;
        }

        const lower = D.normalizeText(item.label);
        if (
          lower.includes('cookie') ||
          lower.includes('クッキー') ||
          lower.includes('notification') ||
          lower.includes('通知') ||
          lower.includes('microphone') ||
          lower.includes('マイク') ||
          lower.includes('camera') ||
          lower.includes('カメラ') ||
          lower.includes('location') ||
          lower.includes('位置') ||
          lower.includes('麦克风') ||
          lower.includes('麥克風') ||
          lower.includes('摄像头') ||
          lower.includes('攝影機')
        ) {
          continue;
        }

        const mAlways =
          D.matchButtonLabel(item.label, defaultAlways, {
            maxLen: 72,
            mode: 'exact_or_contains'
          }) ||
          D.matchButtonLabel(item.label, customAlways, {
            maxLen: 80,
            mode: 'exact_or_contains'
          });

        if (mAlways) {
          alwaysMatches.push({ item, match: mAlways, tier: 'always' });
          continue;
        }

        // Only explicit "Always allow" items may be clicked inside role="menu" dropdowns
        if (isInsideMenu(item.el)) continue;

        const mSingle = D.matchButtonLabel(item.label, singleKws, {
          maxLen: 56,
          mode: 'exact_or_prefix'
        });

        if (mSingle) {
          // Non-exact or generic single-word allow (e.g. "Allow", "同意", "允许", "Allow Desktop Commander")
          // requires sibling approval context (e.g. Deny / Cancel / Always Allow nearby)
          const singleKey = D.stripEdgePunctuation(mSingle.keyword);
          const needsSiblingContext = !mSingle.exact || GENERIC_SINGLE_ALLOW_SET.has(singleKey);
          if (!needsSiblingContext || hasSiblingApprovalContext(item.el, this.settings)) {
            singleMatches.push({ item, match: mSingle, tier: 'single' });
          }
        }
      }

      if (this.settings.preferAlwaysAllow && alwaysMatches.length > 0) {
        return alwaysMatches[alwaysMatches.length - 1];
      }
      if (!this.settings.preferAlwaysAllow && singleMatches.length > 0) {
        return singleMatches[singleMatches.length - 1];
      }
      if (alwaysMatches.length > 0) {
        return alwaysMatches[alwaysMatches.length - 1];
      }
      if (this.settings.fallbackSingleAllow && singleMatches.length > 0) {
        return singleMatches[singleMatches.length - 1];
      }
      return null;
    }

    getBgRetryPolicy(kind, currentCount) {
      const maxAttempts = this.doc && this.doc.hidden === true ? MAX_BG_HIDDEN_ATTEMPTS : MAX_BG_CLICK_ATTEMPTS;
      if (currentCount >= maxAttempts) return null;
      const baseDelay = kind === 'allow' ? BG_ALLOW_RETRY_DELAY_MS : BG_CONTINUE_RETRY_DELAY_MS;
      // Fast retry on attempt 2 (2.5s / 3.5s); late background-thaw retries on attempts 3-4 (12s / 15s)
      const delay = currentCount >= MAX_BG_CLICK_ATTEMPTS ? BG_LATE_RETRY_DELAY_MS + (currentCount - MAX_BG_CLICK_ATTEMPTS) * 3000 : baseDelay;
      return { delay, maxAttempts };
    }

    findBgRetryCandidate(kind, visibleSet, now) {
      if ((!isBackgroundOrUnfocused(this.doc, this.win) && this.cdpState !== 'active') || this.clickAttempts.size === 0) return null;
      for (const [el, entry] of this.clickAttempts.entries()) {
        if (!entry || entry.kind !== kind) continue;
        const policy = this.getBgRetryPolicy(kind, entry.count);
        if (!policy) continue;
        if (!visibleSet.has(el)) continue;
        if (now - entry.lastAttemptAt >= policy.delay) {
          return { el, entry, maxAttempts: policy.maxAttempts };
        }
      }
      return null;
    }

    getNextBgRetryDelayMs(visibleSet, now) {
      if ((!isBackgroundOrUnfocused(this.doc, this.win) && this.cdpState !== 'active') || this.clickAttempts.size === 0) return 0;
      let minRemaining = 0;
      for (const [el, entry] of this.clickAttempts.entries()) {
        if (!entry) continue;
        const policy = this.getBgRetryPolicy(entry.kind, entry.count);
        if (!policy) continue;
        if (!visibleSet.has(el)) continue;
        const rem = Math.max(100, policy.delay - (now - entry.lastAttemptAt));
        if (minRemaining === 0 || rem < minRemaining) {
          minRemaining = rem;
        }
      }
      return minRemaining;
    }

    hasVisibleMcpApprovalCard(clickables, turns, userQueries, now) {
      if (!Array.isArray(clickables) || clickables.length === 0) return false;
      const defaultAlways = this.settings.alwaysAllowKeywords || [];
      const customAlways = this.settings.customAlwaysAllowKeywords || [];
      const singleKws = this.settings.singleAllowKeywords || [];
      const denyKws = this.settings.denyBlacklistKeywords || [];
      const ts = typeof now === 'number' && Number.isFinite(now) ? now : this.safeNow();
      const curFp = Array.isArray(turns) && turns.length > 0 ? computeResponseFingerprint(turns) : '';
      const turnAdvancedAfterAllow = Boolean(
        this.lastAllowClickTurnFp && curFp && curFp !== this.lastAllowClickTurnFp && !isLatestTurnEmpty(turns)
      );
      const inAllowSettleWindow = Boolean(
        this.lastAllowClickAt > 0 && ts - this.lastAllowClickAt < MCP_APPROVAL_SETTLE_MS && !turnAdvancedAfterAllow
      );
      const bgOrCdpRetryActive = Boolean(isBackgroundOrUnfocused(this.doc, this.win) || this.cdpState === 'active');

      for (const item of clickables) {
        if (!item || !item.el) continue;
        if (item.el.getAttribute && item.el.getAttribute('aria-pressed') === 'true') continue;
        if (Array.isArray(turns) && turns.length > 0 && isInsideOlderTurn(item.el, turns)) continue;
        if (Array.isArray(userQueries) && userQueries.length > 0 && isBeforeLatestUserQuery(item.el, userQueries)) {
          continue;
        }
        if (
          (MODIFY_OR_UNDO_BUTTON_RE && MODIFY_OR_UNDO_BUTTON_RE.test(item.label)) ||
          isResponseFeedbackToolbarButton(item.el) ||
          isInsideResponseFeedbackToolbar(item.el)
        ) {
          continue;
        }

        const attemptEntry = this.clickAttempts && this.clickAttempts.get(item.el);
        const wasAlreadyHandled = Boolean(
          this.clickedElements.has(item.el) ||
            hasClickedSiblingButton(item.el, this.clickedElements, this.clickAttempts)
        );
        if (wasAlreadyHandled) {
          // Keep mutex active ONLY during the short post-click settle window or while a background/CDP retry is still pending
          if (inAllowSettleWindow) {
            return true;
          }
          if (
            bgOrCdpRetryActive &&
            !turnAdvancedAfterAllow &&
            attemptEntry &&
            attemptEntry.kind === 'allow' &&
            Boolean(this.getBgRetryPolicy('allow', attemptEntry.count)) &&
            ts - attemptEntry.lastAttemptAt < 18000
          ) {
            return true;
          }
          continue;
        }
        if (attemptEntry && attemptEntry.kind === 'allow') {
          if (inAllowSettleWindow) return true;
          continue;
        }
        if (!item.label || D.containsKeyword(item.label, denyKws)) continue;
        const lower = D.normalizeText(item.label);
        if (
          lower.includes('cookie') ||
          lower.includes('クッキー') ||
          lower.includes('notification') ||
          lower.includes('通知') ||
          lower.includes('microphone') ||
          lower.includes('マイク') ||
          lower.includes('camera') ||
          lower.includes('カメラ') ||
          lower.includes('location') ||
          lower.includes('位置') ||
          lower.includes('麦克风') ||
          lower.includes('麥克風') ||
          lower.includes('摄像头') ||
          lower.includes('攝影機')
        ) {
          continue;
        }
        if (
          D.matchButtonLabel(item.label, defaultAlways, { maxLen: 72, mode: 'exact_or_contains' }) ||
          D.matchButtonLabel(item.label, customAlways, { maxLen: 80, mode: 'exact_or_contains' })
        ) {
          return true;
        }
        if (isInsideMenu(item.el)) continue;
        const mSingle = D.matchButtonLabel(item.label, singleKws, {
          maxLen: 56,
          mode: 'exact_or_prefix'
        });
        if (mSingle) {
          const singleKey = D.stripEdgePunctuation(mSingle.keyword);
          const needsSiblingContext = !mSingle.exact || GENERIC_SINGLE_ALLOW_SET.has(singleKey);
          if (!needsSiblingContext || hasSiblingApprovalContext(item.el, this.settings)) {
            return true;
          }
        }
      }
      return false;
    }

    isMcpApprovalPending(clickables, now, turns, userQueries) {
      if (this.hasVisibleMcpApprovalCard(clickables, turns, userQueries, now)) return true;
      if (this.lastAllowClickAt > 0 && now - this.lastAllowClickAt < MCP_APPROVAL_SETTLE_MS) {
        const curFp = computeResponseFingerprint(turns);
        if (!curFp || isLatestTurnEmpty(turns) || curFp === this.lastAllowClickTurnFp) {
          return true;
        }
      }
      return false;
    }

    findContinueCandidate(clickables, turns, userQueries) {
      // Never auto-click Continue / Yes on pages without at least one assistant turn
      if (!Array.isArray(turns) || turns.length === 0) return null;
      const queries = Array.isArray(userQueries) ? userQueries : [];
      if (hasPendingUserQueryAfterLatestTurn(turns, queries)) return null;

      const defaultCont = this.settings.continueKeywords || [];
      const customCont = this.settings.customContinueKeywords || [];
      const denyKws = this.settings.denyBlacklistKeywords || [];
      const latestTurn = turns[turns.length - 1];
      const matches = [];

      for (const item of clickables) {
        if (this.clickedElements.has(item.el)) continue;
        if (isInsideMenu(item.el) || isInsideModalDialog(item.el)) continue;
        if (D.containsKeyword(item.label, denyKws)) continue;
        if (
          (MODIFY_OR_UNDO_BUTTON_RE && MODIFY_OR_UNDO_BUTTON_RE.test(item.label)) ||
          isResponseFeedbackToolbarButton(item.el) ||
          isInsideResponseFeedbackToolbar(item.el)
        ) {
          continue;
        }
        if (isInsideOlderTurn(item.el, turns)) continue;
        if (queries.length > 0 && isBeforeLatestUserQuery(item.el, queries)) continue;

        // Strict exact match for built-in continue keywords so normal follow-up chips
        // (e.g. "继续优化性能" / "Continue exploring options") are NEVER mis-clicked.
        const mDefault = D.matchButtonLabel(item.label, defaultCont, {
          maxLen: 36,
          mode: 'exact'
        });
        if (mDefault) {
          const matchedKey = D.stripEdgePunctuation(mDefault.keyword);
          // Protect generic affirmative words ("Yes", "确认", "好的") from clicking unrelated page controls,
          // surveys, or dialogs: must be an explicit Gemini follow-up chip or inside the latest assistant turn
          // AND must not have a negative sibling.
          if (GENERIC_AFFIRMATIVE_CONTINUE_SET.has(matchedKey)) {
            const isChipOrInLatestTurn =
              isFollowUpChipElement(item.el, item.label) ||
              Boolean(latestTurn && containsDeep(latestTurn, item.el));
            if (!isChipOrInLatestTurn || hasNegativeSiblingInGroup(item.el)) {
              continue;
            }
          }
          matches.push({
            item,
            match: mDefault,
            followUpCard: isFollowUpRecommendationCard(item.el, item.label, latestTurn)
          });
          continue;
        }

        const mCustom = D.matchButtonLabel(item.label, customCont, {
          maxLen: 80,
          mode: 'exact_or_contains'
        });

        if (mCustom) {
          matches.push({
            item,
            match: mCustom,
            followUpCard: isFollowUpRecommendationCard(item.el, item.label, latestTurn)
          });
          continue;
        }

        // Native Gemini single-option continuation bar (e.g. "继续收尾剩余改动..." + single [↳ Yes] button):
        // match cleanly without re-enabling bare "Yes" on arbitrary buttons or multi-option cards.
        if (isSingleOptionContinuationBar(item.el, item.label, latestTurn)) {
          matches.push({
            item,
            match: { keyword: item.label, exact: true },
            followUpCard: null
          });
        }
      }

      if (matches.length === 0) return null;
      for (let i = matches.length - 1; i >= 0; i--) {
        if (!matches[i].followUpCard) return matches[i];
      }
      return matches[matches.length - 1];
    }

    inspectVisibleButtons() {
      if (!this.doc) return [];
      const clickables = collectClickableElements(this.doc, this.win);
      const seenLabels = new Set();
      const out = [];
      // Traverse bottom-to-top so newest chat buttons (approval cards, Yes/继续 chips) appear first
      for (let i = clickables.length - 1; i >= 0; i--) {
        const item = clickables[i];
        const txt = item.label.replace(/\s+/g, ' ').trim();
        if (!txt || txt.length > 72) continue;
        const key = txt.toLowerCase();
        if (seenLabels.has(key)) continue;
        seenLabels.add(key);
        out.push({ text: txt, el: item.el });
        if (out.length >= 25) break;
      }
      return out;
    }

    addCustomKeyword(kind, text) {
      const cleaned = (text || '').trim();
      if (!cleaned) return false;
      if (kind === 'allow') {
        const next = D.parseKeywordInput(
          this.settings.customAlwaysAllowKeywords.concat([cleaned]).join('\n')
        );
        this.updateSettings({ customAlwaysAllowKeywords: next }, true);
        this.addLog(`➕ 已添加自定义允许词：「${cleaned}」`);
      } else {
        const next = D.parseKeywordInput(
          this.settings.customContinueKeywords.concat([cleaned]).join('\n')
        );
        this.updateSettings({ customContinueKeywords: next }, true);
        this.addLog(`➕ 已添加自定义继续词：「${cleaned}」`);
      }
      this.emitState();
      return true;
    }

    /**
     * Marks any currently visible continue candidates as already seen so restored/navigated
     * chats in background or secondary browser windows do not auto-click stale history chips.
     */
    markExistingContinueCandidatesSeen() {
      if (!this.doc) return 0;
      const searchRoots = collectSearchRoots(this.doc.body || this.doc, []);
      const turns = getAssistantTurns(this.doc, searchRoots);
      const userQueries = getUserQueries(this.doc, searchRoots);
      const now = typeof this.now === 'function' ? this.now() : Date.now();
      if (this.detectGenerating(searchRoots, turns, now, userQueries)) return 0;
      const initialFp = computeResponseFingerprint(turns);
      if (initialFp) {
        this.initialStaleTurnFp = initialFp;
      }
      const clickables = collectClickableElements(this.doc, this.win, searchRoots, {
        turns,
        settings: this.settings
      });
      let count = 0;
      let guard = 0;
      while (guard < 20) {
        guard += 1;
        const hit = this.findContinueCandidate(clickables, turns, userQueries);
        if (!hit) break;
        this.trackClicked(hit.item.el);
        count += 1;
      }
      return count;
    }


    scanOnce() {
      if (!this.doc) return { action: 'noop', reason: 'no_doc' };
      const engine = this;
      return withScanContext(this.doc, this.win, function () {
        return engine._scanOnceWithContext();
      });
    }

    _scanOnceWithContext() {
      if (!this.doc) return { action: 'noop', reason: 'no_doc' };

      const now = this.safeNow();
      this.sanitizeTimestamps(now);
      this.pruneDisconnectedTrackedNodes();
      this.boundTrackingSets(500);

      // SPA URL change check
      const currentHref = this.win && this.win.location ? this.win.location.href : this.lastUrl;
      if (currentHref && currentHref !== this.lastUrl) {
        this.onConversationChange(currentHref);
      }

      this.isNonChatPage = isNonChatGeminiUrl(currentHref || this.lastUrl);
      if (this.isNonChatPage) {
        this.isGenerating = false;
        this.resetStallMonitor(true);
        this.stopSilentAudioKeepalive();
        this.emitState();
        return { action: 'noop', reason: 'non_chat_page' };
      }

      this.ensureTodayStats();
      const searchRoots = collectSearchRoots(this.doc.body || this.doc, []);
      const turns = getAssistantTurns(this.doc, searchRoots);
      const userQueries = getUserQueries(this.doc, searchRoots);
      if (typeof this.refreshHandoffMetrics === 'function') {
        this.refreshHandoffMetrics(turns, userQueries, searchRoots);
      }
      const pendingUserQuery = hasPendingUserQueryAfterLatestTurn(turns, userQueries);
      this.isGenerating = this.detectGenerating(searchRoots, turns, now, userQueries);
      if (this.manualStopBlocked) {
        const currentFpForStop = computeResponseFingerprint(turns);
        const newQueryArrived = userQueries.length > this.manualStopUserQueryCount;
        const newGenerationResumed =
          this.isGenerating &&
          (now - this.manualStopAt >= 2500 ||
            (currentFpForStop && this.manualStopTurnFp && currentFpForStop !== this.manualStopTurnFp));
        if (newQueryArrived || newGenerationResumed) {
          this.manualStopBlocked = false;
          this.manualStopAt = 0;
          this.manualStopTurnFp = null;
          this.manualStopUserQueryCount = 0;
        }
      }
      if (this.isGenerating) {
        this.suppressInitialContinueUntil = 0;
        this.initialStaleTurnFp = null;
        this.missingChipContinue = null;
        this.errorContinueFlow = null;
        this.pendingPromptSendVerify = null;
      }

      // Emergency stop, anti-bot challenge & hard model-unavailable error block EVERYTHING (Allow, Continue & Recovery)
      if (
        this.circuitBreaker.tripped &&
        (this.circuitBreaker.reasonCode === 'emergency_stop' ||
          this.circuitBreaker.reasonCode === 'model_unavailable' ||
          this.circuitBreaker.reasonCode === 'anti_bot')
      ) {
        if (this.modelGuard && this.modelGuard.manual && this.modelGuard.inspectOnly) {
          const inspectRes = this.stepModelGuard(now, turns, searchRoots);
          if (inspectRes) return inspectRes;
        }
        this.detectCurrentModelInfo(searchRoots);
        this.resetStallMonitor(true);
        this.emitState();
        return { action: 'blocked', reason: this.circuitBreaker.reasonCode };
      }

      // Allow an explicit user-triggered "Resume Now" (manual force-recovery) to finish even if auto-monitoring is paused
      if (this.stallRecovery && this.stallRecovery.manual) {
        const manualRes = this.stepStallRecovery(now, turns, searchRoots, {
          stalled: false,
          elapsedMs: this.stallElapsedMs,
          fp: this.stallFingerprint,
          recovering: true
        });
        if (manualRes) return manualRes;
      }

      // Allow an explicit user-triggered model detection or manual switch to finish even if auto-monitoring is paused
      if (this.modelGuard && this.modelGuard.manual) {
        const manualModelRes = this.stepModelGuard(now, turns, searchRoots);
        if (manualModelRes) return manualModelRes;
      }

      // Allow manual handoff or explicit manual fresh-chat handoff delivery to finish even if auto-monitoring is paused
      if (
        ((this.handoffFlow && this.handoffFlow.manual) ||
          (this.pendingNewChatHandoff && this.pendingNewChatHandoff.manual)) &&
        typeof this.stepHandoffFlow === 'function'
      ) {
        const manualHandoffRes = this.stepHandoffFlow(now, turns, searchRoots, userQueries);
        if (manualHandoffRes) return manualHandoffRes;
      }

      if (!this.settings.enabled) {
        this.detectCurrentModelInfo(searchRoots);
        this.resetStallMonitor(true);
        this.stopSilentAudioKeepalive();
        this.emitState();
        return { action: 'noop', reason: 'disabled' };
      }

      if (this.silentAudio) {
        const wantAudio = Boolean(
          this.settings.enabled &&
            this.settings.backgroundMode &&
            this.settings.silentAudioKeepalive &&
            !this.isNonChatPage &&
            !(this.circuitBreaker && this.circuitBreaker.tripped)
        );
        if (wantAudio !== this.silentAudio.wanted) {
          this.syncSilentAudioKeepalive();
        }
      }

      const clickables = collectClickableElements(this.doc, this.win, searchRoots, {
        turns,
        settings: this.settings
      });
      const visibleSet = new Set(clickables.map((c) => c.el));
      const connectingText = this.detectConnectingStatus(searchRoots, turns, userQueries);
      const isWaiting = Boolean(this.isGenerating || connectingText);

      // Prune clicked elements that are no longer visible/mounted so Angular-recycled
      // DOM buttons can be clicked again in subsequent prompts without double-clicking live ones.
      if (this.clickedElements.size > 0) {
        for (const prevEl of Array.from(this.clickedElements)) {
          if (!visibleSet.has(prevEl)) {
            this.clickedElements.delete(prevEl);
          }
        }
      }
      if (this.clickAttempts.size > 0) {
        for (const prevEl of Array.from(this.clickAttempts.keys())) {
          if (!visibleSet.has(prevEl)) {
            this.clickAttempts.delete(prevEl);
          }
        }
      }

      // 0. Anti-Bot / Unusual Traffic / CAPTCHA instant circuit breaker (halts BEFORE any Allow or Continue click!)
      const antiBotHit = this.detectAntiBotChallenge(turns, searchRoots);
      if (antiBotHit) {
        this.pendingHumanAction = null;
        this.missingChipContinue = null;
        this.addLog(this.tr('logAntiBotTripped', { kw: antiBotHit }));
        this.tripBreaker('anti_bot', null, 'breakerReasonAntiBot');
        return { action: 'tripped', reason: 'anti_bot', keyword: antiBotHit };
      }

      // 1. Check MCP Permission Allow first (works even while Gemini turn is paused mid-generation!)
      if (this.settings.autoAllow) {
        const allowElapsed = now - this.lastAllowClickAt;
        const effectiveAllowCooldown =
          this.lastAllowClickAt > 0
            ? Math.max(this.settings.allowCooldownMs, this.nextAllowCooldownMs || this.settings.allowCooldownMs)
            : 0;
        if (allowElapsed >= effectiveAllowCooldown) {
          const allowHit = this.findAllowCandidate(clickables);
          if (allowHit) {
            const allowPaceWait = this.stepHumanPreClickDelay('allow', allowHit.item.el, now, '');
            if (allowPaceWait) {
              return allowPaceWait;
            }
            this.trackClicked(allowHit.item.el);
            this.trackClickAttempt(allowHit.item.el, {
              kind: 'allow',
              count: 1,
              lastAttemptAt: now,
              label: allowHit.item.label,
              tier: allowHit.tier
            });
            this.lastAllowClickAt = now;
            this.lastAllowClickTurnFp = computeResponseFingerprint(turns);
            this.recordAutomatedAction(now);
            this.nextAllowCooldownMs = this.computeEffectiveAllowCooldownMs(now);
            this.pageAllowCount += 1;
            this.stats.allowCount += 1;
            this.resetStallMonitor(true);
            if (this.onStatsSave) this.onStatsSave(this.stats, { allow: 1 });
            this.clickFn(allowHit.item.el, this.win, 1, this.randomFn);
            invalidateScanContext();
            const isBgNow = isBackgroundOrUnfocused(this.doc, this.win);
            let allowAlreadyTookEffect = false;
            if (isBgNow) {
              const postAllowRoots = collectSearchRoots(this.doc.body || this.doc, []);
              const postAllowQueries = getUserQueries(this.doc, postAllowRoots);
              allowAlreadyTookEffect = Boolean(
                !allowHit.item.el.isConnected ||
                  isNodeDisabled(allowHit.item.el) ||
                  !isElementVisible(allowHit.item.el, this.win, this.doc, { relaxHiddenLayout: true }) ||
                  postAllowQueries.length > userQueries.length ||
                  isBeforeLatestUserQuery(allowHit.item.el, postAllowQueries)
              );
              if (allowAlreadyTookEffect) {
                this.clickAttempts.delete(allowHit.item.el);
              } else {
                this.triggerMainWorldClick(allowHit.item.el, 1, 'allow', allowHit.item.label);
              }
            }
            const tag = allowHit.tier === 'always' ? '始终允许' : '允许';
            const bgTag = isBgNow ? ' [后台]' : '';
            this.setStatus('hudStatusClickedAllow', { label: allowHit.item.label });
            this.addLog(`✅ 自动点击[${tag}]${bgTag}：「${allowHit.item.label}」`);
            this.emitToast(
              this.tr('hudToastAllowTitle'),
              this.tr('hudToastAllowDetail', { label: allowHit.item.label }),
              'info',
              3200
            );
            this.emitState();
            return {
              action: 'clicked_allow',
              tier: allowHit.tier,
              label: allowHit.item.label,
              element: allowHit.item.el,
              pendingRetryInMs: (isBgNow || this.cdpState === 'active') && !allowAlreadyTookEffect ? BG_ALLOW_RETRY_DELAY_MS : 0
            };
          }

          // Background click safety retry: if a previously clicked permission button failed to dismiss while hidden
          const allowRetry = this.findBgRetryCandidate('allow', visibleSet, now);
          if (allowRetry) {
            allowRetry.entry.count += 1;
            allowRetry.entry.lastAttemptAt = now;
            this.lastAllowClickAt = now;
            this.lastAllowClickTurnFp = computeResponseFingerprint(turns);
            this.recordAutomatedAction(now);
            this.nextAllowCooldownMs = this.computeEffectiveAllowCooldownMs(now);
            this.resetStallMonitor(true);
            this.clickFn(allowRetry.el, this.win, allowRetry.entry.count, this.randomFn);
            invalidateScanContext();
            const postAllowRetryRoots = collectSearchRoots(this.doc.body || this.doc, []);
            const postAllowRetryQueries = getUserQueries(this.doc, postAllowRetryRoots);
            const allowRetryAlreadyTookEffect = Boolean(
              !allowRetry.el.isConnected ||
                isNodeDisabled(allowRetry.el) ||
                !isElementVisible(allowRetry.el, this.win, this.doc, { relaxHiddenLayout: true }) ||
                postAllowRetryQueries.length > userQueries.length ||
                isBeforeLatestUserQuery(allowRetry.el, postAllowRetryQueries)
            );
            if (allowRetryAlreadyTookEffect) {
              this.clickAttempts.delete(allowRetry.el);
            }
            const mainWorldEscalated = allowRetryAlreadyTookEffect
              ? false
              : this.triggerMainWorldClick(
                  allowRetry.el,
                  allowRetry.entry.count,
                  'allow',
                  allowRetry.entry.label
                );
            const maxRetry = allowRetry.maxAttempts || MAX_BG_CLICK_ATTEMPTS;
            this.setStatus('hudStatusRetryClick', {
              label: allowRetry.entry.label,
              attempt: allowRetry.entry.count,
              max: maxRetry
            });
            this.addLog(
              mainWorldEscalated
                ? this.tr('logMainWorldRetry', {
                    label: allowRetry.entry.label,
                    attempt: allowRetry.entry.count,
                    max: maxRetry
                  })
                : `🔁 后台重试点击允许：「${allowRetry.entry.label}」 (${allowRetry.entry.count}/${maxRetry})`
            );
            this.emitState();
            return {
              action: 'retried_allow',
              tier: allowRetry.entry.tier,
              label: allowRetry.entry.label,
              attempt: allowRetry.entry.count,
              mainWorldEscalated,
              element: allowRetry.el,
              pendingRetryInMs: allowRetryAlreadyTookEffect ? 0 : this.getNextBgRetryDelayMs(visibleSet, now)
            };
          }
        } else {
          const pendingAllow = this.findAllowCandidate(clickables);
          if (pendingAllow) {
            this.emitState();
            const rawWait = effectiveAllowCooldown - allowElapsed;
            const safeRetry = Number.isFinite(rawWait) ? Math.max(100, Math.min(60000, Math.round(rawWait))) : 500;
            return {
              action: 'wait',
              reason: 'allow_cooldown',
              retryInMs: safeRetry
            };
          }
        }
      }

      // MCP Approval Mutex: while an MCP permission card is present in DOM or settling right after click,
      // pause error resend & auto-continue so authorization never races with duplicate prompts or FollowUps.
      const mcpApprovalPending = this.isMcpApprovalPending(clickables, now, turns, userQueries);
      const mcpApprovalRetryMs =
        this.lastAllowClickAt > 0 && now - this.lastAllowClickAt < MCP_APPROVAL_SETTLE_MS
          ? Math.max(250, Math.min(1000, MCP_APPROVAL_SETTLE_MS - (now - this.lastAllowClickAt)))
          : 600;

      // Track connection / generation stall timeout (auto-recovers via stop + "继续", or fires desktop alert)
      const stallInfo = this.updateStallMonitor(now, turns, isWaiting, connectingText);
      const recoverResult = this.stepStallRecovery(now, turns, searchRoots, stallInfo);
      if (recoverResult) {
        return recoverResult;
      }
      this.maybeTriggerStallAlert(now, stallInfo);

      // If a cancel-generation confirmation modal is still open (e.g. after recovery timed out or user clicked Stop),
      // pause idle automation so we never type/send or switch models behind the modal overlay.
      if (findCancelGenerationDialog(this.doc, this.win, searchRoots)) {
        this.emitState();
        return { action: 'wait', reason: 'cancel_dialog_open', retryInMs: 800 };
      }

      if (
        this.suppressInitialContinueUntil > 0 &&
        now < this.suppressInitialContinueUntil &&
        !this.initialStaleTurnFp &&
        !this.isGenerating &&
        turns.length > 0
      ) {
        const snapFp = computeResponseFingerprint(turns);
        if (snapFp) this.initialStaleTurnFp = snapFp;
      }

      const userStoppedNoticeEarly = hasUserStoppedResponseNotice(
        this.doc,
        this.win,
        searchRoots,
        turns,
        userQueries
      );

      // Auto-summarize & handoff flow (handles pending new-chat handoff delivery & active/auto handoff)
      if (typeof this.stepHandoffFlow === 'function') {
        const handoffRes = this.stepHandoffFlow(now, turns, searchRoots, userQueries, {
          mcpApprovalPending,
          isWaiting,
          userStoppedNotice: userStoppedNoticeEarly
        });
        if (handoffRes) {
          return handoffRes;
        }
      }

      // Post-send 1.2s verification: if an automated prompt ("继续" etc.) is still sitting unsent in composer, retry send cleanly
      if (!isWaiting && !mcpApprovalPending && this.pendingPromptSendVerify) {
        const sendRetryRes = this.stepPendingPromptSendVerify(now, turns, searchRoots, userQueries);
        if (sendRetryRes) {
          return sendRetryRes;
        }
      }

      // If a model switch verification is actively in progress, advance it first so
      // model-switch snackbar errors (e.g. "reached your limit for Pro") are attributed to model_unavailable.
      if (!isWaiting && !pendingUserQuery && !mcpApprovalPending && this.modelGuard) {
        const activeModelResult = this.stepModelGuard(now, turns, searchRoots);
        if (activeModelResult) {
          return activeModelResult;
        }
      }

      // Layer A: Hard Quota / Rate-limit Detection (always trips immediately before any error retry)
      if (!this.circuitBreaker.tripped) {
        const earlyQuotaHit = this.detectQuotaOrError(turns, searchRoots, userQueries);
        if (earlyQuotaHit) {
          this.tripBreaker('quota_error', null, 'breakerReasonQuotaError', { kw: earlyQuotaHit });
          return { action: 'tripped', reason: 'quota_error', keyword: earlyQuotaHit };
        }
      }

      const userStoppedNotice = hasUserStoppedResponseNotice(
        this.doc,
        this.win,
        searchRoots,
        turns,
        userQueries
      );

      // 1.4 Smart Transient Error Auto-Recovery & Optional >10 Auto-Branch
      if (
        !(this.manualStopBlocked || userStoppedNotice) &&
        (!isWaiting || this.errorBranchFlow || this.errorContinueFlow)
      ) {
        if (mcpApprovalPending) {
          const activeErrDuringApproval =
            this.errorBranchFlow ||
            this.errorContinueFlow ||
            (this.settings.autoErrorRecoverEnabled &&
              !this.circuitBreaker.tripped &&
              this.detectTransientError(turns, searchRoots, userQueries));
          if (activeErrDuringApproval) {
            this.setStatus('hudStatusMcpApprovalWait');
            this.emitState();
            return {
              action: 'wait',
              reason: 'mcp_approval_pending',
              retryInMs: mcpApprovalRetryMs,
              pendingRetryInMs: this.getNextBgRetryDelayMs(visibleSet, now)
            };
          }
        } else {
          const errorRecoverResult = this.stepErrorRecovery(now, turns, searchRoots, userQueries);
          if (errorRecoverResult) {
            return errorRecoverResult;
          }
        }
      }

      // 1.5 Default Model Lock & Auto-Switch Guard (runs when idle, BEFORE Auto-Continue)
      if (!isWaiting && !pendingUserQuery && !mcpApprovalPending) {
        const modelResult = this.stepModelGuard(now, turns, searchRoots);
        if (modelResult) {
          return modelResult;
        }
      } else {
        this.detectCurrentModelInfo(searchRoots);
      }

      // 2. Check Auto-Continue (strictly guarded by 6-layer anti-quota-burn circuit breaker)
      if (!this.settings.autoContinue) {
        this.emitState();
        return {
          action: 'noop',
          reason: 'auto_continue_off',
          pendingRetryInMs: this.getNextBgRetryDelayMs(visibleSet, now)
        };
      }

      if (this.circuitBreaker.tripped) {
        this.emitState();
        return { action: 'blocked', reason: this.circuitBreaker.reasonCode };
      }

      // Layer A: Quota / Rate-limit / Error Detection
      const quotaHit = this.detectQuotaOrError(turns, searchRoots, userQueries);
      if (quotaHit) {
        this.tripBreaker('quota_error', null, 'breakerReasonQuotaError', { kw: quotaHit });
        return { action: 'tripped', reason: 'quota_error', keyword: quotaHit };
      }

      // Layer B: Wait for streaming to finish + DOM settle + pending user query
      if (this.isGenerating || connectingText) {
        let retryInMs = 0;
        if (this.doc && isBackgroundOrUnfocused(this.doc, this.win) && this.bgNoStopSinceAt > 0) {
          const graceMs = Math.max(2200, this.settings.idleSettleMs);
          const rawGrace = graceMs - (now - this.bgNoStopSinceAt);
          retryInMs = Number.isFinite(rawGrace) ? Math.max(250, Math.min(30000, Math.round(rawGrace))) : 500;
        }
        this.emitState();
        return {
          action: 'wait',
          reason: this.isGenerating ? 'generating' : 'connecting',
          connectingText: connectingText || undefined,
          retryInMs,
          pendingRetryInMs: this.getNextBgRetryDelayMs(visibleSet, now)
        };
      }
      if (this.manualStopBlocked || userStoppedNotice) {
        this.missingChipContinue = null;
        for (const [prevEl, entry] of Array.from(this.clickAttempts.entries())) {
          if (entry && entry.kind === 'continue') {
            this.clickAttempts.delete(prevEl);
          }
        }
        this.emitState();
        return {
          action: 'noop',
          reason: 'user_stopped_response'
        };
      }
      if (pendingUserQuery) {
        this.missingChipContinue = null;
        for (const [prevEl, entry] of Array.from(this.clickAttempts.entries())) {
          if (entry && entry.kind === 'continue') {
            this.clickAttempts.delete(prevEl);
          }
        }
        this.emitState();
        return {
          action: 'wait',
          reason: 'pending_user_query',
          retryInMs: 800,
          pendingRetryInMs: this.getNextBgRetryDelayMs(visibleSet, now)
        };
      }
      // Advance an in-progress missing-chip send BEFORE idleSettleMs so composer DOM mutations
      // caused by filling "继续" never stall or reset our own send step.
      if (this.missingChipContinue && this.missingChipContinue.phase === 'sending') {
        const sendingRes = this.stepMissingChipContinue(now, turns, searchRoots, userQueries);
        if (sendingRes) {
          return sendingRes;
        }
      }
      if (this.lastMutationAt > 0 && now - this.lastMutationAt < this.settings.idleSettleMs) {
        this.emitState();
        const rawSettle = this.settings.idleSettleMs - (now - this.lastMutationAt);
        const safeRetry = Number.isFinite(rawSettle) ? Math.max(150, Math.min(30000, Math.round(rawSettle))) : 300;
        return {
          action: 'wait',
          reason: 'settling',
          retryInMs: safeRetry
        };
      }

      // MCP Approval Mutex: never fire Auto-Continue / BG continue retries / missing-chip continue while an MCP card is active or settling
      if (mcpApprovalPending) {
        const pendingContRetry = this.findBgRetryCandidate('continue', visibleSet, now);
        const pendingContHit = this.findContinueCandidate(clickables, turns, userQueries);
        if (pendingContRetry || pendingContHit || this.missingChipContinue) {
          this.setStatus('hudStatusMcpApprovalWait');
          this.emitState();
          return {
            action: 'wait',
            reason: 'mcp_approval_pending',
            retryInMs: mcpApprovalRetryMs,
            pendingRetryInMs: this.getNextBgRetryDelayMs(visibleSet, now)
          };
        }
        this.emitState();
        return {
          action: 'noop',
          reason: 'no_continue_candidate',
          pendingRetryInMs: this.getNextBgRetryDelayMs(visibleSet, now)
        };
      }

      // Global Anti-Spam Continue Breaker / Zero-Reply Dead-Branch Auto-Branch:
      // If the conversation already ends with 2+ consecutive continue prompts that yielded NO substantive reply:
      // - If user opted in to autoBranchOnRepeatedError (and this is not an untouched old chat), auto-branch / open fresh chat!
      // - Otherwise trip stagnant_output breaker immediately so it never spams 10–20 continues.
      const unproductiveTrailing = countUnproductiveTrailingContinues(turns, userQueries, this.settings);
      if (unproductiveTrailing >= 2) {
        this.missingChipContinue = null;
        this.pendingPromptSendVerify = null;
        for (const [prevEl, entry] of Array.from(this.clickAttempts.entries())) {
          if (entry && entry.kind === 'continue') {
            this.clickAttempts.delete(prevEl);
          }
        }
        const curDeadFp = computeResponseFingerprint(turns);
        const isStaleHistoryChat = Boolean(
          (this.suppressInitialContinueUntil > 0 && now < this.suppressInitialContinueUntil) ||
            (this.initialStaleTurnFp && curDeadFp && curDeadFp === this.initialStaleTurnFp)
        );
        if (
          this.settings.autoBranchOnRepeatedError &&
          !isStaleHistoryChat &&
          typeof this.triggerZeroReplyBranchOrFreshChat === 'function'
        ) {
          const branchRes = this.triggerZeroReplyBranchOrFreshChat(
            now,
            turns,
            searchRoots,
            userQueries,
            unproductiveTrailing
          );
          if (branchRes) {
            return branchRes;
          }
        }
        this.stagnantCount += 1;
        this.tripBreaker('stagnant_output', null, 'breakerReasonStagnant');
        return { action: 'tripped', reason: 'stagnant_output' };
      }

      // Empty-Turn & Duplicate-Send Guard: an aborted turn with no assistant text must NOT trigger continue retries or clicks
      if (isLatestTurnEmpty(turns)) {
        this.missingChipContinue = null;
        for (const [prevEl, entry] of Array.from(this.clickAttempts.entries())) {
          if (entry && entry.kind === 'continue') {
            this.clickAttempts.delete(prevEl);
          }
        }
        const emptyContHit = this.findContinueCandidate(clickables, turns, userQueries);
        if (emptyContHit || hasConsecutiveDuplicateUserQuery(userQueries)) {
          this.setStatus('hudStatusEmptyTurnGuard');
          this.addLog('🛡️ 检测到空回合中断，已拦截自动继续/重复发送');
          this.emitState();
          return {
            action: 'skipped',
            reason: hasConsecutiveDuplicateUserQuery(userQueries)
              ? 'duplicate_empty_turn_guard'
              : 'empty_turn_guard'
          };
        }
        this.emitState();
        return {
          action: 'noop',
          reason: 'empty_turn_guard',
          pendingRetryInMs: this.getNextBgRetryDelayMs(visibleSet, now)
        };
      }

      // Background click safety retry for Continue button that failed to dismiss while tab was hidden
      const currentFp = computeResponseFingerprint(turns);
      for (const [prevEl, entry] of Array.from(this.clickAttempts.entries())) {
        if (!entry || entry.kind !== 'continue') continue;
        const fpAdvanced = Boolean(entry.fingerprint && currentFp && currentFp !== entry.fingerprint);
        const queryCountAdvanced =
          typeof entry.userQueryCount === 'number' && userQueries.length > entry.userQueryCount;
        const staleTurn = isInsideOlderTurn(prevEl, turns) || isBeforeLatestUserQuery(prevEl, userQueries);
        if (fpAdvanced || queryCountAdvanced || staleTurn) {
          // Previous continue click already submitted a query or produced new output; clear retry record
          this.clickAttempts.delete(prevEl);
          if (fpAdvanced) {
            this.clickedElements.delete(prevEl);
          }
        }
      }
      const contRetry = this.findBgRetryCandidate('continue', visibleSet, now);
      if (contRetry) {
        contRetry.entry.count += 1;
        contRetry.entry.lastAttemptAt = now;
        this.lastContinueClickAt = now;
        this.resetStallMonitor(true);
        this.clickFn(contRetry.el, this.win, contRetry.entry.count, this.randomFn);
        invalidateScanContext();
        const postRetryRoots = collectSearchRoots(this.doc.body || this.doc, []);
        const postRetryQueries = getUserQueries(this.doc, postRetryRoots);
        const retryAlreadyTookEffect = Boolean(
          !contRetry.el.isConnected ||
            !isElementVisible(contRetry.el, this.win, this.doc, { relaxHiddenLayout: true }) ||
            postRetryQueries.length > userQueries.length ||
            isBeforeLatestUserQuery(contRetry.el, postRetryQueries) ||
            findStopButton(this.doc, this.win, postRetryRoots, false)
        );
        if (retryAlreadyTookEffect) {
          this.clickAttempts.delete(contRetry.el);
        }
        const mainWorldEscalated = retryAlreadyTookEffect
          ? false
          : this.triggerMainWorldClick(
              contRetry.el,
              contRetry.entry.count,
              'continue',
              contRetry.entry.label,
              { prevQueryCount: userQueries.length }
            );
        const maxRetry = contRetry.maxAttempts || MAX_BG_CLICK_ATTEMPTS;
        this.setStatus('hudStatusRetryClick', {
          label: contRetry.entry.label,
          attempt: contRetry.entry.count,
          max: maxRetry
        });
        this.addLog(
          mainWorldEscalated
            ? this.tr('logMainWorldRetry', {
                label: contRetry.entry.label,
                attempt: contRetry.entry.count,
                max: maxRetry
              })
            : `🔁 后台重试点击继续：「${contRetry.entry.label}」 (${contRetry.entry.count}/${maxRetry})`
        );
        this.emitState();
        return {
          action: 'retried_continue',
          label: contRetry.entry.label,
          attempt: contRetry.entry.count,
          mainWorldEscalated,
          element: contRetry.el,
          pendingRetryInMs: retryAlreadyTookEffect ? 0 : this.getNextBgRetryDelayMs(visibleSet, now)
        };
      }

      // Find candidate first so we don't prematurely trip limits when there is no continue button!
      const contHit = this.findContinueCandidate(clickables, turns, userQueries);
      if (!contHit) {
        const missingChipRes = this.stepMissingChipContinue(now, turns, searchRoots, userQueries);
        if (missingChipRes) {
          return missingChipRes;
        }
        this.emitState();
        return {
          action: 'noop',
          reason: 'no_continue_candidate',
          pendingRetryInMs: this.getNextBgRetryDelayMs(visibleSet, now)
        };
      }
      this.missingChipContinue = null;

      if (this.suppressInitialContinueUntil > 0 && now < this.suppressInitialContinueUntil) {
        this.trackClicked(contHit.item.el);
        const staleFp = computeResponseFingerprint(turns);
        if (staleFp) this.initialStaleTurnFp = staleFp;
        this.emitState();
        return { action: 'noop', reason: 'initial_stale_continue_ignored' };
      }

      // FollowUp Recommendation Card Isolation: do not chain-click <FollowUp> suggestion cards unless explicitly enabled
      if (contHit.followUpCard && !this.settings.autoClickFollowUpCards) {
        this.trackClicked(contHit.item.el);
        this.setStatus('hudStatusSkippedFollowUp');
        this.addLog(`🛡️ 检测到推荐建议卡片，已交回人工确认：「${contHit.item.label}」`);
        this.emitState();
        return {
          action: 'skipped',
          reason: 'followup_card_isolated',
          label: contHit.item.label
        };
      }

      // High-Risk Action Gate: pause auto-continue when button card or proposed action mentions git commit/push/delete/publish/etc.
      const riskHit = detectHighRiskAction(contHit.item.el, contHit.item.label, turns, this.settings);
      if (riskHit) {
        this.trackClicked(contHit.item.el);
        this.setStatus('hudStatusSkippedHighRisk', { kw: riskHit.keyword });
        this.addLog(`⚠️ 检测到高风险操作「${riskHit.keyword}」，已暂停自动续跑等待人工确认`);
        this.emitToast(
          this.tr('hudToastHighRiskTitle'),
          this.tr('hudToastHighRiskDetail', { kw: riskHit.keyword }),
          'warn',
          4800
        );
        this.emitState();
        return {
          action: 'skipped',
          reason: 'high_risk_action',
          keyword: riskHit.keyword,
          source: riskHit.source,
          label: contHit.item.label
        };
      }

      // Layer C: Per-task cap
      if (this.taskContinueCount >= this.settings.maxContinuesPerTask) {
        this.tripBreaker('task_limit', null, 'breakerReasonTaskLimit', {
          task: this.taskContinueCount,
          max: this.settings.maxContinuesPerTask
        });
        return { action: 'tripped', reason: 'task_limit' };
      }

      // Layer D: Daily cap (0 = unlimited, user can set a positive cap at any time)
      if (this.settings.dailyContinueLimit > 0 && this.stats.continueCount >= this.settings.dailyContinueLimit) {
        this.tripBreaker('daily_limit', null, 'breakerReasonDailyLimit', {
          daily: this.stats.continueCount,
          cap: this.settings.dailyContinueLimit
        });
        return { action: 'tripped', reason: 'daily_limit' };
      }

      // Layer E: Cooldown (with randomized human-like pacing jitter & anti-burst protection)
      const effectiveContinueCooldown =
        this.lastContinueClickAt > 0
          ? Math.max(this.settings.continueCooldownMs, this.nextContinueCooldownMs || this.settings.continueCooldownMs)
          : 0;
      if (this.lastContinueClickAt > 0 && now - this.lastContinueClickAt < effectiveContinueCooldown) {
        this.emitState();
        const rawCooldown = effectiveContinueCooldown - (now - this.lastContinueClickAt);
        const safeRetry = Number.isFinite(rawCooldown) ? Math.max(150, Math.min(60000, Math.round(rawCooldown))) : 1000;
        return {
          action: 'wait',
          reason: 'cooldown',
          retryInMs: safeRetry
        };
      }

      // Layer F: Completion cue guard (overridden by truncation cues, explicit continue-generating button, or follow-up prompt cues)
      if (this.settings.stopOnCompletionCues) {
        const latestText = getLatestResponseText(turns);
        if (latestText) {
          const tail = latestText.slice(-500);
          const doneCue = D.containsKeyword(
            tail,
            (this.settings.completionCueKeywords || []).concat(this.settings.customCompletionCueKeywords || [])
          );
          const truncCue = D.containsKeyword(
            tail,
            (this.settings.truncationCueKeywords || []).concat(this.settings.customTruncationCueKeywords || [])
          );
          const isExplicitTruncBtn = EXPLICIT_TRUNCATION_CONTINUE_SET.has(
            D.stripEdgePunctuation(contHit.item.label)
          );
          const isFollowUpChip = isFollowUpChipElement(contHit.item.el, contHit.item.label);
          const hasFollowupOverride = Boolean(
            isExplicitTruncBtn ||
              D.containsKeyword(tail, STRONG_FOLLOWUP_PROMPT_CUES) ||
              (isFollowUpChip && D.containsKeyword(tail, FOLLOWUP_PROMPT_OVERRIDE_CUES))
          );
          if (doneCue && !truncCue && !hasFollowupOverride) {
            this.trackClicked(contHit.item.el);
            this.setStatus('hudStatusSkippedCompletion', { cue: doneCue });
            this.addLog(`🛡️ 检测到完工信号「${doneCue}」，跳过点击「${contHit.item.label}」`);
            this.emitState();
            return { action: 'skipped', reason: 'completion_cue', keyword: doneCue };
          }
        }
      }

      // Layer G: Stagnant / repeated output guard (catches both unchanged DOM and identical repeated replies across turns)
      const fp = computeResponseFingerprint(turns);
      const contentFp = computeContentFingerprint(turns);
      const latestTurnForCont = turns[turns.length - 1];
      const isDomUnchanged = Boolean(this.lastContinueFingerprint && fp === this.lastContinueFingerprint);
      const isRepeatedReply = Boolean(
        this.lastContinueContentFingerprint && contentFp === this.lastContinueContentFingerprint
      );
      const isSameTurnAlreadyContinued = Boolean(
        latestTurnForCont && this.handledContinueTurns && this.handledContinueTurns.has(latestTurnForCont)
      );
      if (this.settings.stopOnStagnantOutput && (isDomUnchanged || isRepeatedReply || isSameTurnAlreadyContinued)) {
        this.stagnantCount += 1;
        this.tripBreaker('stagnant_output', null, 'breakerReasonStagnant');
        return { action: 'tripped', reason: 'stagnant_output' };
      }
      if (isSameTurnAlreadyContinued) {
        this.trackClicked(contHit.item.el);
        this.emitState();
        return { action: 'skipped', reason: 'same_turn_already_continued' };
      }

      // Layer H: Human-like reading & reaction pre-click delay (anti-bot pacing in real browser)
      const contPaceWait = this.stepHumanPreClickDelay('continue', contHit.item.el, now, getLatestResponseText(turns));
      if (contPaceWait) {
        return contPaceWait;
      }

      // Safe to click continue!
      this.trackClicked(contHit.item.el);
      if (latestTurnForCont && this.handledContinueTurns) {
        this.handledContinueTurns.add(latestTurnForCont);
      }
      this.trackClickAttempt(contHit.item.el, {
        kind: 'continue',
        count: 1,
        lastAttemptAt: now,
        label: contHit.item.label,
        fingerprint: fp,
        userQueryCount: userQueries.length
      });
      this.lastContinueClickAt = now;
      this.recordAutomatedAction(now);
      this.nextContinueCooldownMs = this.computeEffectiveContinueCooldownMs(now);
      this.lastContinueFingerprint = fp;
      this.lastContinueContentFingerprint = contentFp;
      this.taskContinueCount += 1;
      this.pageContinueCount += 1;
      this.stats.continueCount += 1;
      this.resetStallMonitor(true);
      if (this.onStatsSave) this.onStatsSave(this.stats, { continue: 1 });

      const isBgNow = isBackgroundOrUnfocused(this.doc, this.win);
      let clickAlreadyTookEffect = false;
      if (this.cdpState === 'active' && this.onMainWorldClick) {
        // Strictly single-channel CDP click (never isolated clickFn + CDP double-click onto Continue/Stop!)
        this.triggerMainWorldClick(contHit.item.el, 1, 'continue', contHit.item.label, {
          prevQueryCount: userQueries.length
        });
      } else {
        this.clickFn(contHit.item.el, this.win, 1, this.randomFn);
        invalidateScanContext();
        if (isBgNow) {
          const postRoots = collectSearchRoots(this.doc.body || this.doc, []);
          const postQueries = getUserQueries(this.doc, postRoots);
          clickAlreadyTookEffect = Boolean(
            !contHit.item.el.isConnected ||
              !isElementVisible(contHit.item.el, this.win, this.doc, { relaxHiddenLayout: true }) ||
              postQueries.length > userQueries.length ||
              isBeforeLatestUserQuery(contHit.item.el, postQueries) ||
              findStopButton(this.doc, this.win, postRoots, false)
          );
          if (clickAlreadyTookEffect) {
            this.clickAttempts.delete(contHit.item.el);
          } else {
            this.triggerMainWorldClick(contHit.item.el, 1, 'continue', contHit.item.label, {
              prevQueryCount: userQueries.length
            });
          }
        }
      }
      const bgTag = isBgNow ? ' [后台]' : '';
      this.setStatus('hudStatusClickedContinue', {
        task: this.taskContinueCount,
        max: this.settings.maxContinuesPerTask
      });
      this.addLog(
        `▶️ 自动点击继续${bgTag}：「${contHit.item.label}」 (${this.taskContinueCount}/${this.settings.maxContinuesPerTask})`
      );
      this.emitToast(
        this.tr('hudToastContinueTitle', {
          task: this.taskContinueCount,
          max: this.settings.maxContinuesPerTask
        }),
        this.tr('hudToastContinueDetail', { label: contHit.item.label }),
        'success',
        3800
      );
      this.emitState();

      return {
        action: 'clicked_continue',
        label: contHit.item.label,
        element: contHit.item.el,
        taskContinueCount: this.taskContinueCount,
        dailyContinueCount: this.stats.continueCount,
        pendingRetryInMs: (isBgNow || this.cdpState === 'active') && !clickAlreadyTookEffect ? BG_CONTINUE_RETRY_DELAY_MS : 0
      };
    }
  }

  M.installModelGuardMethods(GmahEngine.prototype);
  R.installRecoveryMethods(GmahEngine.prototype);
  if (H && typeof H.installHandoffMethods === 'function') {
    H.installHandoffMethods(GmahEngine.prototype);
  }

  // Export for unit / integration tests (100% backwards-compatible surface)
  root.GMAH_ENGINE = {
    GmahEngine,
    SilentAudioKeepalive,
    WebRtcLoopbackKeepalive,
    WorkerHeartbeatKeepalive,
    ShadowRootRegistry,
    withScanContext,
    collectClickableElements,
    getAssistantTurns,
    getUserQueries,
    hasPendingUserQueryAfterLatestTurn,
    isBeforeLatestUserQuery,
    hasUserStoppedResponseNotice,
    isIgnoredAncestor,
    isNoisyMutationTarget,
    isBackgroundOrUnfocused,
    isElementVisible,
    isFollowUpChipElement,
    isSingleOptionContinuationBar,
    isNonChatGeminiUrl,
    isFreshChatLandingUrl,
    getElementLabel,
    computeResponseFingerprint,
    computeContentFingerprint,
    isLatestTurnEmpty,
    countUnproductiveTrailingContinues,
    getLatestUserQueryText,
    hasConsecutiveDuplicateUserQuery,
    isFollowUpRecommendationCard,
    detectHighRiskAction,
    resolveClickTarget,
    defaultClickElement,
    hasActiveToolOrThinking,
    findStopButton,
    findCancelGenerationDialog,
    findPromptInput,
    findSendButton,
    readPromptInputText,
    defaultFillPromptInput,
    isIgnoredForModelSwitcher,
    isNodeDisabled,
    isNodeDisplayed,
    stripIconGlyphsAndLigatures,
    isGarbledModelText,
    cleanModelTriggerText,
    extractModelLabelFromTrigger,
    hasDropdownArrowIcon,
    isDisallowedModelTrigger,
    hasHiddenModelSwitcherInDom,
    isViewportNarrow,
    findModelSwitcherButton,
    findOpenModelMenu,
    findThinkingLevelSubmenuTrigger,
    findOpenThinkingLevelMenu,
    extractThinkingLevelFromLabel,
    extractUserSelectedModelFromEvent,
    extractVerifiedModelMenuOptionsFromEvent,
    extractUserSelectedThinkingLevelFromEvent,
    isUserComposerFocused,
    dismissModelMenu,
    findStandaloneErrorWithReload,
    findLatestUserQueryEditButton,
    findNativeBranchButton
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.GMAH_ENGINE;
  }

  // Browser bootstrap (only on gemini.google.com when chrome.storage is present)
  function bootstrapBrowser() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    if (window.__GMAH_BOOTSTRAPPED__) return;
    const isGeminiHost =
      window.location &&
      typeof window.location.hostname === 'string' &&
      window.location.hostname === 'gemini.google.com';
    if (!isGeminiHost) return;

    window.__GMAH_BOOTSTRAPPED__ = true;

    const hadRuntimeId =
      typeof chrome !== 'undefined' && Boolean(chrome.runtime && chrome.runtime.id);
    const hasChromeStorage =
      typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;

    let contextInvalidated = false;
    let settingsReady = !hasChromeStorage;
    let observer = null;
    let heartbeatInterval = null;
    let scanTimer = null;
    let scanTimerDueAt = 0;
    let reconnectTimer = null;
    let bgPort = null;
    let bgKeepaliveLockRelease = null;
    let bgKeepaliveLockPending = false;
    let bgLockGeneration = 0;
    const bgLockName = `gmah_bg_keepalive_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    let webRtcKeepalive = null;
    let workerHeartbeat = null;
    let ignoreTrustedClickUntil = 0;
    const hudApi = root.GMAH_HUD;
    let hud = null;
    let lastAnyScanAt = 0;
    const docRegistry =
      typeof ShadowRootRegistry === 'function' && document.body
        ? new ShadowRootRegistry(document.body, (sr) => {
            if (observer) {
              try {
                observer.observe(sr, {
                  childList: true,
                  subtree: true,
                  characterData: true,
                  attributes: true,
                  attributeFilter: ['disabled', 'hidden', 'aria-hidden', 'aria-disabled']
                });
              } catch (_) {}
            }
          })
        : null;
    if (docRegistry) {
      registerShadowRegistry(document.body, docRegistry);
      registerShadowRegistry(document, docRegistry);
    }

    function isContextAlive() {
      if (contextInvalidated) return false;
      if (hadRuntimeId) {
        try {
          if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.id) {
            teardownStaleContext();
            return false;
          }
        } catch (_) {
          teardownStaleContext();
          return false;
        }
      }
      return true;
    }

    const saveSettings = (settings) => {
      if (!isContextAlive() || !hasChromeStorage) return;
      try {
        chrome.storage.local.set({ [D.STORAGE_KEY]: settings });
      } catch (_) {
        teardownStaleContext();
      }
    };
    let statsFlushInFlight = false;
    let pendingStatsDelta = { allow: 0, continue: 0, date: null };

    function performStatsDeltaRMW(batch, done) {
      try {
        chrome.storage.local.get([D.STATS_KEY], (res) => {
          if (!isContextAlive()) {
            done();
            return;
          }
          const stored = D.normalizeStats(res && res[D.STATS_KEY], batch.date);
          const merged = {
            date: batch.date,
            allowCount: stored.allowCount + batch.allow,
            continueCount: stored.continueCount + batch.continue
          };
          engine.stats = Object.assign({}, merged);
          engine.emitState();
          try {
            chrome.storage.local.set({ [D.STATS_KEY]: Object.assign({}, merged) }, () => {
              done();
            });
          } catch (_) {
            done();
            teardownStaleContext();
          }
        });
      } catch (_) {
        done();
        teardownStaleContext();
      }
    }

    function flushPendingStatsDelta() {
      if (statsFlushInFlight || !isContextAlive() || !hasChromeStorage) return;
      if (pendingStatsDelta.allow === 0 && pendingStatsDelta.continue === 0) return;
      const batch = {
        allow: pendingStatsDelta.allow,
        continue: pendingStatsDelta.continue,
        date: pendingStatsDelta.date || D.getTodayKey()
      };
      pendingStatsDelta.allow = 0;
      pendingStatsDelta.continue = 0;
      statsFlushInFlight = true;

      const finish = () => {
        statsFlushInFlight = false;
        if (pendingStatsDelta.allow > 0 || pendingStatsDelta.continue > 0) {
          flushPendingStatsDelta();
        }
      };

      if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
        try {
          navigator.locks.request('gmah_stats_write_lock', () => {
            return new Promise((resolve) => {
              performStatsDeltaRMW(batch, () => {
                resolve();
                finish();
              });
            });
          }).catch(() => {
            performStatsDeltaRMW(batch, finish);
          });
        } catch (_) {
          performStatsDeltaRMW(batch, finish);
        }
      } else {
        performStatsDeltaRMW(batch, finish);
      }
    }

    const saveStats = (stats, delta) => {
      if (!isContextAlive() || !hasChromeStorage) return;
      try {
        if (delta && typeof chrome.storage.local.get === 'function') {
          pendingStatsDelta.date = stats.date;
          pendingStatsDelta.allow += delta.allow || 0;
          pendingStatsDelta.continue += delta.continue || 0;
          flushPendingStatsDelta();
          return;
        }
        chrome.storage.local.set({ [D.STATS_KEY]: Object.assign({}, stats) });
      } catch (_) {
        teardownStaleContext();
      }
    };

    function sendToBackground(msg) {
      if (!isContextAlive()) return;
      if (bgPort) {
        try {
          bgPort.postMessage(msg);
          return;
        } catch (_) {
          bgPort = null;
        }
      }
      if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.sendMessage === 'function') {
        try {
          const res = chrome.runtime.sendMessage(msg, () => {
            void (chrome.runtime && chrome.runtime.lastError);
          });
          if (res && typeof res.catch === 'function') res.catch(() => {});
        } catch (_) {
          isContextAlive();
        }
      }
    }

    let chatOverridesWriteQueue = Promise.resolve();
    const saveChatOverrides = (overridesMap, meta) => {
      if (!isContextAlive() || !hasChromeStorage) return;
      const keyName = D.CHAT_OVERRIDES_KEY || 'gmah_chat_overrides_v1';
      const metaCopy = meta
        ? Object.assign({}, meta, {
            override: meta.override ? Object.assign({}, meta.override) : null,
            pruneFields: Array.isArray(meta.pruneFields) ? meta.pruneFields.slice() : null
          })
        : null;
      const mapCopy = overridesMap && typeof overridesMap === 'object' ? Object.assign({}, overridesMap) : {};
      chatOverridesWriteQueue = chatOverridesWriteQueue.then(() => new Promise((resolve) => {
        if (!isContextAlive() || !hasChromeStorage) {
          resolve();
          return;
        }
        try {
          if (
            metaCopy &&
            Array.isArray(metaCopy.pruneFields) &&
            metaCopy.pruneFields.length > 0 &&
            typeof chrome.storage.local.get === 'function'
          ) {
            chrome.storage.local.get([keyName], (res) => {
              if (!isContextAlive()) {
                resolve();
                return;
              }
              const currentMap =
                typeof D.sanitizeChatOverridesMap === 'function'
                  ? D.sanitizeChatOverridesMap(res && res[keyName], undefined, engine.conversationKey)
                  : {};
              delete currentMap.landing;
              let changed = false;
              for (const chatKey of Object.keys(currentMap)) {
                const ov = currentMap[chatKey];
                if (!ov || typeof ov !== 'object') continue;
                for (const field of metaCopy.pruneFields) {
                  if (field === 'handoffMode') {
                    if (ov.handoffMode && ov.handoffMode !== 'off') {
                      delete ov.handoffMode;
                      changed = true;
                    }
                  } else if (field === '__emptyThinkingShadow') {
                    if (ov.preferredThinkingLevel === '') {
                      delete ov.preferredThinkingLevel;
                      changed = true;
                    }
                  } else if (ov[field] === true) {
                    delete ov[field];
                    changed = true;
                  }
                }
                if (typeof D.hasChatOverrideChanges === 'function' && !D.hasChatOverrideChanges(ov)) {
                  delete currentMap[chatKey];
                }
              }
              const finalMap =
                typeof D.sanitizeChatOverridesMap === 'function'
                  ? D.sanitizeChatOverridesMap(currentMap, undefined, engine.conversationKey)
                  : currentMap;
              if (!changed) {
                resolve();
                return;
              }
              try {
                chrome.storage.local.set({ [keyName]: finalMap }, () => {
                  engine.setChatOverridesMap(finalMap);
                  resolve();
                });
              } catch (_) {
                teardownStaleContext();
                resolve();
              }
            });
            return;
          }
          if (metaCopy && metaCopy.conversationKey && typeof chrome.storage.local.get === 'function') {
            chrome.storage.local.get([keyName], (res) => {
              if (!isContextAlive()) {
                resolve();
                return;
              }
              const currentMap =
                typeof D.sanitizeChatOverridesMap === 'function'
                  ? D.sanitizeChatOverridesMap(res && res[keyName], undefined, metaCopy.conversationKey)
                  : {};
              // Never persist ephemeral `landing` key in shared cross-tab storage
              delete currentMap.landing;
              if (metaCopy.removedKey && metaCopy.removedKey !== metaCopy.conversationKey) {
                delete currentMap[metaCopy.removedKey];
              }
              if (metaCopy.conversationKey !== 'landing') {
                if (metaCopy.override && typeof D.hasChatOverrideChanges === 'function' && D.hasChatOverrideChanges(metaCopy.override)) {
                  currentMap[metaCopy.conversationKey] = D.sanitizeChatOverride(metaCopy.override);
                } else {
                  delete currentMap[metaCopy.conversationKey];
                }
              }
              const finalMap =
                typeof D.sanitizeChatOverridesMap === 'function'
                  ? D.sanitizeChatOverridesMap(currentMap, undefined, metaCopy.conversationKey)
                  : currentMap;
              try {
                chrome.storage.local.set({ [keyName]: finalMap }, () => {
                  if (engine.pendingChatOverrideWrites && typeof engine.pendingChatOverrideWrites.get === 'function') {
                    const pending = engine.pendingChatOverrideWrites.get(metaCopy.conversationKey);
                    if (pending) {
                      const matchesTarget =
                        (pending.override === null && !finalMap[metaCopy.conversationKey]) ||
                        (pending.override &&
                          finalMap[metaCopy.conversationKey] &&
                          finalMap[metaCopy.conversationKey].updatedAt === pending.override.updatedAt);
                      if (matchesTarget) {
                        engine.pendingChatOverrideWrites.delete(metaCopy.conversationKey);
                      }
                    }
                    if (metaCopy.removedKey) {
                      const pendingRemoved = engine.pendingChatOverrideWrites.get(metaCopy.removedKey);
                      if (pendingRemoved && pendingRemoved.override === null && !finalMap[metaCopy.removedKey]) {
                        engine.pendingChatOverrideWrites.delete(metaCopy.removedKey);
                      }
                    }
                  }
                  // Merge via setChatOverridesMap so pending writes & tab-local `landing` draft are NEVER clobbered
                  engine.setChatOverridesMap(finalMap);
                  resolve();
                });
              } catch (_) {
                teardownStaleContext();
                resolve();
              }
            });
            return;
          }
          delete mapCopy.landing;
          const cleaned =
            typeof D.sanitizeChatOverridesMap === 'function'
              ? D.sanitizeChatOverridesMap(mapCopy, undefined, engine.conversationKey)
              : Object.assign({}, mapCopy);
          chrome.storage.local.set({ [keyName]: cleaned }, () => {
            if (engine && engine.pendingChatOverrideWrites && typeof engine.pendingChatOverrideWrites.clear === 'function') {
              engine.pendingChatOverrideWrites.clear();
            }
            engine.setChatOverridesMap(cleaned);
            resolve();
          });
        } catch (_) {
          teardownStaleContext();
          resolve();
        }
      }));
    };

    const saveDiscoveredModels = (models) => {
      if (!isContextAlive() || !hasChromeStorage) return;
      const sanitized =
        typeof D.sanitizeDiscoveredModels === 'function' ? D.sanitizeDiscoveredModels(models) : [];
      if (sanitized.length === 0) return;
      const keyName = D.DISCOVERED_MODELS_KEY || 'gmah_discovered_models_v1';
      try {
        chrome.storage.local.set({ [keyName]: sanitized });
      } catch (_) {
        teardownStaleContext();
      }
    };

    const engine = new GmahEngine({
      doc: document,
      win: window,
      ignoreStaleInitialContinue: true,
      humanPreClickDelay: true,
      // Never start with default enabled:true before persisted chrome.storage.local settings load!
      settings: hasChromeStorage ? { enabled: false } : undefined,
      clickFn: (el, win, attempt, randomFn) => {
        if (!isContextAlive()) return false;
        const isManualInFlight = Boolean(
          (engine.stallRecovery && engine.stallRecovery.manual) ||
            (engine.modelGuard && engine.modelGuard.manual) ||
            (engine.handoffFlow && engine.handoffFlow.manual) ||
            (engine.pendingNewChatHandoff && engine.pendingNewChatHandoff.manual)
        );
        if (!isManualInFlight && !engine.settings.enabled) return false;
        return defaultClickElement(el, win, attempt, randomFn);
      },
      fillInputFn: (el, text, doc, win) => {
        if (!isContextAlive()) return false;
        const isManualInFlight = Boolean(
          (engine.stallRecovery && engine.stallRecovery.manual) ||
            (engine.handoffFlow && engine.handoffFlow.manual) ||
            (engine.pendingNewChatHandoff && engine.pendingNewChatHandoff.manual)
        );
        if (!isManualInFlight && !engine.settings.enabled) return false;
        return defaultFillPromptInput(el, text, doc, win);
      },
      onSettingsSave: saveSettings,
      onChatOverridesSave: saveChatOverrides,
      onDiscoveredModelsSave: saveDiscoveredModels,
      onStatsSave: saveStats,
      onHandoffNavigate: (payload) => {
        sendToBackground({ type: 'GMAH_SAVE_HANDOFF_PAYLOAD', payload });
      },
      onMainWorldClick: (payload) => {
        if (!isContextAlive()) return;
        const gOpts = payload && payload.guardOpts && typeof payload.guardOpts === 'object' ? payload.guardOpts : null;
        const isManual = Boolean(
          (gOpts && gOpts.manual === true) ||
            (engine.stallRecovery && engine.stallRecovery.manual) ||
            (engine.modelGuard && engine.modelGuard.manual) ||
            (engine.handoffFlow && engine.handoffFlow.manual) ||
            (engine.pendingNewChatHandoff && engine.pendingNewChatHandoff.manual)
        );
        const isAllowedHandoff = Boolean(
          gOpts &&
            gOpts.handoff === true &&
            (isManual || (engine.settings.enabled && engine.settings.handoffMode !== 'off'))
        );
        if (!isManual && !isAllowedHandoff && !engine.settings.enabled) return;
        const k = payload && payload.kind;
        if (!isManual && k === 'allow' && !engine.settings.autoAllow) return;
        if (!isManual && !isAllowedHandoff && (k === 'continue' || k === 'send') && !engine.settings.autoContinue) return;
        const isModelKind =
          k === 'model_trigger' ||
          k === 'model_option' ||
          k === 'thinking_level' ||
          k === 'thinking_submenu_trigger';
        if (!isManual && isModelKind && !engine.settings.modelLockEnabled) return;
        // CDP trusted clicks (Input.dispatchMouseEvent) arrive with ev.isTrusted === true;
        // briefly shield our own click so handleClick/handlePointerDown never treats it as manual Stop/override.
        if (engine.cdpState === 'active' || engine.globalSettings.cdpKeepaliveEnabled) {
          ignoreTrustedClickUntil = Date.now() + 900;
        }
        sendToBackground(Object.assign({ type: 'GMAH_MAIN_WORLD_CLICK' }, payload || {}));
      },
      onMainWorldFillPrompt: (payload) => {
        if (!isContextAlive()) return;
        const gOpts = payload && payload.guardOpts && typeof payload.guardOpts === 'object' ? payload.guardOpts : null;
        const isManual = Boolean(
          (gOpts && gOpts.manual === true) ||
            (engine.stallRecovery && engine.stallRecovery.manual) ||
            (engine.handoffFlow && engine.handoffFlow.manual) ||
            (engine.pendingNewChatHandoff && engine.pendingNewChatHandoff.manual)
        );
        const isAllowedHandoff = Boolean(
          gOpts &&
            gOpts.handoff === true &&
            (isManual || (engine.settings.enabled && engine.settings.handoffMode !== 'off'))
        );
        if (!isManual && !isAllowedHandoff && !engine.settings.enabled) return;
        if (!isManual && !isAllowedHandoff && !engine.settings.autoContinue) return;
        sendToBackground(Object.assign({ type: 'GMAH_MAIN_WORLD_FILL_PROMPT' }, payload || {}));
      },
      onStallAlert: (payload) => {
        sendToBackground(Object.assign({ type: 'GMAH_STALL_ALERT' }, payload || {}));
      },
      onStallResolved: () => {
        sendToBackground({ type: 'GMAH_STALL_CLEAR' });
      },
      onBreakerTrip: (payload) => {
        sendToBackground(Object.assign({ type: 'GMAH_BREAKER_ALERT' }, payload || {}));
      },
      onBreakerClear: () => {
        sendToBackground({ type: 'GMAH_BREAKER_CLEAR' });
      },
      onActionToast: (payload) => {
        if (hud && !contextInvalidated && typeof hud.showToast === 'function') {
          hud.showToast(payload);
        }
      },
      onStateChange: (state) => {
        if (hud && !contextInvalidated) hud.update(state);
      }
    });

    function showHudToggleToast(key, nextVal, labelKey, scopeTag) {
      if (!hud || contextInvalidated || typeof hud.showToast !== 'function') return;
      const prefix = scopeTag ? `[${scopeTag}] ` : '';
      if (key === 'modelLockEnabled') {
        const pref = engine.settings.preferredModel || '';
        hud.showToast({
          title: `${prefix}${engine.tr(nextVal ? 'hudToastModelLockOnTitle' : 'hudToastModelLockOffTitle')}`,
          detail: nextVal
            ? (pref
                ? engine.tr('hudToastModelLockOnDetail', { model: pref })
                : engine.tr('hudToastModelLockOnUnsetDetail'))
            : engine.tr('hudToastModelLockOffDetail'),
          tone: nextVal ? 'success' : 'info',
          durationMs: 4200
        });
        return;
      }
      if (key === 'autoBranchOnRepeatedError') {
        const maxThreshold = Math.max(3, Number(engine.settings.errorBranchThreshold) || 10);
        hud.showToast({
          title: `${prefix}${engine.tr(nextVal ? 'hudToastErrorBranchOnTitle' : 'hudToastErrorBranchOffTitle')}`,
          detail: engine.tr(nextVal ? 'hudToastErrorBranchOnDetail' : 'hudToastErrorBranchOffDetail', {
            max: maxThreshold
          }),
          tone: nextVal ? 'success' : 'info',
          durationMs: 4500
        });
        return;
      }
      hud.showToast({
        title: `${prefix}${engine.tr(nextVal ? 'hudToastToggleOnTitle' : 'hudToastToggleOffTitle', {
          feature: engine.tr(labelKey)
        })}`,
        detail: '',
        tone: nextVal ? 'success' : 'info',
        durationMs: 2800
      });
    }

    function canRunScanInCurrentVisibility() {
      if (!settingsReady) return false;
      if (engine.settings.backgroundMode) return true;
      if (isBackgroundOrUnfocused(document, window)) return false;
      return true;
    }

    function toggleScopedSetting(key, scope, labelKey) {
      if (!isContextAlive()) return;
      engine.syncConversationKeyFromLocation();
      const useChatScope = scope !== 'global' && Boolean(engine.conversationKey) && !engine.isNonChatPage;
      const scopeTag = engine.tr(useChatScope ? 'scopeChat' : 'scopeGlobal');
      if (useChatScope) {
        const nextVal = !engine.settings[key];
        engine.updateChatOverride({ [key]: nextVal }, true);
        if (key === 'enabled' || key === 'backgroundMode') {
          if (!engine.settings.enabled && scanTimer) {
            clearTimeout(scanTimer);
            scanTimer = null;
            scanTimerDueAt = 0;
          }
          syncBackgroundKeepaliveLock();
          sendToBackground({
            type: 'GMAH_TAB_KEEPALIVE',
            hidden: Boolean(document.hidden),
            url: window.location ? window.location.href : ''
          });
        }
        if (key === 'stallAlertEnabled' && !nextVal) {
          sendToBackground({ type: 'GMAH_STALL_CLEAR' });
        }
        engine.addLog(
          engine.tr('logChatOverrideSet', {
            key: engine.tr(labelKey),
            val: engine.tr(nextVal ? 'stateOn' : 'stateOff')
          })
        );
        showHudToggleToast(key, nextVal, labelKey, scopeTag);
        engine.emitState();
        return;
      }
      const nextVal = !engine.globalSettings[key];
      engine.updateSettings({ [key]: nextVal }, true);
      if (key === 'enabled' || key === 'backgroundMode') {
        if (!engine.settings.enabled && scanTimer) {
          clearTimeout(scanTimer);
          scanTimer = null;
        }
        syncBackgroundKeepaliveLock();
        sendToBackground({
          type: 'GMAH_TAB_KEEPALIVE',
          hidden: Boolean(document.hidden),
          url: window.location ? window.location.href : ''
        });
      }
      if (key === 'stallAlertEnabled' && !nextVal) {
        sendToBackground({ type: 'GMAH_STALL_CLEAR' });
        sendToBackground({ type: 'GMAH_CLEAR_ALL_STALL_NOTIFICATIONS' });
      }
      if (key === 'enabled') {
        engine.addLog(nextVal ? '▶️ 插件已开启' : '⏸️ 插件已暂停');
      } else if (key === 'backgroundMode') {
        engine.addLog(nextVal ? '🌙 后台静默运行已开启' : '🌙 后台静默运行已关闭');
      } else if (key === 'stallAlertEnabled') {
        engine.addLog(nextVal ? '🔔 桌面通知提醒已开启' : '🔕 桌面通知提醒已关闭');
      } else if (key === 'stallAutoRecoverEnabled') {
        engine.addLog(engine.tr(nextVal ? 'logStallRecoverOn' : 'logStallRecoverOff'));
      } else if (key === 'modelLockEnabled') {
        engine.addLog(engine.tr(nextVal ? 'logModelLockOn' : 'logModelLockOff'));
      } else if (key === 'autoBranchOnRepeatedError') {
        engine.addLog(
          `🌿 ${engine.tr('hudRowErrorBranch')}: ${engine.tr(nextVal ? 'stateOn' : 'stateOff')}`
        );
      }
      showHudToggleToast(key, nextVal, labelKey, scopeTag);
      engine.emitState();
    }

    if (hudApi && typeof hudApi.createHud === 'function') {
      hud = hudApi.createHud({
        onToggleMinimize: () => {
          if (!isContextAlive()) return;
          engine.updateSettings({ hudMinimized: !engine.globalSettings.hudMinimized }, true);
        },
        onToggleTheme: () => {
          if (!isContextAlive()) return;
          const nextTheme = engine.globalSettings.theme === 'light' ? 'dark' : 'light';
          engine.updateSettings({ theme: nextTheme }, true);
          engine.addLog(
            nextTheme === 'light'
              ? `☀️ ${D.t(engine.settings.language, 'toastThemeLight')}`
              : `🌙 ${D.t(engine.settings.language, 'toastThemeDark')}`
          );
          engine.emitState();
        },
        onCycleLanguage: () => {
          if (!isContextAlive()) return;
          const order = D.SUPPORTED_LANGUAGES || ['zh-CN', 'zh-TW', 'en', 'ja'];
          const cur = D.resolveLanguage(engine.globalSettings.language);
          const nextLang = order[(order.indexOf(cur) + 1) % order.length];
          engine.updateSettings({ language: nextLang }, true);
          engine.addLog(`🌐 ${D.t(nextLang, 'toastLangChanged')} (${D.t(nextLang, 'langLabel')})`);
          engine.emitState();
        },
        onToggleEnabled: (scope) => toggleScopedSetting('enabled', scope, 'hudRowMaster'),
        onToggleAllow: (scope) => toggleScopedSetting('autoAllow', scope, 'hudRowAllow'),
        onToggleContinue: (scope) => toggleScopedSetting('autoContinue', scope, 'hudRowContinue'),
        onToggleBackground: (scope) => toggleScopedSetting('backgroundMode', scope, 'hudRowBackground'),
        onToggleSilentAudio: (explicitVal, scope) => {
          if (!isContextAlive()) return;
          engine.syncConversationKeyFromLocation();
          const useChatScope = scope !== 'global' && Boolean(engine.conversationKey) && !engine.isNonChatPage;
          const scopeTag = engine.tr(useChatScope ? 'scopeChat' : 'scopeGlobal');
          const baseVal = useChatScope ? engine.settings.silentAudioKeepalive : engine.globalSettings.silentAudioKeepalive;
          const nextVal = typeof explicitVal === 'boolean' ? explicitVal : !baseVal;
          if (useChatScope) {
            const ovPatch = { silentAudioKeepalive: nextVal };
            if (nextVal && !engine.settings.backgroundMode) {
              ovPatch.backgroundMode = true;
            }
            engine.updateChatOverride(ovPatch, true);
          } else {
            const patch = { silentAudioKeepalive: nextVal };
            if (nextVal && !engine.globalSettings.backgroundMode) {
              patch.backgroundMode = true;
            }
            engine.updateSettings(patch, true);
          }
          syncBackgroundKeepaliveLock();
          const audioState = engine.settings.silentAudioKeepalive
            ? engine.notifyUserGestureForAudio()
            : engine.stopSilentAudioKeepalive();
          engine.addLog(
            engine.tr(
              nextVal
                ? (audioState === 'active' ? 'logSilentAudioOn' : 'logSilentAudioWaiting')
                : 'logSilentAudioOff'
            )
          );
          if (hud && typeof hud.showToast === 'function') {
            hud.showToast({
              title: `[${scopeTag}] ${engine.tr(nextVal ? 'hudToastSilentAudioOnTitle' : 'hudToastSilentAudioOffTitle')}`,
              detail: engine.tr(
                nextVal
                  ? (audioState === 'active' ? 'hudToastSilentAudioOnDetail' : 'hudToastSilentAudioWaitingDetail')
                  : 'hudToastSilentAudioOffDetail'
              ),
              tone: nextVal ? 'success' : 'info',
              durationMs: 4200
            });
          }
          engine.emitState();
        },
        onToggleCdpMode: () => {
          if (!isContextAlive()) return;
          const nextVal = !engine.globalSettings.cdpKeepaliveEnabled;
          if (!nextVal) {
            engine.updateSettings({ cdpKeepaliveEnabled: false }, true);
            if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.sendMessage === 'function') {
              try {
                chrome.runtime.sendMessage({ type: 'GMAH_CDP_SYNC', enabled: false, syncAll: true }, () => {
                  void (chrome.runtime && chrome.runtime.lastError);
                });
              } catch (_) {}
            }
            engine.setCdpState('off');
            if (hud && typeof hud.showToast === 'function') {
              hud.showToast({
                title: engine.tr('hudToastCdpOffTitle'),
                detail: engine.tr('hudToastCdpOffDetail'),
                tone: 'info',
                durationMs: 3600
              });
            }
            return;
          }
          if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.sendMessage === 'function') {
            try {
              const patch = { cdpKeepaliveEnabled: true };
              if (!engine.globalSettings.backgroundMode) patch.backgroundMode = true;
              engine.updateSettings(patch, true);
              syncBackgroundKeepaliveLock();
              chrome.runtime.sendMessage({ type: 'GMAH_CDP_SYNC', enabled: true, syncAll: true }, (syncResp) => {
                void (chrome.runtime && chrome.runtime.lastError);
                if (!isContextAlive()) return;
                if (syncResp && syncResp.ok) {
                  engine.setCdpState(syncResp.state || 'active');
                  if (hud && typeof hud.showToast === 'function') {
                    hud.showToast({
                      title: engine.tr('hudToastCdpOnTitle'),
                      detail: engine.tr('hudToastCdpOnDetail'),
                      tone: 'success',
                      durationMs: 4200
                    });
                  }
                } else if (syncResp && syncResp.state === 'permission_needed') {
                  engine.updateSettings({ cdpKeepaliveEnabled: false }, true);
                  engine.setCdpState('permission_needed');
                  if (hud && typeof hud.showToast === 'function') {
                    hud.showToast({
                      title: engine.tr('hudToastCdpDeniedTitle'),
                      detail: engine.tr('hudToastCdpOpenPopupDetail'),
                      tone: 'warn',
                      durationMs: 5000
                    });
                  }
                  sendToBackground({ type: 'GMAH_OPEN_POPUP', focus: 'cdp' });
                } else {
                  engine.updateSettings({ cdpKeepaliveEnabled: false }, true);
                  engine.setCdpState('off');
                  if (hud && typeof hud.showToast === 'function') {
                    hud.showToast({
                      title: engine.tr('hudToastCdpDeniedTitle'),
                      detail: (syncResp && syncResp.error) || engine.tr('hudToastCdpDeniedDetail'),
                      tone: 'warn',
                      durationMs: 5000
                    });
                  }
                }
              });
              return;
            } catch (_) {}
          }
          engine.updateSettings({ cdpKeepaliveEnabled: true }, true);
        },
        onOpenGitHub: () => {
          if (!isContextAlive()) return;
          const repoUrl = (D && D.GITHUB_REPO_URL) || 'https://github.com/ngiken/KenEasy-Gemini-MCP-Auto-Helper';
          try {
            const opened = typeof window !== 'undefined' && typeof window.open === 'function'
              ? window.open(repoUrl, '_blank', 'noopener,noreferrer')
              : null;
            if (opened) return;
          } catch (_) {}
          sendToBackground({ type: 'GMAH_OPEN_GITHUB' });
        },
        onCompleteOnboarding: () => {
          if (!isContextAlive()) return;
          if (!engine.globalSettings.onboardingCompleted) {
            engine.updateSettings({ onboardingCompleted: true }, true);
          }
        },
        onSkipOnboarding: () => {
          if (!isContextAlive()) return;
          if (!engine.globalSettings.onboardingCompleted) {
            engine.updateSettings({ onboardingCompleted: true }, true);
          }
        },
        onToggleNotification: (scope) => toggleScopedSetting('stallAlertEnabled', scope, 'hudRowNotif'),
        onToggleStallRecover: (scope) => toggleScopedSetting('stallAutoRecoverEnabled', scope, 'hudRowStallRecover'),
        onToggleModelLock: (scope) => {
          if (!isContextAlive()) return;
          engine.syncConversationKeyFromLocation();
          const useChatScope = scope !== 'global' && Boolean(engine.conversationKey) && !engine.isNonChatPage;
          const defaultPreset = (D && Array.isArray(D.MODEL_PRESETS) && D.MODEL_PRESETS[0]) || 'Auto';
          if (useChatScope) {
            const nextVal = !engine.settings.modelLockEnabled;
            const ovPatch = { modelLockEnabled: nextVal };
            if (nextVal && !engine.settings.preferredModel) {
              ovPatch.preferredModel = defaultPreset;
            }
            engine.updateChatOverride(ovPatch, true);
            engine.addLog(
              engine.tr('logChatOverrideSet', {
                key: engine.tr('hudRowModelLock'),
                val: engine.tr(nextVal ? 'stateOn' : 'stateOff')
              })
            );
            showHudToggleToast('modelLockEnabled', nextVal, 'hudRowModelLock', engine.tr('scopeChat'));
            engine.emitState();
            return;
          }
          if (!engine.globalSettings.modelLockEnabled && !engine.globalSettings.preferredModel) {
            engine.updateSettings({ preferredModel: defaultPreset }, true);
          }
          toggleScopedSetting('modelLockEnabled', scope, 'hudRowModelLock');
        },
        onToggleErrorBranch: (scope) => toggleScopedSetting('autoBranchOnRepeatedError', scope, 'hudRowErrorBranch'),
        onCycleHandoffMode: (scope) => {
          if (!isContextAlive()) return;
          engine.syncConversationKeyFromLocation();
          const order = ['off', 'semi', 'auto'];
          const useChatScope = scope !== 'global' && Boolean(engine.conversationKey) && !engine.isNonChatPage;
          const curMode = useChatScope
            ? (engine.settings.handoffMode || 'semi')
            : (engine.globalSettings.handoffMode || 'semi');
          const nextMode = order[(order.indexOf(curMode) + 1) % order.length];
          if (useChatScope) {
            engine.updateChatOverride({ handoffMode: nextMode }, true);
          } else {
            engine.updateSettings({ handoffMode: nextMode }, true);
          }
          engine.addLog(`📦 换新对话模式已切换为: ${nextMode}`);
          engine.emitState();
        },
        onTriggerHandoff: (opts) => {
          if (!isContextAlive()) return;
          const res = typeof engine.triggerManualHandoff === 'function' ? engine.triggerManualHandoff(opts) : null;
          scheduleFollowupForResult(res);
        },
        onDeferHandoff: (deltaTurns) => {
          if (!isContextAlive()) return;
          if (typeof engine.deferHandoffByTurns === 'function') {
            engine.deferHandoffByTurns(deltaTurns || 5);
          }
        },
        onDismissHandoffPrompt: () => {
          if (!isContextAlive()) return;
          if (typeof engine.dismissHandoffPrompt === 'function') {
            engine.dismissHandoffPrompt();
          }
        },
        onSetHandoffTurnThreshold: (turnsNum) => {
          if (!isContextAlive()) return;
          const clamped = Math.min(100, Math.max(5, Math.round(Number(turnsNum) || 15)));
          engine.updateSettings({ handoffTurnThreshold: clamped }, true);
          engine.addLog(`📦 换新对话触发轮数已设为 ${clamped} 轮`);
          engine.emitState();
        },
        onSetHandoffMcpName: (mcpName, scope) => {
          if (!isContextAlive()) return;
          engine.syncConversationKeyFromLocation();
          const clean = String(mcpName || '')
            .replace(/[\r\n]+/g, ' ')
            .trim()
            .replace(/^@+/, '')
            .trim()
            .slice(0, 80);
          const useChatScope = scope !== 'global' && Boolean(engine.conversationKey) && !engine.isNonChatPage;
          if (useChatScope) {
            engine.updateChatOverride({ handoffMcpName: clean }, true);
          } else {
            engine.updateSettings({ handoffMcpName: clean }, true);
          }
          engine.addLog(clean ? `📦 交接目标 MCP 已设为 @${clean}` : '📦 交接目标 MCP 已恢复自动识别');
          engine.emitState();
        },
        onOpenDetailedSettings: () => {
          if (!isContextAlive()) return;
          if (typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.sendMessage === 'function') {
            try {
              const res = chrome.runtime.sendMessage({ type: 'GMAH_OPEN_POPUP' }, () => {
                void (chrome.runtime && chrome.runtime.lastError);
              });
              if (res && typeof res.catch === 'function') res.catch(() => {});
              return;
            } catch (_) {}
          }
          sendToBackground({ type: 'GMAH_OPEN_POPUP' });
        },
        onSetPreferredModel: (modelName, scope) => {
          if (!isContextAlive()) return;
          engine.syncConversationKeyFromLocation();
          const clean = D.sanitizeModelName(modelName, '');
          const useChatScope = scope !== 'global' && Boolean(engine.conversationKey) && !engine.isNonChatPage;
          const scopeTag = engine.tr(useChatScope ? 'scopeChat' : 'scopeGlobal');
          if (useChatScope) {
            // In-chat model selection MUST ONLY override this conversation — never alter global default model!
            const ovPatch = { preferredModel: clean };
            if (clean && !engine.settings.modelLockEnabled) {
              ovPatch.modelLockEnabled = true;
            }
            engine.updateChatOverride(ovPatch, true);
          } else {
            const patch = { preferredModel: clean };
            if (clean && !engine.globalSettings.modelLockEnabled) {
              patch.modelLockEnabled = true;
            }
            engine.updateSettings(patch, true);
          }
          if (clean) {
            const activeCfg = useChatScope ? engine.settings : engine.globalSettings;
            const rawLvl = activeCfg.preferredThinkingLevel || '';
            const effLvl =
              rawLvl && typeof D.normalizeThinkingLevelForModel === 'function'
                ? D.normalizeThinkingLevelForModel(clean, rawLvl)
                : rawLvl;
            const displayModel = effLvl ? `${clean} · ${effLvl}` : clean;
            engine.addLog(`[${scopeTag}] ${engine.tr('logPreferredModelSet', { model: displayModel })}`);
            if (hud && typeof hud.showToast === 'function') {
              hud.showToast({
                title: `[${scopeTag}] ${engine.tr('hudToastModelSetTitle', { model: displayModel })}`,
                detail: engine.tr('hudToastModelSetDetail', { model: displayModel }),
                tone: 'success',
                durationMs: 3800
              });
            }
          }
          engine.emitState();
          if (clean && engine.settings.modelLockEnabled && canRunScanInCurrentVisibility()) {
            if (!engine.isGenerating) {
              const res = engine.forceModelCheckOrSwitch({ inspectOnly: false });
              scheduleFollowupForResult(res);
            } else {
              scheduleScan(200);
            }
          }
        },
        onSetPreferredThinkingLevel: (levelName, scope) => {
          if (!isContextAlive()) return;
          engine.syncConversationKeyFromLocation();
          const clean =
            typeof D.sanitizeThinkingLevel === 'function'
              ? D.sanitizeThinkingLevel(levelName)
              : D.sanitizeModelName(levelName, '');
          const useChatScope = scope !== 'global' && Boolean(engine.conversationKey) && !engine.isNonChatPage;
          const scopeTag = engine.tr(useChatScope ? 'scopeChat' : 'scopeGlobal');
          if (useChatScope) {
            // In-chat thinking level selection MUST ONLY override this conversation — never alter global default!
            engine.updateChatOverride({ preferredThinkingLevel: clean }, true);
          } else {
            engine.updateSettings({ preferredThinkingLevel: clean }, true);
          }
          const activeCfg = useChatScope ? engine.settings : engine.globalSettings;
          const curModel = activeCfg.preferredModel || '';
          const rawLvl = activeCfg.preferredThinkingLevel || '';
          const effLvl =
            curModel && rawLvl && typeof D.normalizeThinkingLevelForModel === 'function'
              ? D.normalizeThinkingLevelForModel(curModel, rawLvl)
              : rawLvl;
          if (hud && typeof hud.showToast === 'function') {
            hud.showToast({
              title: `[${scopeTag}] ${
                effLvl
                  ? engine.tr('toastThinkingLevelSet', { level: curModel ? `${curModel} · ${effLvl}` : effLvl })
                  : engine.tr('toastThinkingLevelAuto')
              }`,
              detail: curModel && effLvl ? engine.tr('hudToastModelSetDetail', { model: `${curModel} · ${effLvl}` }) : '',
              tone: 'info',
              durationMs: 3200
            });
          }
          engine.emitState();
          if (engine.settings.modelLockEnabled && engine.settings.preferredModel && canRunScanInCurrentVisibility()) {
            if (!engine.isGenerating) {
              const res = engine.forceModelCheckOrSwitch({ inspectOnly: false });
              scheduleFollowupForResult(res);
            } else {
              scheduleScan(200);
            }
          }
        },
        onDetectModels: () => {
          if (!isContextAlive()) return;
          const res = engine.forceModelCheckOrSwitch({ inspectOnly: true });
          scheduleFollowupForResult(res);
          if (res && res.reason === 'model_switcher_hidden_narrow' && hud && typeof hud.showToast === 'function') {
            hud.showToast({
              title: engine.tr('hudToastModelNarrowTitle'),
              detail: engine.tr('toastModelNarrowHidden'),
              tone: 'warn',
              durationMs: 4000
            });
          } else if (res && res.reason === 'model_switcher_not_found' && hud && typeof hud.showToast === 'function') {
            hud.showToast({
              title: engine.tr('toastModelNotDetected'),
              detail: '',
              tone: 'warn',
              durationMs: 3600
            });
          }
        },
        onForceModelSwitch: () => {
          if (!isContextAlive()) return;
          const res = engine.forceModelCheckOrSwitch({ inspectOnly: false });
          scheduleFollowupForResult(res);
        },
        onResetChatOverride: () => {
          if (!isContextAlive()) return;
          engine.clearChatOverride(true);
          syncBackgroundKeepaliveLock();
        },
        onForceStallRecover: () => {
          if (!isContextAlive()) return;
          const res = engine.forceStallRecovery();
          scheduleFollowupForResult(res);
        },
        onPositionChange: (pos) => {
          if (!isContextAlive()) return;
          try {
            if (hasChromeStorage) {
              chrome.storage.local.set({ gmah_hud_position: pos });
            }
          } catch (_) {}
        },
        onEmergencyStop: () => {
          if (!isContextAlive()) return;
          engine.emergencyStop();
        },
        onResetBreaker: () => {
          if (!isContextAlive()) return;
          engine.clearBreaker();
        },
        onInspectButtons: () => (isContextAlive() ? engine.inspectVisibleButtons() : []),
        onAddKeyword: (kind, text) => {
          if (!isContextAlive()) return;
          engine.addCustomKeyword(kind, text);
        },
        onClearLogs: () => {
          if (!isContextAlive()) return;
          engine.clearLogs();
        }
      });
      hud.mount();
    }

    // Detect if a second duplicate copy of this extension (e.g. unpacked + store/zip install) is also mounted on this page
    const myExtId =
      typeof chrome !== 'undefined' && chrome.runtime && typeof chrome.runtime.id === 'string'
        ? chrome.runtime.id
        : '';
    let duplicateExtDetected = false;
    try {
      const rootEl = document && document.documentElement;
      if (rootEl && myExtId && typeof rootEl.getAttribute === 'function') {
        const prevExtId = rootEl.getAttribute('data-gmah-ext-id') || '';
        if (prevExtId && prevExtId !== myExtId) {
          duplicateExtDetected = true;
        }
        if (typeof rootEl.setAttribute === 'function') {
          rootEl.setAttribute('data-gmah-ext-id', myExtId);
        }
      }
    } catch (_) {}

    // Load initial persisted settings, per-chat overrides & stats
    if (hasChromeStorage) {
      let settingsRetryTimer = null;
      const loadInitialPersistedState = (attempt) => {
        if (!isContextAlive() || settingsReady) return;
        try {
          const chatOverridesKey = D.CHAT_OVERRIDES_KEY || 'gmah_chat_overrides_v1';
          const discoveredModelsKey = D.DISCOVERED_MODELS_KEY || 'gmah_discovered_models_v1';
          const handoffStorageKey = (H && H.HANDOFF_SESSION_KEY) || 'gmah_pending_handoff_v1';
          chrome.storage.local.get(
            [D.STORAGE_KEY, D.STATS_KEY, chatOverridesKey, discoveredModelsKey, handoffStorageKey],
            (res) => {
            if (settingsRetryTimer) {
              clearTimeout(settingsRetryTimer);
              settingsRetryTimer = null;
            }
            if (!isContextAlive() || settingsReady) return;
            const migratedRes = D.migrateStoredSettings(res && res[D.STORAGE_KEY]);
            engine.globalSettings = migratedRes.settings;
            const loadedOverrides =
              typeof D.sanitizeChatOverridesMap === 'function'
                ? D.sanitizeChatOverridesMap(res && res[chatOverridesKey], undefined, engine.conversationKey)
                : {};
            // Ignore any legacy shared `landing` key so fresh `/app` tabs always start cleanly on global defaults
            delete loadedOverrides.landing;
            engine.chatOverrides = loadedOverrides;
            if (res && Array.isArray(res[discoveredModelsKey]) && typeof engine.setDiscoveredModels === 'function') {
              engine.setDiscoveredModels(res[discoveredModelsKey], { persist: false });
            }
            engine.recomputeEffectiveSettings();
            engine.applyEffectiveSettingsSideEffects(true);
            if (migratedRes.migrated) {
              saveSettings(engine.globalSettings);
            }
            if (res && res[D.STATS_KEY]) {
              engine.stats = D.normalizeStats(res[D.STATS_KEY]);
            }
            const curChatOverride = engine.getCurrentChatOverride();
            if (curChatOverride && curChatOverride.emergencyStopped === true) {
              engine.tripBreaker('emergency_stop', null, 'breakerReasonEmergency');
              engine.addLog(engine.tr('logChatEmergencyRestored'));
            }
            settingsReady = true;
            syncBackgroundKeepaliveLock();
            engine.markExistingContinueCandidatesSeen();
            // Restore any one-shot pending handoff payload (same-origin sessionStorage -> chrome.storage.local -> background relay)
            let restoredLocalHandoff =
              typeof engine.restorePendingHandoffFromStorage === 'function'
                ? engine.restorePendingHandoffFromStorage()
                : false;
            if (res && res[handoffStorageKey]) {
              if (!restoredLocalHandoff && typeof engine.setPendingNewChatHandoff === 'function') {
                restoredLocalHandoff = engine.setPendingNewChatHandoff(res[handoffStorageKey]);
              }
              try {
                if (typeof chrome.storage.local.remove === 'function') {
                  chrome.storage.local.remove([handoffStorageKey], () => {
                    void (chrome.runtime && chrome.runtime.lastError);
                  });
                }
              } catch (_) {}
            }
            if (
              !restoredLocalHandoff &&
              typeof chrome !== 'undefined' &&
              chrome.runtime &&
              typeof chrome.runtime.sendMessage === 'function'
            ) {
              try {
                chrome.runtime.sendMessage({ type: 'GMAH_TAKE_HANDOFF_PAYLOAD' }, (resp) => {
                  void (chrome.runtime && chrome.runtime.lastError);
                  if (
                    isContextAlive() &&
                    resp &&
                    resp.ok &&
                    resp.payload &&
                    !engine.pendingNewChatHandoff &&
                    typeof engine.setPendingNewChatHandoff === 'function'
                  ) {
                    engine.setPendingNewChatHandoff(resp.payload);
                    if (canRunScanInCurrentVisibility()) {
                      scheduleScan(250);
                    }
                  }
                });
              } catch (_) {}
            }
            engine.addLog(engine.tr('logReady'));
            if (duplicateExtDetected) {
              engine.addLog('⚠️ 检测到 Chrome 安装了两份本插件副本，请在 chrome://extensions 中关闭或卸载重复副本');
              if (hud && typeof hud.showToast === 'function') {
                hud.showToast({
                  title: '⚠️ 检测到重复安装的插件副本',
                  detail: '请在 chrome://extensions 中检查并移除多余的旧副本，避免关闭一个后另一个仍在运行',
                  tone: 'warn',
                  durationMs: 7000
                });
              }
            }
            engine.emitState();
            if (
              hud &&
              typeof hud.openGuide === 'function' &&
              engine.settings.showHud &&
              !engine.globalSettings.onboardingCompleted &&
              !engine.isNonChatPage
            ) {
              hud.openGuide(0);
            }
            if (canRunScanInCurrentVisibility() && (engine.settings.enabled || engine.pendingNewChatHandoff)) {
              runScanAndSchedule();
            }
          });
          // If chrome.storage.local.get did not respond within 1.5s, retry ONCE rather than
          // blindly flipping settingsReady=true with default enabled=true!
          if (attempt === 0) {
            settingsRetryTimer = setTimeout(() => {
              settingsRetryTimer = null;
              if (!settingsReady && isContextAlive()) {
                loadInitialPersistedState(1);
              }
            }, 1500);
          }
        } catch (_) {
          teardownStaleContext();
        }
      };

      loadInitialPersistedState(0);

      try {
        const chatOverridesKey = D.CHAT_OVERRIDES_KEY || 'gmah_chat_overrides_v1';
        const discoveredModelsKey = D.DISCOVERED_MODELS_KEY || 'gmah_discovered_models_v1';
        chrome.storage.onChanged.addListener((changes, area) => {
          if (!isContextAlive() || area !== 'local') return;
          let uiStateChanged = false;
          if (changes[discoveredModelsKey] && Array.isArray(changes[discoveredModelsKey].newValue)) {
            if (typeof engine.setDiscoveredModels === 'function') {
              if (engine.setDiscoveredModels(changes[discoveredModelsKey].newValue, { persist: false })) {
                uiStateChanged = true;
              }
            }
          }
          if (changes[D.STORAGE_KEY] && changes[D.STORAGE_KEY].newValue) {
            const oldAlert = engine.settings ? engine.settings.stallAlertEnabled : true;
            // Route through engine.updateSettings(..., false) so turning off any global toggle
            // also prunes conflicting in-memory per-chat overrides & resets model verification timers.
            engine.updateSettings(changes[D.STORAGE_KEY].newValue, false);
            if (!engine.settings.enabled) {
              if (scanTimer) {
                clearTimeout(scanTimer);
                scanTimer = null;
              }
            }
            if (!engine.settings.enabled || (oldAlert && !engine.settings.stallAlertEnabled)) {
              sendToBackground({ type: 'GMAH_CLEAR_ALL_STALL_NOTIFICATIONS' });
            }
            syncBackgroundKeepaliveLock();
            uiStateChanged = true;
          }
          if (changes[chatOverridesKey]) {
            engine.setChatOverridesMap(changes[chatOverridesKey].newValue || {});
            if (!engine.settings.enabled && scanTimer) {
              clearTimeout(scanTimer);
              scanTimer = null;
            }
            syncBackgroundKeepaliveLock();
            uiStateChanged = true;
          }
          if (changes.gmah_hud_position && hud) {
            if (changes.gmah_hud_position.newValue && typeof hud.setPosition === 'function') {
              hud.setPosition(changes.gmah_hud_position.newValue);
            } else if (!changes.gmah_hud_position.newValue && typeof hud.resetPosition === 'function') {
              const curPos = hud.getPosition ? hud.getPosition() : null;
              if (curPos && (curPos.left !== null || curPos.top !== null)) {
                hud.resetPosition();
              }
            }
          }
          if (changes[D.STATS_KEY] && changes[D.STATS_KEY].newValue) {
            // Sync global daily stats for dailyContinueLimit enforcement ONLY; never pollute this page's HUD monitor
            engine.stats = D.normalizeStats(changes[D.STATS_KEY].newValue);
          }
          if (engine.reconcileBreakerWithSettings()) {
            return;
          }
          if (uiStateChanged) {
            engine.emitState();
          }
        });
      } catch (_) {
        teardownStaleContext();
        return;
      }
    } else {
      engine.emitState();
    }

    // Listen to manual user interaction, typing, send & manual model/thinking-level selection in Gemini's native UI
    function isEventInsideHud(ev) {
      if (!ev) return false;
      const path = typeof ev.composedPath === 'function' ? ev.composedPath() : null;
      if (Array.isArray(path)) {
        for (let i = 0; i < path.length; i++) {
          const n = path[i];
          if (n && n.nodeType === 1 && (n.id === 'gmah-hud' || (n.getAttribute && n.getAttribute('data-gmah-ignore') === 'true'))) {
            return true;
          }
        }
      }
      let cur = ev.target;
      let guard = 0;
      while (cur && cur.nodeType === 1 && guard++ < 32) {
        if (cur.id === 'gmah-hud' || (cur.getAttribute && cur.getAttribute('data-gmah-ignore') === 'true')) {
          return true;
        }
        cur = cur.parentElement || (cur.getRootNode && cur.getRootNode().host) || null;
      }
      return false;
    }

    function isComposerTarget(target) {
      if (!target || target.nodeType !== 1) return false;
      try {
        const tag = (target.tagName || '').toUpperCase();
        if (tag === 'TEXTAREA' || tag === 'INPUT') return true;
        if (target.getAttribute && target.getAttribute('contenteditable') === 'true') return true;
        if (typeof target.closest === 'function' && target.closest('[contenteditable="true"], rich-textarea, .input-area, .prompt-input')) {
          return true;
        }
        if (isInsideRichTextareaOrInputArea(target)) return true;
      } catch (_) {}
      return false;
    }

    let lastNativeModelPickAt = 0;
    let lastNativeModelPickKey = '';
    let lastNativeLevelPickAt = 0;
    let lastNativeLevelPickKey = '';

    function tryCaptureNativeModelOrLevelPick(ev) {
      const verifiedMenuOptions = extractVerifiedModelMenuOptionsFromEvent(ev, document, window);
      if (verifiedMenuOptions && verifiedMenuOptions.length > 0) {
        engine.updateAvailableModelsFromOptions(verifiedMenuOptions);
      }
      const pickedModel = extractUserSelectedModelFromEvent(ev, document, window);
      if (pickedModel) {
        const nowPick = Date.now();
        const normPick = D.normalizeModelName(pickedModel);
        if (!(normPick && normPick === lastNativeModelPickKey && nowPick - lastNativeModelPickAt < 600)) {
          lastNativeModelPickAt = nowPick;
          lastNativeModelPickKey = normPick;
          engine.recordUserSelectedModel(pickedModel, { fromVerifiedMenu: Boolean(verifiedMenuOptions) });
        }
        return true;
      }
      const pickedLevel = extractUserSelectedThinkingLevelFromEvent(ev, document, window);
      if (pickedLevel) {
        const nowPick = Date.now();
        const normPick = D.normalizeModelName(pickedLevel);
        if (!(normPick && normPick === lastNativeLevelPickKey && nowPick - lastNativeLevelPickAt < 600)) {
          lastNativeLevelPickAt = nowPick;
          lastNativeLevelPickKey = normPick;
          engine.recordUserSelectedThinkingLevel(pickedLevel);
        }
        return true;
      }
      return false;
    }

    function handlePointerDown(ev) {
      if (!isContextAlive() || !ev.isTrusted) return;
      if (Date.now() < ignoreTrustedClickUntil) return;
      engine.notifyUserGestureForAudio();
      if (isEventInsideHud(ev)) return;
      // Capture native Gemini model/thinking-level picks on pointerdown too, because Angular MDC
      // overlays can detach the clicked menu item before the subsequent `click` event fires.
      if (tryCaptureNativeModelOrLevelPick(ev)) return;
      const path = typeof ev.composedPath === 'function' ? ev.composedPath() : null;
      const t = (path && path.length > 0 ? path[0] : null) || ev.target;
      engine.recordUserInteraction({ abortAutoModelSwitch: isComposerTarget(t) });
    }

    function handleFocusIn(ev) {
      if (!isContextAlive()) return;
      if (Date.now() < ignoreTrustedClickUntil) return;
      if (isEventInsideHud(ev)) return;
      const path = typeof ev.composedPath === 'function' ? ev.composedPath() : null;
      const t = (path && path.length > 0 ? path[0] : null) || ev.target;
      if (isComposerTarget(t)) {
        engine.recordUserInteraction({ abortAutoModelSwitch: true });
      }
    }

    function handleInput(ev) {
      if (!isContextAlive() || !ev.isTrusted) return;
      if (Date.now() < ignoreTrustedClickUntil) return;
      if (isEventInsideHud(ev)) return;
      const path = typeof ev.composedPath === 'function' ? ev.composedPath() : null;
      const t = (path && path.length > 0 ? path[0] : null) || ev.target;
      if (isComposerTarget(t)) {
        engine.recordUserInteraction({ abortAutoModelSwitch: true, abortPendingAutoSend: true });
      }
    }

    function handleKeydown(ev) {
      if (!isContextAlive() || !ev.isTrusted) return;
      engine.notifyUserGestureForAudio();
      if (isEventInsideHud(ev)) return;
      if ((ev.key === 'Enter' || ev.key === ' ') && !ev.isComposing) {
        if (tryCaptureNativeModelOrLevelPick(ev)) return;
      }
      const path = typeof ev.composedPath === 'function' ? ev.composedPath() : null;
      const t = (path && path.length > 0 ? path[0] : null) || ev.target;
      if (ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
        if (
          t &&
          t.nodeType === 1 &&
          (t.tagName === 'TEXTAREA' ||
            (t.getAttribute && t.getAttribute('contenteditable') === 'true') ||
            (t.closest && t.closest('[contenteditable="true"]')))
        ) {
          engine.onUserManualPrompt();
          return;
        }
      }
      engine.recordUserInteraction({ abortAutoModelSwitch: isComposerTarget(t) });
    }

    function handleClick(ev) {
      if (!isContextAlive() || !ev.isTrusted) return;
      if (Date.now() < ignoreTrustedClickUntil) return;
      if (isEventInsideHud(ev)) return;
      if (tryCaptureNativeModelOrLevelPick(ev)) return;
      const clickPath = typeof ev.composedPath === 'function' ? ev.composedPath() : null;
      const clickTarget = (clickPath && clickPath.length > 0 ? clickPath[0] : null) || ev.target;
      engine.recordUserInteraction({ abortAutoModelSwitch: isComposerTarget(clickTarget) });
      let btn = null;
      if (Array.isArray(clickPath)) {
        for (let i = 0; i < clickPath.length; i++) {
          const node = clickPath[i];
          if (!node || node.nodeType !== 1) continue;
          const tag = (node.tagName || '').toUpperCase();
          const role = (node.getAttribute && node.getAttribute('role') || '').toLowerCase();
          if (tag === 'BUTTON' || role === 'button') {
            btn = node;
            break;
          }
        }
      }
      if (!btn) {
        btn = ev.target && ev.target.closest ? ev.target.closest('button, [role="button"]') : null;
      }
      if (!btn || isIgnoredAncestor(btn)) return;
      const lbl = D.normalizeText(getElementLabel(btn));
      const aria = D.normalizeText((btn.getAttribute && btn.getAttribute('aria-label')) || '');
      const testId = (btn.getAttribute && btn.getAttribute('data-test-id') || '').toLowerCase();
      const cls = typeof btn.className === 'string' ? btn.className : '';
      const inComposerArea = isInsideRichTextareaOrInputArea(btn);
      const exactStopLabel =
        lbl === 'stop' ||
        lbl === 'stop generating' ||
        lbl === 'stop response' ||
        lbl === '停止' ||
        lbl === '停止生成' ||
        lbl === '停止回复' ||
        lbl === '停止回覆' ||
        lbl === '取消生成' ||
        aria === 'stop' ||
        aria === 'stop generating' ||
        aria === 'stop response' ||
        aria === '停止' ||
        aria === '停止生成' ||
        aria === '停止回复' ||
        aria === '取消生成';
      const isExplicitStopBtn =
        /\bstop(?:-button)?\b/i.test(cls) ||
        testId.includes('stop') ||
        (typeof btn.querySelector === 'function' && Boolean(btn.querySelector(STOP_ICON_SELECTOR)));
      // Only treat genuine Stop-generating buttons as manual stop — never ordinary chips/buttons whose text mentions "stop"/"停止"
      if (isExplicitStopBtn || (exactStopLabel && (inComposerArea || engine.isGenerating))) {
        engine.onUserManualStop();
        return;
      }
      const hasSendIcon = (() => {
        if (typeof btn.querySelector !== 'function') return false;
        try {
          if (btn.querySelector(SEND_ICON_SELECTOR)) return true;
          const ic = btn.querySelector('mat-icon, .material-symbols-outlined, .material-symbols-rounded, .google-symbols');
          if (ic && SEND_ICON_TEXT_SET.has(D.normalizeText(ic.textContent || ''))) return true;
        } catch (_) {}
        return false;
      })();
      if (
        lbl === 'send' ||
        lbl === 'send message' ||
        lbl === 'send prompt' ||
        lbl === 'submit' ||
        lbl === '发送' ||
        lbl === '发送消息' ||
        lbl === '发送提示' ||
        lbl === '發送' ||
        lbl === '發送訊息' ||
        lbl === '傳送' ||
        lbl === '傳送訊息' ||
        lbl === '提交' ||
        lbl === '送信' ||
        lbl === 'メッセージを送信' ||
        aria.includes('send') ||
        aria.includes('submit') ||
        aria.includes('发送') ||
        aria.includes('發送') ||
        aria.includes('傳送') ||
        aria.includes('提交') ||
        aria.includes('送信') ||
        testId.includes('send') ||
        testId.includes('submit') ||
        /\b(send-button|submit)\b/i.test(cls) ||
        (inComposerArea && (hasSendIcon || (btn.getAttribute && btn.getAttribute('type') === 'submit'))) ||
        isFollowUpChipElement(btn, lbl)
      ) {
        engine.onUserManualPrompt();
      }
    }

    function scheduleLocalTimer(delay) {
      if (!isContextAlive() || !settingsReady) return;
      const safeDelay = Math.max(50, Math.min(30000, Math.round(Number(delay) || 200)));
      const nextDueAt = Date.now() + safeDelay;
      // Preempt an existing later timer when an urgent earlier scan arrives (e.g., MCP Allow dialog
      // appearing while a 3.5s Continue cooldown timer is pending).
      if (scanTimer) {
        if (scanTimerDueAt > 0 && nextDueAt >= scanTimerDueAt - 40) return;
        clearTimeout(scanTimer);
        scanTimer = null;
        scanTimerDueAt = 0;
      }
      scanTimerDueAt = nextDueAt;
      scanTimer = setTimeout(() => {
        scanTimer = null;
        scanTimerDueAt = 0;
        if (!isContextAlive() || !canRunScanInCurrentVisibility()) return;
        runScanAndSchedule();
      }, safeDelay);
    }

    function scheduleFollowupForResult(res) {
      if (!res || !isContextAlive()) return;
      const nextDelay =
        typeof res.retryInMs === 'number' && res.retryInMs > 0
          ? res.retryInMs + 100
          : typeof res.pendingRetryInMs === 'number' && res.pendingRetryInMs > 0
            ? res.pendingRetryInMs + 120
            : 0;
      if (nextDelay <= 0) return;
      // When CDP Emulation.setFocusEmulationEnabled(true) is active, document.hasFocus() returns true
      // even when the browser window is occluded behind another app; always arm SW tick when bgMode + (hidden/unfocused OR CDP active)!
      const needSwTick = Boolean(
        engine.settings.backgroundMode &&
          (isBackgroundOrUnfocused(document, window) || engine.cdpState === 'active')
      );
      if (needSwTick) {
        sendToBackground({
          type: 'GMAH_SCHEDULE_TICK',
          delayMs: nextDelay,
          reason: res.reason || res.action || 'bg_followup'
        });
        // Always keep a local timer safety net in case the MV3 Service Worker suspends or drops a tick
        scheduleLocalTimer(nextDelay + 150);
        return;
      }
      const isMultiStep =
        (typeof res.action === 'string' &&
          (res.action.startsWith('stall_recover_') ||
            res.action.startsWith('model_switch_') ||
            res.action.startsWith('missing_chip_') ||
            res.action.startsWith('error_recover_') ||
            res.action.startsWith('error_branch_') ||
            res.action.startsWith('handoff_') ||
            res.action === 'clicked_allow' ||
            res.action === 'clicked_continue' ||
            res.action === 'retried_allow' ||
            res.action === 'retried_continue' ||
            res.action === 'prompt_send_retry')) ||
        (typeof res.reason === 'string' &&
          (res.reason === 'human_pacing' ||
            res.reason === 'settling' ||
            res.reason === 'cooldown' ||
            res.reason === 'allow_cooldown' ||
            res.reason === 'mcp_approval_pending' ||
            res.reason === 'pending_user_query' ||
            res.reason === 'generating' ||
            res.reason === 'connecting' ||
            res.reason.startsWith('stall_recover_') ||
            res.reason.startsWith('model_switch_') ||
            res.reason.startsWith('missing_chip_') ||
            res.reason.startsWith('error_recover_') ||
            res.reason.startsWith('error_branch_') ||
            res.reason.startsWith('handoff_')));
      if (isMultiStep) {
        scheduleLocalTimer(nextDelay);
      }
    }

    function runScanAndSchedule() {
      if (!isContextAlive() || !canRunScanInCurrentVisibility()) return null;
      if (docRegistry && !docRegistry._initialScanned) {
        docRegistry.init();
      }
      lastAnyScanAt = Date.now();
      const res = engine.scanOnce();
      scheduleFollowupForResult(res);
      return res;
    }

    function handleVisibilityChange() {
      if (!isContextAlive()) return;
      const bgActive = Boolean(engine.settings.enabled && engine.settings.backgroundMode);
      if (bgActive && !bgPort) {
        connectBackgroundPort();
      }
      if (!document.hidden && bgActive) {
        // Returning from hidden / screen-off / sleep: re-acquire keepalive lock, audio keepalive, refresh port & scan immediately
        syncBackgroundKeepaliveLock();
        engine.syncSilentAudioKeepalive();
        forceReconnectBackgroundPort();
        sendToBackground({ type: 'GMAH_TAB_KEEPALIVE', hidden: false, url: window.location ? window.location.href : '' });
      } else if (document.hidden && bgActive) {
        syncBackgroundKeepaliveLock();
        engine.syncSilentAudioKeepalive();
        sendToBackground({ type: 'GMAH_TAB_KEEPALIVE', hidden: true, url: window.location ? window.location.href : '' });
        sendToBackground({
          type: 'GMAH_SCHEDULE_TICK',
          delayMs: 500,
          reason: 'visibility_hidden'
        });
      } else {
        syncBackgroundKeepaliveLock();
      }
      if (canRunScanInCurrentVisibility()) {
        runScanAndSchedule();
      }
    }

    function handleWindowBlur() {
      if (!isContextAlive()) return;
      if (engine.settings.enabled && engine.settings.backgroundMode) {
        if (!bgPort) connectBackgroundPort();
        sendToBackground({ type: 'GMAH_TAB_KEEPALIVE', hidden: Boolean(document.hidden), url: window.location ? window.location.href : '' });
        sendToBackground({
          type: 'GMAH_SCHEDULE_TICK',
          delayMs: 600,
          reason: 'window_blur'
        });
      }
    }

    function handleWindowFocus() {
      if (!isContextAlive()) return;
      if (engine.settings.enabled && engine.settings.backgroundMode) {
        syncBackgroundKeepaliveLock();
        engine.syncSilentAudioKeepalive();
        forceReconnectBackgroundPort();
        sendToBackground({ type: 'GMAH_TAB_KEEPALIVE', hidden: Boolean(document.hidden), url: window.location ? window.location.href : '' });
      } else if (engine.settings.enabled && !bgPort) {
        connectBackgroundPort();
      }
      if (canRunScanInCurrentVisibility()) {
        runScanAndSchedule();
      }
    }

    // Mode 1: Stealth Anti-Throttle Keepalive (WebRTC Loopback + Dedicated Web Worker Heartbeat)
    webRtcKeepalive =
      typeof WebRtcLoopbackKeepalive === 'function' ? new WebRtcLoopbackKeepalive(window) : null;
    workerHeartbeat =
      typeof WorkerHeartbeatKeepalive === 'function'
        ? new WorkerHeartbeatKeepalive(
            window,
            () => {
              if (!isContextAlive() || !settingsReady) return;
              if (!engine.settings.enabled || !engine.settings.backgroundMode) return;
              if (!isBackgroundOrUnfocused(document, window) && engine.cdpState !== 'active') return;
              if (!canRunScanInCurrentVisibility()) return;
              const nowW = Date.now();
              if (nowW - lastAnyScanAt >= 800) {
                runScanAndSchedule();
              }
            },
            { intervalMs: 500 }
          )
        : null;

    function setBgActiveDomFlag(active, stealthActive) {
      try {
        const rootEl = document && document.documentElement;
        if (!rootEl) return;
        if (active) {
          if (typeof rootEl.setAttribute === 'function') {
            rootEl.setAttribute('data-gmah-bg-active', '1');
          }
          if (rootEl.dataset) rootEl.dataset.gmahBgActive = '1';
        } else {
          if (typeof rootEl.removeAttribute === 'function') {
            rootEl.removeAttribute('data-gmah-bg-active');
          }
          if (rootEl.dataset) delete rootEl.dataset.gmahBgActive;
        }
        const stealthVal = active && stealthActive ? '1' : '0';
        if (typeof rootEl.setAttribute === 'function') {
          rootEl.setAttribute('data-gmah-bg-stealth', stealthVal);
        }
        if (rootEl.dataset) rootEl.dataset.gmahBgStealth = stealthVal;
      } catch (_) {}
    }

    // Chromium Background Tab Freezing Shield: holding a unique per-tab shared Web Lock +
    // local WebRTC Loopback + Web Worker heartbeat + MAIN-world visibility stealth shield
    // prevents Chrome's PageScheduler from freezing or deeply throttling background Gemini tabs.
    function releaseBackgroundKeepaliveLock() {
      bgLockGeneration += 1;
      bgKeepaliveLockPending = false;
      setBgActiveDomFlag(false, false);
      if (webRtcKeepalive) {
        try { webRtcKeepalive.deactivate(); } catch (_) {}
      }
      if (workerHeartbeat) {
        try { workerHeartbeat.stop(); } catch (_) {}
      }
      if (bgKeepaliveLockRelease) {
        const fn = bgKeepaliveLockRelease;
        bgKeepaliveLockRelease = null;
        try { fn(); } catch (_) {}
      }
    }

    function syncBackgroundKeepaliveLock() {
      const shouldHold = Boolean(
        isContextAlive() &&
          engine.settings.enabled &&
          engine.settings.backgroundMode
      );
      if (!shouldHold) {
        releaseBackgroundKeepaliveLock();
        return;
      }
      const stealthEnabled = engine.settings.bgStealthKeepalive !== false;
      setBgActiveDomFlag(true, stealthEnabled);
      if (webRtcKeepalive) {
        try { webRtcKeepalive.sync(stealthEnabled); } catch (_) {}
      }
      if (workerHeartbeat) {
        try { workerHeartbeat.sync(stealthEnabled); } catch (_) {}
      }
      if (bgKeepaliveLockRelease || bgKeepaliveLockPending) return;
      const nav = typeof navigator !== 'undefined' ? navigator : (window && window.navigator);
      if (!nav || !nav.locks || typeof nav.locks.request !== 'function') return;
      bgKeepaliveLockPending = true;
      const gen = bgLockGeneration;
      try {
        const lockPromise = nav.locks.request(bgLockName, { mode: 'shared' }, () => {
          return new Promise((resolve) => {
            bgKeepaliveLockPending = false;
            if (
              gen !== bgLockGeneration ||
              !isContextAlive() ||
              !engine.settings.enabled ||
              !engine.settings.backgroundMode
            ) {
              resolve();
              return;
            }
            bgKeepaliveLockRelease = resolve;
          });
        });
        if (lockPromise && typeof lockPromise.catch === 'function') {
          lockPromise.catch(() => {
            if (gen === bgLockGeneration) bgKeepaliveLockPending = false;
          });
        }
      } catch (_) {
        if (gen === bgLockGeneration) bgKeepaliveLockPending = false;
      }
    }

    function handlePageFreeze() {
      // Do NOT voluntarily release keepalive locks/audio/WebRTC when backgroundMode is active;
      // releasing on freeze would let Chrome permanently suspend this Gemini tab!
      if (!isContextAlive() || !engine.settings.enabled || !engine.settings.backgroundMode) {
        releaseBackgroundKeepaliveLock();
        engine.stopSilentAudioKeepalive();
      }
    }

    function handlePageUnload() {
      releaseBackgroundKeepaliveLock();
      engine.stopSilentAudioKeepalive();
    }

    function handlePageResume() {
      if (!isContextAlive()) return;
      syncBackgroundKeepaliveLock();
      engine.syncSilentAudioKeepalive();
      forceReconnectBackgroundPort();
      if (canRunScanInCurrentVisibility()) {
        runScanAndSchedule();
      }
    }

    function handleViewportResize() {
      if (!isContextAlive()) return;
      engine.recordViewportResize();
      if (canRunScanInCurrentVisibility()) {
        scheduleScan(450);
      }
    }

    function teardownStaleContext() {
      if (contextInvalidated) return;
      contextInvalidated = true;
      releaseBackgroundKeepaliveLock();
      engine.stopSilentAudioKeepalive();
      try {
        if (document && document.documentElement) {
          if (typeof document.documentElement.setAttribute === 'function') {
            document.documentElement.setAttribute('data-gmah-disabled', '1');
          }
          if (
            myExtId &&
            typeof document.documentElement.getAttribute === 'function' &&
            document.documentElement.getAttribute('data-gmah-ext-id') === myExtId &&
            typeof document.documentElement.removeAttribute === 'function'
          ) {
            document.documentElement.removeAttribute('data-gmah-ext-id');
          }
        }
      } catch (_) {}
      if (docRegistry) {
        try {
          docRegistry.clear();
          unregisterShadowRegistry(document.body);
          unregisterShadowRegistry(document);
        } catch (_) {}
      }
      if (observer) {
        try { observer.disconnect(); } catch (_) {}
        observer = null;
      }
      if (heartbeatInterval) {
        clearInterval(heartbeatInterval);
        heartbeatInterval = null;
      }
      if (scanTimer) {
        clearTimeout(scanTimer);
        scanTimer = null;
        scanTimerDueAt = 0;
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
      if (bgPort) {
        try { bgPort.disconnect(); } catch (_) {}
        bgPort = null;
      }
      if (hud) {
        try { hud.unmount(); } catch (_) {}
      }
      try {
        document.removeEventListener('pointerdown', handlePointerDown, true);
        document.removeEventListener('focusin', handleFocusIn, true);
        document.removeEventListener('input', handleInput, true);
        document.removeEventListener('keydown', handleKeydown, true);
        document.removeEventListener('click', handleClick, true);
        document.removeEventListener('visibilitychange', handleVisibilityChange);
        document.removeEventListener('freeze', handlePageFreeze);
        document.removeEventListener('resume', handlePageResume);
        window.removeEventListener('blur', handleWindowBlur);
        window.removeEventListener('focus', handleWindowFocus);
        window.removeEventListener('resize', handleViewportResize);
        if (window.visualViewport && typeof window.visualViewport.removeEventListener === 'function') {
          window.visualViewport.removeEventListener('resize', handleViewportResize);
        }
        window.removeEventListener('pagehide', handlePageUnload);
        window.removeEventListener('beforeunload', handlePageUnload);
      } catch (_) {}
      try {
        delete window.__GMAH_BOOTSTRAPPED__;
      } catch (_) {
        window.__GMAH_BOOTSTRAPPED__ = false;
      }
    }

    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('focusin', handleFocusIn, true);
    document.addEventListener('input', handleInput, true);
    document.addEventListener('keydown', handleKeydown, true);
    document.addEventListener('click', handleClick, true);

    // Observe DOM mutations outside HUD (including open ShadowRoots of Material Web Components).
    // When tab is hidden/minimized or unfocused and backgroundMode is on, use microtask scheduling
    // PLUS Service Worker delayed ticks so Chrome's background timer throttling can never stall clicks!
    let lastMicrotaskScanAt = 0;
    let microtaskQueued = false;
    const observedShadowRoots = typeof WeakSet === 'function' ? new WeakSet() : null;

    function observeShadowTree(rootNode) {
      if (!observer || !rootNode) return;
      const attach = (sr) => {
        if (!sr || (observedShadowRoots && observedShadowRoots.has(sr))) return;
        if (observedShadowRoots) observedShadowRoots.add(sr);
        try {
          observer.observe(sr, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: true,
            attributeFilter: ['disabled', 'hidden', 'aria-hidden', 'aria-disabled']
          });
        } catch (_) {}
      };
      if (rootNode.shadowRoot) {
        attach(rootNode.shadowRoot);
        observeShadowTree(rootNode.shadowRoot);
      }
      if (typeof rootNode.querySelectorAll === 'function') {
        const descendants = rootNode.querySelectorAll('*');
        for (let i = 0; i < descendants.length; i++) {
          const d = descendants[i];
          if (d && d.shadowRoot && !isIgnoredAncestor(d)) {
            attach(d.shadowRoot);
            observeShadowTree(d.shadowRoot);
          }
        }
      }
    }

    function scheduleScan(delay) {
      if (!isContextAlive() || !settingsReady) return;
      if (isBackgroundOrUnfocused(document, window) && engine.settings.backgroundMode) {
        if (!microtaskQueued) {
          microtaskQueued = true;
          Promise.resolve().then(() => {
            microtaskQueued = false;
            if (!isContextAlive() || !canRunScanInCurrentVisibility()) return;
            const now = Date.now();
            if (now - lastMicrotaskScanAt >= 200) {
              lastMicrotaskScanAt = now;
              runScanAndSchedule();
            } else {
              // Fast 250ms SW follow-up so rapid MCP Allow dialogs aren't delayed while Continue still settles cleanly
              sendToBackground({
                type: 'GMAH_SCHEDULE_TICK',
                delayMs: 250,
                reason: 'bg_mutation_burst'
              });
            }
          });
        }
        return;
      }
      scheduleLocalTimer(delay);
    }

    if (typeof MutationObserver === 'function' && document.body) {
      observer = new MutationObserver((mutations) => {
        if (!isContextAlive()) return;
        let relevantContent = false;
        let relevantAttr = false;
        for (const m of mutations) {
          if (m.addedNodes && m.addedNodes.length > 0) {
            for (let i = 0; i < m.addedNodes.length; i++) {
              const added = m.addedNodes[i];
              if (added && added.nodeType === 1 && !isIgnoredAncestor(added)) {
                if (docRegistry) {
                  docRegistry.scanSubtree(added, 0);
                } else {
                  observeShadowTree(added);
                }
              }
            }
          }
          if (m.target && !isIgnoredAncestor(m.target) && !isNoisyMutationTarget(m.target)) {
            if (m.type === 'attributes') {
              relevantAttr = true;
            } else if (m.type === 'childList') {
              // Ignore body/container childList mutations that ONLY add/remove HUD, tooltip, backdrop, or ripple nodes
              const added = m.addedNodes || [];
              const removed = m.removedNodes || [];
              let hasSubstantiveNode = added.length === 0 && removed.length === 0;
              for (let i = 0; !hasSubstantiveNode && i < added.length; i++) {
                const n = added[i];
                if (n && !isIgnoredAncestor(n) && !isNoisyMutationTarget(n)) {
                  hasSubstantiveNode = true;
                }
              }
              for (let i = 0; !hasSubstantiveNode && i < removed.length; i++) {
                const n = removed[i];
                if (n && !isIgnoredAncestor(n) && !isNoisyMutationTarget(n)) {
                  hasSubstantiveNode = true;
                }
              }
              if (hasSubstantiveNode) {
                relevantContent = true;
              }
            } else {
              relevantContent = true;
            }
          }
        }
        if (relevantContent) {
          engine.recordMutation();
          scheduleScan(300);
        } else if (relevantAttr) {
          scheduleScan(200);
        }
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: ['disabled', 'hidden', 'aria-hidden', 'aria-disabled']
      });
      if (docRegistry) {
        docRegistry.init();
      } else {
        observeShadowTree(document.body);
      }
    }

    // Background Service Worker Port (keeps scanning alive at 1.5s intervals + seamless 4-min rotation)
    let quickReconnectCount = 0;
    let lastQuickReconnectWindowAt = 0;
    let rotatingPort = false;

    function forceReconnectBackgroundPort() {
      if (!isContextAlive()) return;
      if (bgPort) {
        rotatingPort = true;
        const old = bgPort;
        bgPort = null;
        try { old.disconnect(); } catch (_) {}
        rotatingPort = false;
      }
      connectBackgroundPort();
    }

    function connectBackgroundPort() {
      if (!isContextAlive()) return;
      if (
        typeof chrome === 'undefined' ||
        !chrome.runtime ||
        !chrome.runtime.id ||
        typeof chrome.runtime.connect !== 'function'
      ) {
        return;
      }
      if (bgPort) return;
      try {
        const port = chrome.runtime.connect({ name: 'gmah-tab' });
        bgPort = port;
        port.onMessage.addListener((msg) => {
          if (!isContextAlive()) return;
          quickReconnectCount = 0;
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'GMAH_CDP_STATE') {
            engine.setCdpState(msg.state);
            return;
          }
          if (msg.type === 'GMAH_ROTATE_PORT') {
            // Proactively replace the long-lived port before Chrome's 5-min MV3 forced disconnect
            port.__gmahRotating = true;
            if (bgPort === port) {
              bgPort = null;
            }
            try { port.disconnect(); } catch (_) {}
            connectBackgroundPort();
            return;
          }
          if (msg.type === 'GMAH_BG_TICK') {
            if (canRunScanInCurrentVisibility()) {
              const nowTick = Date.now();
              const recentMutation = Boolean(
                engine.lastMutationAt > 0 &&
                  nowTick - engine.lastMutationAt < Math.max(4000, (engine.settings.idleSettleMs || 1800) + 1500)
              );
              const isFgIdle = Boolean(
                observer &&
                  !document.hidden &&
                  !recentMutation &&
                  !engine.isGenerating &&
                  engine.stallStartAt === 0 &&
                  !engine.stallRecovery &&
                  !engine.modelGuard &&
                  !engine.missingChipContinue &&
                  !engine.errorContinueFlow &&
                  !engine.errorBranchFlow &&
                  !engine.handoffFlow &&
                  !engine.pendingNewChatHandoff &&
                  !engine.pendingHumanAction &&
                  !engine.pendingPromptSendVerify &&
                  (!engine.clickAttempts || engine.clickAttempts.size === 0) &&
                  lastAnyScanAt > 0 &&
                  nowTick - lastAnyScanAt < 4000
              );
              if (!isFgIdle) {
                runScanAndSchedule();
              }
            }
            try {
              if (bgPort === port) {
                port.postMessage({ type: 'GMAH_TAB_PONG', ts: Date.now(), hidden: Boolean(document.hidden) });
              }
            } catch (_) {
              // Ignore transient port close
            }
          }
        });
        port.onDisconnect.addListener(() => {
          if (bgPort === port) {
            bgPort = null;
          }
          if (port.__gmahRotating || !isContextAlive()) return;
          if (!chrome.runtime || !chrome.runtime.id) {
            teardownStaleContext();
            return;
          }
          const reconnectNow = Date.now();
          if (reconnectNow - lastQuickReconnectWindowAt >= 30000) {
            quickReconnectCount = 0;
            lastQuickReconnectWindowAt = reconnectNow;
          }
          if (isBackgroundOrUnfocused(document, window) && engine.settings.backgroundMode && quickReconnectCount < 10) {
            quickReconnectCount += 1;
            // Wake Service Worker via sendMessage before reconnecting Port so restarts don't burn retries
            if (typeof chrome.runtime.sendMessage === 'function') {
              try {
                chrome.runtime.sendMessage({ type: 'GMAH_TAB_KEEPALIVE', hidden: Boolean(document.hidden) }, () => {
                  void (chrome.runtime && chrome.runtime.lastError);
                  if (isContextAlive() && !bgPort) connectBackgroundPort();
                });
                return;
              } catch (_) {}
            }
            Promise.resolve().then(() => connectBackgroundPort());
            return;
          }
          if (!reconnectTimer) {
            reconnectTimer = setTimeout(() => {
              reconnectTimer = null;
              connectBackgroundPort();
            }, 2500);
          }
        });
        port.postMessage({
          type: 'GMAH_TAB_HELLO',
          url: window.location.href,
          hidden: Boolean(document.hidden),
          stallAlertActive: Boolean(engine.stallAlertActive),
          breakerTripped: Boolean(engine.circuitBreaker && engine.circuitBreaker.tripped)
        });
      } catch (_) {
        bgPort = null;
        isContextAlive();
      }
    }

    connectBackgroundPort();
    syncBackgroundKeepaliveLock();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('freeze', handlePageFreeze);
    document.addEventListener('resume', handlePageResume);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);
    window.addEventListener('resize', handleViewportResize);
    if (window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
      window.visualViewport.addEventListener('resize', handleViewportResize);
    }
    window.addEventListener('pagehide', handlePageUnload);
    window.addEventListener('beforeunload', handlePageUnload);

    // Adaptive foreground safety-net heartbeat (MutationObserver + user events drive immediate scans;
    // Service Worker Port + Alarms take over when tab is hidden)
    heartbeatInterval = setInterval(() => {
      if (!isContextAlive()) return;
      syncBackgroundKeepaliveLock();
      if (!bgPort && engine.settings.enabled && engine.settings.backgroundMode) {
        connectBackgroundPort();
      }
      if (hud && engine.settings.showHud && !document.getElementById('gmah-hud')) {
        hud.mount();
      }
      if (!canRunScanInCurrentVisibility()) return;
      const nowHb = Date.now();
      const isActiveFlow = Boolean(
        engine.isGenerating ||
          engine.stallStartAt > 0 ||
          engine.stallRecovery ||
          engine.modelGuard ||
          engine.missingChipContinue ||
          engine.errorContinueFlow ||
          engine.errorBranchFlow ||
          engine.handoffFlow ||
          engine.pendingNewChatHandoff ||
          engine.pendingHumanAction ||
          engine.pendingPromptSendVerify ||
          (engine.clickAttempts && engine.clickAttempts.size > 0)
      );
      // When MutationObserver is active on a quiet foreground tab (no mutations for 15s & no active flow),
      // calm the safety-net heartbeat to 4.5s; otherwise scan when >= 1200ms (or immediately if no observer).
      const isQuietObservedFg = Boolean(
        observer &&
          !document.hidden &&
          !isActiveFlow &&
          engine.lastMutationAt > 0 &&
          nowHb - engine.lastMutationAt >= 15000
      );
      if (!observer || lastAnyScanAt === 0 || nowHb - lastAnyScanAt >= (isQuietObservedFg ? 4500 : 1000)) {
        runScanAndSchedule();
      }
    }, 1200);

    // Runtime message listener for popup quick actions & background alarm wakes
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (!isContextAlive() || !msg || typeof msg !== 'object') return;
        if (msg.type === 'GMAH_CDP_STATE') {
          engine.setCdpState(msg.state);
          sendResponse({ ok: true });
        } else if (msg.type === 'GMAH_BG_TICK') {
          if (
            !bgPort ||
            msg.source === 'pong_recovery' ||
            msg.source === 'alarm' ||
            msg.source === 'resync' ||
            msg.source === 'keepalive_sync'
          ) {
            forceReconnectBackgroundPort();
          }
          if (canRunScanInCurrentVisibility()) {
            const res = runScanAndSchedule();
            sendResponse({ ok: true, result: res });
          } else {
            sendResponse({ ok: true, skipped: 'background_disabled' });
          }
        } else if (msg.type === 'GMAH_APPLY_SETTINGS' && msg.settings) {
          const prevEffModel = engine.settings ? engine.settings.preferredModel : '';
          const prevEffLevel = engine.settings ? engine.settings.preferredThinkingLevel : '';
          engine.updateSettings(msg.settings, false);
          if (!engine.settings.enabled && scanTimer) {
            clearTimeout(scanTimer);
            scanTimer = null;
            scanTimerDueAt = 0;
          }
          syncBackgroundKeepaliveLock();
          if (engine.settings.enabled && engine.settings.backgroundMode && !bgPort) {
            connectBackgroundPort();
          }
          sendToBackground({
            type: 'GMAH_TAB_KEEPALIVE',
            hidden: Boolean(document.hidden),
            url: window.location ? window.location.href : ''
          });
          const effectiveModelOrLevelChanged =
            engine.settings.preferredModel !== prevEffModel ||
            engine.settings.preferredThinkingLevel !== prevEffLevel;
          if (
            effectiveModelOrLevelChanged &&
            engine.settings.enabled &&
            engine.settings.modelLockEnabled &&
            engine.settings.preferredModel &&
            !engine.isGenerating &&
            canRunScanInCurrentVisibility()
          ) {
            const switchRes = engine.forceModelCheckOrSwitch({ inspectOnly: false });
            scheduleFollowupForResult(switchRes);
          }
          sendResponse({ ok: true, state: engine.getState() });
        } else if (msg.type === 'GMAH_UPDATE_CHAT_OVERRIDE' && msg.override) {
          engine.syncConversationKeyFromLocation();
          const ov = Object.assign({}, msg.override);
          if (ov.silentAudioKeepalive === true && !engine.settings.backgroundMode && !Object.prototype.hasOwnProperty.call(ov, 'backgroundMode')) {
            ov.backgroundMode = true;
          }
          engine.updateChatOverride(ov, true);
          if (!engine.settings.enabled && scanTimer) {
            clearTimeout(scanTimer);
            scanTimer = null;
            scanTimerDueAt = 0;
          }
          syncBackgroundKeepaliveLock();
          if (engine.settings.enabled && engine.settings.backgroundMode && !bgPort) {
            connectBackgroundPort();
          }
          sendToBackground({
            type: 'GMAH_TAB_KEEPALIVE',
            hidden: Boolean(document.hidden),
            url: window.location ? window.location.href : ''
          });
          sendResponse({ ok: true, state: engine.getState() });
        } else if (msg.type === 'GMAH_RESET_CHAT_OVERRIDE') {
          engine.clearChatOverride(true);
          if (!engine.settings.enabled && scanTimer) {
            clearTimeout(scanTimer);
            scanTimer = null;
            scanTimerDueAt = 0;
          }
          syncBackgroundKeepaliveLock();
          sendToBackground({
            type: 'GMAH_TAB_KEEPALIVE',
            hidden: Boolean(document.hidden),
            url: window.location ? window.location.href : ''
          });
          sendResponse({ ok: true, state: engine.getState() });
        } else if (msg.type === 'GMAH_GET_STATE') {
          engine.syncConversationKeyFromLocation();
          if (engine.settings.enabled && engine.settings.backgroundMode && !bgPort) {
            connectBackgroundPort();
          }
          sendResponse({ ok: true, state: engine.getState() });
        } else if (msg.type === 'GMAH_RESET_BREAKER') {
          engine.clearBreaker();
          sendResponse({ ok: true, state: engine.getState() });
        } else if (msg.type === 'GMAH_EMERGENCY_STOP') {
          engine.emergencyStop();
          sendResponse({ ok: true, state: engine.getState() });
        } else if (msg.type === 'GMAH_FORCE_STALL_RECOVER') {
          const res = engine.forceStallRecovery();
          scheduleFollowupForResult(res);
          sendResponse({ ok: true, result: res, state: engine.getState() });
        } else if (msg.type === 'GMAH_DETECT_MODELS') {
          const res = engine.forceModelCheckOrSwitch({ inspectOnly: true });
          scheduleFollowupForResult(res);
          sendResponse({ ok: true, result: res, state: engine.getState() });
        } else if (msg.type === 'GMAH_FORCE_MODEL_SWITCH') {
          const res = engine.forceModelCheckOrSwitch({
            inspectOnly: false,
            model: typeof msg.model === 'string' ? msg.model : undefined
          });
          scheduleFollowupForResult(res);
          sendResponse({ ok: true, result: res, state: engine.getState() });
        } else if (msg.type === 'GMAH_USE_CURRENT_MODEL') {
          const info = engine.detectCurrentModelInfo();
          const detected = D.sanitizeModelName(info && info.detectedModel, '');
          if (detected) {
            engine.updateSettings({ preferredModel: detected }, true);
            engine.addLog(engine.tr('logPreferredModelSet', { model: detected }));
          }
          sendResponse({ ok: true, detectedModel: detected, state: engine.getState() });
        } else if (msg.type === 'GMAH_RESET_HUD_POS') {
          if (hud && typeof hud.resetPosition === 'function') {
            hud.resetPosition();
          }
          sendResponse({ ok: true, state: engine.getState() });
        } else if (msg.type === 'GMAH_OPEN_GUIDE') {
          if (engine.globalSettings.hudMinimized) {
            engine.updateSettings({ hudMinimized: false }, true);
          }
          if (hud && typeof hud.openGuide === 'function') {
            hud.openGuide(0);
          }
          sendResponse({ ok: true, state: engine.getState() });
        }
      });
    }
  }

  bootstrapBrowser();
})(typeof globalThis !== 'undefined' ? globalThis : window);
