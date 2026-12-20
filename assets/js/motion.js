/* ============================================================================
   Motion and ambient effects (respects prefers-reduced-motion)
   ============================================================================ */

/* =============================================================
       MASTERMIND V7.2 — MOTION ENGINE
       Adds reveal/stagger/ripple/tab animations without touching
       the existing dashboard logic.
       ============================================================= */
    (() => {
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        if (reduced) return;

        const addRevealTargets = () => {
            const selectors = [
                '#tab-content-home > div',
                '#tab-content-tracker > div',
                '#tab-content-tasks > div',
                '#tab-content-ai > div',
                '#tab-content-settings > div'
            ];
            document.querySelectorAll(selectors.join(',')).forEach((el, index) => {
                if (!el.classList.contains('mm-reveal')) {
                    el.classList.add('mm-reveal');
                    el.style.transitionDelay = `${Math.min(index * 45, 220)}ms`;
                }
            });
        };

        const revealVisible = () => {
            document.querySelectorAll('.mm-reveal').forEach(el => {
                const rect = el.getBoundingClientRect();
                const visible = rect.top < window.innerHeight * .94 && rect.bottom > 0;
                if (visible) el.classList.add('mm-visible');
            });
        };

        const animateTab = (pane) => {
            if (!pane) return;
            pane.classList.remove('mm-tab-enter');
            void pane.offsetWidth;
            pane.classList.add('mm-tab-enter');
            pane.querySelectorAll(':scope > div').forEach((el, i) => {
                el.style.setProperty('--mm-i', i);
            });
        };

        document.addEventListener('click', (event) => {
            const button = event.target.closest('button');
            if (!button || button.disabled) return;
            if (button.dataset.noRipple === 'true') return;

            const rect = button.getBoundingClientRect();
            const ripple = document.createElement('span');
            ripple.className = 'mm-ripple';
            ripple.style.cssText = `
                position:absolute; pointer-events:none; border-radius:999px;
                width:18px; height:18px; left:${event.clientX - rect.left - 9}px;
                top:${event.clientY - rect.top - 9}px;
                background:rgba(255,255,255,.18); transform:scale(0);
                animation:mm-ripple .55s ease-out forwards;
            `;
            if (getComputedStyle(button).position === 'static') button.style.position = 'relative';
            button.appendChild(ripple);
            setTimeout(() => ripple.remove(), 650);
        }, { passive: true });

        const observer = 'IntersectionObserver' in window
            ? new IntersectionObserver(entries => entries.forEach(entry => {
                if (entry.isIntersecting) entry.target.classList.add('mm-visible');
            }), { threshold: 0.08 })
            : null;

        const observe = () => {
            addRevealTargets();
            document.querySelectorAll('.mm-reveal').forEach(el => observer?.observe(el));
            revealVisible();
        };

        window.addEventListener('scroll', revealVisible, { passive: true });
        window.addEventListener('resize', revealVisible, { passive: true });

        const originalSwitchTab = window.switchTab;
        if (typeof originalSwitchTab === 'function') {
            window.switchTab = function(...args) {
                const result = originalSwitchTab.apply(this, args);
                requestAnimationFrame(() => {
                    const target = typeof args[0] === 'string' ? document.getElementById(`tab-content-${args[0]}`) : null;
                    animateTab(target);
                    observe();
                });
                return result;
            };
        }

        document.addEventListener('DOMContentLoaded', () => {
            observe();
            document.querySelectorAll('.tab-pane').forEach(pane => {
                const mo = new MutationObserver(() => {
                    if (!pane.classList.contains('hidden')) {
                        addRevealTargets();
                        revealVisible();
                    }
                });
                mo.observe(pane, { attributes: true, attributeFilter: ['class'] });
            });
        });

        /* Soft 3D tilt for desktop cards only. No touch-device nonsense. */
        const canTilt = window.matchMedia?.('(hover:hover) and (pointer:fine)').matches;
        if (canTilt) {
            document.addEventListener('pointermove', event => {
                const card = event.target.closest('.bg-slate-900.border');
                if (!card || card.closest('#auth-screen') || card.dataset.tilt === 'off') return;
                const rect = card.getBoundingClientRect();
                if (rect.width < 220 || rect.height < 90) return;
                const x = (event.clientX - rect.left) / rect.width - .5;
                const y = (event.clientY - rect.top) / rect.height - .5;
                if (Math.abs(x) > .6 || Math.abs(y) > .6) return;
                card.style.transform = `perspective(900px) rotateX(${(-y * 1.8).toFixed(2)}deg) rotateY(${(x * 1.8).toFixed(2)}deg) translateY(-2px)`;
            }, { passive: true });

            document.addEventListener('pointerout', event => {
                const card = event.target.closest('.bg-slate-900.border');
                if (card && !card.contains(event.relatedTarget)) card.style.transform = '';
            }, { passive: true });
        }
    })();

