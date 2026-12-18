(function (root) {
  'use strict';

  var ALLOWED_CONTEXTS = {
    analysis: true,
    practice: true,
    puzzles: true,
    study: true,
    bot_game: true,
    personal: true,
    openings: true,
    custom_lab: true,
  };

  function evaluateFairPlay(params) {
    var permissions = (params && params.permissions) || {};
    if (!permissions.screenVisionGranted || !permissions.fairPlayAccepted) {
      return {
        allowed: false,
        locked: false,
        needsPermission: true,
        reason: 'Grant Screen Vision & Fair-Play permission to analyze boards on your desktop.',
      };
    }

    var bridgeBoard = params && params.bridgeBoard ? params.bridgeBoard : null;
    if (bridgeBoard && bridgeBoard.isLivePvpLocked) {
      return {
        allowed: false,
        locked: true,
        needsPermission: false,
        reason:
          bridgeBoard.fairPlayReason ||
          'Live competitive PvP match detected. Move suggestions are paused under Fair-Play policy.',
      };
    }

    var context = (bridgeBoard && bridgeBoard.context) || (params && params.context) || 'analysis';
    if (context === 'pvp_live') {
      return {
        allowed: false,
        locked: true,
        needsPermission: false,
        reason: 'Live PvP context detected. Move suggestions are paused under Fair-Play policy.',
      };
    }

    var strictMode = Boolean(params && params.strictFairPlay);
    if (strictMode && bridgeBoard && !ALLOWED_CONTEXTS[context]) {
      return {
        allowed: false,
        locked: true,
        needsPermission: false,
        reason: 'Strict Fair-Play Mode: allowed only in analysis, puzzles, studies, and bot games.',
      };
    }

    return {
      allowed: true,
      locked: false,
      needsPermission: false,
      reason: null,
    };
  }

  root.NexusBrawlDesktopFairPlay = { evaluateFairPlay: evaluateFairPlay };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { evaluateFairPlay: evaluateFairPlay };
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
