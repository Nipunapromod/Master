/* ============================================================================
   Focus timer: a Pomodoro-style session timer with a progress ring.
   It stores the end time rather than a running counter, so a reload, a sleeping
   tab or a locked phone never loses track of the session.
   ============================================================================ */
(() => {
    'use strict';

    const MX = (window.MX = window.MX || {});
    const STORAGE_KEY = 'almastermind:focus:v1';
    const MODES = {
        focus: { label: 'Focus', minutes: 25 },
        short: { label: 'Short break', minutes: 5 },
        long: { label: 'Long break', minutes: 15 }
    };
    const toast = (message, type = 'info') => {
        if (typeof window.showV7Toast === 'function') window.showV7Toast(message, type);
    };
    const dayKey = (date = new Date()) =>
        `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const modeMs = mode => MODES[mode].minutes * 60000;
    const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
    const format = ms => {
        const total = Math.ceil(ms / 1000);
        return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
    };

    function loadState() {
        const fresh = { mode: 'focus', running: false, endsAt: 0, remaining: modeMs('focus'), day: dayKey(), sessions: 0, sound: true };
        try {
            const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
            if (!saved || !MODES[saved.mode]) return fresh;
            const state = { ...fresh, ...saved };
            if (state.day !== dayKey()) { state.day = dayKey(); state.sessions = 0; }
            if (!Number.isFinite(state.remaining) || state.remaining <= 0 || state.remaining > modeMs(state.mode)) {
                state.remaining = modeMs(state.mode);
            }
            return state;
        } catch (_) {
            return fresh;
        }
    }

    const state = loadState();
    const persist = () => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (_) { /* storage may be unavailable */ } };
    const remainingMs = () => (state.running ? Math.max(0, state.endsAt - Date.now()) : state.remaining);

    let ui = null, timerId = 0, audio = null, lastFocus = null, originalTitle = null;

    /* ---------------------------- interface ---------------------------- */
    function build() {
        if (ui) return ui;

        const modal = document.createElement('div');
        modal.id = 'mx-focus';
        modal.className = 'mx-modal';
        modal.setAttribute('role', 'dialog');
        modal.setAttribute('aria-modal', 'true');
        modal.setAttribute('aria-labelledby', 'mx-focus-title');
        modal.setAttribute('aria-hidden', 'true');
        modal.innerHTML = `
            <div class="mx-panel">
                <div class="mx-panel-head">
                    <h2 id="mx-focus-title">Focus session</h2>
                    <button type="button" class="mx-icon-btn" data-mx="close" aria-label="Close focus timer"><i class="fa-solid fa-xmark"></i></button>
                </div>
                <div class="mx-seg" role="group" aria-label="Session type">
                    <button type="button" data-mx-mode="focus">Focus</button>
                    <button type="button" data-mx-mode="short">Short break</button>
                    <button type="button" data-mx-mode="long">Long break</button>
                </div>
                <div class="mx-dial">
                    <svg viewBox="0 0 200 200" aria-hidden="true">
                        <defs><linearGradient id="mx-dial-grad" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a78bfa"/><stop offset="1" stop-color="#22d3ee"/></linearGradient></defs>
                        <circle class="mx-dial-track" cx="100" cy="100" r="90" pathLength="100"></circle>
                        <circle class="mx-dial-bar" cx="100" cy="100" r="90" pathLength="100"></circle>
                    </svg>
                    <div class="mx-dial-text"><span id="mx-focus-time" role="timer">25:00</span><span id="mx-focus-label">Focus</span></div>
                </div>
                <p id="mx-focus-next" class="mx-next"></p>
                <div class="mx-actions">
                    <button type="button" class="mx-btn mx-btn-primary" data-mx="toggle">Start</button>
                    <button type="button" class="mx-btn" data-mx="reset">Reset</button>
                    <button type="button" class="mx-icon-btn" data-mx="sound" aria-label="Completion sound" aria-pressed="true"><i class="fa-solid fa-volume-high"></i></button>
                </div>
                <p class="mx-sessions"><span id="mx-focus-count"></span><span class="mx-dots" id="mx-focus-dots" aria-hidden="true"></span></p>
                <p id="mx-focus-live" class="sr-only" aria-live="polite"></p>
            </div>`;
        document.body.appendChild(modal);

        const pill = document.createElement('button');
        pill.type = 'button';
        pill.id = 'mx-focus-pill';
        pill.className = 'mx-pill';
        pill.setAttribute('aria-label', 'Open focus timer');
        pill.innerHTML = `
            <svg viewBox="0 0 36 36" aria-hidden="true"><circle class="mx-pill-track" cx="18" cy="18" r="15" pathLength="100"></circle><circle class="mx-pill-bar" cx="18" cy="18" r="15" pathLength="100"></circle></svg>
            <span id="mx-focus-pill-time">25:00</span>`;
        document.body.appendChild(pill);

        ui = {
            modal, pill,
            time: modal.querySelector('#mx-focus-time'),
            label: modal.querySelector('#mx-focus-label'),
            next: modal.querySelector('#mx-focus-next'),
            toggle: modal.querySelector('[data-mx="toggle"]'),
            sound: modal.querySelector('[data-mx="sound"]'),
            count: modal.querySelector('#mx-focus-count'),
            dots: modal.querySelector('#mx-focus-dots'),
            live: modal.querySelector('#mx-focus-live'),
            pillTime: pill.querySelector('#mx-focus-pill-time'),
            bar: modal.querySelector('.mx-dial-bar'),
            pillBar: pill.querySelector('.mx-pill-bar'),
            modes: Array.from(modal.querySelectorAll('[data-mx-mode]'))
        };

        modal.addEventListener('click', event => {
            if (event.target === modal) { close(); return; }
            const modeButton = event.target.closest('[data-mx-mode]');
            if (modeButton) { setMode(modeButton.dataset.mxMode); return; }
            const action = event.target.closest('[data-mx]');
            if (!action) return;
            if (action.dataset.mx === 'close') close();
            else if (action.dataset.mx === 'toggle') (state.running ? pause : start)();
            else if (action.dataset.mx === 'reset') reset();
            else if (action.dataset.mx === 'sound') { state.sound = !state.sound; persist(); render(); }
        });
        modal.addEventListener('keydown', event => {
            if (event.key === 'Escape') { event.stopPropagation(); close(); return; }
            if (event.key !== 'Tab') return;
            const focusable = Array.from(modal.querySelectorAll('button:not([disabled])'));
            if (!focusable.length) return;
            const first = focusable[0], lastEl = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); lastEl.focus(); }
            else if (!event.shiftKey && document.activeElement === lastEl) { event.preventDefault(); first.focus(); }
        });
        pill.addEventListener('click', open);
        return ui;
    }

    function nextTaskName() {
        const tasks = typeof taskLogs !== 'undefined' && Array.isArray(taskLogs) ? taskLogs : [];
        const pending = tasks.filter(task => task && !task.done)
            .sort((a, b) => String(a.date).localeCompare(String(b.date)));
        return pending.length ? pending[0].name : '';
    }

    function render() {
        if (!ui) return;
        const remaining = remainingMs();
        const total = modeMs(state.mode);
        const elapsed = clamp(1 - remaining / total, 0, 1);
        const text = format(remaining);
        const mode = MODES[state.mode];

        ui.bar.style.strokeDashoffset = (elapsed * 100).toFixed(2);
        ui.pillBar.style.strokeDashoffset = (elapsed * 100).toFixed(2);
        ui.time.textContent = text;
        ui.pillTime.textContent = text;
        ui.label.textContent = mode.label;
        ui.toggle.innerHTML = state.running
            ? '<i class="fa-solid fa-pause"></i> Pause'
            : `<i class="fa-solid fa-play"></i> ${remaining < total ? 'Resume' : 'Start'}`;
        ui.modes.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.mxMode === state.mode)));
        ui.sound.setAttribute('aria-pressed', String(state.sound));
        ui.sound.firstElementChild.className = state.sound ? 'fa-solid fa-volume-high' : 'fa-solid fa-volume-xmark';
        ui.count.textContent = `${state.sessions} focus ${state.sessions === 1 ? 'session' : 'sessions'} today`;
        ui.dots.replaceChildren(...Array.from({ length: Math.min(state.sessions, 8) }, () => document.createElement('i')));

        const name = nextTaskName();
        ui.next.textContent = name ? `Up next: ${name}` : 'No pending tasks. Add one in the Task Planner.';

        const open = ui.modal.classList.contains('open');
        ui.pill.classList.toggle('show', state.running && !open);
        if (state.running) {
            if (originalTitle === null) originalTitle = document.title;
            document.title = `${text} ${mode.label} | A/L Mastermind`;
        } else if (originalTitle !== null) {
            document.title = originalTitle;
            originalTitle = null;
        }
    }

    /* ----------------------------- timer ------------------------------ */
    function tick() {
        if (state.running && Date.now() >= state.endsAt) { finish(false); return; }
        render();
    }
    const startLoop = () => { if (!timerId) timerId = setInterval(tick, 250); };
    const stopLoop = () => { if (timerId) { clearInterval(timerId); timerId = 0; } };

    function primeAudio() {
        try {
            const Context = window.AudioContext || window.webkitAudioContext;
            if (!Context) return;
            audio = audio || new Context();
            if (audio.state === 'suspended') audio.resume();
        } catch (_) { /* sound is optional */ }
    }

    function chime() {
        if (!state.sound || !audio) return;
        try {
            const now = audio.currentTime;
            [[880, 0], [1318.5, 0.18], [1760, 0.36]].forEach(([frequency, offset]) => {
                const oscillator = audio.createOscillator();
                const gain = audio.createGain();
                oscillator.type = 'sine';
                oscillator.frequency.value = frequency;
                gain.gain.setValueAtTime(0.0001, now + offset);
                gain.gain.exponentialRampToValueAtTime(0.16, now + offset + 0.03);
                gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.5);
                oscillator.connect(gain).connect(audio.destination);
                oscillator.start(now + offset);
                oscillator.stop(now + offset + 0.55);
            });
        } catch (_) { /* sound is optional */ }
    }

    function start() {
        build();
        if (state.running) return;
        primeAudio();
        state.running = true;
        state.endsAt = Date.now() + state.remaining;
        persist();
        startLoop();
        render();
    }

    function pause() {
        if (!state.running) return;
        state.remaining = remainingMs();
        state.running = false;
        persist();
        stopLoop();
        render();
    }

    function reset() {
        state.running = false;
        state.remaining = modeMs(state.mode);
        persist();
        stopLoop();
        render();
    }

    function setMode(mode) {
        if (!MODES[mode]) return;
        state.mode = mode;
        reset();
    }

    function finish(whileAway) {
        const finished = state.mode;
        state.running = false;
        state.endsAt = 0;
        if (finished === 'focus') { state.sessions += 1; state.day = dayKey(); }
        state.mode = finished === 'focus' ? (state.sessions % 4 === 0 ? 'long' : 'short') : 'focus';
        state.remaining = modeMs(state.mode);
        persist();
        stopLoop();
        build();

        const message = finished === 'focus'
            ? `Focus session complete. Take a ${MODES[state.mode].minutes}-minute break.`
            : 'Break over. Ready for the next focus session?';
        if (!whileAway) {
            chime();
            if (navigator.vibrate) navigator.vibrate([140, 70, 140]);
            if (MX.fx) MX.fx.celebrate();
        }
        toast(whileAway ? `${message} It finished while you were away.` : message, 'success');
        ui.live.textContent = message;
        render();
    }

    function open() {
        build();
        lastFocus = document.activeElement;
        ui.modal.classList.add('open');
        ui.modal.setAttribute('aria-hidden', 'false');
        render();
        setTimeout(() => ui.toggle.focus(), 40);
    }

    function close() {
        if (!ui) return;
        ui.modal.classList.remove('open');
        ui.modal.setAttribute('aria-hidden', 'true');
        if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
        render();
    }

    MX.focus = {
        open, close, start, pause, reset,
        isOpen: () => Boolean(ui && ui.modal.classList.contains('open')),
        snapshot: () => ({ ...state, remainingMs: remainingMs() })
    };

    document.addEventListener('visibilitychange', () => { if (!document.hidden && ui) tick(); });

    /* Pick up a session that was running before the page was closed or reloaded. */
    if (state.running) {
        build();
        if (Date.now() >= state.endsAt) finish(true);
        else { startLoop(); render(); }
    }
})();
