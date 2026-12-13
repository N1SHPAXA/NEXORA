(function (root) {
  'use strict';

  /**
   * Fair-Play & Universal Board Policy Guard:
   * - Never injects into or modifies host game logic.
   * - Never automates moves or clicks.
   * - Enforces Fair-Play pauses during live online PvP matches while supporting
   *   analysis, puzzles, computer games, and general webpage chessboards after explicit user consent.
   */
  function classifyPageFairPlay(href, hasLiveClockDom) {
    var url;
    try {
      url = new URL(href);
    } catch (_e) {
      return {
        platform: 'web',
        context: 'analysis',
        allowBoardDetection: true,
        allowSuggestionsOnPageBoard: true,
        isLivePvpLocked: false,
        reason: null,
      };
    }

    var host = url.hostname.toLowerCase();
    var path = url.pathname.toLowerCase();

    if (host.includes('lichess.org')) {
      var isAllowedLichess =
        path.startsWith('/analysis') ||
        path.startsWith('/study') ||
        path.startsWith('/training') ||
        path.startsWith('/practice') ||
        path.startsWith('/editor');
      if (isAllowedLichess && !hasLiveClockDom) {
        return {
          platform: 'lichess',
          context: path.startsWith('/training') ? 'puzzles' : 'analysis',
          allowBoardDetection: true,
          allowSuggestionsOnPageBoard: true,
          isLivePvpLocked: false,
          reason: null,
        };
      }
      return {
        platform: 'lichess',
        context: 'pvp_live',
        allowBoardDetection: true,
        allowSuggestionsOnPageBoard: false,
        isLivePvpLocked: true,
        reason: 'Live Lichess match detected. Overlays and hints are paused under Fair-Play policy.',
      };
    }

    if (host.includes('chess.com')) {
      var isAllowedChessCom =
        path.startsWith('/analysis') ||
        path.startsWith('/practice') ||
        path.startsWith('/puzzles') ||
        path.startsWith('/explorer') ||
        path.startsWith('/play/computer');
      var isLivePvpPath =
        path.startsWith('/game/live') ||
        path.startsWith('/play/online') ||
        path.startsWith('/live');

      if (isAllowedChessCom && !isLivePvpPath) {
        return {
          platform: 'chesscom',
          context: path.startsWith('/play/computer') ? 'bot_game' : path.startsWith('/puzzles') ? 'puzzles' : 'analysis',
          allowBoardDetection: true,
          allowSuggestionsOnPageBoard: true,
          isLivePvpLocked: false,
          reason: null,
        };
      }
      if (isLivePvpPath || (hasLiveClockDom && path.includes('/game'))) {
        return {
          platform: 'chesscom',
          context: 'pvp_live',
          allowBoardDetection: true,
          allowSuggestionsOnPageBoard: false,
          isLivePvpLocked: true,
          reason: 'Live Chess.com PvP game detected. Overlays and hints are paused under Fair-Play policy.',
        };
      }
      return {
        platform: 'chesscom',
        context: 'analysis',
        allowBoardDetection: true,
        allowSuggestionsOnPageBoard: true,
        isLivePvpLocked: false,
        reason: null,
      };
    }

    if (host.includes('facebook.com') || host.includes('fb.com')) {
      return {
        platform: 'facebook',
        context: 'analysis',
        allowBoardDetection: true,
        allowSuggestionsOnPageBoard: true,
        isLivePvpLocked: false,
        reason: null,
      };
    }

    return {
      platform: 'web',
      context: 'analysis',
      allowBoardDetection: true,
      allowSuggestionsOnPageBoard: true,
      isLivePvpLocked: false,
      reason: null,
    };
  }

  root.NexusBrawlFairPlay = { classifyPageFairPlay: classifyPageFairPlay };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { classifyPageFairPlay: classifyPageFairPlay };
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
