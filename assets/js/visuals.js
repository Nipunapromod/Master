/* ============================================================================
   Visuals: synapse bursts, subject trend lines and the sign-in neural field.
   The brand is a brain with circuit lines, so feedback looks like a neuron
   firing rather than generic confetti.
   ============================================================================ */
(() => {
    'use strict';

    const MX = (window.MX = window.MX || {});
    const reduced = () => (typeof MX.reduced === 'function' ? MX.reduced() : false);
    const PALETTE = ['#a78bfa', '#818cf8', '#22d3ee', '#34d399', '#f0abfc'];
    const toast = (message, type = 'info') => {
        if (typeof window.showV7Toast === 'function') window.showV7Toast(message, type);
    };

    /* ------------------------------------------------------------------ *
     * 1. Synapse burst: rays and a ring that fire outward from a point
     * ------------------------------------------------------------------ */
    const fx = (() => {
        let canvas = null, ctx = null, width = 0, height = 0, bursts = [], frameId = 0;

        function resize() {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            width = window.innerWidth;
            height = window.innerHeight;
            canvas.width = Math.round(width * dpr);
            canvas.height = Math.round(height * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        }

        function ensure() {
            if (canvas) return true;
            canvas = document.createElement('canvas');
            canvas.id = 'mx-fx';
            canvas.setAttribute('aria-hidden', 'true');
            ctx = canvas.getContext('2d');
            if (!ctx) { canvas = null; return false; }
            document.body.appendChild(canvas);
            resize();
            window.addEventListener('resize', resize, { passive: true });
            return true;
        }

        function loop(now) {
            ctx.clearRect(0, 0, width, height);
            bursts = bursts.filter(b => now - b.start < b.duration);
            for (const b of bursts) {
                const progress = (now - b.start) / b.duration;
                const eased = 1 - Math.pow(1 - progress, 3);
                const fade = 1 - progress;

                ctx.lineCap = 'round';
                ctx.lineWidth = 1.5;
                ctx.strokeStyle = `rgba(167,139,250,${(fade * 0.5).toFixed(3)})`;
                ctx.beginPath();
                ctx.arc(b.x, b.y, b.radius * eased * 0.8, 0, Math.PI * 2);
                ctx.stroke();

                for (const ray of b.rays) {
                    const inner = ray.length * eased * 0.35;
                    const outer = ray.length * eased;
                    const cos = Math.cos(ray.angle), sin = Math.sin(ray.angle);
                    ctx.globalAlpha = fade * 0.9;
                    ctx.strokeStyle = ray.color;
                    ctx.lineWidth = 1.6;
                    ctx.beginPath();
                    ctx.moveTo(b.x + cos * inner, b.y + sin * inner);
                    ctx.lineTo(b.x + cos * outer, b.y + sin * outer);
                    ctx.stroke();
                    ctx.fillStyle = ray.color;
                    ctx.beginPath();
                    ctx.arc(b.x + cos * outer, b.y + sin * outer, 2.4 * fade + 0.4, 0, Math.PI * 2);
                    ctx.fill();
                }
                ctx.globalAlpha = 1;
            }
            if (bursts.length) {
                frameId = requestAnimationFrame(loop);
            } else {
                frameId = 0;
                ctx.clearRect(0, 0, width, height);
            }
        }

        function burst(x, y, options = {}) {
            if (reduced() || document.hidden || !ensure()) return;
            const count = options.count || 20;
            const radius = options.radius || 64;
            bursts.push({
                x, y, radius,
                start: performance.now(),
                duration: options.duration || 900,
                rays: Array.from({ length: count }, (_, i) => ({
                    angle: (i / count) * Math.PI * 2 + (Math.random() - 0.5) * 0.35,
                    length: radius * (0.65 + Math.random() * 0.55),
                    color: PALETTE[i % PALETTE.length]
                }))
            });
            if (!frameId) frameId = requestAnimationFrame(loop);
        }

        return {
            burst,
            celebrate() {
                burst(window.innerWidth / 2, window.innerHeight * 0.38, {
                    radius: Math.min(220, window.innerWidth * 0.42), count: 34, duration: 1300
                });
            },
            active: () => bursts.length
        };
    })();
    MX.fx = fx;

    /* Completing a task fires a burst from its checkbox; finishing the list fires a bigger one. */
    document.addEventListener('click', event => {
        const button = event.target.closest && event.target.closest('[data-action="toggle-task"]');
        if (!button) return;
        const id = button.dataset.id;
        const rect = button.getBoundingClientRect();
        setTimeout(() => {
            const tasks = typeof taskLogs !== 'undefined' && Array.isArray(taskLogs) ? taskLogs : [];
            const task = tasks.find(item => String(item.id) === String(id));
            if (!task || !task.done) return;
            fx.burst(rect.left + rect.width / 2, rect.top + rect.height / 2, { radius: 58, count: 18 });
            if (tasks.length && tasks.every(item => item.done)) {
                setTimeout(() => fx.celebrate(), 260);
                toast('Every task is done. Nice work.', 'success');
            }
        }, 30);
    });

    /* A logged paper gets a burst too (only when the student just submitted the form). */
    let paperSubmitted = 0;
    document.addEventListener('submit', event => {
        if (event.target && event.target.id === 'paper-form') paperSubmitted = Date.now();
    }, true);

    /* ------------------------------------------------------------------ *
     * 2. Subject trend lines on the Home cards
     * ------------------------------------------------------------------ */
    const SUBJECTS = [
        { id: 'stat-maths-avg', subject: 'Combined Maths', color: '#818cf8', label: 'Maths' },
        { id: 'stat-chemistry-avg', subject: 'Chemistry', color: '#34d399', label: 'Chemistry' },
        { id: 'stat-physics-avg', subject: 'Physics', color: '#fbbf24', label: 'Physics' }
    ];
    const SVG_NS = 'http://www.w3.org/2000/svg';
    const W = 92, H = 34, PAD = 3;

    function marksFor(subject) {
        const logs = typeof paperLogs !== 'undefined' && Array.isArray(paperLogs) ? paperLogs : [];
        return logs
            .filter(p => p && p.subject === subject && !p.absent && Number.isFinite(Number(p.marks)))
            .sort((a, b) => String(a.date).localeCompare(String(b.date)))
            .slice(-8)
            .map(p => Number(p.marks));
    }

    function trendPath(values) {
        let low = Math.min(...values), high = Math.max(...values);
        if (high - low < 16) { const mid = (high + low) / 2; low = mid - 8; high = mid + 8; }
        const points = values.map((value, i) => [
            PAD + (i * (W - PAD * 2)) / (values.length - 1),
            PAD + (1 - (value - low) / (high - low)) * (H - PAD * 2)
        ]);
        const limit = y => Math.min(H - PAD, Math.max(PAD, y));
        let d = `M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)}`;
        for (let i = 0; i < points.length - 1; i++) {
            const p0 = points[i - 1] || points[i], p1 = points[i], p2 = points[i + 1], p3 = points[i + 2] || p2;
            d += ` C${(p1[0] + (p2[0] - p0[0]) / 6).toFixed(1)},${limit(p1[1] + (p2[1] - p0[1]) / 6).toFixed(1)}`
              + ` ${(p2[0] - (p3[0] - p1[0]) / 6).toFixed(1)},${limit(p2[1] - (p3[1] - p1[1]) / 6).toFixed(1)}`
              + ` ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
        }
        return { d, points };
    }

    function svgNode(name, attributes = {}) {
        const node = document.createElementNS(SVG_NS, name);
        Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
        return node;
    }

    function renderSparklines() {
        SUBJECTS.forEach(config => {
            const valueEl = document.getElementById(config.id);
            const card = valueEl && valueEl.closest('.bg-slate-900');
            if (!card) return;
            card.classList.add('mx-spark-host');

            let box = card.querySelector(':scope > .mx-spark');
            if (!box) {
                box = document.createElement('div');
                box.className = 'mx-spark';
                box.style.color = config.color;
                card.appendChild(box);
            }

            const values = marksFor(config.subject);
            const signature = values.join(',');
            if (box.dataset.signature === signature) return;
            box.dataset.signature = signature;
            box.replaceChildren();

            const svg = svgNode('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img' });
            if (values.length < 2) {
                svg.setAttribute('aria-label', `${config.label}: log two papers to see a trend`);
                svg.appendChild(svgNode('line', { class: 'mx-spark-flat', x1: PAD, y1: H / 2, x2: W - PAD, y2: H / 2 }));
            } else {
                const { d, points } = trendPath(values);
                const last = points[points.length - 1], first = points[0];
                const gradientId = `mx-spark-fill-${config.id}`;
                svg.setAttribute('aria-label', `${config.label} marks, oldest to newest: ${values.join(', ')}`);

                const defs = svgNode('defs');
                const gradient = svgNode('linearGradient', { id: gradientId, x1: 0, y1: 0, x2: 0, y2: 1 });
                gradient.append(
                    svgNode('stop', { offset: 0, 'stop-color': 'currentColor', 'stop-opacity': 0.3 }),
                    svgNode('stop', { offset: 1, 'stop-color': 'currentColor', 'stop-opacity': 0 })
                );
                defs.appendChild(gradient);
                svg.append(
                    defs,
                    svgNode('path', { class: 'mx-spark-area', d: `${d} L${last[0].toFixed(1)},${H} L${first[0].toFixed(1)},${H} Z`, fill: `url(#${gradientId})` }),
                    svgNode('path', { class: 'mx-spark-line', d, pathLength: 1 }),
                    svgNode('circle', { class: 'mx-spark-ping', cx: last[0].toFixed(1), cy: last[1].toFixed(1), r: 3 }),
                    svgNode('circle', { class: 'mx-spark-dot', cx: last[0].toFixed(1), cy: last[1].toFixed(1), r: 2.4 })
                );
            }
            box.appendChild(svg);
        });
    }

    let lastPaperCount = null;
    if (typeof window.updateCoreStats === 'function') {
        const original = window.updateCoreStats;
        window.updateCoreStats = function updateCoreStatsWithVisuals(...args) {
            const result = original.apply(this, args);
            try {
                renderSparklines();
                const count = typeof paperLogs !== 'undefined' && Array.isArray(paperLogs) ? paperLogs.length : 0;
                if (lastPaperCount !== null && count > lastPaperCount && Date.now() - paperSubmitted < 5000) {
                    paperSubmitted = 0;
                    fx.burst(window.innerWidth / 2, window.innerHeight * 0.42, { radius: 110, count: 26, duration: 1100 });
                }
                lastPaperCount = count;
            } catch (error) {
                console.warn('Visual refresh skipped.', error);
            }
            return result;
        };
    }
    renderSparklines();

    /* ------------------------------------------------------------------ *
     * 3. Neural field behind the sign-in card
     *    Nodes drift, link up when close, lean toward the pointer and flare
     *    when someone types. It stops completely once the student is in.
     * ------------------------------------------------------------------ */
    MX.neural = (() => {
        const screen = document.getElementById('auth-screen');
        if (!screen) return null;
        const canvas = document.createElement('canvas');
        canvas.id = 'mx-neural';
        canvas.setAttribute('aria-hidden', 'true');
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        screen.insertBefore(canvas, screen.firstChild);

        const COLORS = ['167,139,250', '129,140,248', '34,211,238'];
        const pointer = { x: -999, y: -999, active: false };
        let width = 0, height = 0, nodes = [];
        let frameId = 0, running = false, last = 0, energy = 0, frames = 0, lastMs = 0;

        const spawn = () => ({
            x: Math.random() * width, y: Math.random() * height,
            vx: (Math.random() - 0.5) * 0.24, vy: (Math.random() - 0.5) * 0.24,
            r: Math.random() * 1.3 + 0.8, color: COLORS[(Math.random() * COLORS.length) | 0],
            phase: Math.random() * Math.PI * 2
        });

        function resize() {
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            width = canvas.clientWidth || window.innerWidth;
            height = canvas.clientHeight || window.innerHeight;
            canvas.width = Math.round(width * dpr);
            canvas.height = Math.round(height * dpr);
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            const target = Math.max(26, Math.min(70, Math.round((width * height) / 24000)));
            while (nodes.length < target) nodes.push(spawn());
            nodes.length = target;
            nodes.forEach(n => { n.x = Math.min(n.x, width); n.y = Math.min(n.y, height); });
        }

        function step(dt) {
            const k = dt / 16;
            for (const n of nodes) {
                if (pointer.active) {
                    const dx = pointer.x - n.x, dy = pointer.y - n.y, d2 = dx * dx + dy * dy;
                    if (d2 < 22000 && d2 > 1) {
                        const d = Math.sqrt(d2);
                        n.vx += (dx / d) * 0.004 * k;
                        n.vy += (dy / d) * 0.004 * k;
                    }
                }
                const speed = Math.hypot(n.vx, n.vy);
                if (speed > 0.42) { n.vx *= 0.42 / speed; n.vy *= 0.42 / speed; }
                n.x += n.vx * k;
                n.y += n.vy * k;
                if (n.x < 0 || n.x > width) n.vx *= -1;
                if (n.y < 0 || n.y > height) n.vy *= -1;
                n.x = Math.min(width, Math.max(0, n.x));
                n.y = Math.min(height, Math.max(0, n.y));
            }
            energy = Math.max(0, energy - dt * 0.0011);
        }

        function render(now) {
            ctx.clearRect(0, 0, width, height);
            const link = width < 600 ? 96 : 132;
            const link2 = link * link;
            const boost = 0.16 + energy * 0.34;
            ctx.lineWidth = 1;
            for (let i = 0; i < nodes.length; i++) {
                const a = nodes[i];
                for (let j = i + 1; j < nodes.length; j++) {
                    const b = nodes[j], dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
                    if (d2 > link2) continue;
                    ctx.strokeStyle = `rgba(${a.color},${((1 - Math.sqrt(d2) / link) * boost).toFixed(3)})`;
                    ctx.beginPath();
                    ctx.moveTo(a.x, a.y);
                    ctx.lineTo(b.x, b.y);
                    ctx.stroke();
                }
                if (pointer.active) {
                    const dx = a.x - pointer.x, dy = a.y - pointer.y, d2 = dx * dx + dy * dy;
                    if (d2 < 24000) {
                        ctx.strokeStyle = `rgba(${a.color},${((1 - Math.sqrt(d2) / 155) * 0.42).toFixed(3)})`;
                        ctx.beginPath();
                        ctx.moveTo(a.x, a.y);
                        ctx.lineTo(pointer.x, pointer.y);
                        ctx.stroke();
                    }
                }
            }
            for (const n of nodes) {
                const glow = Math.min(1, 0.5 + 0.25 * Math.sin(now / 900 + n.phase) + energy * 0.25);
                ctx.fillStyle = `rgba(${n.color},${glow.toFixed(3)})`;
                ctx.beginPath();
                ctx.arc(n.x, n.y, n.r + energy * 0.8, 0, Math.PI * 2);
                ctx.fill();
            }
        }

        function frame(now) {
            frameId = 0;
            if (!running) return;
            const began = performance.now();
            const dt = Math.min(48, last ? now - last : 16);
            last = now;
            step(dt);
            render(now);
            lastMs = performance.now() - began;
            frames += 1;
            frameId = requestAnimationFrame(frame);
        }

        function start() {
            if (running) return;
            running = true;
            last = 0;
            frameId = requestAnimationFrame(frame);
        }

        function stop() {
            running = false;
            if (frameId) cancelAnimationFrame(frameId);
            frameId = 0;
        }

        function sync() {
            const visible = !screen.classList.contains('hidden') && !document.hidden;
            if (!visible) { stop(); return; }
            if (reduced()) { stop(); resize(); render(0); return; }
            if (!running) render(0);        // paint at once, before the first animation frame arrives
            start();
        }

        new MutationObserver(sync).observe(screen, { attributes: true, attributeFilter: ['class'] });
        document.addEventListener('visibilitychange', sync);
        window.addEventListener('resize', () => {
            resize();
            if (!running && !screen.classList.contains('hidden')) render(0);
        }, { passive: true });
        screen.addEventListener('pointermove', event => { pointer.x = event.clientX; pointer.y = event.clientY; pointer.active = true; }, { passive: true });
        screen.addEventListener('pointerleave', () => { pointer.active = false; });
        screen.addEventListener('input', () => { energy = 1; });

        resize();
        sync();

        return { running: () => running, frames: () => frames, lastFrameMs: () => lastMs, nodeCount: () => nodes.length };
    })();
})();
