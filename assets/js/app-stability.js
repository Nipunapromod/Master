/* ============================================================================
   Task planner, offline sync and hardened data loading
   Defines loadCloudData, checkSessionStatus, saveProfile and the task and chart
   functions that app-core.js calls (see the window.* assignments at the end).
   ============================================================================ */

/* ======================================================================
           A/L MASTERMIND - Stability & Reliability Layer
           Keeps the existing UI and feature set, but hardens storage, sync,
           task CRUD, offline sync, responsive behavior and rendering.
           ====================================================================== */
        (() => {
            'use strict';

            const STABILITY_SCHEMA_VERSION = 2;
            const STABILITY_LOCAL_PREFIX = 'almastermind:stability:v2:';
            const STABILITY_BACKUP_SUFFIX = ':backup';
            const STABILITY_MAX_VISIBLE_TASKS = 80;
            const STABILITY_RENDER_CHUNK = 80;
            const STABILITY_NETWORK_RETRIES = 3;
            const STABILITY_CACHE_WRITE_DELAY = 180;
            const STABILITY_RETRY_BASE_DELAY = 900;

            let stabilityStorageReady = false;
            let stabilityMemoryStore = new Map();
            let stabilityCacheWriteTimer = null;
            let stabilityPendingRetryTimer = null;
            let stabilityInitialized = false;
            let stabilityTaskSaveInProgress = false;
            let stabilityEditingTaskId = null;
            let stabilityTaskRenderLimit = STABILITY_MAX_VISIBLE_TASKS;
            let stabilityResizeFrame = null;
            let stabilityFilterTimer = null;
            let stabilityTaskDomCache = new Map();
            let stabilityTaskFilter = 'all';
            let stabilityTaskSearch = '';
            let stabilityTaskSort = 'date';
            let stabilityCache = {
                schemaVersion: STABILITY_SCHEMA_VERSION,
                tasks: [],
                pendingOps: [],
                updatedAt: new Date().toISOString()
            };


            function stabilityUuid(prefix = 'local') {
                try {
                    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
                        return window.crypto.randomUUID();
                    }
                } catch (_) {}
                return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
            }

            function stabilitySafeString(value, fallback = '') {
                if (value === null || value === undefined) return fallback;
                return String(value);
            }

            function stabilityNormalizeText(value) {
                return stabilitySafeString(value).replace(/\s+/g, ' ').trim();
            }

            function stabilityNormalizeId(value) {
                const str = stabilitySafeString(value).trim();
                return str || stabilityUuid();
            }

            function stabilityDateIsValid(value) {
                const text = stabilitySafeString(value).trim();
                if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
                const [year, month, day] = text.split('-').map(Number);
                if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
                const date = new Date(year, month - 1, day);
                return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
            }

            function stabilityDateSortKey(value) {
                return stabilityDateIsValid(value) ? value : '9999-99-99';
            }

            function stabilityParse12Hour(hour, ampm) {
                const h = Number.parseInt(hour, 10);
                const period = stabilitySafeString(ampm).toUpperCase();
                if (!Number.isInteger(h) || h < 1 || h > 12 || !['AM', 'PM'].includes(period)) return null;
                return ((h % 12) + (period === 'PM' ? 12 : 0)) * 60;
            }

            function stabilityParseTimePart(hourText, minuteText, ampmText) {
                const hour = Number.parseInt(hourText, 10);
                const minute = Number.parseInt(minuteText ?? '0', 10);
                const period = stabilitySafeString(ampmText).toUpperCase();
                if (!Number.isInteger(hour) || hour < 1 || hour > 12) return null;
                if (!Number.isInteger(minute) || minute < 0 || minute > 59) return null;
                if (!['AM', 'PM'].includes(period)) return null;
                return ((hour % 12) + (period === 'PM' ? 12 : 0)) * 60 + minute;
            }

            function stabilityFormatTimeRange(startH, startAM, endH, endAM) {
                return `${String(startH).padStart(2, '0')}:00 ${stabilitySafeString(startAM).toUpperCase()} - ${String(endH).padStart(2, '0')}:00 ${stabilitySafeString(endAM).toUpperCase()}`;
            }


            function stabilityParseTaskTime(timeText) {
                const text = stabilitySafeString(timeText).trim();
                const match = text.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)\s*-\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM)$/i);
                if (!match) return null;
                const start = stabilityParseTimePart(match[1], match[2] ?? '00', match[3]);
                const end = stabilityParseTimePart(match[4], match[5] ?? '00', match[6]);
                if (start === null || end === null || start === end) return null;
                return { startMinutes: start, endMinutes: end, crossesMidnight: end < start };
            }


            function stabilityNormalizeTask(record) {
                if (!record || typeof record !== 'object') return null;
                const name = stabilityNormalizeText(record.name);
                const date = stabilitySafeString(record.date).trim();
                const time = stabilityNormalizeText(record.time);
                if (!name || !stabilityDateIsValid(date) || !stabilityParseTaskTime(time)) return null;
                return {
                    id: stabilityNormalizeId(record.id),
                    user_id: record.user_id || undefined,
                    name,
                    date,
                    time,
                    done: Boolean(record.done)
                };
            }


            function stabilityDedupeById(records, normalizer) {
                const seen = new Map();
                for (const record of Array.isArray(records) ? records : []) {
                    const normalized = normalizer(record);
                    if (!normalized) continue;
                    seen.set(normalized.id, normalized);
                }
                return [...seen.values()];
            }

            function stabilityGetUserId() {
                return currentUserSession?.user?.id || null;
            }

            function stabilityStorageKey() {
                return `${STABILITY_LOCAL_PREFIX}${stabilityGetUserId() || 'guest'}`;
            }

            function stabilityDetectStorage() {
                try {
                    const testKey = `${STABILITY_LOCAL_PREFIX}__test__`;
                    window.localStorage.setItem(testKey, '1');
                    window.localStorage.removeItem(testKey);
                    stabilityStorageReady = true;
                } catch (err) {
                    stabilityStorageReady = false;
                    console.warn('LocalStorage is unavailable; using memory fallback.', err);
                }
            }

            function stabilityRawGet(key) {
                try {
                    if (stabilityStorageReady) return window.localStorage.getItem(key);
                } catch (err) {
                    console.warn('LocalStorage read failed; using memory fallback.', err);
                    stabilityStorageReady = false;
                }
                return stabilityMemoryStore.has(key) ? stabilityMemoryStore.get(key) : null;
            }

            function stabilityRawSet(key, value) {
                try {
                    if (stabilityStorageReady) {
                        window.localStorage.setItem(key, value);
                        return true;
                    }
                } catch (err) {
                    console.warn('LocalStorage write failed; switching to memory fallback.', err);
                    stabilityStorageReady = false;
                }
                stabilityMemoryStore.set(key, value);
                return true;
            }

            function stabilityRawRemove(key) {
                try {
                    if (stabilityStorageReady) {
                        window.localStorage.removeItem(key);
                        return;
                    }
                } catch (err) {
                    console.warn('LocalStorage remove failed.', err);
                }
                stabilityMemoryStore.delete(key);
            }

            function stabilityDefaultCache() {
                return {
                    schemaVersion: STABILITY_SCHEMA_VERSION,
                    tasks: [],
                    pendingOps: [],
                    updatedAt: new Date().toISOString()
                };
            }

            function stabilityMigrateCache(parsed) {
                const source = parsed && typeof parsed === 'object' ? parsed : {};
                const tasks = stabilityDedupeById(source.tasks, stabilityNormalizeTask);
                // Older versions also queued class changes. That feature is retired, so those entries are dropped.
                const pendingOps = Array.isArray(source.pendingOps)
                    ? source.pendingOps.filter(op => op && typeof op === 'object' && op.entity === 'task')
                    : [];

                return {
                    schemaVersion: STABILITY_SCHEMA_VERSION,
                    tasks,
                    pendingOps,
                    updatedAt: source.updatedAt || new Date().toISOString()
                };
            }

            function stabilityLoadCache() {
                const key = stabilityStorageKey();
                const raw = stabilityRawGet(key);
                if (!raw) {
                    stabilityCache = stabilityDefaultCache();
                    stabilityCache.tasks = [...taskLogs];
                    return stabilityCache;
                }

                try {
                    const parsed = JSON.parse(raw);
                    stabilityCache = stabilityMigrateCache(parsed);
                } catch (err) {
                    const backupKey = `${key}${STABILITY_BACKUP_SUFFIX}`;
                    stabilityRawSet(backupKey, raw);
                    stabilityRawRemove(key);
                    stabilityCache = stabilityDefaultCache();
                    console.warn('Corrupted dashboard cache recovered automatically.', err);
                    stabilityNotify('Storage Recovery', 'A damaged local data cache was recovered safely. Your cloud data was not deleted.');
                }

                stabilityCache.tasks = stabilityDedupeById(stabilityCache.tasks, stabilityNormalizeTask);
                return stabilityCache;
            }

            function stabilityWriteCacheNow() {
                try {
                    const key = stabilityStorageKey();
                    const currentRaw = stabilityRawGet(key);
                    if (currentRaw) {
                        stabilityRawSet(`${key}${STABILITY_BACKUP_SUFFIX}`, currentRaw);
                    }

                    stabilityCache = {
                        schemaVersion: STABILITY_SCHEMA_VERSION,
                        tasks: stabilityDedupeById(taskLogs, stabilityNormalizeTask),
                        pendingOps: Array.isArray(stabilityCache.pendingOps) ? stabilityCache.pendingOps : [],
                        updatedAt: new Date().toISOString()
                    };

                    stabilityRawSet(key, JSON.stringify(stabilityCache));
                } catch (err) {
                    console.warn('Unable to persist dashboard cache safely.', err);
                    stabilityNotify('Local Save Warning', 'Your changes are active in this session, but the browser could not persist a local backup.');
                }
            }

            function stabilityScheduleCacheWrite() {
                if (stabilityCacheWriteTimer) clearTimeout(stabilityCacheWriteTimer);
                stabilityCacheWriteTimer = setTimeout(() => {
                    stabilityCacheWriteTimer = null;
                    stabilityWriteCacheNow();
                }, STABILITY_CACHE_WRITE_DELAY);
            }

            function stabilityNotify(title, message) {
                try {
                    if (typeof showAlert === 'function') {
                        showAlert(title, message);
                    } else if (typeof window.alert === 'function') {
                        window.alert(`${title}\n\n${message}`);
                    }
                } catch (err) {
                    console.warn(`[${title}] ${message}`, err);
                }
            }

            function stabilityInlineStatus(container, message, tone = 'neutral') {
                if (!container) return;
                const existing = container.querySelector('[data-stability-status]');
                if (existing) existing.remove();
                if (!message) return;

                const status = document.createElement('p');
                status.dataset.stabilityStatus = '1';
                status.className = tone === 'error'
                    ? 'text-[10px] text-rose-300 bg-rose-500/10 border border-rose-500/20 rounded-lg px-3 py-2'
                    : 'text-[10px] text-slate-400 bg-slate-950/60 border border-slate-800 rounded-lg px-3 py-2';
                status.textContent = message;
                container.prepend(status);
            }

            function stabilitySetTaskLoading(isLoading) {
                const container = document.getElementById('task-list-container');
                if (!container) return;
                if (isLoading) {
                    container.dataset.loading = '1';
                    container.innerHTML = '<div data-loading-state="1" class="space-y-2" role="status" aria-label="Loading tasks">' + '<div class="mx-skeleton" style="height:58px"></div>'.repeat(3) + '</div>';
                } else {
                    delete container.dataset.loading;
                }
            }


            function stabilityFormControl(id) {
                return document.getElementById(id);
            }

            function stabilitySetFormBusy(formId, buttonId, isBusy, labelBusy, labelIdle) {
                const form = document.getElementById(formId);
                const button = document.getElementById(buttonId);
                if (button) {
                    button.disabled = isBusy;
                    button.setAttribute('aria-busy', String(isBusy));
                    button.textContent = isBusy ? labelBusy : labelIdle;
                }
                if (form) {
                    form.querySelectorAll('input, select, button').forEach(control => {
                        if (control.id === buttonId || control.type === 'button') return;
                        control.disabled = isBusy;
                    });
                }
            }

            function stabilityRestoreScroll(container, previousScroll) {
                if (!container) return;
                requestAnimationFrame(() => {
                    container.scrollTop = previousScroll;
                });
            }

            function stabilityTaskSignature(task) {
                return JSON.stringify([task.id, task.name, task.date, task.time, Boolean(task.done)]);
            }


            function stabilityCreateIcon(iconClass) {
                const icon = document.createElement('i');
                icon.className = iconClass;
                ariaHidden(icon);
                return icon;
            }

            function ariaHidden(element) {
                if (element) element.setAttribute('aria-hidden', 'true');
            }

            function stabilityCreateTaskNode(task) {
                const item = document.createElement('div');
                item.dataset.taskId = task.id;
                item.className = 'flex items-center justify-between gap-2 p-3 rounded-xl border transition';

                const left = document.createElement('div');
                left.className = 'flex items-start space-x-2.5 min-w-0 flex-1';

                const toggle = document.createElement('button');
                toggle.type = 'button';
                toggle.dataset.action = 'toggle-task';
                toggle.dataset.id = task.id;
                toggle.className = 'mt-0.5 w-11 h-11 min-w-[44px] min-h-[44px] rounded border flex items-center justify-center flex-shrink-0 transition';
                toggle.setAttribute('aria-label', task.done ? `Mark task incomplete: ${task.name}` : `Mark task complete: ${task.name}`);

                const content = document.createElement('div');
                content.className = 'min-w-0 flex-1';

                const titleRow = document.createElement('div');
                titleRow.className = 'flex items-center gap-2 min-w-0';

                const name = document.createElement('p');
                name.dataset.role = 'task-name';
                name.className = 'text-sm font-bold truncate';

                const badge = document.createElement('span');
                badge.dataset.role = 'task-badge';
                badge.className = 'hidden shrink-0 text-[9px] font-black uppercase tracking-wider px-2 py-1 rounded-full border';

                titleRow.append(name, badge);

                const meta = document.createElement('p');
                meta.dataset.role = 'task-meta';
                meta.className = 'text-[10px] text-slate-500 mt-1';

                const actions = document.createElement('div');
                actions.className = 'flex items-center gap-1 flex-shrink-0';

                const edit = document.createElement('button');
                edit.type = 'button';
                edit.dataset.action = 'edit-task';
                edit.dataset.id = task.id;
                edit.className = 'text-slate-500 hover:text-indigo-400 text-xs px-2 min-w-[44px] min-h-[44px] rounded transition';
                edit.setAttribute('aria-label', `Edit task: ${task.name}`);
                edit.appendChild(stabilityCreateIcon('fa-solid fa-pen-to-square'));

                const remove = document.createElement('button');
                remove.type = 'button';
                remove.dataset.action = 'delete-task';
                remove.dataset.id = task.id;
                remove.className = 'text-slate-500 hover:text-rose-500 text-xs px-2 min-w-[44px] min-h-[44px] rounded transition';
                remove.setAttribute('aria-label', `Delete task: ${task.name}`);
                remove.appendChild(stabilityCreateIcon('fa-solid fa-trash'));

                actions.append(edit, remove);
                content.append(titleRow, meta);
                left.append(toggle, content);
                item.append(left, actions);
                return item;
            }

            function stabilityUpdateTaskNode(node, task) {
                if (!node) return;
                const previousSignature = node.dataset.signature;
                const nextSignature = stabilityTaskSignature(task);
                if (previousSignature === nextSignature) return;

                node.dataset.signature = nextSignature;
                node.className = `flex items-center justify-between gap-2 p-3 rounded-xl border ${task.done ? 'bg-slate-950/40 border-slate-900 line-through opacity-60' : 'bg-slate-950 border-slate-800'} transition`;

                const toggle = node.querySelector('[data-action="toggle-task"]');
                if (toggle) {
                    toggle.className = `mt-0.5 w-11 h-11 min-w-[44px] min-h-[44px] rounded border ${task.done ? 'bg-indigo-600 border-indigo-500 text-white' : 'border-slate-700 text-transparent'} flex items-center justify-center flex-shrink-0 transition`;
                    toggle.replaceChildren();
                    if (task.done) toggle.appendChild(stabilityCreateIcon('fa-solid fa-check text-[10px]'));
                    toggle.setAttribute('aria-label', task.done ? `Mark task incomplete: ${task.name}` : `Mark task complete: ${task.name}`);
                }

                const name = node.querySelector('[data-role="task-name"]');
                if (name) name.textContent = task.name;

                const badge = node.querySelector('[data-role="task-badge"]');
                const todayKey = stabilityLocalDateKey();
                const taskDate = stabilityDateSortKey(task.date);
                const badgeText = task.done ? 'Done' : (taskDate < todayKey ? 'Overdue' : (taskDate === todayKey ? 'Today' : 'Upcoming'));
                if (badge) {
                    badge.textContent = badgeText;
                    badge.className = `shrink-0 text-[9px] font-black uppercase tracking-wider px-2 py-1 rounded-full border ${
                        task.done ? 'text-emerald-300 bg-emerald-500/10 border-emerald-500/20' :
                        badgeText === 'Overdue' ? 'text-rose-300 bg-rose-500/10 border-rose-500/20' :
                        badgeText === 'Today' ? 'text-amber-300 bg-amber-500/10 border-amber-500/20' :
                        'text-indigo-300 bg-indigo-500/10 border-indigo-500/20'
                    }`;
                }

                const meta = node.querySelector('[data-role="task-meta"]');
                if (meta) {
                    meta.replaceChildren();
                    meta.appendChild(stabilityCreateIcon('fa-regular fa-calendar mr-1'));
                    meta.appendChild(document.createTextNode(`${task.date} | `));
                    meta.appendChild(stabilityCreateIcon('fa-regular fa-clock mr-1'));
                    meta.appendChild(document.createTextNode(task.time));
                }

                const edit = node.querySelector('[data-action="edit-task"]');
                if (edit) edit.setAttribute('aria-label', `Edit task: ${task.name}`);
                const remove = node.querySelector('[data-action="delete-task"]');
                if (remove) remove.setAttribute('aria-label', `Delete task: ${task.name}`);
            }

            function stabilityLocalDateKey(date = new Date()) {
                const year = date.getFullYear();
                const month = String(date.getMonth() + 1).padStart(2, '0');
                const day = String(date.getDate()).padStart(2, '0');
                return `${year}-${month}-${day}`;
            }

            function stabilityDayLabel(dateKey, todayKey) {
                if (dateKey === todayKey) return 'Today';
                const [year, month, day] = dateKey.split('-').map(Number);
                const target = new Date(year, month - 1, day);
                const [ty, tm, td] = todayKey.split('-').map(Number);
                const today = new Date(ty, tm - 1, td);
                const diffDays = Math.round((target - today) / 86400000);
                if (diffDays === 1) return 'Tomorrow';
                return target.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
            }

            function stabilityRenderUpNext() {
                const list = document.getElementById('home-up-next-list');
                if (!list) return;
                const summary = document.getElementById('home-up-next-summary');
                const todayKey = stabilityLocalDateKey();

                const totalTasks = taskLogs.length;
                const doneTasks = taskLogs.filter(task => task && task.done).length;
                const percentDone = totalTasks ? Math.round((doneTasks / totalTasks) * 100) : 0;
                const ringBar = document.getElementById('home-up-next-ring-bar');
                const ringLabel = document.getElementById('home-up-next-ring-label');
                if (ringBar) ringBar.style.strokeDashoffset = String(100 - percentDone);
                if (ringLabel) ringLabel.textContent = `${percentDone}%`;

                const pending = taskLogs
                    .map(stabilityNormalizeTask)
                    .filter(task => task && !task.done)
                    .sort((a, b) =>
                        stabilityDateSortKey(a.date).localeCompare(stabilityDateSortKey(b.date)) ||
                        (stabilityParseTaskTime(a.time)?.startMinutes ?? 9999) - (stabilityParseTaskTime(b.time)?.startMinutes ?? 9999)
                    );

                list.replaceChildren();

                if (!pending.length) {
                    if (summary) summary.textContent = 'Nothing pending. Add a task to plan your next study block.';
                    return;
                }

                const overdueCount = pending.filter(task => stabilityDateSortKey(task.date) < todayKey).length;
                if (summary) {
                    summary.textContent = overdueCount
                        ? `${pending.length} pending, ${overdueCount} overdue.`
                        : `${pending.length} pending.`;
                }

                pending.slice(0, 4).forEach(task => {
                    const dateKey = stabilityDateSortKey(task.date);
                    const isOverdue = dateKey < todayKey;
                    const startTime = String(task.time).split('-')[0].trim().replace(/^0/, '');

                    const item = document.createElement('li');
                    item.className = `flex items-center justify-between gap-3 bg-slate-950 border rounded-xl px-3 py-2 ${isOverdue ? 'border-rose-500/30' : 'border-slate-800'}`;

                    const name = document.createElement('span');
                    name.className = 'truncate text-xs text-slate-200';
                    name.textContent = task.name;

                    const when = document.createElement('span');
                    when.className = `shrink-0 text-[10px] ${isOverdue ? 'text-rose-300' : 'text-slate-500'}`;
                    when.textContent = `${isOverdue ? 'Overdue' : stabilityDayLabel(dateKey, todayKey)}, ${startTime}`;

                    item.append(name, when);
                    list.appendChild(item);
                });
            }

            function stabilityUpdateTaskDashboardStats() {
                const tasks = taskLogs.map(stabilityNormalizeTask).filter(Boolean);
                const total = tasks.length;
                const done = tasks.filter(task => task.done).length;
                const pending = total - done;
                const percent = total ? Math.round((done / total) * 100) : 0;
                const todayKey = stabilityLocalDateKey();

                const setText = (id, value) => { const el = document.getElementById(id); if (el) el.textContent = value; };
                setText('task-stat-total', total);
                setText('task-stat-pending', pending);
                setText('task-stat-done', done);
                setText('task-progress-label', `${percent}% complete`);
                const bar = document.getElementById('task-progress-bar');
                if (bar) bar.style.width = `${percent}%`;

                const next = tasks
                    .filter(task => !task.done && stabilityDateSortKey(task.date) >= todayKey)
                    .sort((a,b) => stabilityDateSortKey(a.date).localeCompare(stabilityDateSortKey(b.date)) ||
                        (stabilityParseTaskTime(a.time)?.startMinutes ?? 9999) - (stabilityParseTaskTime(b.time)?.startMinutes ?? 9999))[0];
                setText('task-next-deadline', next ? `Next: ${next.name}, ${stabilityDayLabel(stabilityDateSortKey(next.date), todayKey)}` : 'No upcoming task');
            }

            function stabilityRefreshTaskFilters() {
                const search = document.getElementById('task-search');
                const filter = document.getElementById('task-filter');
                const sort = document.getElementById('task-sort');
                stabilityTaskSearch = stabilitySafeString(search?.value).trim();
                stabilityTaskFilter = stabilitySafeString(filter?.value || 'all');
                stabilityTaskSort = stabilitySafeString(sort?.value || 'date');
                stabilityRenderTasks({ force: true });
            }

            function stabilityRenderTasks(options = {}) {
                stabilityUpdateTaskDashboardStats();
                stabilityRenderUpNext();
                const container = document.getElementById('task-list-container');
                if (!container) return;
                if (container.dataset.loading === '1' && !options.force) return;

                const previousScroll = container.scrollTop;
                container.querySelector('[data-loading-state]')?.remove();
                const todayKey = stabilityLocalDateKey();
                let sorted = [...taskLogs].map(stabilityNormalizeTask).filter(Boolean);

                if (stabilityTaskSearch) {
                    const query = stabilityTaskSearch.toLowerCase();
                    sorted = sorted.filter(task => `${task.name} ${task.date} ${task.time}`.toLowerCase().includes(query));
                }

                sorted = sorted.filter(task => {
                    const isDone = Boolean(task.done);
                    const date = stabilityDateSortKey(task.date);
                    if (stabilityTaskFilter === 'today') return date === todayKey;
                    if (stabilityTaskFilter === 'upcoming') return !isDone && date > todayKey;
                    if (stabilityTaskFilter === 'overdue') return !isDone && date < todayKey;
                    if (stabilityTaskFilter === 'pending') return !isDone;
                    if (stabilityTaskFilter === 'completed') return isDone;
                    return true;
                });

                const timeOf = task => stabilityParseTaskTime(task.time)?.startMinutes ?? 9999;
                sorted.sort((a, b) => {
                    if (stabilityTaskSort === 'name') return a.name.localeCompare(b.name);
                    if (stabilityTaskSort === 'status') return Number(a.done) - Number(b.done) || stabilityDateSortKey(a.date).localeCompare(stabilityDateSortKey(b.date));
                    return stabilityDateSortKey(a.date).localeCompare(stabilityDateSortKey(b.date)) || timeOf(a) - timeOf(b) || a.name.localeCompare(b.name);
                });

                if (!sorted.length) {
                    stabilityTaskDomCache.forEach(node => node.remove());
                    stabilityTaskDomCache.clear();
                    container.innerHTML = `<p data-empty-state="tasks" class="text-xs text-slate-500 text-center py-4">${taskLogs.length ? 'No tasks match this search or filter.' : 'No tasks yet. Add your first task above to start planning.'}</p>`;
                    stabilityRestoreScroll(container, previousScroll);
                    return;
                }

                const visible = sorted.slice(0, stabilityTaskRenderLimit);
                const visibleIds = new Set(visible.map(task => task.id));
                const emptyMessage = container.querySelector(':scope > [data-empty-state]');
                if (emptyMessage) emptyMessage.remove();

                visible.forEach(task => {
                    let node = stabilityTaskDomCache.get(task.id);
                    if (!node) {
                        node = stabilityCreateTaskNode(task);
                        stabilityTaskDomCache.set(task.id, node);
                    }
                    stabilityUpdateTaskNode(node, task);
                    container.appendChild(node);
                });

                [...stabilityTaskDomCache.keys()].forEach(id => {
                    if (!visibleIds.has(id)) {
                        stabilityTaskDomCache.get(id)?.remove();
                        stabilityTaskDomCache.delete(id);
                    }
                });

                const oldMore = container.querySelector('[data-load-more="tasks"]');
                if (oldMore) oldMore.remove();
                if (sorted.length > visible.length) {
                    const more = document.createElement('button');
                    more.type = 'button';
                    more.dataset.loadMore = 'tasks';
                    more.className = 'w-full text-[10px] font-bold text-indigo-400 hover:text-indigo-300 py-2 rounded-lg bg-slate-950/50 border border-slate-800 transition';
                    more.textContent = `Load ${Math.min(STABILITY_RENDER_CHUNK, sorted.length - visible.length)} more (${visible.length}/${sorted.length})`;
                    container.appendChild(more);
                }

                stabilityRestoreScroll(container, previousScroll);
            }




            function stabilityTaskExists(candidate, ignoreId = null) {
                const normalizedName = stabilityNormalizeText(candidate.name).toLowerCase();
                return taskLogs.some(task => {
                    if (ignoreId && task.id === ignoreId) return false;
                    return stabilityNormalizeText(task.name).toLowerCase() === normalizedName &&
                        task.date === candidate.date &&
                        task.time === candidate.time;
                });
            }





            function stabilityEnqueueMutation(entity, action, id, data) {
                const ops = Array.isArray(stabilityCache.pendingOps) ? stabilityCache.pendingOps : [];
                const index = ops.findIndex(op => op.entity === entity && op.id === id);

                if (action === 'insert') {
                    if (index >= 0) {
                        ops[index] = { ...ops[index], action: 'insert', data: { ...(ops[index].data || {}), ...(data || {}) }, updatedAt: Date.now() };
                    } else {
                        ops.push({ opId: stabilityUuid('op'), entity, action, id, data: { ...(data || {}) }, createdAt: Date.now() });
                    }
                } else if (action === 'update') {
                    if (index >= 0 && ops[index].action === 'insert') {
                        ops[index] = { ...ops[index], data: { ...(ops[index].data || {}), ...(data || {}) }, updatedAt: Date.now() };
                    } else if (index >= 0 && ops[index].action === 'update') {
                        ops[index] = { ...ops[index], data: { ...(ops[index].data || {}), ...(data || {}) }, updatedAt: Date.now() };
                    } else if (index < 0) {
                        ops.push({ opId: stabilityUuid('op'), entity, action, id, data: { ...(data || {}) }, createdAt: Date.now() });
                    }
                } else if (action === 'delete') {
                    if (index >= 0 && ops[index].action === 'insert') {
                        ops.splice(index, 1);
                    } else {
                        for (let i = ops.length - 1; i >= 0; i--) {
                            if (ops[i].entity === entity && ops[i].id === id && ops[i].action === 'update') ops.splice(i, 1);
                        }
                        if (!ops.some(op => op.entity === entity && op.id === id && op.action === 'delete')) {
                            ops.push({ opId: stabilityUuid('op'), entity, action, id, data: {}, createdAt: Date.now() });
                        }
                    }
                }

                stabilityCache.pendingOps = ops;
                stabilityScheduleCacheWrite();
            }

            function stabilityApplyLocalTask(task) {
                const normalized = stabilityNormalizeTask(task);
                if (!normalized) return;
                const index = taskLogs.findIndex(item => item.id === normalized.id);
                if (index >= 0) taskLogs[index] = { ...taskLogs[index], ...normalized };
                else taskLogs.push(normalized);
            }


            function stabilityRemoveLocal(entity, id) {
                if (entity === 'task') taskLogs = taskLogs.filter(item => item.id !== id);
            }

            function stabilityApplyPendingToLoadedData() {
                const ops = Array.isArray(stabilityCache.pendingOps) ? stabilityCache.pendingOps : [];
                for (const op of ops) {
                    if (!op || op.entity !== 'task' || !op.action) continue;
                    if (op.action === 'insert') stabilityApplyLocalTask(op.data);
                    else if (op.action === 'update') stabilityApplyLocalTask({ ...(taskLogs.find(item => item.id === op.id) || {}), id: op.id, ...op.data });
                    else if (op.action === 'delete') stabilityRemoveLocal('task', op.id);
                }
            }

            function stabilityIsRetryableError(err) {
                const status = Number(err?.status || err?.code || 0);
                const message = stabilitySafeString(err?.message).toLowerCase();
                return status === 0 || status === 408 || status === 409 || status === 429 || status >= 500 ||
                    /network|fetch|timeout|timed out|offline|failed to fetch|connection/i.test(message);
            }

            async function stabilityWithRetry(operation, attempts = STABILITY_NETWORK_RETRIES) {
                let lastError = null;
                let delay = STABILITY_RETRY_BASE_DELAY;
                for (let attempt = 1; attempt <= attempts; attempt++) {
                    try {
                        return await operation();
                    } catch (err) {
                        lastError = err;
                        if (!stabilityIsRetryableError(err) || attempt >= attempts) throw err;
                        await new Promise(resolve => setTimeout(resolve, delay));
                        delay *= 2;
                    }
                }
                throw lastError || new Error('Operation failed.');
            }

            async function stabilityCloudMutation(entity, action, id, data = {}) {
                if (!supabaseClient) throw new Error('Cloud service is unavailable.');
                const userId = stabilityGetUserId();
                if (!userId) throw new Error('No authenticated user is available.');
                if (entity !== 'task') throw new Error(`Unsupported entity: ${entity}`);
                const table = 'tasks';

                return stabilityWithRetry(async () => {
                    if (action === 'insert') {
                        const payload = { ...data, user_id: userId };
                        delete payload.id;
                        const { data: rows, error } = await supabaseClient.from(table).insert([payload]).select();
                        if (error) throw error;
                        return rows?.[0] || null;
                    }
                    if (action === 'update') {
                        const payload = { ...data };
                        delete payload.user_id;
                        const { data: rows, error } = await supabaseClient.from(table).update(payload).eq('id', id).eq('user_id', userId).select();
                        if (error) throw error;
                        return rows?.[0] || { id, ...payload };
                    }
                    if (action === 'delete') {
                        const { error } = await supabaseClient.from(table).delete().eq('id', id).eq('user_id', userId);
                        if (error) throw error;
                        return { id };
                    }
                    throw new Error(`Unsupported ${entity} action.`);
                });
            }

            function stabilityRemapPendingId(oldId, newId, entity) {
                stabilityCache.pendingOps = (stabilityCache.pendingOps || []).map(op => {
                    if (op.entity === entity && op.id === oldId) return { ...op, id: newId };
                    return op;
                });
            }

            async function stabilityFlushPendingMutations() {
                if (!supabaseClient || !stabilityGetUserId() || navigator.onLine === false) return;
                if (!Array.isArray(stabilityCache.pendingOps) || !stabilityCache.pendingOps.length) return;
                if (stabilityPendingRetryTimer) {
                    clearTimeout(stabilityPendingRetryTimer);
                    stabilityPendingRetryTimer = null;
                }

                const queue = [...stabilityCache.pendingOps];
                let hadFailure = false;

                for (const op of queue) {
                    try {
                        const result = await stabilityCloudMutation(op.entity, op.action, op.id, op.data || {});
                        const idx = stabilityCache.pendingOps.findIndex(item => item.opId === op.opId);
                        if (idx >= 0) stabilityCache.pendingOps.splice(idx, 1);

                        if (op.action === 'insert' && result?.id && result.id !== op.id) {
                            if (op.entity === 'task') {
                                taskLogs = taskLogs.map(item => item.id === op.id ? stabilityNormalizeTask({ ...item, ...result, id: result.id }) : item);
                            }
                            stabilityRemapPendingId(op.id, result.id, op.entity);
                        }
                    } catch (err) {
                        hadFailure = true;
                        if (!stabilityIsRetryableError(err)) {
                            const idx = stabilityCache.pendingOps.findIndex(item => item.opId === op.opId);
                            if (idx >= 0) stabilityCache.pendingOps.splice(idx, 1);
                            console.warn(`Permanent cloud sync failure for ${op.entity}/${op.action}. Keeping local data.`, err);
                        } else {
                            break;
                        }
                    }
                }

                stabilityScheduleCacheWrite();
                stabilityRenderTasks({ force: true });

                if (hadFailure && stabilityCache.pendingOps.length) {
                    const delay = Math.min(30000, STABILITY_RETRY_BASE_DELAY * Math.max(1, stabilityCache.pendingOps.length));
                    stabilityPendingRetryTimer = setTimeout(() => {
                        stabilityPendingRetryTimer = null;
                        stabilityFlushPendingMutations().catch(err => console.warn('Pending sync retry failed.', err));
                    }, delay);
                }
            }

            async function stabilityLoadCloudData() {
                stabilitySetTaskLoading(true);
                stabilityLoadCache();

                const cachedTasks = [...stabilityCache.tasks];
                let taskFetchSucceeded = false;

                try {
                    if (!supabaseClient) throw new Error('Supabase is not configured.');
                    const { data: { user } } = await supabaseClient.auth.getUser();
                    if (!user) throw new Error('No signed-in user found.');
                    currentUserSession = currentUserSession || { user };

                    try {
                        const { data: profileData, error: profileError } = await stabilityWithRetry(() => supabaseClient.from('profiles').select('*').eq('id', user.id).single(), 2);
                        if (profileError?.code === 'PGRST116' || (!profileError && !profileData)) {
                            // First sign-in (for example with Google): no profile row exists yet, so ask the student for the details.
                            const meta = user.user_metadata || {};
                            studentProfile = {
                                name: meta.full_name || meta.name || (user.email ? user.email.split('@')[0] : 'Scholar'),
                                year: '2027-08-10',
                                course: '',
                                district: '',
                                gemini_api_key: ''
                            };
                            window.googleProfileNeedsSetup = true;
                        } else if (!profileError && profileData) {
                            studentProfile = {
                                name: profileData.name || studentProfile.name,
                                year: profileData.year || studentProfile.year,
                                course: profileData.course || studentProfile.course,
                                district: profileData.district || studentProfile.district,
                                gemini_api_key: profileData.gemini_api_key || ''
                            };
                            if (profileData.gemini_api_key) {
                                try { localStorage.setItem('gemini_api_key', profileData.gemini_api_key); } catch (_) {}
                            }
                        }
                    } catch (err) {
                        console.warn('Profile sync skipped.', err);
                    }

                    const results = await Promise.allSettled([
                        stabilityWithRetry(() => supabaseClient.from('papers').select('*').eq('user_id', user.id), 2),
                        stabilityWithRetry(() => supabaseClient.from('tasks').select('*').eq('user_id', user.id), 2)
                    ]);

                    const [paperResult, taskResult] = results;

                    if (paperResult.status === 'fulfilled' && !paperResult.value.error) {
                        paperLogs = Array.isArray(paperResult.value.data) ? paperResult.value.data : [];
                    }

                    if (taskResult.status === 'fulfilled' && !taskResult.value.error) {
                        taskLogs = stabilityDedupeById(taskResult.value.data, stabilityNormalizeTask);
                        taskFetchSucceeded = true;
                    } else {
                        taskLogs = stabilityDedupeById(cachedTasks, stabilityNormalizeTask);
                    }

                    stabilityApplyPendingToLoadedData();
                    stabilityCache.tasks = [...taskLogs];
                    stabilityScheduleCacheWrite();
                    await stabilityFlushPendingMutations();

                    if (!taskFetchSucceeded && cachedTasks.length) {
                        stabilityInlineStatus(document.getElementById('task-list-container'), 'Cloud tasks could not be refreshed. Showing the latest safe local copy while retrying.', 'error');
                    }
                } catch (err) {
                    console.error('Stable cloud data load failed:', err);
                    taskLogs = stabilityDedupeById(cachedTasks, stabilityNormalizeTask);
                    stabilityApplyPendingToLoadedData();
                    stabilityInlineStatus(document.getElementById('task-list-container'), 'Offline mode: using your latest locally saved tasks. Cloud sync will retry automatically.', 'error');
                } finally {
                    stabilitySetTaskLoading(false);
                    stabilityRenderTasks({ force: true });
                    stabilityScheduleCacheWrite();
                }
            }

            async function stabilityCheckSessionStatus() {
                stabilityDetectStorage();
                stabilityLoadCache();
                try {
                    if (typeof initSupabase === 'function') initSupabase();
                } catch (err) {
                    console.warn('Supabase initialization failed safely.', err);
                }

                if (!supabaseClient) {
                    stabilitySetTaskLoading(false);
                    taskLogs = stabilityDedupeById(stabilityCache.tasks, stabilityNormalizeTask);
                    stabilityRenderTasks({ force: true });
                    const auth = document.getElementById('auth-screen');
                    if (auth) auth.classList.remove('hidden');
                    return;
                }

                try {
                    const { data: { session } } = await supabaseClient.auth.getSession();
                    if (session?.user) {
                        if (!validateSevenDaySession()) return;
                        currentUserSession = session;
                        if (!getSevenDaySessionExpiry()) setSevenDaySessionExpiry();
                        await stabilityLoadCloudData();
                        const auth = document.getElementById('auth-screen');
                        if (auth) auth.classList.add('hidden');
                        try {
                            if (typeof syncProfileUI === 'function') syncProfileUI();
                            if (typeof updateCoreStats === 'function') updateCoreStats();
                        } catch (renderErr) {
                            console.error('Dashboard refresh failed after the session was restored.', renderErr);
                        }
                        return;
                    }
                } catch (err) {
                    console.warn('Session restore failed safely.', err);
                    taskLogs = stabilityDedupeById(stabilityCache.tasks, stabilityNormalizeTask);
                    stabilityRenderTasks({ force: true });
                }

                const auth = document.getElementById('auth-screen');
                if (auth) auth.classList.remove('hidden');
            }

            function stabilitySetTaskEditMode(task) {
                stabilityEditingTaskId = task.id;
                stabilityFormControl('task-name').value = task.name;
                stabilityFormControl('task-date').value = task.date;
                const parsed = stabilityParseTaskTime(task.time);
                if (parsed) {
                    const startHour = ((Math.floor(parsed.startMinutes / 60) + 11) % 12) + 1;
                    const startAM = parsed.startMinutes < 720 ? 'AM' : 'PM';
                    const endClock = parsed.endMinutes % 1440;
                    const endHour = ((Math.floor(endClock / 60) + 11) % 12) + 1;
                    const endAM = endClock < 720 ? 'AM' : 'PM';
                    const startHourEl = stabilityFormControl('task-start-hour');
                    const startAmEl = stabilityFormControl('task-start-ampm');
                    const endHourEl = stabilityFormControl('task-end-hour');
                    const endAmEl = stabilityFormControl('task-end-ampm');
                    if (startHourEl) startHourEl.value = String(startHour).padStart(2, '0');
                    if (startAmEl) startAmEl.value = startAM;
                    if (endHourEl) endHourEl.value = String(endHour).padStart(2, '0');
                    if (endAmEl) endAmEl.value = endAM;
                }
                const button = document.getElementById('task-submit-button');
                const cancel = document.getElementById('task-cancel-edit');
                if (button) button.textContent = 'Update Task';
                if (cancel) cancel.classList.remove('hidden');
                stabilityFormControl('task-name')?.focus();
            }

            function stabilityCancelTaskEdit() {
                stabilityEditingTaskId = null;
                const form = document.getElementById('task-form');
                if (form) form.reset();
                const button = document.getElementById('task-submit-button');
                const cancel = document.getElementById('task-cancel-edit');
                if (button) button.textContent = 'Add Task';
                if (cancel) cancel.classList.add('hidden');
            }

            async function stabilityAddTask(event) {
                event?.preventDefault?.();
                if (stabilityTaskSaveInProgress) return;

                const nameEl = stabilityFormControl('task-name');
                const dateEl = stabilityFormControl('task-date');
                const startHourEl = stabilityFormControl('task-start-hour');
                const startAmEl = stabilityFormControl('task-start-ampm');
                const endHourEl = stabilityFormControl('task-end-hour');
                const endAmEl = stabilityFormControl('task-end-ampm');
                if (!nameEl || !dateEl || !startHourEl || !startAmEl || !endHourEl || !endAmEl) {
                    stabilityNotify('Task Error', 'The task form could not be loaded correctly. Please refresh the page.');
                    return;
                }

                const name = stabilityNormalizeText(nameEl.value);
                const date = dateEl.value;
                const startMinutes = stabilityParse12Hour(startHourEl.value, startAmEl.value);
                const endMinutes = stabilityParse12Hour(endHourEl.value, endAmEl.value);
                const time = stabilityFormatTimeRange(startHourEl.value, startAmEl.value, endHourEl.value, endAmEl.value);

                if (!name) {
                    stabilityNotify('Invalid Task', 'Task name cannot be empty or only whitespace.');
                    nameEl.focus();
                    return;
                }
                if (!stabilityDateIsValid(date)) {
                    stabilityNotify('Invalid Date', 'Please select a valid task date.');
                    dateEl.focus();
                    return;
                }
                if (startMinutes === null || endMinutes === null || startMinutes === endMinutes) {
                    stabilityNotify('Invalid Time', 'Please select a valid start and end time. Start and end cannot be identical.');
                    return;
                }

                const editingId = stabilityEditingTaskId;
                const candidate = { id: editingId || stabilityUuid('task'), name, date, time, done: editingId ? Boolean(taskLogs.find(t => t.id === editingId)?.done) : false };
                if (stabilityTaskExists(candidate, editingId)) {
                    stabilityNotify('Duplicate Task', 'That task already exists with the same name, date, and time.');
                    return;
                }

                stabilityTaskSaveInProgress = true;
                stabilitySetFormBusy('task-form', 'task-submit-button', true, editingId ? 'Saving…' : 'Adding…', editingId ? 'Update Task' : 'Add Task');

                try {
                    if (editingId) {
                        stabilityApplyLocalTask(candidate);
                        stabilityEnqueueMutation('task', 'update', editingId, { name, date, time, done: candidate.done });
                        try {
                            const cloud = await stabilityCloudMutation('task', 'update', editingId, { name, date, time, done: candidate.done });
                            if (cloud?.id) stabilityApplyLocalTask({ ...candidate, ...cloud, id: cloud.id });
                            stabilityCache.pendingOps = stabilityCache.pendingOps.filter(op => !(op.entity === 'task' && op.id === editingId && op.action === 'update'));
                        } catch (err) {
                            if (!stabilityIsRetryableError(err)) {
                                stabilityCache.pendingOps = stabilityCache.pendingOps.filter(op => !(op.entity === 'task' && op.id === editingId && op.action === 'update'));
                                stabilityNotify('Saved Locally', 'The task was updated on this device. Cloud sync could not be completed because the server rejected the request.');
                            }
                        }
                    } else {
                        stabilityApplyLocalTask(candidate);
                        try {
                            const cloud = await stabilityCloudMutation('task', 'insert', candidate.id, { name, date, time, done: false });
                            if (cloud?.id && cloud.id !== candidate.id) {
                                taskLogs = taskLogs.map(item => item.id === candidate.id ? stabilityNormalizeTask({ ...candidate, ...cloud, id: cloud.id }) : item);
                                stabilityCache.pendingOps = stabilityCache.pendingOps.filter(op => !(op.entity === 'task' && op.id === candidate.id && op.action === 'insert'));
                            }
                        } catch (err) {
                            stabilityEnqueueMutation('task', 'insert', candidate.id, candidate);
                        }
                    }

                    stabilityCache.tasks = [...taskLogs];
                    stabilityScheduleCacheWrite();
                    stabilityRenderTasks({ force: true });
                    if (typeof updateCoreStats === 'function') updateCoreStats();
                    stabilityCancelTaskEdit();
                    const form = document.getElementById('task-form');
                    if (form) form.reset();
                } catch (err) {
                    console.error('Task save failed safely.', err);
                    stabilityNotify('Task Save Error', 'The task could not be saved. Your existing data was left untouched.');
                } finally {
                    stabilityTaskSaveInProgress = false;
                    stabilitySetFormBusy('task-form', 'task-submit-button', false, '', stabilityEditingTaskId ? 'Update Task' : 'Add Task');
                    const button = document.getElementById('task-submit-button');
                    if (button) button.textContent = stabilityEditingTaskId ? 'Update Task' : 'Add Task';
                    const cancel = document.getElementById('task-cancel-edit');
                    if (!stabilityEditingTaskId && cancel) cancel.classList.add('hidden');
                    stabilityFlushPendingMutations().catch(err => console.warn('Task retry sync failed.', err));
                }
            }

            async function stabilityToggleTask(id) {
                const task = taskLogs.find(item => item.id === id);
                if (!task) return;
                const nextDone = !Boolean(task.done);
                taskLogs = taskLogs.map(item => item.id === id ? { ...item, done: nextDone } : item);
                stabilityRenderTasks({ force: true });
                stabilityCache.tasks = [...taskLogs];
                stabilityEnqueueMutation('task', 'update', id, { done: nextDone });
                try {
                    await stabilityCloudMutation('task', 'update', id, { done: nextDone });
                    stabilityCache.pendingOps = stabilityCache.pendingOps.filter(op => !(op.entity === 'task' && op.id === id && op.action === 'update'));
                } catch (err) {
                    if (!stabilityIsRetryableError(err)) {
                        stabilityCache.pendingOps = stabilityCache.pendingOps.filter(op => !(op.entity === 'task' && op.id === id && op.action === 'update'));
                        stabilityNotify('Saved Locally', 'Completion status was saved locally because the cloud rejected the update.');
                    }
                }
                stabilityScheduleCacheWrite();
                if (typeof updateCoreStats === 'function') updateCoreStats();
                stabilityFlushPendingMutations().catch(err => console.warn('Task completion retry failed.', err));
            }

            async function stabilityDeleteTask(id) {
                const task = taskLogs.find(item => item.id === id);
                if (!task) return;
                const previous = [...taskLogs];
                taskLogs = taskLogs.filter(item => item.id !== id);
                stabilityRenderTasks({ force: true });
                stabilityCache.tasks = [...taskLogs];
                stabilityEnqueueMutation('task', 'delete', id, {});
                try {
                    await stabilityCloudMutation('task', 'delete', id, {});
                    stabilityCache.pendingOps = stabilityCache.pendingOps.filter(op => !(op.entity === 'task' && op.id === id && op.action === 'delete'));
                } catch (err) {
                    if (!stabilityIsRetryableError(err)) {
                        stabilityCache.pendingOps = stabilityCache.pendingOps.filter(op => !(op.entity === 'task' && op.id === id && op.action === 'delete'));
                        taskLogs = previous;
                        stabilityCache.tasks = [...taskLogs];
                        stabilityRenderTasks({ force: true });
                        stabilityNotify('Delete Failed', 'The task could not be deleted from the cloud, so it was restored.');
                    }
                }
                stabilityScheduleCacheWrite();
                if (typeof updateCoreStats === 'function') updateCoreStats();
                stabilityFlushPendingMutations().catch(err => console.warn('Task delete retry failed.', err));
            }












            function stabilityHandleTaskContainerClick(event) {
                const button = event.target.closest?.('button[data-action]');
                if (!button) return;
                const action = button.dataset.action;
                const id = button.dataset.id;
                if (!action) return;

                if (action === 'toggle-task') stabilityToggleTask(id).catch(err => console.warn('Task toggle failed.', err));
                if (action === 'edit-task') {
                    const task = taskLogs.find(item => item.id === id);
                    if (task) stabilitySetTaskEditMode(task);
                }
                if (action === 'delete-task') stabilityDeleteTask(id).catch(err => console.warn('Task delete failed.', err));
            }


            function stabilityHandleLoadMore(event) {
                const button = event.target.closest?.('[data-load-more]');
                if (!button) return;
                if (button.dataset.loadMore === 'tasks') {
                    stabilityTaskRenderLimit += STABILITY_RENDER_CHUNK;
                    stabilityRenderTasks({ force: true });
                }
            }

            function stabilityMaybeLoadMoreOnScroll(event) {
                const container = event.currentTarget;
                if (!container || container.dataset.autoLoadBusy === '1') return;
                if (container.scrollTop + container.clientHeight < container.scrollHeight - 80) return;
                if (taskLogs.length <= stabilityTaskRenderLimit) return;
                container.dataset.autoLoadBusy = '1';
                requestAnimationFrame(() => {
                    container.dataset.autoLoadBusy = '0';
                    stabilityTaskRenderLimit += STABILITY_RENDER_CHUNK;
                    stabilityRenderTasks({ force: true });
                });
            }

            function stabilityDebouncedSetChartFilter(subject) {
                activeChartFilter = subject;
                if (stabilityFilterTimer) clearTimeout(stabilityFilterTimer);
                stabilityFilterTimer = setTimeout(() => {
                    stabilityFilterTimer = null;
                    try {
                        if (typeof updateFilterBtnHighlight === 'function') updateFilterBtnHighlight();
                        if (typeof stabilityRenderMarksAnalytics === 'function') stabilityRenderMarksAnalytics();
                        if (typeof renderChatViewChart === 'function') renderChatViewChart();
                    } catch (err) {
                        console.warn('Chart filter update failed safely.', err);
                    }
                }, 90);
            }

            function stabilityBuildChartDatasets(uniqueLabels) {
                const areaFill = (chart, color) => {
                    const area = chart.chartArea;
                    if (!area) return 'rgba(99, 102, 241, 0.08)';
                    const gradient = chart.ctx.createLinearGradient(0, area.top, 0, area.bottom);
                    gradient.addColorStop(0, `${color}42`);
                    gradient.addColorStop(.72, `${color}0d`);
                    gradient.addColorStop(1, `${color}00`);
                    return gradient;
                };
                const alignScores = (subjectPapers) => uniqueLabels.map(label => {
                    const match = subjectPapers.find(p => p.type === label);
                    return !match || match.absent ? null : Number(match.marks);
                });
                const mathPapers = paperLogs.filter(p => p.subject === 'Combined Maths');
                const chemPapers = paperLogs.filter(p => p.subject === 'Chemistry');
                const physPapers = paperLogs.filter(p => p.subject === 'Physics');
                const create = (label, color, papers) => ({
                    label,
                    data: alignScores(papers),
                    borderColor: activeChartFilter === 'All' ? color : (ctx => getVerticalGradient(ctx.chart.ctx, ctx.chart.chartArea)),
                    backgroundColor: ctx => areaFill(ctx.chart, color),
                    fill: true,
                    borderWidth: 3.25,
                    tension: 0.38,
                    spanGaps: true,
                    segment: {
                        borderDash: ctx => gapSegmentDash(ctx),
                        borderColor: ctx => isGapSegment(ctx) ? 'rgba(148, 163, 184, 0.4)' : undefined
                    },
                    pointBackgroundColor: color,
                    pointBorderColor: '#0f172a',
                    pointBorderWidth: 2,
                    pointRadius: 4.5,
                    pointHoverRadius: 7,
                    pointHoverBorderWidth: 3
                });

                const datasets = [];
                if (activeChartFilter === 'All' || activeChartFilter === 'Combined Maths') datasets.push(create('Combined Maths', '#818cf8', mathPapers));
                if (activeChartFilter === 'All' || activeChartFilter === 'Chemistry') datasets.push(create('Chemistry', '#34d399', chemPapers));
                if (activeChartFilter === 'All' || activeChartFilter === 'Physics') datasets.push(create('Physics', '#fbbf24', physPapers));
                return datasets;
            }

            function stabilityRenderMarksAnalytics() {
                try {
                    const tableBody = document.getElementById('paper-table-body');
                    const countBadge = document.getElementById('paper-count-badge');
                    if (countBadge) countBadge.textContent = paperLogs.length;

                    if (!paperLogs.length) {
                        if (tableBody) tableBody.innerHTML = '<tr><td colspan="6" class="p-6 text-center text-slate-500"><i class="fa-solid fa-inbox text-2xl block mb-2 text-slate-600"></i>No practice papers logged yet. Log your first paper to unleash active insights!</td></tr>';
                        const strength = document.getElementById('insight-strength');
                        const weakness = document.getElementById('insight-weakness');
                        if (strength) strength.textContent = 'Log some papers to start scanning for patterns.';
                        if (weakness) weakness.textContent = 'No alerts detected yet.';
                        if (performanceChartInstance) {
                            performanceChartInstance.data.labels = [];
                            performanceChartInstance.data.datasets = [];
                            performanceChartInstance.update('none');
                        }
                        return;
                    }

                    const sorted = [...paperLogs].sort((a, b) => {
                        const numA = Number.parseInt(String(a.type).replace(/\D/g, ''), 10) || 0;
                        const numB = Number.parseInt(String(b.type).replace(/\D/g, ''), 10) || 0;
                        return numA - numB || String(a.date || '').localeCompare(String(b.date || ''));
                    });
                    paperLogs = sorted;

                    const filtered = activeChartFilter === 'All' ? sorted : sorted.filter(p => p.subject === activeChartFilter);
                    if (tableBody) {
                        const fragment = document.createDocumentFragment();
                        if (!filtered.length) {
                            const tr = document.createElement('tr');
                            const td = document.createElement('td');
                            td.colSpan = 6;
                            td.className = 'p-6 text-center text-slate-500';
                            td.textContent = `No logged records found under subject group "${activeChartFilter}".`;
                            tr.appendChild(td);
                            fragment.appendChild(tr);
                        } else {
                            filtered.forEach(paper => {
                                const tr = document.createElement('tr');
                                tr.className = 'hover:bg-slate-900/50 transition text-slate-300';
                                const subjectTd = document.createElement('td');
                                subjectTd.className = 'p-3 font-semibold';
                                const subjectBadge = document.createElement('span');
                                subjectBadge.className = paper.subject === 'Combined Maths'
                                    ? 'bg-indigo-500/10 text-indigo-400 px-2.5 py-1 rounded text-[10px] font-bold'
                                    : paper.subject === 'Chemistry'
                                        ? 'bg-emerald-500/10 text-emerald-400 px-2.5 py-1 rounded text-[10px] font-bold'
                                        : 'bg-amber-500/10 text-amber-400 px-2.5 py-1 rounded text-[10px] font-bold';
                                const subjectIcon = paper.subject === 'Combined Maths'
                                    ? 'fa-solid fa-calculator mr-1'
                                    : paper.subject === 'Chemistry'
                                        ? 'fa-solid fa-flask mr-1'
                                        : 'fa-solid fa-atom mr-1';
                                subjectBadge.appendChild(stabilityCreateIcon(subjectIcon));
                                subjectBadge.appendChild(document.createTextNode(paper.subject));
                                subjectTd.appendChild(subjectBadge);

                                const typeTd = document.createElement('td');
                                typeTd.className = 'p-3 font-semibold text-slate-200';
                                typeTd.textContent = stabilitySafeString(paper.type);

                                const marksTd = document.createElement('td');
                                marksTd.className = 'p-3 font-bold text-white';
                                if (paper.absent) {
                                    const absentBadge = document.createElement('span');
                                    absentBadge.className = 'bg-rose-500/10 text-rose-400 px-2 py-0.5 rounded text-[10px] font-bold';
                                    absentBadge.appendChild(stabilityCreateIcon('fa-solid fa-user-slash mr-1'));
                                    absentBadge.appendChild(document.createTextNode('ABSENT'));
                                    marksTd.appendChild(absentBadge);
                                } else {
                                    marksTd.textContent = `${paper.marks}%`;
                                }

                                const gradeTd = document.createElement('td');
                                gradeTd.className = 'p-3 text-slate-400 font-semibold';
                                gradeTd.textContent = paper.absent ? '-' : getA_LGradeLetter(paper.marks);

                                const dateTd = document.createElement('td');
                                dateTd.className = 'p-3 text-slate-500';
                                dateTd.textContent = stabilitySafeString(paper.date);

                                tr.append(subjectTd, typeTd, marksTd, gradeTd, dateTd);
                                const actionTd = document.createElement('td');
                                actionTd.className = 'p-3 text-right';
                                const del = document.createElement('button');
                                del.type = 'button';
                                del.className = 'text-rose-500 hover:text-rose-400 font-bold px-2 py-1 rounded transition min-w-[44px] min-h-[44px]';
                                del.setAttribute('aria-label', `Delete paper record ${paper.type}`);
                                del.onclick = () => deletePaper(paper.id).catch(err => console.warn('Paper delete failed.', err));
                                del.appendChild(stabilityCreateIcon('fa-solid fa-trash-can'));
                                actionTd.appendChild(del);
                                tr.appendChild(actionTd);
                                fragment.appendChild(tr);
                            });
                        }
                        tableBody.replaceChildren(fragment);
                    }

                    if (typeof calculateInsights === 'function') calculateInsights();

            const activePapers = filtered;
                    const uniqueLabels = [...new Set(activePapers.map(p => p.type))];
                    const datasets = stabilityBuildChartDatasets(uniqueLabels);
                    const canvas = document.getElementById('marksChart');
                    if (!canvas || typeof Chart === 'undefined') return;

                    const chartData = { labels: uniqueLabels, datasets };
                    if (!performanceChartInstance) {
                        const ctx = canvas.getContext('2d');
                        performanceChartInstance = new Chart(ctx, {
                            type: 'line',
                            plugins: [darkThemeCanvasBackgroundPlugin],
                            data: chartData,
                            options: {
                                responsive: true,
                                maintainAspectRatio: false,
                                animation: { duration: 850, easing: 'easeOutQuart' },
                                resizeDelay: 100,
                                interaction: { mode: 'index', intersect: false },
                                layout: { padding: { top: 6, right: 10, bottom: 0, left: 2 } },
                                plugins: {
                                    legend: {
                                        position: 'top', align: 'start',
                                        labels: { color: '#cbd5e1', font: { weight: 'bold', size: 11 }, usePointStyle: true, pointStyle: 'circle', padding: 18 }
                                    },
                                    tooltip: {
                                        backgroundColor: 'rgba(15, 23, 42, .96)',
                                        borderColor: 'rgba(129, 140, 248, .55)', borderWidth: 1,
                                        titleColor: '#e2e8f0', bodyColor: '#cbd5e1', padding: 12,
                                        displayColors: true, usePointStyle: true,
                                        callbacks: { label: item => `${item.dataset.label}: ${item.parsed.y}%` }
                                    },
                                    zoom: {
                                        pan: { enabled: true, mode: 'x' },
                                        zoom: { wheel: { enabled: true }, pinch: { enabled: true }, mode: 'x' }
                                    }
                                },
                                scales: {
                                    y: {
                                        min: 0,
                                        max: 100,
                                        border: { display: false },
                                        grid: { color: 'rgba(71, 85, 105, 0.24)', drawTicks: false },
                                        ticks: { color: '#94a3b8', font: { weight: 'bold', size: 10 }, padding: 10, stepSize: 10, callback: value => `${value}%` }
                                    },
                                    x: {
                                        border: { display: false },
                                        grid: { display: false },
                                        ticks: { color: '#94a3b8', font: { weight: 'bold', size: 10 }, padding: 10, autoSkip: true, maxTicksLimit: 10 }
                                    }
                                }
                            }
                        });
                    } else {
                        performanceChartInstance.data.labels = uniqueLabels;
                        performanceChartInstance.data.datasets = datasets;
                        performanceChartInstance.update('none');
                    }
                } catch (err) {
                    console.error('Stable marks analytics render failed.', err);
                    stabilityNotify('Chart Error', 'The marks chart could not be refreshed, but your saved records remain safe.');
                }
            }

            async function stabilitySaveProfile(event) {
                event?.preventDefault?.();
                try {
                    const name = stabilityNormalizeText(document.getElementById('profile-name')?.value);
                    const year = document.getElementById('profile-year')?.value;
                    const course = document.getElementById('profile-course')?.value;
                    const district = document.getElementById('profile-district')?.value;
                    const newGeminiKey = stabilitySafeString(document.getElementById('profile-gemini-key')?.value).trim();
                    if (!name || !stabilityDateIsValid(year)) {
                        stabilityNotify('Invalid Profile', 'Please enter a valid name and target date.');
                        return;
                    }
                    studentProfile.name = name;
                    studentProfile.year = year;
                    studentProfile.course = course;
                    studentProfile.district = district;
                    studentProfile.gemini_api_key = newGeminiKey;
                    try {
                        if (newGeminiKey) localStorage.setItem('gemini_api_key', newGeminiKey);
                        else localStorage.removeItem('gemini_api_key');
                    } catch (_) {}

                    if (supabaseClient && stabilityGetUserId()) {
                        try {
                            await stabilityWithRetry(() => supabaseClient.from('profiles').upsert({
                                id: stabilityGetUserId(),
                                name: studentProfile.name,
                                year: studentProfile.year,
                                course: studentProfile.course,
                                district: studentProfile.district,
                                gemini_api_key: studentProfile.gemini_api_key || ''
                            }), 3);
                        } catch (err) {
                            stabilityNotify('Saved Locally', 'Profile changes were saved in this browser, but cloud sync will retry later.');
                        }
                    }
                    try {
                        if (typeof syncProfileUI === 'function') syncProfileUI();
                        if (typeof updateCoreStats === 'function') updateCoreStats();
                    } catch (renderErr) {
                        console.error('Dashboard refresh failed after the session was restored.', renderErr);
                    }
                    stabilityNotify('Profile Updated', 'Your profile changes were saved successfully.');
                } catch (err) {
                    console.error('Profile save failed safely.', err);
                    stabilityNotify('Profile Error', 'The profile could not be updated safely.');
                }
            }

            async function stabilitySaveGeminiApiKey() {
                try {
                    const input = document.getElementById('gemini-api-key-input');
                    const inputVal = stabilitySafeString(input?.value).trim();
                    if (!inputVal) {
                        stabilityNotify('Error', 'Please enter a valid API key.');
                        return;
                    }
                    studentProfile.gemini_api_key = inputVal;
                    try { localStorage.setItem('gemini_api_key', inputVal); } catch (_) {}
                    if (supabaseClient && stabilityGetUserId()) {
                        try {
                            await stabilityWithRetry(() => supabaseClient.from('profiles').upsert({ id: stabilityGetUserId(), gemini_api_key: inputVal }), 3);
                        } catch (err) {
                            stabilityNotify('Saved Locally', 'The API key was saved locally, but cloud sync will retry later.');
                        }
                    }
                    stabilityNotify('Key Saved', 'Your Gemini API key has been saved for this dashboard.');
                    if (typeof checkGeminiKeyAndProceed === 'function') checkGeminiKeyAndProceed();
                } catch (err) {
                    console.error('Gemini key save failed safely.', err);
                    stabilityNotify('Save Error', 'The API key could not be saved safely.');
                }
            }

            function stabilityInstallEventHandlers() {
                window.stabilityCancelTaskEdit = stabilityCancelTaskEdit;
                if (stabilityInitialized) return;
                stabilityInitialized = true;

                stabilityDetectStorage();
                stabilityLoadCache();

                const taskContainer = document.getElementById('task-list-container');
                if (taskContainer) {
                    taskContainer.addEventListener('click', stabilityHandleTaskContainerClick, { passive: true });
                    taskContainer.addEventListener('click', stabilityHandleLoadMore, { passive: true });
                    taskContainer.addEventListener('scroll', stabilityMaybeLoadMoreOnScroll, { passive: true });
                }

                document.getElementById('task-search')?.addEventListener('input', () => {
                    if (stabilityFilterTimer) clearTimeout(stabilityFilterTimer);
                    stabilityFilterTimer = setTimeout(stabilityRefreshTaskFilters, 120);
                });
                document.getElementById('task-filter')?.addEventListener('change', stabilityRefreshTaskFilters);
                document.getElementById('task-sort')?.addEventListener('change', stabilityRefreshTaskFilters);

                window.addEventListener('online', () => {
                    stabilityFlushPendingMutations().catch(err => console.warn('Online sync failed safely.', err));
                }, { passive: true });

                window.addEventListener('offline', () => {
                    const taskBox = document.getElementById('task-list-container');
                    stabilityInlineStatus(taskBox, 'Offline mode enabled. New changes will be saved locally and synced when the connection returns.');
                }, { passive: true });

                window.addEventListener('resize', () => {
                    if (stabilityResizeFrame) cancelAnimationFrame(stabilityResizeFrame);
                    stabilityResizeFrame = requestAnimationFrame(() => {
                        stabilityResizeFrame = null;
                        try { performanceChartInstance?.resize?.(); } catch (err) { console.warn('Main chart resize skipped.', err); }
                        try { chatSideChartInstance?.resize?.(); } catch (err) { console.warn('Chat chart resize skipped.', err); }
                    });
                }, { passive: true });

                if (window.visualViewport) {
                    window.visualViewport.addEventListener('resize', () => {
                        if (stabilityResizeFrame) cancelAnimationFrame(stabilityResizeFrame);
                        stabilityResizeFrame = requestAnimationFrame(() => {
                            stabilityResizeFrame = null;
                            document.documentElement.style.setProperty('--app-viewport-height', `${window.visualViewport.height}px`);
                            try { performanceChartInstance?.resize?.(); } catch (_) {}
                            try { chatSideChartInstance?.resize?.(); } catch (_) {}
                        });
                    }, { passive: true });
                }

                window.addEventListener('pagehide', () => {
                    try { stabilityWriteCacheNow(); } catch (_) {}
                    if (stabilityPendingRetryTimer) clearTimeout(stabilityPendingRetryTimer);
                });

                window.addEventListener('error', event => {
                    console.error('Dashboard runtime error captured safely:', event.error || event.message);
                    event.preventDefault();
                });

                window.addEventListener('unhandledrejection', event => {
                    console.error('Dashboard async error captured safely:', event.reason);
                    event.preventDefault();
                });
            }

            // Replace only the public handlers that need hardening. The rest of
            // the existing dashboard remains intact and keeps the same UI.
            window.addTask = stabilityAddTask;
            window.toggleTask = stabilityToggleTask;
            window.deleteTask = stabilityDeleteTask;
            window.renderTasks = stabilityRenderTasks;
            window.loadCloudData = stabilityLoadCloudData;
            window.checkSessionStatus = stabilityCheckSessionStatus;
            window.setChartFilter = stabilityDebouncedSetChartFilter;
            window.renderMarksAnalytics = stabilityRenderMarksAnalytics;
            window.saveProfile = stabilitySaveProfile;
            window.saveGeminiApiKey = stabilitySaveGeminiApiKey;
            window.cancelTaskEdit = stabilityCancelTaskEdit;

            // Lets sign-out push queued offline changes to the cloud before the session ends.
            window.stabilityFlushNow = async () => {
                stabilityWriteCacheNow();
                await stabilityFlushPendingMutations();
                stabilityWriteCacheNow();
            };

            window.addEventListener('load', () => {
                try {
                    stabilityInstallEventHandlers();
                    stabilityLoadCache();
                    taskLogs = stabilityDedupeById(taskLogs, stabilityNormalizeTask);
                    stabilityRenderTasks({ force: true });
                    stabilityFlushPendingMutations().catch(err => console.warn('Initial pending sync failed safely.', err));
                } catch (err) {
                    console.error('Stability layer initialization failed safely.', err);
                    stabilityNotify('Dashboard Recovery', 'The dashboard loaded with a safe fallback mode. Refreshing is not required unless a feature remains unavailable.');
                }
            }, { once: true });
        })();