/* ----- Motion layer 2 (ultra motion) ----- */
(() => {
  const reduceMotion = window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (reduceMotion) return;

  /* Add reveal animation to visible dashboard surfaces */
  const revealTargets = document.querySelectorAll(
    'main .bg-slate-900.rounded-2xl, main .bg-slate-950.rounded-xl, main .bg-slate-900.rounded-xl'
  );

  revealTargets.forEach((el, index) => {
    el.classList.add('mm-reveal');
    el.style.animationDelay = `${Math.min(index * 45, 450)}ms`;
  });

  /* Re-run reveals whenever a tab becomes visible */
  const observeTabs = () => {
    document.querySelectorAll('.tab-pane:not(.hidden)').forEach(tab => {
      tab.querySelectorAll(
        '.bg-slate-900.rounded-2xl, .bg-slate-950.rounded-xl, .bg-slate-900.rounded-xl'
      ).forEach((el, i) => {
        el.classList.remove('mm-reveal');
        void el.offsetWidth;
        el.classList.add('mm-reveal');
        el.style.animationDelay = `${Math.min(i * 55, 400)}ms`;
      });
    });
  };

  /* Watch class changes because the existing app switches tabs with .hidden */
  const tabObserver = new MutationObserver(mutations => {
    if (mutations.some(m => m.attributeName === 'class')) observeTabs();
  });

  document.querySelectorAll('.tab-pane').forEach(tab => {
    tabObserver.observe(tab, {attributes:true});
  });

  /* Lightweight pointer glow, desktop only */
  if (window.matchMedia('(pointer:fine)').matches) {
    const glow = document.createElement('div');
    glow.setAttribute('aria-hidden', 'true');
    glow.style.cssText = `
      position:fixed;
      width:260px;
      height:260px;
      border-radius:50%;
      pointer-events:none;
      z-index:9999;
      opacity:0;
      transform:translate(-50%,-50%);
      background:radial-gradient(circle,rgba(139,92,246,.10),transparent 68%);
      filter:blur(12px);
      transition:opacity .25s ease;
    `;
    document.body.appendChild(glow);

    let raf = 0;
    let x = -300, y = -300;

    window.addEventListener('pointermove', e => {
      x = e.clientX;
      y = e.clientY;
      glow.style.opacity = '.9';

      if (!raf) {
        raf = requestAnimationFrame(() => {
          glow.style.left = `${x}px`;
          glow.style.top = `${y}px`;
          raf = 0;
        });
      }
    }, {passive:true});

    window.addEventListener('pointerleave', () => {
      glow.style.opacity = '0';
    });
  }

  /* Ripple effect without changing existing button handlers */
  document.addEventListener('click', e => {
    const button = e.target.closest('button');
    if (!button || button.disabled) return;

    const rect = button.getBoundingClientRect();
    const ripple = document.createElement('span');
    const size = Math.max(rect.width, rect.height) * 1.25;

    ripple.style.cssText = `
      position:absolute;
      width:${size}px;
      height:${size}px;
      left:${e.clientX - rect.left - size / 2}px;
      top:${e.clientY - rect.top - size / 2}px;
      border-radius:50%;
      pointer-events:none;
      background:rgba(255,255,255,.18);
      transform:scale(0);
      animation:mmRipple .6s ease-out forwards;
    `;

    if (getComputedStyle(button).position === 'static') {
      button.style.position = 'relative';
    }

    button.appendChild(ripple);
    setTimeout(() => ripple.remove(), 650);
  });

  const rippleStyle = document.createElement('style');
  rippleStyle.textContent = `
    @keyframes mmRipple{
      to{transform:scale(1);opacity:0}
    }
  `;
  document.head.appendChild(rippleStyle);

  /* Subtle 3D tilt for larger dashboard cards */
  if (window.matchMedia('(pointer:fine)').matches) {
    document.querySelectorAll(
      'main .bg-slate-900.rounded-2xl'
    ).forEach(card => {
      card.addEventListener('pointermove', e => {
        if (window.innerWidth < 900) return;
        const r = card.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width - .5;
        const py = (e.clientY - r.top) / r.height - .5;

        card.style.transform =
          `perspective(900px) rotateX(${(-py * 1.8).toFixed(2)}deg) rotateY(${(px * 2.2).toFixed(2)}deg) translateY(-2px)`;
      }, {passive:true});

      card.addEventListener('pointerleave', () => {
        card.style.transform = '';
      });
    });
  }

  /* Animate numeric value changes when the dashboard updates them */
  const numberObserver = new MutationObserver(mutations => {
    mutations.forEach(m => {
      if (m.type !== 'childList' && m.type !== 'characterData') return;
      const target = m.target.nodeType === 3 ? m.target.parentElement : m.target;
      if (!target || !target.id) return;

      target.classList.remove('mm-number-pop');
      void target.offsetWidth;
      target.classList.add('mm-number-pop');
    });
  });

  document.querySelectorAll(
    '[id*="count"],[id*="total"],[id*="pending"],[id*="done"]'
  ).forEach(el => numberObserver.observe(el, {
    childList:true,
    characterData:true,
    subtree:true
  }));
})();
