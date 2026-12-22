/* ============================================================================
   Motion engine
   One place for every interaction animation, so nothing fights anything else:
   tab transitions, the sliding navigation indicator, count-up numbers, countdown
   ticks, ripples, the pointer glow, tile tilt and scroll-in reveals.
   Everything switches itself off for prefers-reduced-motion.
   ============================================================================ */
(() => {
    'use strict';

    const root = document.documentElement;
    const MX = (window.MX = window.MX || {});
    const reduceQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    const reduced = () => Boolean(reduceQuery && reduceQuery.matches);
    const finePointer = Boolean(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches);
    const canTransition = typeof document.startViewTransition === 'function';
    const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
    const easeOutExpo = t => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
    const mainEl = () => document.getElementById('main-content');

    MX.reduced = reduced;
    MX.finePointer = finePointer;
    root.classList.add('mx-js');
    const syncReduced = () => root.classList.toggle('mx-reduced', reduced());
    syncReduced();
    if (reduceQuery && reduceQuery.addEventListener) reduceQuery.addEventListener('change', syncReduced);

    /* ------------------------------------------------------------------ *
     * 1. Sliding navigation indicator
     * ------------------------------------------------------------------ */
    const gliders = [];

    function createGlider(container, activeSelector, className) {
        if (!container) return;
        const el = document.createElement('span');
        el.className = `mx-glider ${className}`;
        el.setAttribute('aria-hidden', 'true');
        if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
        container.appendChild(el);
        gliders.push({ container, el, activeSelector, placed: false });
    }

    function placeGlider(glider, instant) {
        const active = glider.container.querySelector(glider.activeSelector);
        if (!active || !active.offsetWidth) return;
        const apply = () => {
            glider.el.style.setProperty('--gx', `${active.offsetLeft}px`);
            glider.el.style.setProperty('--gy', `${active.offsetTop}px`);
            glider.el.style.setProperty('--gw', `${active.offsetWidth}px`);
            glider.el.style.setProperty('--gh', `${active.offsetHeight}px`);
        };
        if (instant || !glider.placed) {
            glider.el.style.transition = 'none';
            apply();
            void glider.el.offsetWidth;
            glider.el.style.transition = '';
            glider.el.classList.add('is-placed');
            glider.placed = true;
        } else {
            apply();
        }
    }

    const refreshGliders = instant => gliders.forEach(glider => placeGlider(glider, instant));

    function initGliders() {
        const firstDesktopButton = document.querySelector('aside .tab-btn');
        createGlider(firstDesktopButton && firstDesktopButton.parentElement, '.tab-btn.bg-brand-600', 'mx-glider-desktop');
        createGlider(document.getElementById('mobile-bottom-nav'), '.mobile-tab-btn.text-brand-400', 'mx-glider-mobile');
        if (!gliders.length) return;

        root.classList.add('mx-glider-on');
        refreshGliders(true);

        let scheduled = 0;
        const schedule = () => {
            if (scheduled) return;
            scheduled = requestAnimationFrame(() => { scheduled = 0; refreshGliders(false); });
        };
        gliders.forEach(glider => {
            new MutationObserver(schedule).observe(glider.container, { subtree: true, attributes: true, attributeFilter: ['class'] });
            if (window.ResizeObserver) new ResizeObserver(() => refreshGliders(true)).observe(glider.container);
        });
        window.addEventListener('resize', () => refreshGliders(true), { passive: true });
        if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => refreshGliders(true));
    }

    /* ------------------------------------------------------------------ *
     * 2. Tab changes
     *    Taps on the navigation use the View Transitions API: the old page
     *    slides out, the new one slides in and the indicator morphs between
     *    items. Every other caller keeps the original synchronous behaviour
     *    and gets a short enter animation instead.
     * ------------------------------------------------------------------ */
    const TAB_ORDER = ['home', 'tracker', 'tasks', 'ai', 'settings'];
    const activeTab = () => {
        const pane = document.querySelector('.tab-pane:not(.hidden)');
        return pane ? pane.id.replace('tab-content-', '') : null;
    };

    let navigationIntent = false;
    document.addEventListener('click', event => {
        if (event.target.closest && event.target.closest('.tab-btn, .mobile-tab-btn')) {
            navigationIntent = true;
            setTimeout(() => { navigationIntent = false; }, 0);
        }
    }, true);

    function scrollMainToTop() {
        const main = mainEl();
        if (!main) return;
        try { main.scrollTo({ top: 0, behavior: 'instant' }); } catch (_) { main.scrollTop = 0; }
    }

    function playEnter(tab) {
        const pane = document.getElementById(`tab-content-${tab}`);
        if (!pane || reduced()) return;
        pane.classList.remove('mx-enter');
        void pane.offsetWidth;
        pane.classList.add('mx-enter');
        pane.addEventListener('animationend', () => pane.classList.remove('mx-enter'), { once: true });
    }

    function installTabTransitions() {
        const original = window.switchTab;
        if (typeof original !== 'function') return;

        window.switchTab = function switchTabWithMotion(tabId, ...rest) {
            const from = activeTab();
            const to = tabId === 'forgetting' ? 'home' : tabId;
            const run = () => original.call(this, tabId, ...rest);

            if (!to || !from || to === from) return run();

            root.dataset.mxDir = TAB_ORDER.indexOf(to) >= TAB_ORDER.indexOf(from) ? 'forward' : 'back';

            if (canTransition && navigationIntent && !reduced() && !document.hidden) {
                // Give each nav label its own layer so the sliding indicator passes underneath it.
                const labels = Array.from(document.querySelectorAll('aside .tab-btn, #mobile-bottom-nav .mobile-tab-btn'));
                labels.forEach((label, index) => { label.style.viewTransitionName = `mx-nav-${index}`; });
                const clearLabels = () => labels.forEach(label => { label.style.viewTransitionName = ''; });
                try {
                    const transition = document.startViewTransition(() => {
                        run();
                        scrollMainToTop();
                        refreshGliders(true);
                    });
                    transition.finished.catch(() => {}).finally(() => {
                        delete root.dataset.mxDir;
                        clearLabels();
                        observeReveals(document.getElementById(`tab-content-${to}`));
                    });
                    return undefined;
                } catch (error) {
                    clearLabels();          // fall through to the synchronous path
                }
            }

            const result = run();
            scrollMainToTop();
            refreshGliders(false);
            playEnter(to);
            observeReveals(document.getElementById(`tab-content-${to}`));
            setTimeout(() => { delete root.dataset.mxDir; }, 480);
            return result;
        };
    }

    /* ------------------------------------------------------------------ *
     * 3. Reveal on scroll (only for cards that start below the fold) and
     *    the one-off intro after sign-in
     * ------------------------------------------------------------------ */
    const revealObserver = 'IntersectionObserver' in window
        ? new IntersectionObserver(entries => entries.forEach(entry => {
            if (!entry.isIntersecting) return;
            entry.target.classList.add('mx-in');
            revealObserver.unobserve(entry.target);
        }), { threshold: 0.06 })
        : null;

    function observeReveals(pane) {
        if (!pane || reduced()) return;
        const viewport = window.innerHeight;
        Array.from(pane.children).forEach(el => {
            if (el.dataset.mxReveal) return;
            if (el.getBoundingClientRect().top < viewport * 0.92) return;
            el.dataset.mxReveal = '1';
            el.classList.add('mx-reveal');
            if (revealObserver) revealObserver.observe(el); else el.classList.add('mx-in');
        });
        // Safety net: nothing may stay hidden if an observer callback never arrives.
        setTimeout(() => pane.querySelectorAll('.mx-reveal:not(.mx-in)').forEach(el => el.classList.add('mx-in')), 2500);
    }

    function playIntro() {
        if (reduced()) return;
        const pane = document.querySelector('.tab-pane:not(.hidden)');
        if (!pane) return;
        Array.from(pane.children).slice(0, 8).forEach((el, index) => {
            el.style.setProperty('--i', index);
            el.classList.add('mx-rise');
            el.addEventListener('animationend', () => {
                el.classList.remove('mx-rise');
                el.style.removeProperty('--i');
            }, { once: true });
        });
        observeReveals(pane);
    }

    function watchSignIn() {
        const screen = document.getElementById('auth-screen');
        if (!screen) return;
        let wasHidden = screen.classList.contains('hidden');
        new MutationObserver(() => {
            const hidden = screen.classList.contains('hidden');
            if (hidden && !wasHidden) setTimeout(playIntro, 90);
            wasHidden = hidden;
        }).observe(screen, { attributes: true, attributeFilter: ['class'] });
        if (wasHidden) setTimeout(playIntro, 90);
    }

    /* ------------------------------------------------------------------ *
     * 4. Numbers: count up when a value changes, tick when the clock does
     * ------------------------------------------------------------------ */
    const COUNT_IDS = [
        'stat-maths-avg', 'stat-chemistry-avg', 'stat-physics-avg', 'est-z-score', 'z-percentile',
        'task-stat-total', 'task-stat-pending', 'task-stat-done', 'task-progress-label', 'home-up-next-ring-label'
    ];
    const TICK_IDS = ['cd-days', 'cd-hours', 'cd-minutes', 'cd-seconds'];

    function parseNumber(text) {
        const match = /-?\d+(?:\.\d+)?/.exec(text);
        if (!match) return null;
        return {
            value: parseFloat(match[0]),
            decimals: (match[0].split('.')[1] || '').length,
            before: text.slice(0, match.index),
            after: text.slice(match.index + match[0].length)
        };
    }

    function watchCount(el) {
        const first = parseNumber(el.textContent);
        const state = { frame: 0, lastWritten: null, shown: first ? first.value : null };

        new MutationObserver(() => {
            const text = el.textContent;
            if (text === state.lastWritten) return;               // our own frame
            const target = parseNumber(text);
            cancelAnimationFrame(state.frame);
            if (!target || reduced() || document.hidden) {
                state.shown = target ? target.value : null;
                state.lastWritten = text;
                return;
            }
            const from = state.shown == null ? 0 : state.shown;
            if (from === target.value) { state.lastWritten = text; return; }

            const started = performance.now();
            const duration = clamp(420 + Math.abs(target.value - from) * 5, 420, 850);
            const step = now => {
                const progress = Math.min(1, (now - started) / duration);
                const value = from + (target.value - from) * easeOutExpo(progress);
                state.shown = value;
                const output = progress >= 1 ? text : target.before + value.toFixed(target.decimals) + target.after;
                state.lastWritten = output;
                el.textContent = output;
                if (progress < 1) state.frame = requestAnimationFrame(step); else state.shown = target.value;
            };
            state.frame = requestAnimationFrame(step);
        }).observe(el, { childList: true, characterData: true, subtree: true });
    }

    function watchTick(el) {
        let previous = el.textContent;
        new MutationObserver(() => {
            if (el.textContent === previous) return;
            previous = el.textContent;
            if (reduced() || document.hidden) return;
            el.classList.remove('mx-tick');
            void el.offsetWidth;
            el.classList.add('mx-tick');
        }).observe(el, { childList: true, characterData: true, subtree: true });
        el.addEventListener('animationend', event => {
            if (event.animationName === 'mx-tick') el.classList.remove('mx-tick');
        });
    }

    /* ------------------------------------------------------------------ *
     * 5. Pointer feedback: ripple, glow, tile tilt
     * ------------------------------------------------------------------ */
    function installRipple() {
        document.addEventListener('pointerdown', event => {
            if (reduced() || event.button > 0) return;
            const button = event.target.closest && event.target.closest('button');
            if (!button || button.disabled || button.dataset.noRipple === 'true' || button.classList.contains('mobile-tab-btn')) return;

            let wrap = button.querySelector(':scope > .mx-ripple-wrap');
            if (!wrap) {
                wrap = document.createElement('span');
                wrap.className = 'mx-ripple-wrap';
                wrap.setAttribute('aria-hidden', 'true');
                if (getComputedStyle(button).position === 'static') button.style.position = 'relative';
                button.appendChild(wrap);
            }
            const rect = button.getBoundingClientRect();
            const size = Math.max(rect.width, rect.height) * 1.6;
            const dot = document.createElement('span');
            dot.className = 'mx-ripple';
            dot.style.cssText = `width:${size}px;height:${size}px;left:${event.clientX - rect.left - size / 2}px;top:${event.clientY - rect.top - size / 2}px`;
            wrap.appendChild(dot);
            dot.addEventListener('animationend', () => dot.remove(), { once: true });
        }, { passive: true });
    }

    function installPointerEffects() {
        if (!finePointer) return;

        const glow = document.createElement('div');
        glow.className = 'mx-glow';
        glow.setAttribute('aria-hidden', 'true');
        document.body.appendChild(glow);
        let glowFrame = 0, gx = -400, gy = -400;
        window.addEventListener('pointermove', event => {
            if (event.pointerType && event.pointerType !== 'mouse') return;
            gx = event.clientX; gy = event.clientY;
            glow.classList.add('on');
            if (!glowFrame) glowFrame = requestAnimationFrame(() => {
                glowFrame = 0;
                glow.style.transform = `translate3d(${gx - 130}px, ${gy - 130}px, 0)`;
            });
        }, { passive: true });
        root.addEventListener('mouseleave', () => glow.classList.remove('on'));

        let hot = null, tiltFrame = 0, lastEvent = null;
        const release = card => {
            if (!card) return;
            card.classList.remove('mx-tilting');
            card.style.removeProperty('--mx-rx');
            card.style.removeProperty('--mx-ry');
        };
        const applyTilt = () => {
            tiltFrame = 0;
            if (!hot || !lastEvent) return;
            const rect = hot.getBoundingClientRect();
            const x = (lastEvent.clientX - rect.left) / rect.width - 0.5;
            const y = (lastEvent.clientY - rect.top) / rect.height - 0.5;
            hot.style.setProperty('--mx-rx', `${(-y * 4).toFixed(2)}deg`);
            hot.style.setProperty('--mx-ry', `${(x * 5).toFixed(2)}deg`);
            hot.classList.add('mx-tilting');
        };
        document.addEventListener('pointermove', event => {
            if (reduced()) return;
            const card = event.target.closest && event.target.closest('main .cursor-pointer.bg-slate-900, [data-mx-tilt]');
            if (card !== hot) { release(hot); hot = card || null; }
            if (!hot) return;
            lastEvent = event;
            if (!tiltFrame) tiltFrame = requestAnimationFrame(applyTilt);
        }, { passive: true });
        document.addEventListener('pointerout', event => { if (!event.relatedTarget) { release(hot); hot = null; } }, { passive: true });
    }

    /* ------------------------------------------------------------------ *
     * 6. Small touches: header shadow on scroll, chat message entrance
     * ------------------------------------------------------------------ */
    function installScrollState() {
        const main = mainEl();
        if (!main) return;
        main.addEventListener('scroll', () => root.toggleAttribute('data-mx-scrolled', main.scrollTop > 4), { passive: true });
    }

    function installChatEntrance() {
        const chat = document.getElementById('ai-chat-output');
        if (!chat) return;
        new MutationObserver(mutations => {
            if (reduced()) return;
            const added = mutations.flatMap(m => Array.from(m.addedNodes)).filter(node => node.nodeType === 1);
            added.slice(-3).forEach(node => {
                node.classList.add('mx-msg-in');
                node.addEventListener('animationend', () => node.classList.remove('mx-msg-in'), { once: true });
            });
        }).observe(chat, { childList: true });
    }

    /* ------------------------------------------------------------------ *
     * Start
     * ------------------------------------------------------------------ */
    function start() {
        initGliders();
        installTabTransitions();
        COUNT_IDS.forEach(id => { const el = document.getElementById(id); if (el) watchCount(el); });
        TICK_IDS.forEach(id => { const el = document.getElementById(id); if (el) watchTick(el); });
        installRipple();
        installPointerEffects();
        installScrollState();
        installChatEntrance();
        watchSignIn();
        MX.ready = true;
    }

    start();
})();
