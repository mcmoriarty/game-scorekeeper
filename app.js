(() => {
  'use strict';

  const STORAGE_KEY = 'game_scorekeeper_state_v1';

  /* ==========================================================================
     MODULAR GAME RULE PRESETS
     Add future games by adding a new entry to GAME_PRESETS.
     ========================================================================== */
  const GAME_PRESETS = {
    flip7: {
      id: 'flip7',
      name: 'Flip 7',
      tagline: 'Official card calculator • 200 pt target',
      description:
        'Tap Number cards (0–12) and Modifiers (x2, +2..+10). Tap a selected number again to mark a Duplicate Bust. First round at 200+ ends the game; ties trigger sudden death.',
      defaultTarget: 200,
      allowCustomTarget: false,
      calculatorType: 'flip7',
      minPlayers: 2,
      defaultPlayers: [],
      evaluateWinCondition(players, targetScore) {
        const totals = players.map((p) => ({ id: p.id, name: p.name, total: p.total }));
        const maxScore = Math.max(...totals.map((p) => p.total), 0);
        if (maxScore < targetScore) {
          return { status: 'playing', leaders: [], maxScore };
        }
        const leaders = totals.filter((p) => p.total === maxScore);
        if (leaders.length === 1) {
          return { status: 'winner', leaders, maxScore };
        }
        return { status: 'sudden_death', leaders, maxScore };
      }
    },
    generic: {
      id: 'generic',
      name: 'Generic Scorekeeper',
      tagline: 'Custom target • +/- quick buttons & rounds',
      description:
        'Flexible scorekeeper for any tabletop or card game. Adjust points directly with +/- buttons or log round-by-round scores with full history and undo.',
      defaultTarget: 100,
      allowCustomTarget: true,
      calculatorType: 'generic',
      minPlayers: 1,
      defaultPlayers: [],
      evaluateWinCondition(players, targetScore) {
        if (!targetScore || targetScore <= 0) {
          return { status: 'playing', leaders: [], maxScore: 0 };
        }
        const totals = players.map((p) => ({ id: p.id, name: p.name, total: p.total }));
        const maxScore = Math.max(...totals.map((p) => p.total), 0);
        if (maxScore < targetScore) {
          return { status: 'playing', leaders: [], maxScore };
        }
        const leaders = totals.filter((p) => p.total === maxScore);
        if (leaders.length === 1) {
          return { status: 'winner', leaders, maxScore };
        }
        return { status: 'sudden_death', leaders, maxScore };
      }
    }
  };

  /* ==========================================================================
     FLIP 7 STRICT OFFICIAL SCORING ENGINE
     1. Sum face value of unique Number cards (0–12). 0 = 0 pts, counts for 7-card bonus.
     2. If x2 is selected, double ONLY the Number cards sum.
     3. Add +2, +4, +6, +8, +10 modifier cards.
     4. If 7 unique Number cards are selected, add +15 Flip 7 bonus.
     Duplicate number or manual Bust = 0 pts for the round (including modifiers).
     ========================================================================== */
  function calculateFlip7Score(draft) {
    if (draft.entryMode === 'manual') {
      if (draft.manualBust) {
        return {
          total: 0,
          busted: true,
          flip7Bonus: false,
          numberSum: 0,
          doubledSum: 0,
          modifierSum: 0,
          summary: 'Busted (0 pts)'
        };
      }
      const val = Number.isFinite(draft.manualScore) ? Math.max(0, Math.round(draft.manualScore)) : 0;
      return {
        total: val,
        busted: false,
        flip7Bonus: false,
        numberSum: val,
        doubledSum: val,
        modifierSum: 0,
        summary: `Manual entry: ${val} pts`
      };
    }

    const uniqueNumbers = Array.from(new Set(draft.numbers || [])).sort((a, b) => a - b);
    const hasDuplicate = (draft.duplicateNumbers || []).length > 0;
    const busted = Boolean(draft.manualBust || hasDuplicate);

    if (busted) {
      const dupText = hasDuplicate ? `Duplicate ${draft.duplicateNumbers.join(', ')}` : 'Busted';
      return {
        total: 0,
        busted: true,
        flip7Bonus: false,
        numberSum: 0,
        doubledSum: 0,
        modifierSum: 0,
        summary: `${dupText} — 0 pts (modifiers void)`
      };
    }

    // Step 1: Sum face value of Number cards
    const numberSum = uniqueNumbers.reduce((acc, n) => acc + n, 0);

    // Step 2: If x2 is selected, double ONLY the Number cards sum
    const hasX2 = Boolean(draft.modifiers && draft.modifiers.includes('x2'));
    const doubledSum = hasX2 ? numberSum * 2 : numberSum;

    // Step 3: Add +2..+10 modifier cards
    const additiveMods = (draft.modifiers || [])
      .filter((m) => m !== 'x2')
      .map((m) => parseInt(m.replace('+', ''), 10))
      .filter((n) => !Number.isNaN(n));
    const modifierSum = additiveMods.reduce((acc, n) => acc + n, 0);

    // Step 4: If 7 unique Number cards are selected, add +15 Flip 7 bonus
    const flip7Bonus = uniqueNumbers.length >= 7;
    const bonusPoints = flip7Bonus ? 15 : 0;

    const total = doubledSum + modifierSum + bonusPoints;

    const parts = [];
    parts.push(hasX2 ? `(${numberSum} × 2)` : `${numberSum}`);
    if (modifierSum > 0) parts.push(`+${modifierSum}`);
    if (flip7Bonus) parts.push(`+15 Flip 7`);

    return {
      total,
      busted: false,
      flip7Bonus,
      numberSum,
      doubledSum,
      modifierSum,
      summary: `${parts.join(' ')} = ${total} pts`
    };
  }

  /* ==========================================================================
     APPLICATION STATE & PERSISTENCE
     ========================================================================== */
  let state = loadState();
  let modalContext = null;
  let confirmCallback = null;

  function createEmptyState() {
    return {
      view: 'home', // 'home' | 'setup' | 'game'
      setupPresetId: 'flip7',
      setupPlayers: [],
      setupTarget: 200,
      activeTab: 'scoreboard', // 'scoreboard' | 'history'
      game: null
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return createEmptyState();
      const parsed = JSON.parse(raw);
      return { ...createEmptyState(), ...parsed };
    } catch {
      return createEmptyState();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota errors in restricted environments
    }
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getPlayerTotals(game) {
    const map = {};
    for (const p of game.players) {
      map[p.id] = 0;
    }
    for (const round of game.rounds) {
      for (const p of game.players) {
        const entry = round.scores[p.id];
        if (entry && typeof entry.points === 'number') {
          map[p.id] += entry.points;
        }
      }
    }
    return game.players.map((p) => ({
      ...p,
      total: map[p.id] || 0
    }));
  }

  /* ==========================================================================
     DOM REFERENCES
     ========================================================================== */
  const el = {
    appShell: document.getElementById('app'),
    edgeSwipeIndicator: document.getElementById('edge-swipe-indicator'),
    btnHome: document.getElementById('btn-home'),
    btnRailBack: document.getElementById('btn-rail-back'),
    headerTitle: document.getElementById('header-title'),
    headerSubtitle: document.getElementById('header-subtitle'),
    btnUndo: document.getElementById('btn-undo'),
    btnNewGame: document.getElementById('btn-new-game'),

    viewHome: document.getElementById('view-home'),
    viewSetup: document.getElementById('view-setup'),
    viewGame: document.getElementById('view-game'),

    resumeBanner: document.getElementById('resume-banner'),
    resumeTitle: document.getElementById('resume-title'),
    resumeMeta: document.getElementById('resume-meta'),
    btnResume: document.getElementById('btn-resume'),
    gameSelectorGrid: document.getElementById('game-selector-grid'),

    setupGameName: document.getElementById('setup-game-name'),
    setupRuleBadge: document.getElementById('setup-rule-badge'),
    setupGameDesc: document.getElementById('setup-game-desc'),
    customTargetWrap: document.getElementById('custom-target-wrap'),
    inputTargetScore: document.getElementById('input-target-score'),
    inputPlayerName: document.getElementById('input-player-name'),
    btnAddPlayer: document.getElementById('btn-add-player'),
    setupPlayerList: document.getElementById('setup-player-list'),

    gameStatusBanner: document.getElementById('game-status-banner'),
    tabScoreboard: document.getElementById('tab-scoreboard'),
    tabHistory: document.getElementById('tab-history'),
    panelScoreboard: document.getElementById('panel-scoreboard'),
    panelHistory: document.getElementById('panel-history'),
    leaderboardList: document.getElementById('leaderboard-list'),
    historyRoundCount: document.getElementById('history-round-count'),
    historyTableWrap: document.getElementById('history-table-wrap'),

    bottomBar: document.getElementById('bottom-bar'),
    btnPrimaryAction: document.getElementById('btn-primary-action'),

    scoreModal: document.getElementById('score-modal'),
    modalRoundLabel: document.getElementById('modal-round-label'),
    modalPlayerName: document.getElementById('modal-player-name'),
    modalLiveScore: document.getElementById('modal-live-score'),
    modalBody: document.getElementById('modal-body'),
    btnCloseModal: document.getElementById('btn-close-modal'),
    btnModalSecondary: document.getElementById('btn-modal-secondary'),
    btnModalBust: document.getElementById('btn-modal-bust'),
    btnModalSave: document.getElementById('btn-modal-save'),

    confirmModal: document.getElementById('confirm-modal'),
    confirmTitle: document.getElementById('confirm-title'),
    confirmMessage: document.getElementById('confirm-message'),
    btnConfirmCancel: document.getElementById('btn-confirm-cancel'),
    btnConfirmOk: document.getElementById('btn-confirm-ok')
  };

  /* ==========================================================================
     RENDERING
     ========================================================================== */
  function render() {
    saveState();

    // Header & View visibility
    el.viewHome.classList.toggle('hidden', state.view !== 'home');
    el.viewSetup.classList.toggle('hidden', state.view !== 'setup');
    el.viewGame.classList.toggle('hidden', state.view !== 'game');

    if (state.view === 'home') {
      el.btnHome.classList.add('hidden');
      el.btnUndo.classList.add('hidden');
      el.btnNewGame.classList.add('hidden');
      el.bottomBar.classList.add('hidden');
      el.headerTitle.textContent = 'Game Scorekeeper';
      el.headerSubtitle.textContent = 'Choose a game to begin';
      renderHome();
    } else if (state.view === 'setup') {
      const preset = GAME_PRESETS[state.setupPresetId] || GAME_PRESETS.flip7;
      el.btnHome.classList.remove('hidden');
      el.btnUndo.classList.add('hidden');
      el.btnNewGame.classList.add('hidden');
      el.bottomBar.classList.remove('hidden');
      el.headerTitle.textContent = preset.name;
      el.headerSubtitle.textContent = 'Add players & start';
      el.btnPrimaryAction.textContent = `Start ${preset.name}`;
      el.btnPrimaryAction.disabled = state.setupPlayers.length < preset.minPlayers;
      renderSetup(preset);
    } else if (state.view === 'game' && state.game) {
      const preset = GAME_PRESETS[state.game.presetId] || GAME_PRESETS.flip7;
      el.btnHome.classList.remove('hidden');
      el.btnUndo.classList.remove('hidden');
      el.btnNewGame.classList.remove('hidden');
      el.btnUndo.disabled = state.game.rounds.length === 0;
      el.bottomBar.classList.remove('hidden');
      el.headerTitle.textContent = preset.name;
      const targetText = state.game.targetScore > 0 ? `Target ${state.game.targetScore}` : 'Endless';
      el.headerSubtitle.textContent = `Round ${state.game.rounds.length + 1} • ${targetText}`;
      renderGame(preset);
    }

    syncNavigationState();
  }

  function isConfirmOpen() {
    return Boolean(el.confirmModal && !el.confirmModal.classList.contains('hidden'));
  }

  function isScoreModalOpen() {
    return Boolean(modalContext || (el.scoreModal && !el.scoreModal.classList.contains('hidden')));
  }

  function canGoBack() {
    return isConfirmOpen() || isScoreModalOpen() || state.view !== 'home';
  }

  function goBack() {
    if (isConfirmOpen()) {
      closeConfirm();
      return;
    }
    if (isScoreModalOpen()) {
      closeScoreModal();
      return;
    }
    if (state.view !== 'home') {
      state.view = 'home';
      render();
    }
  }

  function syncNavigationState() {
    const navButtons = document.querySelectorAll('[data-nav]');
    const hasGame = Boolean(state.game);
    if (el.btnRailBack) {
      el.btnRailBack.classList.toggle('hidden', !canGoBack());
    }
    navButtons.forEach((btn) => {
      const target = btn.getAttribute('data-nav');
      let isActive = false;
      let isDisabled = false;
      if (target === 'home') {
        isActive = state.view === 'home' || state.view === 'setup';
      } else if (target === 'scoreboard') {
        isActive = state.view === 'game' && state.activeTab === 'scoreboard';
        isDisabled = !hasGame;
      } else if (target === 'history') {
        isActive = state.view === 'game' && state.activeTab === 'history';
        isDisabled = !hasGame;
      }
      btn.classList.toggle('active', isActive);
      btn.disabled = isDisabled;
    });
  }

  function renderHome() {
    if (state.game) {
      const preset = GAME_PRESETS[state.game.presetId] || GAME_PRESETS.flip7;
      el.resumeBanner.classList.remove('hidden');
      el.resumeTitle.textContent = preset.name;
      el.resumeMeta.textContent = `Round ${state.game.rounds.length + 1} • ${state.game.players.length} players`;
    } else {
      el.resumeBanner.classList.add('hidden');
    }

    el.gameSelectorGrid.innerHTML = Object.values(GAME_PRESETS)
      .map(
        (preset) => `
        <button class="game-card" type="button" data-preset="${escapeHtml(preset.id)}">
          <div class="game-card-top">
            <h3>${escapeHtml(preset.name)}</h3>
            <span class="badge">${preset.allowCustomTarget ? 'Custom Target' : `${preset.defaultTarget} pts`}</span>
          </div>
          <p>${escapeHtml(preset.tagline)}</p>
        </button>
      `
      )
      .join('');
  }

  function renderSetup(preset) {
    el.setupGameName.textContent = `${preset.name} Setup`;
    el.setupRuleBadge.textContent = preset.allowCustomTarget
      ? state.setupTarget > 0
        ? `Target: ${state.setupTarget}`
        : 'Endless'
      : `Target: ${preset.defaultTarget}`;
    el.setupGameDesc.textContent = preset.description;

    el.customTargetWrap.classList.toggle('hidden', !preset.allowCustomTarget);
    if (preset.allowCustomTarget) {
      el.inputTargetScore.value = state.setupTarget;
    }

    if (state.setupPlayers.length === 0) {
      el.setupPlayerList.innerHTML = `<li class="empty-hint muted">No players added yet. Add players above to begin.</li>`;
    } else {
      el.setupPlayerList.innerHTML = state.setupPlayers
        .map(
          (name, idx) => `
          <li class="player-chip">
            <span class="player-chip-name">${escapeHtml(name)}</span>
            <button class="chip-remove" type="button" data-remove-player="${idx}" aria-label="Remove ${escapeHtml(name)}">×</button>
          </li>
        `
        )
        .join('');
    }
  }

  function renderGame(preset) {
    const game = state.game;
    const playersWithTotals = getPlayerTotals(game);
    const winState =
      game.players.length > 0
        ? preset.evaluateWinCondition(playersWithTotals, game.targetScore)
        : { status: 'playing', leaders: [], maxScore: 0 };

    // Status Banner (Winner or Sudden Death)
    if (winState.status === 'winner') {
      const winner = winState.leaders[0];
      el.gameStatusBanner.classList.remove('hidden');
      el.gameStatusBanner.classList.add('winner');
      el.gameStatusBanner.innerHTML = `
        <span class="badge badge-live">Game Complete</span>
        <h2>${escapeHtml(winner.name)} wins with ${winner.total} pts!</h2>
        <p class="muted">Finished in ${game.rounds.length} ${game.rounds.length === 1 ? 'round' : 'rounds'}. Undo or Reset to play again.</p>
      `;
    } else if (winState.status === 'sudden_death') {
      const tiedNames = winState.leaders.map((l) => escapeHtml(l.name)).join(' & ');
      el.gameStatusBanner.classList.remove('hidden');
      el.gameStatusBanner.classList.remove('winner');
      el.gameStatusBanner.innerHTML = `
        <span class="badge badge-bonus">Sudden Death</span>
        <h2>Tie for 1st at ${winState.maxScore} pts!</h2>
        <p class="muted">${tiedNames} are tied at ${game.targetScore}+. Play another round until there is a single leader.</p>
      `;
    } else {
      el.gameStatusBanner.classList.add('hidden');
    }

    // Tabs
    const isBoard = state.activeTab === 'scoreboard';
    el.tabScoreboard.classList.toggle('active', isBoard);
    el.tabScoreboard.setAttribute('aria-selected', String(isBoard));
    el.tabHistory.classList.toggle('active', !isBoard);
    el.tabHistory.setAttribute('aria-selected', String(!isBoard));
    el.panelScoreboard.classList.toggle('hidden', !isBoard);
    el.panelHistory.classList.toggle('hidden', isBoard);

    // Leaderboard sorted by total score descending (or empty state when 0 players)
    const totalPlayers = game.players.length;
    if (totalPlayers === 0) {
      el.leaderboardList.innerHTML = `
        <div class="card empty-state-card">
          <div class="empty-state-icon" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg>
          </div>
          <h3>No players yet</h3>
          <p class="muted">Add players to start Round 1</p>
          <form class="inline-add-player-form" data-inline-add-form>
            <input id="input-inline-player-name" class="text-input" type="text" maxlength="24" placeholder="Enter player name…" autocomplete="off" />
            <button class="liquid-btn primary-glass" type="submit">+ Add Player</button>
          </form>
        </div>
      `;
    } else {
      const sorted = [...playersWithTotals].sort((a, b) => b.total - a.total);
      const topScore = sorted.length > 0 ? sorted[0].total : 0;

      const rowsHtml = sorted
        .map((p, idx) => {
          const draft = game.currentRound[p.id];
          const hasDraft = Boolean(draft);
          const isLeader = topScore > 0 && p.total === topScore;
          let statusLine = 'Tap to score round';
          if (hasDraft) {
            if (draft.busted) {
              statusLine = 'Round: BUST (0)';
            } else if (draft.flip7Bonus) {
              statusLine = `Round: +${draft.points} ★ Flip 7`;
            } else {
              statusLine = `Round: ${draft.points >= 0 ? '+' : ''}${draft.points}`;
            }
          }

          if (preset.calculatorType === 'generic') {
            return `
              <div class="player-row-card ${isLeader ? 'leader' : ''} ${hasDraft ? 'scored-this-round' : ''}">
                <div class="player-row-left" data-open-calc="${escapeHtml(p.id)}" style="cursor:pointer;flex:1;">
                  <div class="rank-pill">${idx + 1}</div>
                  <div class="player-info">
                    <div class="player-name">${escapeHtml(p.name)}</div>
                    <div class="player-round-status">${escapeHtml(statusLine)}</div>
                  </div>
                </div>
                <div class="player-row-right">
                  <div class="quick-adjust">
                    <button class="liquid-btn icon-btn" type="button" data-quick-delta="-1" data-player-id="${escapeHtml(p.id)}" aria-label="Subtract 1">−</button>
                    <div class="player-total">${p.total}</div>
                    <button class="liquid-btn icon-btn" type="button" data-quick-delta="1" data-player-id="${escapeHtml(p.id)}" aria-label="Add 1">+</button>
                  </div>
                </div>
              </div>
            `;
          }

          return `
            <div class="player-row-card ${isLeader ? 'leader' : ''} ${hasDraft ? 'scored-this-round' : ''}" data-open-calc="${escapeHtml(p.id)}" style="cursor:pointer;">
              <div class="player-row-left">
                <div class="rank-pill">${idx + 1}</div>
                <div class="player-info">
                  <div class="player-name">${escapeHtml(p.name)}</div>
                  <div class="player-round-status">${escapeHtml(statusLine)}</div>
                </div>
              </div>
              <div class="player-row-right">
                <div class="player-total">${p.total}</div>
                <button class="liquid-btn pill-btn ${hasDraft ? '' : 'primary-glass'}" type="button" data-open-calc="${escapeHtml(p.id)}">
                  ${hasDraft ? 'Edit' : 'Score'}
                </button>
              </div>
            </div>
          `;
        })
        .join('');

      const addMoreHtml =
        game.rounds.length === 0
          ? `
            <form class="card inline-add-more-card" data-inline-add-form>
              <input id="input-inline-player-name" class="text-input" type="text" maxlength="24" placeholder="Add another player…" autocomplete="off" />
              <button class="liquid-btn" type="submit">+ Add</button>
            </form>
          `
          : '';

      el.leaderboardList.innerHTML = rowsHtml + addMoreHtml;
    }

    // Bottom primary button
    const scoredCount = Object.keys(game.currentRound).length;
    if (totalPlayers === 0) {
      el.btnPrimaryAction.textContent = 'Add players to begin';
      el.btnPrimaryAction.disabled = true;
    } else if (winState.status === 'winner') {
      el.btnPrimaryAction.textContent = 'Start New Game';
      el.btnPrimaryAction.disabled = false;
    } else {
      el.btnPrimaryAction.textContent = `Commit Round ${game.rounds.length + 1} (${scoredCount}/${totalPlayers} scored)`;
      el.btnPrimaryAction.disabled = scoredCount === 0;
    }

    // History Table
    el.historyRoundCount.textContent = `${game.rounds.length} ${game.rounds.length === 1 ? 'round' : 'rounds'}`;
    if (game.rounds.length === 0) {
      el.historyTableWrap.innerHTML = `<p class="muted" style="padding:12px 0;">No completed rounds yet.</p>`;
    } else {
      const headerCols = game.players.map((p) => `<th>${escapeHtml(p.name)}</th>`).join('');
      const rowsHtml = game.rounds
        .map((r, rIdx) => {
          const cells = game.players
            .map((p) => {
              const entry = r.scores[p.id];
              if (!entry) return `<td>—</td>`;
              if (entry.busted) return `<td class="cell-bust">0 (Bust)</td>`;
              if (entry.flip7Bonus) return `<td class="cell-bonus">+${entry.points} ★</td>`;
              return `<td>${entry.points >= 0 ? '+' : ''}${entry.points}</td>`;
            })
            .join('');
          return `<tr><td>R${rIdx + 1}</td>${cells}</tr>`;
        })
        .join('');

      const footerCells = playersWithTotals.map((p) => `<td>${p.total}</td>`).join('');

      el.historyTableWrap.innerHTML = `
        <table class="history-table">
          <thead><tr><th>Round</th>${headerCols}</tr></thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot><tr><td>Total</td>${footerCells}</tr></tfoot>
        </table>
      `;
    }
  }

  /* ==========================================================================
     MODAL CALCULATOR (FLIP 7 & GENERIC)
     ========================================================================== */
  function openScoreModal(playerId) {
    if (!state.game) return;
    const preset = GAME_PRESETS[state.game.presetId] || GAME_PRESETS.flip7;
    const player = state.game.players.find((p) => p.id === playerId);
    if (!player) return;

    const existing = state.game.currentRound[playerId];

    if (preset.calculatorType === 'flip7') {
      modalContext = {
        type: 'flip7',
        playerId,
        draft: existing && existing.draft
          ? JSON.parse(JSON.stringify(existing.draft))
          : {
              entryMode: 'cards', // 'cards' | 'manual'
              numbers: [],
              duplicateNumbers: [],
              modifiers: [],
              manualBust: false,
              manualScore: 0
            }
      };
    } else {
      modalContext = {
        type: 'generic',
        playerId,
        points: existing ? existing.points : 0
      };
    }

    el.modalRoundLabel.textContent = `Round ${state.game.rounds.length + 1}`;
    el.modalPlayerName.textContent = player.name;
    el.scoreModal.classList.remove('hidden');
    document.body.classList.add('modal-open');
    renderModalBody();
    syncNavigationState();
  }

  function closeScoreModal() {
    modalContext = null;
    el.scoreModal.classList.add('hidden');
    document.body.classList.remove('modal-open');
    syncNavigationState();
  }

  function renderModalBody() {
    if (!modalContext) return;

    if (modalContext.type === 'flip7') {
      const draft = modalContext.draft;
      const calc = calculateFlip7Score(draft);

      el.modalLiveScore.textContent = calc.busted ? 'BUST (0)' : `${calc.total} pts`;
      el.modalLiveScore.classList.toggle('busted', calc.busted);
      el.btnModalSecondary.textContent = 'Clear';
      el.btnModalBust.classList.remove('hidden');
      el.btnModalBust.textContent = calc.busted ? 'Unbust' : 'Bust (0)';
      el.btnModalBust.classList.toggle('danger-glass', calc.busted);
      el.btnModalBust.classList.toggle('danger-tint', !calc.busted);

      const isManual = draft.entryMode === 'manual';

      const numberTiles = Array.from({ length: 13 }, (_, n) => {
        const isDup = draft.duplicateNumbers.includes(n);
        const isSel = draft.numbers.includes(n);
        const cls = isDup ? 'card-tile duplicate' : isSel ? 'card-tile selected' : 'card-tile';
        const sub = isDup ? 'BUST ×2' : isSel ? 'IN HAND' : n === 0 ? '0 PTS' : '';
        return `
          <button class="${cls}" type="button" data-flip-num="${n}">
            <span>${n}</span>
            ${sub ? `<span class="tile-sub">${sub}</span>` : ''}
          </button>
        `;
      }).join('');

      const modList = ['x2', '+2', '+4', '+6', '+8', '+10'];
      const modTiles = modList
        .map((m) => {
          const isSel = draft.modifiers.includes(m);
          return `<button class="mod-tile ${isSel ? 'selected' : ''}" type="button" data-flip-mod="${m}">${m}</button>`;
        })
        .join('');

      const badges = [];
      if (calc.busted) badges.push(`<span class="badge badge-bust">Busted • 0 pts</span>`);
      if (calc.flip7Bonus) badges.push(`<span class="badge badge-bonus">★ Flip 7 Bonus (+15)</span>`);
      if (!isManual && !calc.busted) {
        badges.push(`<span class="badge">${draft.numbers.length}/7 Unique Cards</span>`);
      }

      el.modalBody.innerHTML = `
        <div class="calc-top-bar">
          <div class="segmented-control liquid-glass-subtle" style="flex:1;">
            <button class="seg-btn ${!isManual ? 'active' : ''}" type="button" data-entry-mode="cards">Card Calculator</button>
            <button class="seg-btn ${isManual ? 'active' : ''}" type="button" data-entry-mode="manual">Manual Entry</button>
          </div>
        </div>

        <div class="breakdown-box">
          <div class="breakdown-badges">${badges.join('')}</div>
          <div>${escapeHtml(calc.summary)}</div>
        </div>

        ${
          isManual
            ? `
          <div class="manual-entry-box">
            <label for="input-manual-score" class="muted">Enter round points directly</label>
            <input id="input-manual-score" class="text-input" type="number" inputmode="numeric" min="0" value="${draft.manualScore}" />
          </div>
        `
            : `
          <div>
            <div class="calc-section-label">
              <span>Number Cards (0–12)</span>
              <span class="small">Tap again = Duplicate Bust</span>
            </div>
            <div class="number-grid">${numberTiles}</div>
          </div>

          <div>
            <div class="calc-section-label">
              <span>Modifiers</span>
              <span class="small">x2 doubles numbers only</span>
            </div>
            <div class="modifier-grid">${modTiles}</div>
          </div>
        `
        }
      `;
    } else {
      // Generic Mode
      el.modalLiveScore.textContent = `${modalContext.points >= 0 ? '+' : ''}${modalContext.points} pts`;
      el.modalLiveScore.classList.remove('busted');
      el.btnModalSecondary.textContent = 'Zero';
      el.btnModalBust.classList.add('hidden');

      el.modalBody.innerHTML = `
        <div class="manual-entry-box">
          <label for="input-generic-score" class="muted">Round score</label>
          <input id="input-generic-score" class="text-input" type="number" inputmode="numeric" value="${modalContext.points}" />
          <div class="quick-delta-row">
            <button class="liquid-btn" type="button" data-modal-delta="-10">-10</button>
            <button class="liquid-btn" type="button" data-modal-delta="-1">-1</button>
            <button class="liquid-btn" type="button" data-modal-delta="1">+1</button>
            <button class="liquid-btn" type="button" data-modal-delta="10">+10</button>
          </div>
        </div>
      `;
    }
  }

  function saveModalScore() {
    if (!modalContext || !state.game) return;

    if (modalContext.type === 'flip7') {
      const calc = calculateFlip7Score(modalContext.draft);
      state.game.currentRound[modalContext.playerId] = {
        points: calc.total,
        busted: calc.busted,
        flip7Bonus: calc.flip7Bonus,
        draft: JSON.parse(JSON.stringify(modalContext.draft))
      };
    } else {
      state.game.currentRound[modalContext.playerId] = {
        points: Number(modalContext.points) || 0,
        busted: false,
        flip7Bonus: false
      };
    }

    closeScoreModal();
    render();
  }

  /* ==========================================================================
     CONFIRMATION MODAL
     ========================================================================== */
  function openConfirm(title, message, okLabel, onConfirm) {
    el.confirmTitle.textContent = title;
    el.confirmMessage.textContent = message;
    el.btnConfirmOk.textContent = okLabel;
    confirmCallback = onConfirm;
    el.confirmModal.classList.remove('hidden');
    syncNavigationState();
  }

  function closeConfirm() {
    confirmCallback = null;
    el.confirmModal.classList.add('hidden');
    syncNavigationState();
  }

  /* ==========================================================================
     EVENT LISTENERS
     ========================================================================== */
  el.gameSelectorGrid.addEventListener('click', (e) => {
    const card = e.target.closest('[data-preset]');
    if (!card) return;
    const presetId = card.getAttribute('data-preset');
    const preset = GAME_PRESETS[presetId];
    if (!preset) return;

    state.setupPresetId = preset.id;
    state.setupTarget = preset.defaultTarget;
    state.setupPlayers = [];
    state.view = 'setup';
    render();
  });

  el.btnResume.addEventListener('click', () => {
    if (!state.game) return;
    state.view = 'game';
    render();
  });

  el.btnHome.addEventListener('click', goBack);
  if (el.btnRailBack) {
    el.btnRailBack.addEventListener('click', goBack);
  }

  document.addEventListener('click', (e) => {
    const navBtn = e.target.closest('[data-nav]');
    if (!navBtn || navBtn.disabled) return;
    if (isConfirmOpen()) closeConfirm();
    if (isScoreModalOpen()) closeScoreModal();
    const target = navBtn.getAttribute('data-nav');
    if (target === 'home') {
      state.view = 'home';
      render();
    } else if (target === 'scoreboard' && state.game) {
      state.view = 'game';
      state.activeTab = 'scoreboard';
      render();
    } else if (target === 'history' && state.game) {
      state.view = 'game';
      state.activeTab = 'history';
      render();
    }
  });

  el.btnAddPlayer.addEventListener('click', addSetupPlayer);
  el.inputPlayerName.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addSetupPlayer();
    }
  });

  function addSetupPlayer() {
    const name = el.inputPlayerName.value.trim();
    if (!name) return;
    state.setupPlayers.push(name);
    el.inputPlayerName.value = '';
    render();
    el.inputPlayerName.focus();
  }

  el.setupPlayerList.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-player]');
    if (!btn) return;
    const idx = parseInt(btn.getAttribute('data-remove-player'), 10);
    if (!Number.isNaN(idx)) {
      state.setupPlayers.splice(idx, 1);
      render();
    }
  });

  el.inputTargetScore.addEventListener('input', (e) => {
    const val = parseInt(e.target.value, 10);
    state.setupTarget = Number.isNaN(val) ? 0 : Math.max(0, val);
    el.setupRuleBadge.textContent = state.setupTarget > 0 ? `Target: ${state.setupTarget}` : 'Endless';
    saveState();
  });

  el.tabScoreboard.addEventListener('click', () => {
    state.activeTab = 'scoreboard';
    render();
  });

  el.tabHistory.addEventListener('click', () => {
    state.activeTab = 'history';
    render();
  });

  el.leaderboardList.addEventListener('submit', (e) => {
    const form = e.target.closest('[data-inline-add-form]');
    if (!form || !state.game) return;
    e.preventDefault();
    const input = form.querySelector('#input-inline-player-name');
    const name = input ? input.value.trim() : '';
    if (!name) {
      if (input) input.focus();
      return;
    }
    state.game.players.push({
      id: `p_${Date.now()}_${state.game.players.length}`,
      name
    });
    render();
    const nextInput = el.leaderboardList.querySelector('#input-inline-player-name');
    if (nextInput) nextInput.focus();
  });

  el.leaderboardList.addEventListener('click', (e) => {
    const quickBtn = e.target.closest('[data-quick-delta]');
    if (quickBtn && state.game) {
      e.stopPropagation();
      const playerId = quickBtn.getAttribute('data-player-id');
      const delta = parseInt(quickBtn.getAttribute('data-quick-delta'), 10);
      const existing = state.game.currentRound[playerId];
      const nextPoints = (existing ? existing.points : 0) + delta;
      state.game.currentRound[playerId] = {
        points: nextPoints,
        busted: false,
        flip7Bonus: false
      };
      render();
      return;
    }

    const trigger = e.target.closest('[data-open-calc]');
    if (trigger) {
      openScoreModal(trigger.getAttribute('data-open-calc'));
    }
  });

  el.btnPrimaryAction.addEventListener('click', () => {
    if (state.view === 'setup') {
      const preset = GAME_PRESETS[state.setupPresetId] || GAME_PRESETS.flip7;
      if (state.setupPlayers.length < preset.minPlayers) return;
      state.game = {
        presetId: preset.id,
        targetScore: preset.allowCustomTarget ? state.setupTarget : preset.defaultTarget,
        players: state.setupPlayers.map((name, i) => ({
          id: `p_${Date.now()}_${i}`,
          name
        })),
        rounds: [],
        currentRound: {}
      };
      state.activeTab = 'scoreboard';
      state.view = 'game';
      render();
      return;
    }

    if (state.view === 'game' && state.game) {
      if (state.game.players.length === 0) return;
      const preset = GAME_PRESETS[state.game.presetId] || GAME_PRESETS.flip7;
      const winState = preset.evaluateWinCondition(getPlayerTotals(state.game), state.game.targetScore);

      if (winState.status === 'winner') {
        openConfirm(
          'Start a New Game?',
          'Clear players and scores to start a fresh match?',
          'New Game',
          () => {
            state.game.players = [];
            state.game.rounds = [];
            state.game.currentRound = {};
            state.setupPlayers = [];
            render();
          }
        );
        return;
      }

      // Commit current round (unscored players default to 0)
      const roundScores = {};
      for (const p of state.game.players) {
        roundScores[p.id] = state.game.currentRound[p.id] || {
          points: 0,
          busted: false,
          flip7Bonus: false
        };
      }
      state.game.rounds.push({
        timestamp: Date.now(),
        scores: roundScores
      });
      state.game.currentRound = {};
      render();
    }
  });

  el.btnUndo.addEventListener('click', () => {
    if (!state.game || state.game.rounds.length === 0) return;
    const lastRound = state.game.rounds.pop();
    state.game.currentRound = lastRound.scores || {};
    render();
  });

  el.btnNewGame.addEventListener('click', () => {
    if (!state.game) return;
    openConfirm(
      'Reset Current Game?',
      'This will clear all players and round scores so you can start fresh.',
      'Reset Game',
      () => {
        state.game.players = [];
        state.game.rounds = [];
        state.game.currentRound = {};
        state.setupPlayers = [];
        render();
      }
    );
  });

  // Modal Interactions
  el.btnCloseModal.addEventListener('click', closeScoreModal);
  el.scoreModal.addEventListener('click', (e) => {
    if (e.target === el.scoreModal) closeScoreModal();
  });

  el.btnModalSave.addEventListener('click', saveModalScore);

  el.btnModalBust.addEventListener('click', () => {
    if (!modalContext || modalContext.type !== 'flip7') return;
    const draft = modalContext.draft;
    const isCurrentlyBusted = Boolean(draft.manualBust || (draft.duplicateNumbers && draft.duplicateNumbers.length > 0));
    if (isCurrentlyBusted) {
      draft.manualBust = false;
      draft.duplicateNumbers = [];
    } else {
      draft.manualBust = true;
    }
    renderModalBody();
  });

  el.btnModalSecondary.addEventListener('click', () => {
    if (!modalContext) return;
    if (modalContext.type === 'flip7') {
      modalContext.draft.numbers = [];
      modalContext.draft.duplicateNumbers = [];
      modalContext.draft.modifiers = [];
      modalContext.draft.manualBust = false;
      modalContext.draft.manualScore = 0;
    } else {
      modalContext.points = 0;
    }
    renderModalBody();
  });

  el.modalBody.addEventListener('click', (e) => {
    if (!modalContext) return;

    if (modalContext.type === 'flip7') {
      const modeBtn = e.target.closest('[data-entry-mode]');
      if (modeBtn) {
        modalContext.draft.entryMode = modeBtn.getAttribute('data-entry-mode');
        renderModalBody();
        return;
      }

      const bustBtn = e.target.closest('[data-toggle-bust]');
      if (bustBtn) {
        modalContext.draft.manualBust = !modalContext.draft.manualBust;
        if (!modalContext.draft.manualBust) {
          modalContext.draft.duplicateNumbers = [];
        }
        renderModalBody();
        return;
      }

      const numBtn = e.target.closest('[data-flip-num]');
      if (numBtn) {
        const n = parseInt(numBtn.getAttribute('data-flip-num'), 10);
        const draft = modalContext.draft;
        const inNums = draft.numbers.includes(n);
        const inDups = draft.duplicateNumbers.includes(n);

        // 3-state cycle: unselected -> selected -> duplicate bust -> unselected
        if (!inNums && !inDups) {
          draft.numbers.push(n);
        } else if (inNums && !inDups) {
          draft.duplicateNumbers.push(n);
        } else {
          draft.numbers = draft.numbers.filter((x) => x !== n);
          draft.duplicateNumbers = draft.duplicateNumbers.filter((x) => x !== n);
        }
        renderModalBody();
        return;
      }

      const modBtn = e.target.closest('[data-flip-mod]');
      if (modBtn) {
        const mod = modBtn.getAttribute('data-flip-mod');
        const mods = modalContext.draft.modifiers;
        if (mods.includes(mod)) {
          modalContext.draft.modifiers = mods.filter((m) => m !== mod);
        } else {
          mods.push(mod);
        }
        renderModalBody();
      }
    } else {
      const deltaBtn = e.target.closest('[data-modal-delta]');
      if (deltaBtn) {
        const delta = parseInt(deltaBtn.getAttribute('data-modal-delta'), 10);
        modalContext.points = (Number(modalContext.points) || 0) + delta;
        renderModalBody();
      }
    }
  });

  el.modalBody.addEventListener('input', (e) => {
    if (!modalContext) return;
    if (e.target.id === 'input-manual-score') {
      const val = parseInt(e.target.value, 10);
      modalContext.draft.manualScore = Number.isNaN(val) ? 0 : Math.max(0, val);
      modalContext.draft.manualBust = false;
      const calc = calculateFlip7Score(modalContext.draft);
      el.modalLiveScore.textContent = `${calc.total} pts`;
      el.modalLiveScore.classList.remove('busted');
    } else if (e.target.id === 'input-generic-score') {
      const val = parseInt(e.target.value, 10);
      modalContext.points = Number.isNaN(val) ? 0 : val;
      el.modalLiveScore.textContent = `${modalContext.points >= 0 ? '+' : ''}${modalContext.points} pts`;
    }
  });

  // Confirm modal
  el.btnConfirmCancel.addEventListener('click', closeConfirm);
  el.confirmModal.addEventListener('click', (e) => {
    if (e.target === el.confirmModal) closeConfirm();
  });
  el.btnConfirmOk.addEventListener('click', () => {
    const fn = confirmCallback;
    closeConfirm();
    if (fn) fn();
  });

  /* ==========================================================================
     iOS-STYLE LEFT-EDGE SWIPE TO GO BACK (<= 1023px ONLY)
     ========================================================================== */
  (() => {
    let armed = false;
    let isSwiping = false;
    let startX = 0;
    let startY = 0;
    let lastDx = 0;
    let activeTarget = null;
    let cleanupTimer = null;

    function getSwipeTarget() {
      if (isConfirmOpen()) {
        return el.confirmModal.querySelector('.confirm-dialog') || el.confirmModal;
      }
      if (isScoreModalOpen()) {
        return el.scoreModal.querySelector('.modal-sheet') || el.scoreModal;
      }
      return el.appShell;
    }

    function isInteractiveFormField(node) {
      if (!node || !node.closest) return false;
      return Boolean(node.closest('input, textarea, select, #duo-rail'));
    }

    function updateIndicator(dx) {
      const ind = el.edgeSwipeIndicator;
      if (!ind) return;
      const threshold = Math.max(85, Math.round(window.innerWidth * 0.25));
      const progress = Math.min(1, Math.max(0, dx / threshold));
      const offsetX = -44 + progress * 44;
      const scale = 0.88 + progress * 0.14;
      ind.style.transition = 'none';
      ind.style.opacity = String(Math.min(1, progress * 1.15));
      ind.style.transform = `translate3d(${offsetX}px, -50%, 0) scale(${scale})`;
      ind.classList.toggle('ready', dx > 85 || dx >= window.innerWidth * 0.25);
    }

    function hideIndicator() {
      const ind = el.edgeSwipeIndicator;
      if (!ind) return;
      ind.style.transition = 'opacity 0.18s ease, transform 0.25s cubic-bezier(0.22, 1, 0.36, 1)';
      ind.style.opacity = '0';
      ind.style.transform = 'translate3d(-48px, -50%, 0) scale(0.88)';
      ind.classList.remove('ready');
    }

    document.addEventListener('touchstart', (e) => {
      if (window.innerWidth > 1023) return;
      if (!e.touches || e.touches.length !== 1) return;
      const touch = e.touches[0];
      if (touch.clientX > 32) return;
      if (isInteractiveFormField(e.target)) return;
      if (!canGoBack()) return;

      if (cleanupTimer) {
        clearTimeout(cleanupTimer);
        cleanupTimer = null;
      }

      armed = true;
      isSwiping = false;
      startX = touch.clientX;
      startY = touch.clientY;
      lastDx = 0;
      activeTarget = getSwipeTarget();
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
      if (!armed || window.innerWidth > 1023) return;
      if (!e.touches || e.touches.length !== 1) {
        armed = false;
        return;
      }

      const touch = e.touches[0];
      const dx = touch.clientX - startX;
      const dy = Math.abs(touch.clientY - startY);

      if (!isSwiping) {
        if (dy > 14 && dy > dx) {
          armed = false;
          activeTarget = null;
          return;
        }
        if (dx > 12 && dx > dy * 1.4) {
          isSwiping = true;
          if (activeTarget && activeTarget.style) {
            activeTarget.style.transition = 'none';
            activeTarget.style.willChange = 'transform';
          }
        } else {
          return;
        }
      }

      if (isSwiping) {
        e.preventDefault();
        lastDx = Math.max(0, dx);
        if (activeTarget && activeTarget.style) {
          activeTarget.style.transform = `translate3d(${Math.max(0, lastDx * 0.45)}px, 0, 0)`;
        }
        updateIndicator(lastDx);
      }
    }, { passive: false });

    function finishSwipe(commit) {
      if (!armed) return;
      const target = activeTarget;
      const shouldGoBack = Boolean(
        commit && isSwiping && (lastDx > 85 || lastDx >= window.innerWidth * 0.25)
      );

      if (target && target.style) {
        target.style.transition = 'transform 0.25s cubic-bezier(0.22, 1, 0.36, 1)';
        target.style.transform = 'translate3d(0, 0, 0)';
        cleanupTimer = setTimeout(() => {
          if (target && target.style) {
            target.style.transition = '';
            target.style.transform = '';
            target.style.willChange = '';
          }
          cleanupTimer = null;
        }, 260);
      }

      hideIndicator();
      armed = false;
      isSwiping = false;
      lastDx = 0;
      activeTarget = null;

      if (shouldGoBack) {
        goBack();
      }
    }

    document.addEventListener('touchend', () => finishSwipe(true), { passive: true });
    document.addEventListener('touchcancel', () => finishSwipe(false), { passive: true });
  })();

  // Register Service Worker for offline PWA support
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  // Expose scoring engine and navigation helpers for testing
  if (typeof window !== 'undefined') {
    window.GameScorekeeperEngine = { GAME_PRESETS, calculateFlip7Score, goBack, canGoBack };
  }

  render();
})();
