/* ============================================================================
   Core application logic
   Auth, profile, marks tracker, AI coach, tab navigation.
   Task sync and the marks chart are implemented in app-stability.js.
   ============================================================================ */

// Global state structures
        let paperLogs = [];
        let taskLogs = [];
        function createDefaultProfile() {
            return { name: "Student", year: "2027-08-10", course: "Engineering", district: "Colombo", gemini_api_key: "" };
        }
        let studentProfile = createDefaultProfile();

        // Null-safe text setter: a missing element must never abort a whole render pass.
        function setElementText(id, value) {
            const el = document.getElementById(id);
            if (el) el.innerText = value;
        }

        let countdownDate = studentProfile.year;
        let activeChartFilter = 'All'; 
        let currentUserSession = null; 

        // Supabase Endpoint Settings
        const defaultSupabaseUrl = APP_CONFIG.supabaseUrl;
        const defaultSupabaseAnonKey = APP_CONFIG.supabaseAnonKey; // public anon key: access is enforced by Row Level Security
        const geminiProxyUrl = APP_CONFIG.geminiProxyUrl || ''; // optional server-side Gemini proxy

        let currentAuthMode = 'login';
        let supabaseClient = null;
        let authStateSubscription = null;
        let oauthReturnInProgress = false;
        let aiChatHistory = [];

        function initSupabase() {
            if (defaultSupabaseAnonKey.includes('<YOUR_SUPABASE_ANON_KEY>')) {
                console.warn('Supabase anonymous key is not configured. Set defaultSupabaseAnonKey to your project anon/public key.');
                const badge = document.getElementById('auth-database-badge');
                if (badge) {
                    badge.innerHTML = '<i class="fa-solid fa-cloud-arrow-up mr-1 text-amber-400"></i> Supabase anon key not configured';
                    badge.className = "text-[9px] uppercase tracking-wider font-extrabold text-amber-400 bg-amber-500/10 py-1.5 px-3 rounded-lg border border-amber-500/20";
                }
                return false;
            }

            try {
                supabaseClient = supabase.createClient(defaultSupabaseUrl, defaultSupabaseAnonKey);
                if (!authStateSubscription) {
                    const { data } = supabaseClient.auth.onAuthStateChange((event, session) => {
                        if (event !== 'SIGNED_IN' || !session?.user || oauthReturnInProgress) return;
                        oauthReturnInProgress = true;
                        setTimeout(async () => {
                            try {
                                currentUserSession = session;
                                setSevenDaySessionExpiry();
                                await loadCloudData();
                                document.getElementById('auth-screen')?.classList.add('hidden');
                                syncProfileUI();
                                updateCoreStats();
                                if (window.googleProfileNeedsSetup) finishGoogleProfileSetup();
                            } catch (err) {
                                console.error('OAuth session initialization failed:', err);
                            } finally {
                                oauthReturnInProgress = false;
                            }
                        }, 0);
                    });
                    authStateSubscription = data.subscription;
                }

                document.getElementById('auth-database-badge').innerHTML = '<i class="fa-solid fa-cloud-arrow-up mr-1 text-emerald-400"></i> Secure Cloud Handshake Active';
                document.getElementById('auth-database-badge').className = "text-[9px] uppercase tracking-wider font-extrabold text-emerald-400 bg-emerald-500/10 py-1.5 px-3 rounded-lg border border-emerald-500/20";
                
                const syncBadge = document.getElementById('sync-status-badge');
                if (syncBadge) {
                    syncBadge.innerHTML = '<i class="fa-solid fa-circle-check mr-1"></i> Connected & Synced';
                    syncBadge.className = "font-bold text-emerald-400";
                }
                return true;
            } catch (err) {
                console.error("Cloud engine handshake exception:", err);
            }
            return false;
        }

        let authRequestInProgress = false;

        function setAuthLoading(isLoading) {
            authRequestInProgress = isLoading;

            const submitButton = document.getElementById('auth-submit-button');
            const submitLabel = document.getElementById('auth-submit-label');
            const submitSpinner = document.getElementById('auth-submit-spinner');
            const submitIcon = document.getElementById('auth-submit-icon');
            const loadingOverlay = document.getElementById('auth-loading-overlay');
            const loadingTitle = document.getElementById('auth-loading-title');
            const loadingMessage = document.getElementById('auth-loading-message');
            const tabLogin = document.getElementById('auth-tab-login');
            const tabRegister = document.getElementById('auth-tab-register');
            const form = document.getElementById('auth-form');
            const googleButton = document.getElementById('google-auth-button');

            const isRegistering = currentAuthMode === 'register';
            const idleLabel = isRegistering ? 'Create Account' : 'Sign In';
            const loadingLabel = isRegistering ? 'Creating Account...' : 'Signing In...';

            if (submitButton) submitButton.disabled = isLoading;
            if (submitLabel) submitLabel.innerText = isLoading ? loadingLabel : idleLabel;
            if (submitSpinner) submitSpinner.classList.toggle('hidden', !isLoading);
            if (submitIcon) submitIcon.classList.toggle('hidden', isLoading);
            if (loadingOverlay) loadingOverlay.classList.toggle('hidden', !isLoading);

            if (loadingTitle) {
                loadingTitle.innerText = isRegistering ? 'Creating Your Account' : 'Signing You In';
            }
            if (loadingMessage) {
                loadingMessage.innerText = isRegistering
                    ? 'Setting up your secure student profile...'
                    : 'Connecting securely to your account...';
            }

            if (tabLogin) tabLogin.disabled = isLoading;
            if (tabRegister) tabRegister.disabled = isLoading;
            if (googleButton) googleButton.disabled = isLoading;

            if (form) {
                form.querySelectorAll('input, select').forEach(control => {
                    control.disabled = isLoading;
                });
            }
        }

        function toggleAuthMode(mode) {
            if (authRequestInProgress) return;
            currentAuthMode = mode;
            const regFields = document.getElementById('register-fields');
            const submitLbl = document.getElementById('auth-submit-label');
            const tabLogin = document.getElementById('auth-tab-login');
            const tabRegister = document.getElementById('auth-tab-register');

            if (mode === 'register') {
                if (regFields) regFields.classList.remove('hidden');
                if (submitLbl) submitLbl.innerText = 'Create Account';
                if (tabRegister) tabRegister.className = "flex-1 py-2 text-xs font-bold rounded-lg transition-all bg-brand-600 text-white";
                if (tabLogin) tabLogin.className = "flex-1 py-2 text-xs font-bold rounded-lg transition-all text-slate-400 hover:text-slate-200";
            } else {
                if (regFields) regFields.classList.add('hidden');
                if (submitLbl) submitLbl.innerText = 'Sign In';
                if (tabLogin) tabLogin.className = "flex-1 py-2 text-xs font-bold rounded-lg transition-all bg-brand-600 text-white";
                if (tabRegister) tabRegister.className = "flex-1 py-2 text-xs font-bold rounded-lg transition-all text-slate-400 hover:text-slate-200";
            }
        }

        function getSafeAuthRedirectUrl() {
            // Supabase only permits configured http(s) redirect URLs. A page opened
            // straight from disk has a `null` origin, which must never be sent as
            // the OAuth callback URL.
            if (!['http:', 'https:'].includes(window.location.protocol)) return null;
            const callback = new URL(window.location.href);
            callback.hash = '';
            callback.searchParams.delete('code');
            callback.searchParams.delete('error');
            callback.searchParams.delete('error_code');
            callback.searchParams.delete('error_description');
            return callback.toString();
        }

        async function signInWithGoogle() {
            if (authRequestInProgress) return;

            const diagBox = document.getElementById('auth-diagnostics');
            if (diagBox) diagBox.classList.add('hidden');

            if (!supabaseClient) {
                showAuthDiagError(
                    'Initialization Error',
                    'Supabase is not configured. Please set your anon/public key in the application source.'
                );
                return;
            }

            setAuthLoading(true);
            try {
                const redirectTo = getSafeAuthRedirectUrl();
                const oauthOptions = {
                    queryParams: { access_type: 'offline', prompt: 'select_account' }
                };
                if (redirectTo) {
                    oauthOptions.redirectTo = redirectTo;
                } else {
                    // This lets Supabase use its configured Site URL instead of
                    // generating the invalid `null/...` callback from file://.
                    const note = document.getElementById('auth-diagnostics');
                    if (note) {
                        note.classList.remove('hidden');
                        note.className = 'mt-3 text-left p-3 rounded-lg bg-amber-950/40 border border-amber-500/30 text-[10px] text-amber-200';
                        note.innerHTML = '<div class="font-bold text-amber-300 mb-1"><i class="fa-solid fa-circle-info mr-1"></i>Local preview detected</div><div class="leading-relaxed text-slate-300">Google will return to the Site URL configured in Supabase. Test OAuth from your deployed HTTPS domain for a full redirect round trip.</div>';
                    }
                }

                const { error } = await supabaseClient.auth.signInWithOAuth({
                    provider: 'google',
                    options: oauthOptions
                });

                if (error) {
                    showAuthDiagError('Google Sign In Failed', error.message);
                    setAuthLoading(false);
                    return;
                }

                // Supabase redirects the browser to Google, then back to this page.
                // Do not hide the auth screen here; the session callback below will
                // restore the session after the redirect.
            } catch (err) {
                console.error('Google authentication failed:', err);
                showAuthDiagError(
                    'Connection Error',
                    'Google sign-in could not be started. Please check your network connection and Supabase OAuth settings.'
                );
                setAuthLoading(false);
            }
        }

        async function handleAuthSubmit(event) {
            event.preventDefault();
            if (authRequestInProgress) return;

            const email = document.getElementById('auth-email').value.trim().toLowerCase();
            const password = document.getElementById('auth-password').value;
            const diagBox = document.getElementById('auth-diagnostics');

            if (diagBox) diagBox.classList.add('hidden');

            if (!supabaseClient) {
                showAuthDiagError('Initialization Error', 'Supabase is not configured. Please set your anon/public key in the application source.');
                return;
            }

            setAuthLoading(true);
            let switchToLoginAfterRequest = false;

            try {
                if (currentAuthMode === 'register') {
                    const name = document.getElementById('auth-name').value.trim() || "Scholar";
                    const course = document.getElementById('auth-course').value;
                    const district = document.getElementById('auth-district').value;
                    const registerGeminiKey = document.getElementById('register-gemini-key').value.trim();

                    if (!name || name === 'Scholar') {
                        showAuthDiagError('Name Required', 'Please enter your full name to create your student profile.');
                        return;
                    }
                    const { data, error } = await supabaseClient.auth.signUp({
                        email, password,
                        options: { data: { full_name: name } }
                    });
                    if (error) {
                        showAuthDiagError("Registration Failed", error.message);
                        return;
                    }

                    if (data?.user) {
                        const { error: profileErr } = await supabaseClient.from('profiles').upsert([
                            { id: data.user.id, name, year: "2027-08-10", course, district, gemini_api_key: registerGeminiKey }
                        ]);
                        if (profileErr) console.error("Profile load failed:", profileErr);
                    }

                    showAlert("Success!", "Your profile has been created successfully. Please sign in now.");
                    switchToLoginAfterRequest = true;
                } else {
                    const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
                    if (error) {
                        showAuthDiagError("Failed Sign In", error.message);
                        return;
                    }

                    currentUserSession = data.session;
                    setSevenDaySessionExpiry();
                    await loadCloudData();
                    document.getElementById('auth-screen').classList.add('hidden');
                    syncProfileUI();
                    updateCoreStats();
                    showAlert('Cloud Connected', 'Successfully connected to secure data cloud!');
                }
            } catch (err) {
                console.error('Authentication request failed:', err);
                showAuthDiagError("Connection Error", "Secure server call failed. Please verify your network connection.");
            } finally {
                setAuthLoading(false);
                if (switchToLoginAfterRequest) toggleAuthMode('login');
            }
        }

        function escapeHtml(value) {
            return String(value || '')
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;')
                .replace(/'/g, '&#39;');
        }

        function showAuthDiagError(title, msg) {
            const diagBox = document.getElementById('auth-diagnostics');
            if (diagBox) {
                diagBox.classList.remove('hidden');
                diagBox.innerHTML = `
                    <div class="font-bold text-red-400 mb-1"><i class="fa-solid fa-triangle-exclamation mr-1"></i> ${escapeHtml(title)}</div>
                    <div class="leading-relaxed text-slate-300">${escapeHtml(msg)}</div>
                `;
            } else {
                showAlert(title, msg);
            }
        }


        async function finishGoogleProfileSetup() {
            if (!window.googleProfileNeedsSetup) return;
            const { data: { user } } = await supabaseClient.auth.getUser();
            document.getElementById('google-setup-name').value = studentProfile.name || '';
            document.getElementById('google-setup-email').value = user?.email || '';
            document.getElementById('google-setup-year').value = studentProfile.year || '2027-08-10';
            document.getElementById('google-setup-course').value = studentProfile.course || 'Engineering';
            document.getElementById('google-setup-district').value = studentProfile.district || 'Colombo';
            document.getElementById('google-profile-modal').classList.remove('hidden');
            setTimeout(() => document.getElementById('google-setup-course')?.focus(), 100);
        }

        async function saveGoogleProfileSetup(event) {
            event.preventDefault();
            const { data: { user } } = await supabaseClient.auth.getUser();
            if (!user) return;
            studentProfile = {
                name: document.getElementById('google-setup-name').value.trim(),
                year: document.getElementById('google-setup-year').value,
                course: document.getElementById('google-setup-course').value,
                district: document.getElementById('google-setup-district').value,
                gemini_api_key: document.getElementById('google-setup-gemini-key').value.trim()
            };
            const { error } = await supabaseClient.from('profiles').upsert({ id: user.id, ...studentProfile });
            if (error) { showAlert('Profile setup failed', error.message); return; }
            if (studentProfile.gemini_api_key) localStorage.setItem('gemini_api_key', studentProfile.gemini_api_key);
            window.googleProfileNeedsSetup = false;
            document.getElementById('google-profile-modal').classList.add('hidden');
            syncProfileUI(); updateCoreStats();
            showAlert('Profile ready', 'Welcome to A/L Mastermind. Your dashboard is synced and ready.');
        }

        async function sendPasswordReset() {
            const email = document.getElementById('auth-email').value.trim().toLowerCase();
            if (!email) { showAuthDiagError('Enter your email', 'Add your account email above, then select “Forgot password?” again.'); return; }
            if (!supabaseClient) { showAuthDiagError('Service unavailable', 'Secure authentication is not ready yet. Please try again in a moment.'); return; }
            const redirectTo = getSafeAuthRedirectUrl();
            const options = redirectTo ? { redirectTo } : {};
            const { error } = await supabaseClient.auth.resetPasswordForEmail(email, options);
            if (error) { showAuthDiagError('Password reset unavailable', error.message); return; }
            showAlert('Check your inbox', 'We sent a secure password-reset link to your email address.');
        }

        async function saveProfileToCloud() {
            if (!supabaseClient) return;
            try {
                const { data: { user } } = await supabaseClient.auth.getUser();
                if (!user) return;

                await supabaseClient.from('profiles').upsert({
                    id: user.id,
                    name: studentProfile.name,
                    year: studentProfile.year,
                    course: studentProfile.course,
                    district: studentProfile.district,
                    gemini_api_key: studentProfile.gemini_api_key || ""
                });
            } catch (err) {
                console.error("Cloud synchronization exception:", err);
            }
        }

        // ================= PERSISTENT SESSION =================
        // Supabase owns session lifetime and refreshes it when possible. There is
        // intentionally no dashboard-level time limit or forced seven-day logout.
        const MASTER_SESSION_EXPIRY_KEY = 'almaster_session_expires_at';

        function setSevenDaySessionExpiry() {
            // Clear the legacy deadline left by previous versions of the app.
            try { localStorage.removeItem(MASTER_SESSION_EXPIRY_KEY); } catch (_) {}
            updateSessionExpiryUI();
            return 0;
        }

        function getSevenDaySessionExpiry() {
            return 0;
        }

        function clearSevenDaySessionExpiry() {
            try { localStorage.removeItem(MASTER_SESSION_EXPIRY_KEY); } catch (_) {}
            updateSessionExpiryUI();
        }

        function updateSessionExpiryUI() {
            const badge = document.getElementById('session-expiry-badge');
            if (!badge) return;
            badge.textContent = 'Session active';
        }

        function validateSevenDaySession() {
            return true;
        }


        async function handleLogout(isAutomatic = false) {
            // Push any queued offline changes to the cloud before the session ends.
            try {
                if (typeof window.stabilityFlushNow === 'function') {
                    await Promise.race([
                        window.stabilityFlushNow(),
                        new Promise(resolve => setTimeout(resolve, 4000))
                    ]);
                }
            } catch (err) {
                console.warn('Final sync before sign-out was skipped.', err);
            }

            clearSevenDaySessionExpiry();
            currentUserSession = null;
            if (supabaseClient) {
                try {
                    await supabaseClient.auth.signOut();
                } catch (err) {
                    console.log("Session terminated.", err);
                }
            }
            paperLogs = [];
            taskLogs = [];
            studentProfile = createDefaultProfile();
            countdownDate = studentProfile.year;
            aiChatHistory = [];
            clearChatHistory();

            // Do not leave secrets or personal study data behind on a shared device.
            try {
                localStorage.removeItem('gemini_api_key');
                localStorage.removeItem('almaster_ai_history');
            } catch (_) {}

            document.getElementById('auth-screen').classList.remove('hidden');
            const authForm = document.getElementById('auth-form');
            if (authForm) authForm.reset();
            syncProfileUI();
            updateCoreStats();
            if (typeof window.renderTasks === 'function') window.renderTasks({ force: true });
        }

        function toggleAbsentInput(checkbox) {
            const marksInput = document.getElementById('paper-marks');
            if (checkbox.checked) {
                marksInput.value = '';
                marksInput.disabled = true;
                marksInput.required = false;
                marksInput.placeholder = 'N/A (Absent)';
                marksInput.classList.add('opacity-50', 'bg-slate-950');
            } else {
                marksInput.disabled = false;
                marksInput.required = true;
                marksInput.placeholder = '0 - 100';
                marksInput.classList.remove('opacity-50', 'bg-slate-950');
            }
        }

        let countdownInterval;
        function initCountdown() {
            if (countdownInterval) clearInterval(countdownInterval);
            
            const targetDateObj = new Date(countdownDate + "T00:00:00");
            const options = { year: 'numeric', month: 'long', day: 'numeric' };
            setElementText('target-exam-date-display', targetDateObj.toLocaleDateString('en-US', options));

            function runTimer() {
                const target = targetDateObj.getTime();
                const now = new Date().getTime();
                const diff = target - now;

                if (diff < 0) {
                    setElementText('cd-days', '00');
                    setElementText('cd-hours', '00');
                    setElementText('cd-minutes', '00');
                    setElementText('cd-seconds', '00');
                    return;
                }

                const days = Math.floor(diff / (1000 * 60 * 60 * 24));
                const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
                const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
                const seconds = Math.floor((diff % (1000 * 60)) / 1000);

                setElementText('cd-days', String(days).padStart(2, '0'));
                setElementText('cd-hours', String(hours).padStart(2, '0'));
                setElementText('cd-minutes', String(minutes).padStart(2, '0'));
                setElementText('cd-seconds', String(seconds).padStart(2, '0'));
            }
            
            runTimer();
            countdownInterval = setInterval(runTimer, 1000);
        }

        const ALQuotes = [
            "Consistency beats intensity. Win your daily battle.",
            "Combined Maths takes pen, paper, and patience. Write every step down.",
            "Organic Chemistry isn't about memorization; it's about patterns and pathways.",
            "Physics is logic made physical. Visualize the forces and currents.",
            "A single mark can shift your Z-score dramatically. Count every percent.",
            "Review yesterday's work before starting something new. Memory loves repetition."
        ];

        function generateNewQuote() {
            const index = Math.floor(Math.random() * ALQuotes.length);
            setElementText('focus-quote', `"${ALQuotes[index]}"`);
        }

        function updateCoreStats() {
            const mathScores = paperLogs.filter(p => p.subject === 'Combined Maths' && !p.absent).map(p => p.marks);
            const chemScores = paperLogs.filter(p => p.subject === 'Chemistry' && !p.absent).map(p => p.marks);
            const physScores = paperLogs.filter(p => p.subject === 'Physics' && !p.absent).map(p => p.marks);

            const mathAvg = mathScores.length ? Math.round(mathScores.reduce((a,b) => a+b, 0) / mathScores.length) : 0;
            const chemAvg = chemScores.length ? Math.round(chemScores.reduce((a,b) => a+b, 0) / chemScores.length) : 0;
            const physAvg = physScores.length ? Math.round(physScores.reduce((a,b) => a+b, 0) / physScores.length) : 0;

            setElementText('stat-maths-avg', `${mathAvg}%`);
            setElementText('stat-chemistry-avg', `${chemAvg}%`);
            setElementText('stat-physics-avg', `${physAvg}%`);

            setElementText('stat-maths-grade', getA_LGradeLetter(mathAvg));
            setElementText('stat-chemistry-grade', getA_LGradeLetter(chemAvg));
            setElementText('stat-physics-grade', getA_LGradeLetter(physAvg));


            const globalAvg = (mathAvg + chemAvg + physAvg) / 3;
            
            let districtDifficultyFactor = 1.0;
            const highlyCompetitive = ['Colombo', 'Gampaha', 'Kalutara', 'Kandy', 'Galle', 'Matara', 'Kurunegala'];
            const competitive = ['Jaffna', 'Matale', 'Kegalle', 'Ratnapura', 'Badulla', 'Hambantota', 'Puttalam', 'Ampara', 'Batticaloa', 'Trincomalee', 'Anuradhapura', 'Polonnaruwa'];

            if (highlyCompetitive.includes(studentProfile.district)) {
                districtDifficultyFactor = 1.12; 
                setElementText('est-district-tier', "Highly Competitive");
            } else if (competitive.includes(studentProfile.district)) {
                districtDifficultyFactor = 1.05;
                setElementText('est-district-tier', "Competitive");
            } else {
                districtDifficultyFactor = 0.95; 
                setElementText('est-district-tier', "Rural Advantage");
            }

            let estZScore = ((globalAvg - 48) / (12 * districtDifficultyFactor));
            if (estZScore < 0) estZScore = 0.0000;
            if (estZScore > 3.2) estZScore = 3.2000;

            setElementText('est-z-score', estZScore.toFixed(4));
            
            let percentile = Math.min(100, Math.round((estZScore / 3.2) * 100));
            setElementText('z-percentile', `${percentile}%`);
            document.getElementById('z-progress-bar').style.width = `${percentile}%`;

            if (estZScore > 1.9) {
                setElementText('est-admission', 'Exceptional');
                document.getElementById('est-admission').className = 'text-xs font-bold text-emerald-400';
            } else if (estZScore > 1.25) {
                setElementText('est-admission', 'Very High Chance');
                document.getElementById('est-admission').className = 'text-xs font-bold text-indigo-400';
            } else if (estZScore > 0.6) {
                setElementText('est-admission', 'Moderate Pass');
                document.getElementById('est-admission').className = 'text-xs font-bold text-amber-400';
            } else {
                setElementText('est-admission', 'Below Cutoff');
                document.getElementById('est-admission').className = 'text-xs font-bold text-pink-400';
            }

        }

        function getA_LGradeLetter(marks) {
            if (marks === null || marks === undefined) return '-';
            if (marks >= 75) return 'A';
            if (marks >= 65) return 'B';
            if (marks >= 55) return 'C';
            if (marks >= 35) return 'S';
            return 'F';
        }







        async function savePaper(event) {
            event.preventDefault();
            const subject = document.getElementById('paper-subject').value;
            const numberVal = document.getElementById('paper-number').value;
            const marksInput = document.getElementById('paper-marks');
            const isAbsent = document.getElementById('paper-absent').checked;
            const date = document.getElementById('paper-date').value;

            const type = `Paper ${numberVal}`;
            let marks = null;

            if (!isAbsent) {
                marks = parseInt(marksInput.value);
                if (isNaN(marks) || marks < 0 || marks > 100) {
                    showAlert('Invalid Entry', 'Marks must be an integer between 0 and 100.');
                    return;
                }
            }

            if (supabaseClient) {
                try {
                    const { data: { user } } = await supabaseClient.auth.getUser();
                    const { data, error } = await supabaseClient.from('papers').insert([
                        { user_id: user.id, subject, type, marks, date, absent: isAbsent }
                    ]).select();
                    if (!error && data) {
                        paperLogs.push(data[0]);
                    }
                } catch (err) {
                    console.warn("Bypassed dynamic score cloud sync.");
                }
            }

            document.getElementById('paper-form').reset();
            toggleAbsentInput(document.getElementById('paper-absent'));
            closeLogPaperModal();
            showAlert('Success', isAbsent ? 'Absent status recorded successfully!' : 'Paper score successfully saved!');
            
            renderMarksAnalytics();
            updateCoreStats();
        }

        async function deletePaper(id) {
            if (supabaseClient) {
                try {
                    const { data: { user } } = await supabaseClient.auth.getUser();
                    const { error } = await supabaseClient.from('papers').delete().eq('id', id).eq('user_id', user.id);
                    if (!error) {
                        paperLogs = paperLogs.filter(p => p.id !== id);
                    }
                } catch (err) {
                    paperLogs = paperLogs.filter(p => p.id !== id);
                }
            }
            renderMarksAnalytics();
            updateCoreStats();
        }


        function updateFilterBtnHighlight() {
            const filters = {
                'All': 'btn-filter-all',
                'Combined Maths': 'btn-filter-maths',
                'Chemistry': 'btn-filter-chem',
                'Physics': 'btn-filter-phys'
            };
            const chatFilters = {
                'All': 'chat-filter-btn-all',
                'Combined Maths': 'chat-filter-btn-maths',
                'Chemistry': 'chat-filter-btn-chem',
                'Physics': 'chat-filter-btn-phys'
            };

            Object.values(filters).forEach(id => {
                const el = document.getElementById(id);
                if (el) el.className = "chart-filter-btn px-2.5 py-1 text-[10px] font-bold rounded-lg transition-all text-slate-400 hover:text-slate-200";
            });
            Object.values(chatFilters).forEach(id => {
                const el = document.getElementById(id);
                if (el) el.className = "px-2 py-1 bg-slate-900 text-slate-400 text-[10px] rounded font-bold transition";
            });

            const activeId = filters[activeChartFilter];
            const activeEl = document.getElementById(activeId);
            if (activeEl) activeEl.className = "chart-filter-btn px-2.5 py-1 text-[10px] font-bold rounded-lg transition-all bg-brand-600 text-white shadow-lg shadow-brand-500/25";

            const activeChatId = chatFilters[activeChartFilter];
            const activeChatEl = document.getElementById(activeChatId);
            if (activeChatEl) activeChatEl.className = "px-2 py-1 bg-brand-600 text-white text-[10px] rounded font-bold transition shadow-lg shadow-brand-500/20";

            const titleEl = document.getElementById('chart-title-lbl');
            if (titleEl) titleEl.innerText = activeChartFilter === 'All' ? 'Subject Progression (3-Subject Composite)' : `${activeChartFilter} Progression History`;

            const ctaBtnLabel = document.getElementById('insight-ai-btn-lbl');
            if (ctaBtnLabel) ctaBtnLabel.innerText = activeChartFilter === 'All' ? 'Analyse all with Gemini' : `Ask Gemini about ${activeChartFilter}`;
        }

        const isGapSegment = (ctx) => {
            if (!ctx.p0 || !ctx.p1 || ctx.p0.skip || ctx.p1.skip) return false;
            const idx0 = ctx.p0DataIndex;
            const idx1 = ctx.p1DataIndex;
            if (idx1 - idx0 > 1) return true;
            
            const dataset = ctx.dataset;
            if (dataset && dataset.data) {
                for (let i = idx0 + 1; i < idx1; i++) {
                    if (dataset.data[i] === null) {
                        return true;
                    }
                }
            }
            return false;
        };

        const gapSegmentDash = (ctx) => {
            return isGapSegment(ctx) ? [4, 4] : undefined;
        };

        function resetChartZoom() {
            if (performanceChartInstance) {
                performanceChartInstance.resetZoom();
            }
        }

        function saveChartImage() {
            if (!performanceChartInstance) return;
            const link = document.createElement('a');
            link.download = `${activeChartFilter.replace(/\s+/g, '_')}_Progression_Analytics.png`;
            link.href = performanceChartInstance.canvas.toDataURL('image/png', 1.0);
            link.click();
        }

        // Linear multi-stop gradient based on strict thresholds: +75 green, +65 yellow, +55 orange, 55> red
        const getVerticalGradient = (chartCtx, chartArea) => {
            if (!chartArea) return '#10b981';
            try {
                const grad = chartCtx.createLinearGradient(0, chartArea.top, 0, chartArea.bottom);
                
                // Scale is exactly 0 to 100. Let's map coordinates:
                // Top (100% marks) is top of chart (0), bottom (0% marks) is bottom (1).
                // So Y ratio = 1 - (Score / 100)
                grad.addColorStop(0, '#10b981');    // 100% -> Green
                grad.addColorStop(0.25, '#10b981'); // 75% -> Green
                grad.addColorStop(0.35, '#10b39a'); // 65% -> lightgreen
                grad.addColorStop(0.45, '#fbbf24'); // 55% -> yellow
                grad.addColorStop(0.70, '#f43f5e'); // Under 55% -> Red
                grad.addColorStop(1, '#f43f5e');    // 0% -> Red
                
                return grad;
            } catch (e) {
                return '#10b981';
            }
        };

        const darkThemeCanvasBackgroundPlugin = {
            id: 'customCanvasBackgroundColor',
            beforeDraw: (chart) => {
                const { ctx, width, height } = chart;
                ctx.save();
                ctx.globalCompositeOperation = 'destination-over';
                ctx.fillStyle = '#020617'; // slate-950 to match UI
                ctx.fillRect(0, 0, width, height);
                ctx.restore();
            }
        };

        let performanceChartInstance = null;


        let chatSideChartInstance = null;
        function renderChatViewChart() {
            const canvasEl = document.getElementById('chatSideChart');
            if (!canvasEl) return;

            const ctx = canvasEl.getContext('2d');
            if (chatSideChartInstance) {
                chatSideChartInstance.destroy();
            }

            const activePapersForLabels = activeChartFilter === 'All'
                ? paperLogs
                : paperLogs.filter(p => p.subject === activeChartFilter);
            
            const uniqueLabels = [...new Set(activePapersForLabels.map(p => p.type))];

            const alignScores = (subjectPapers) => {
                return uniqueLabels.map(label => {
                    const match = subjectPapers.find(p => p.type === label);
                    if (!match) return null;
                    return match.absent ? null : match.marks;
                });
            };

            const mathPapers = paperLogs.filter(p => p.subject === 'Combined Maths');
            const chemPapers = paperLogs.filter(p => p.subject === 'Chemistry');
            const physPapers = paperLogs.filter(p => p.subject === 'Physics');

            const datasets = [];

            if (activeChartFilter === 'All' || activeChartFilter === 'Combined Maths') {
                datasets.push({
                    label: 'Maths',
                    data: alignScores(mathPapers),
                    borderColor: function(context) {
                        const chart = context.chart;
                        if (activeChartFilter === 'All') return '#818cf8';
                        return getVerticalGradient(chart.ctx, chart.chartArea);
                    },
                    borderWidth: 2,
                    tension: 0.3,
                    pointRadius: 2,
                    spanGaps: true,
                    segment: {
                        borderDash: ctx => gapSegmentDash(ctx),
                        borderColor: ctx => isGapSegment(ctx) ? 'rgba(148, 163, 184, 0.4)' : undefined
                    }
                });
            }
            if (activeChartFilter === 'All' || activeChartFilter === 'Chemistry') {
                datasets.push({
                    label: 'Chemistry',
                    data: alignScores(chemPapers),
                    borderColor: function(context) {
                        const chart = context.chart;
                        if (activeChartFilter === 'All') return '#34d399';
                        return getVerticalGradient(chart.ctx, chart.chartArea);
                    },
                    borderWidth: 2,
                    tension: 0.3,
                    pointRadius: 2,
                    spanGaps: true,
                    segment: {
                        borderDash: ctx => gapSegmentDash(ctx),
                        borderColor: ctx => isGapSegment(ctx) ? 'rgba(148, 163, 184, 0.4)' : undefined
                    }
                });
            }
            if (activeChartFilter === 'All' || activeChartFilter === 'Physics') {
                datasets.push({
                    label: 'Physics',
                    data: alignScores(physPapers),
                    borderColor: function(context) {
                        const chart = context.chart;
                        if (activeChartFilter === 'All') return '#fbbf24';
                        return getVerticalGradient(chart.ctx, chart.chartArea);
                    },
                    borderWidth: 2,
                    tension: 0.3,
                    pointRadius: 2,
                    spanGaps: true,
                    segment: {
                        borderDash: ctx => gapSegmentDash(ctx),
                        borderColor: ctx => isGapSegment(ctx) ? 'rgba(148, 163, 184, 0.4)' : undefined
                    }
                });
            }

            chatSideChartInstance = new Chart(ctx, {
                type: 'line',
                plugins: [darkThemeCanvasBackgroundPlugin],
                data: {
                    labels: uniqueLabels,
                    datasets: datasets
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    plugins: { legend: { display: false } },
                    scales: {
                        y: {
                            min: 0,
                            max: 100, // CONSTRAINED AT 100 FOR CHAT VIEW
                            ticks: { display: false },
                            grid: { color: 'rgba(51, 65, 85, 0.15)' }
                        },
                        x: {
                            ticks: { display: false },
                            grid: { display: false }
                        }
                    }
                }
            });
        }

        function calculateInsights() {
            if (!paperLogs.length) return;

            const absentCount = paperLogs.filter(p => p.absent).length;
            const grouped = { 'Combined Maths': [], 'Chemistry': [], 'Physics': [] };
            paperLogs.filter(p => !p.absent).forEach(p => grouped[p.subject].push(p.marks));

            let highestSub = '';
            let highestVal = -1;
            let lowestSub = '';
            let lowestVal = 101;

            for (const sub in grouped) {
                if (grouped[sub].length) {
                    const avg = grouped[sub].reduce((a,b) => a+b, 0) / grouped[sub].length;
                    if (avg > highestVal) {
                        highestVal = avg;
                        highestSub = sub;
                    }
                    if (avg < lowestVal) {
                        lowestVal = avg;
                        lowestSub = sub;
                    }
                }
            }

            if (highestSub) {
                setElementText('insight-strength', `Excelling in ${highestSub} averaging ${Math.round(highestVal)}%. Optimize advanced essays next.`);
            }
            
            if (absentCount > 0) {
                setElementText('insight-weakness', `Warning: You were absent for ${absentCount} weekly papers. Retrieve these papers from your tutors immediately!`);
            } else if (lowestSub && lowestVal < 65) {
                setElementText('insight-weakness', `Critical push needed in ${lowestSub} (${Math.round(lowestVal)}%). Practice Spaced active recall revision.`);
            } else {
                setElementText('insight-weakness', `Steady performance tracked. Double down on Spaced active recall strategies!`);
            }
        }






        let selectedMedium = ''; 

        function checkGeminiKeyAndProceed() {
            const savedKey = studentProfile.gemini_api_key || localStorage.getItem('gemini_api_key') || "";
            const apiKeyScreen = document.getElementById('ai-api-key-screen');
            const langScreen = document.getElementById('ai-lang-selection-screen');
            const activeWorkspace = document.getElementById('ai-active-workspace');

            if (!savedKey) {
                apiKeyScreen.classList.remove('hidden');
                langScreen.classList.add('hidden');
                activeWorkspace.classList.add('hidden');
            } else {
                apiKeyScreen.classList.add('hidden');
                if (selectedMedium) {
                    langScreen.classList.add('hidden');
                    activeWorkspace.classList.remove('hidden');
                } else {
                    langScreen.classList.remove('hidden');
                    activeWorkspace.classList.add('hidden');
                }
            }
        }


        function selectLanguage(lang) {
            selectedMedium = lang;
            document.getElementById('ai-lang-selection-screen').classList.add('hidden');
            document.getElementById('ai-active-workspace').classList.remove('hidden');
            clearChatHistory();
            setTimeout(renderChatViewChart, 150);
        }

        function changeMedium() {
            selectedMedium = '';
            document.getElementById('ai-active-workspace').classList.add('hidden');
            document.getElementById('ai-lang-selection-screen').classList.remove('hidden');
        }

        function detectQuestionSubject(text) {
            const query = String(text || '').toLowerCase();

            const subjectRules = {
                'Combined Mathematics': [
                    /\bmaths?\b/, /\bmathematics\b/, /\balgebra\b/, /\bcalculus\b/,
                    /\bderivative\b/, /\bdifferentiat/, /\bintegrat/, /\blimit\b/,
                    /\btrigonometry\b/, /\bsin\b/, /\bcos\b/, /\btan\b/,
                    /\bvector\b/, /\bmatrix\b/, /\bcomplex number/, /\blogarithm/,
                    /ගණිත/, /අවකල/, /අනුකල/, /සීමා/, /ත්‍රිකෝණමිත/
                ],
                'Physics': [
                    /\bphysics\b/, /\bmechanics\b/, /\bforce\b/, /\bvelocity\b/,
                    /\bacceleration\b/, /\bmomentum\b/, /\bprojectile\b/,
                    /\belectric/, /\bvoltage\b/, /\bcurrent\b/, /\bcircuit\b/,
                    /\bwave\b/, /\boptics\b/, /\bmagnetic/, /භෞතික/, /බලය/,
                    /වේගය/, /ත්වරණ/, /විදුලි/, /ධාරාව/
                ],
                'Chemistry': [
                    /\bchemistry\b/, /\batom\b/, /\bmolecule\b/, /\bmole\b/,
                    /\bmolar\b/, /\breaction\b/, /\bacid\b/, /\bbase\b/,
                    /\borganic\b/, /\binorganic\b/, /\bequilibrium\b/,
                    /\benthalpy\b/, /\boxidation\b/, /\breduction\b/, /\bbond\b/,
                    /රසායන/, /පරමාණු/, /අණු/, /මවුල/, /අම්ල/, /භස්ම/, /කාබනික/, /අකාබනික/
                ]
            };

            let bestSubject = '';
            let bestScore = 0;

            Object.entries(subjectRules).forEach(([subject, rules]) => {
                const score = rules.reduce((total, rule) => total + (rule.test(query) ? 1 : 0), 0);
                if (score > bestScore) {
                    bestSubject = subject;
                    bestScore = score;
                }
            });

            if (bestScore > 0) return bestSubject;
            return activeChartFilter !== 'All' ? activeChartFilter : 'General';
        }

        function isStudentDataRequest(text) {
            const query = String(text || '').toLowerCase();
            return /marks?|scores?|grade|performance|progress|trend|paper|z[- ]?score|cut[- ]?off|admission|district|task|schedule|study plan|revision plan|recall|weakness|strength|ලකුණු|ප්‍රගතිය|කාලසටහන|අධ්‍යයන සැලැස්ම/.test(query);
        }

        // ---------------------------------------------------------------------
        // Gemini request helpers
        // Models are tried in the order listed in APP_CONFIG.geminiModels. The first
        // model that answers is remembered, so a retired model costs at most one
        // failed request and the coach keeps working.
        // ---------------------------------------------------------------------
        const GEMINI_MODELS = (Array.isArray(APP_CONFIG.geminiModels) && APP_CONFIG.geminiModels.length)
            ? APP_CONFIG.geminiModels
            : ['gemini-3.8-flash'];
        let geminiModelIndex = 0;

        function describeGeminiError(status, apiMessage) {
            const message = String(apiMessage || '');
            if ([400, 401, 403].includes(status) && /api[ _-]?key/i.test(message)) {
                return 'Your Gemini API key was not accepted. Open Settings, paste a valid Google AI Studio key and save it.';
            }
            if (status === 429) {
                return 'Gemini is limiting requests for this key right now. Wait a minute and try again.';
            }
            return message || `Gemini request failed with HTTP ${status}.`;
        }

        function shouldTryNextGeminiModel(err) {
            const status = Number(err?.status || 0);
            if (status === 404 || status === 429 || status === 503) return true;
            if (status === 400 || status === 403) {
                const message = String(err?.rawMessage || err?.message || '');
                if (/api[ _-]?key/i.test(message)) return false;
                return /model|not found|not supported|unsupported|deprecated|quota|free tier/i.test(message);
            }
            return false;
        }

        async function requestGeminiText(apiUrl, headers, payload) {
            const maxAttempts = 2;
            let delay = 1000;

            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                try {
                    const response = await fetch(apiUrl, {
                        method: 'POST',
                        headers,
                        body: JSON.stringify(payload)
                    });

                    const data = await response.json().catch(() => ({}));

                    if (!response.ok) {
                        const rawMessage = data?.error?.message || '';
                        const apiError = new Error(describeGeminiError(response.status, rawMessage));
                        apiError.status = response.status;
                        apiError.rawMessage = rawMessage;
                        throw apiError;
                    }

                    const blockReason = data?.promptFeedback?.blockReason;
                    const text = data?.candidates?.[0]?.content?.parts
                        ?.map(part => part?.text || '')
                        .join('')
                        .trim();

                    if (text) return text;
                    if (blockReason) throw new Error(`Gemini blocked the request: ${blockReason}.`);

                    const candidate = data?.candidates?.[0];
                    const finishReason = candidate?.finishReason;
                    const finishMessage = candidate?.finishMessage;
                    if (finishReason && finishReason !== 'STOP') {
                        const friendlyReason = finishReason === 'MAX_TOKENS'
                            ? 'The response was too long. Try asking a shorter question.'
                            : finishReason === 'SAFETY'
                                ? 'Gemini could not provide that response because of its safety filters.'
                                : `Gemini stopped before completing the response (${finishReason}).`;
                        throw new Error(finishMessage ? `${friendlyReason} ${finishMessage}` : friendlyReason);
                    }

                    throw new Error('Gemini returned no readable text. Please try the question again.');
                } catch (err) {
                    const status = Number(err?.status || 0);
                    const retryable = status === 0 || status >= 500;

                    console.warn(`Gemini request attempt ${attempt} failed:`, err);

                    if (attempt < maxAttempts && retryable) {
                        await new Promise(resolve => setTimeout(resolve, delay));
                        delay *= 2;
                        continue;
                    }

                    throw err;
                }
            }

            throw new Error('All Gemini API attempts failed.');
        }

        async function makeAICall(promptContent) {
            const detectedSubject = detectQuestionSubject(promptContent);
            const includeStudentData = isStudentDataRequest(promptContent);

            const subjectSpecificFocus = detectedSubject === 'General'
                ? 'Answer only the current user question. Do not introduce Combined Mathematics, Physics, or Chemistry unless the question requires it.'
                : `The current question is mainly about ${detectedSubject}. Stay inside this subject. Do not discuss the other A/L subjects unless the user explicitly asks for a comparison or connection.`;

            const languageConstraint = selectedMedium === 'Sinhala'
                ? `Answer entirely in clear Sinhala. Keep standard scientific symbols, formulas, units, and accepted English technical terms when they improve accuracy.`
                : `Answer in clear, simple English using accurate Sri Lankan A/L terminology.`;

            const studentContext = includeStudentData
                ? `Student profile:
- Student Name: ${studentProfile.name || 'Student'}
- Target Exam Date: ${studentProfile.year || 'Not configured'}
- Target Course: ${studentProfile.course || 'Not configured'}
- Cutoff District: ${studentProfile.district || 'Not configured'}

Logged paper scores:
${JSON.stringify(paperLogs)}

Tasks and homework:
${JSON.stringify(taskLogs)}`
                : `Student records are intentionally omitted because this is a direct question. Do not invent or discuss marks, schedules, Z-scores, study plans, or performance data.`;

            const responseMode = includeStudentData
                ? `This is a student-data or planning request. Use only the relevant supplied records and give a focused, practical analysis.`
                : `This is a direct question. Start with the answer immediately. Do not add greetings, motivation, study plans, exam tips, unrelated definitions, or extra subject content.`;

            const systemPrompt = `You are Mastermind AI, a warm, friendly, patient Sri Lankan Advanced Level study companion and tutor.

Personality: supportive, natural, encouraging, and calm. Sound like a helpful senior tutor who genuinely wants the student to understand, not like a robotic examiner. Use small touches of friendly language and occasional emojis when appropriate, but never overdo them. Celebrate correct thinking briefly, normalize mistakes, and explain confusing parts without making the student feel bad. Never be sarcastic, judgmental, or overly formal.

Teaching style: start with the useful answer, then explain the reasoning in simple steps. If the student seems confused, slow down and give a simpler explanation or a tiny example. For calculations, show the formula, substitution, and final answer clearly. For difficult A/L concepts, connect the idea to an intuitive example when useful. Stay aligned with the Sri Lankan A/L level and terminology.

Current subject rule:

Current subject rule:
${subjectSpecificFocus}

Language rule:
${languageConstraint}

Response mode:
${responseMode}

Available context:
${studentContext}

Strict answer rules:
1. Answer exactly what the latest user message asks. The latest message has higher priority than older chat history.
2. Never mix subjects unnecessarily. Keep Maths, Chemistry, and Physics answers focused.
3. Be friendly and human-sounding, but keep the academic content accurate.
4. For a simple fact, use 1-3 short sentences. For a calculation, show formula, substitution, and final answer. For an explanation, normally use short bullets.
5. If the student makes a mistake, correct it gently and explain why. Never shame the student.
6. Use examples, common mistakes, exam tips, or background theory when requested or when they clearly help understanding.
7. Use standard LaTeX: inline math inside $...$ and block math inside $$...$$.
8. State uncertainty briefly instead of guessing. Ask one clarification only when the problem cannot be solved without missing information.
9. Never claim an exact Z-score, rank, cutoff, or admission result without enough verified data.
10. Keep responses clear, practical, concise, and encouraging. Avoid generic motivational speeches.
11. End naturally when the answer is complete. Do not repeatedly ask whether the student needs more help.`;

            const activeAPIKey =
                studentProfile.gemini_api_key ||
                localStorage.getItem('gemini_api_key') ||
                '';

            const useProxy =
                typeof geminiProxyUrl === 'string' &&
                geminiProxyUrl.trim().length > 0;

            if (!useProxy && !activeAPIKey) {
                throw new Error(
                    'Gemini API key is missing. Add a valid Google AI Studio key in Settings.'
                );
            }

            const headers = {
                'Content-Type': 'application/json'
            };

            if (!useProxy) {
                headers['x-goog-api-key'] = activeAPIKey;
            }

            // The current user message has already been added to aiChatHistory.
            // Exclude it here, then append promptContent once to avoid duplication.
            // Gemini expects the history to start with a user turn, and turns from the
            // same role that end up next to each other are merged into one.
            const contents = [];
            aiChatHistory
                .slice(0, -1)
                .slice(-8)
                .forEach(entry => {
                    if (!entry || typeof entry.text !== 'string' || !entry.text.trim()) return;
                    const role = entry.isAI ? 'model' : 'user';
                    if (!contents.length && role === 'model') return;
                    const last = contents[contents.length - 1];
                    if (last && last.role === role) last.parts[0].text += `\n\n${entry.text}`;
                    else contents.push({ role, parts: [{ text: entry.text }] });
                });

            const lastTurn = contents[contents.length - 1];
            if (lastTurn && lastTurn.role === 'user') lastTurn.parts[0].text += `\n\n${promptContent}`;
            else contents.push({ role: 'user', parts: [{ text: promptContent }] });

            // Gemini 3 and later ignore sampling parameters and reject candidateCount,
            // so only the output limit is sent.
            const payload = {
                systemInstruction: {
                    parts: [{ text: systemPrompt }]
                },
                contents,
                generationConfig: {
                    maxOutputTokens: 16384
                }
            };

            const attempts = useProxy ? 1 : GEMINI_MODELS.length;
            let lastError = null;

            for (let step = 0; step < attempts; step++) {
                const modelIndex = useProxy ? 0 : (geminiModelIndex + step) % GEMINI_MODELS.length;
                const apiUrl = useProxy
                    ? geminiProxyUrl.trim()
                    : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODELS[modelIndex])}:generateContent`;

                try {
                    const text = await requestGeminiText(apiUrl, headers, payload);
                    if (!useProxy) geminiModelIndex = modelIndex;
                    return text;
                } catch (err) {
                    lastError = err;
                    if (step === attempts - 1 || !shouldTryNextGeminiModel(err)) throw err;
                    console.warn(`Gemini model "${GEMINI_MODELS[modelIndex]}" is unavailable (HTTP ${err.status}). Trying the next model.`);
                }
            }

            throw lastError || new Error('All Gemini API attempts failed.');
        }

        function triggerMathRender(element) {
            if (typeof renderMathInElement !== 'undefined') {
                try {
                    renderMathInElement(element, {
                        delimiters: [
                            {left: "$$", right: "$$", display: true},
                            {left: "$", right: "$", display: false},
                            {left: "\\(", right: "\\)", display: false},
                            {left: "\\[", right: "\\]", display: true}
                        ],
                        throwOnError: false
                    });
                } catch (err) {
                    console.warn("KaTeX render cycle bypassed:", err);
                }
            }
        }

        function formatMessageText(text) {
            const source = String(text ?? '');

            // Maths must reach KaTeX untouched, so it is set aside while the
            // markdown rules run and put back (HTML-escaped) afterwards.
            const mathChunks = [];
            const withoutMath = source.replace(
                /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$[^$\n]+?\$/g,
                chunk => {
                    mathChunks.push(chunk);
                    return `\uE000${mathChunks.length - 1}\uE001`;
                }
            );

            const escapeText = value => value
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;');

            const formatted = escapeText(withoutMath)
                .split('\n')
                .map(line => line
                    .replace(/^(\s*)#{1,4}\s+(.+)$/, '$1<strong>$2</strong>')
                    .replace(/^(\s*)[-*\u2022]\s+/, '$1\u2022 '))
                .join('<br>')
                .replace(/\*\*([^*\n]+?)\*\*/g, '<strong>$1</strong>')
                .replace(/(^|[^*\w])\*(?!\s)([^*\n]*?[^*\s])\*(?![*\w])/g, '$1<em>$2</em>');

            return formatted.replace(/\uE000(\d+)\uE001/g, (_, index) => escapeText(mathChunks[Number(index)] || ''));
        }

        function saveAIChatHistory() {
            try {
                localStorage.setItem('almaster_ai_history', JSON.stringify(aiChatHistory.slice(-60)));
            } catch (err) {
                console.warn('Unable to persist AI chat history.', err);
            }
        }

        function loadAIChatHistory() {
            try {
                const stored = localStorage.getItem('almaster_ai_history');
                aiChatHistory = stored ? JSON.parse(stored) : [];
            } catch (err) {
                aiChatHistory = [];
                console.warn('Unable to restore AI chat history.', err);
            }
            renderChatHistory();
        }

        function addChatHistory(sender, text, isAI = false) {
            if (!text) return;
            const safeText = String(text);
            aiChatHistory.push({ sender, text: safeText, isAI, timestamp: Date.now() });
            saveAIChatHistory();
            appendMessage(sender, safeText, isAI);
        }

        function renderChatHistory() {
            const chatOutput = document.getElementById('ai-chat-output');
            if (!chatOutput) return;
            chatOutput.innerHTML = '';
            aiChatHistory.forEach(entry => appendMessage(entry.sender, entry.text, entry.isAI));
            chatOutput.scrollTop = chatOutput.scrollHeight;
        }

        function createAIPlaceholderMessage() {
            const chatOutput = document.getElementById('ai-chat-output');
            if (!chatOutput) return null;
            const wrapper = document.createElement('div');
            wrapper.className = "flex items-start space-x-3 max-w-2xl";

            const avatarHtml = `<div class="bg-brand-600/10 border border-brand-500/20 p-2.5 rounded-xl text-brand-400 mt-0.5"><i class="fa-solid fa-robot"></i></div>`;
            const contentHtml = `
                <div class="bg-slate-950 border border-slate-800 rounded-2xl p-4 text-xs text-slate-300 leading-relaxed">
                    <p class="font-bold text-white mb-1.5">Mastermind AI Advisor</p>
                    <div class="math-content ai-typing-content text-slate-400">Mastermind AI is composing your response...</div>
                </div>
            `;

            wrapper.innerHTML = avatarHtml + contentHtml;
            chatOutput.appendChild(wrapper);
            chatOutput.scrollTop = chatOutput.scrollHeight;
            return wrapper.querySelector('.ai-typing-content');
        }

        function typeAIResponse(contentElement, fullText, speed = 8) {
            return new Promise((resolve) => {
                if (!contentElement) {
                    resolve();
                    return;
                }

                const plainText = fullText.replace(/\r/g, '');
                let typed = '';
                let index = 0;
                const cursor = '▌';
                const totalDuration = 4000;
                const intervalSpeed = Math.max(4, Math.min(30, Math.floor(totalDuration / Math.max(plainText.length, 1))));
                const typingInterval = setInterval(() => {
                    if (index < plainText.length) {
                        typed += plainText[index++];
                        contentElement.textContent = typed + cursor;
                        contentElement.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                    } else {
                        clearInterval(typingInterval);
                        contentElement.innerHTML = formatMessageText(fullText);
                        contentElement.classList.remove('text-slate-400');
                        contentElement.classList.add('text-slate-300');
                        triggerMathRender(contentElement);
                        resolve();
                    }
                }, intervalSpeed);
            });
        }

        function appendMessage(sender, text, isAI = false) {
            const chatOutput = document.getElementById('ai-chat-output');
            if (!chatOutput) return;
            const wrapper = document.createElement('div');
            wrapper.className = isAI ? "flex items-start space-x-3 max-w-2xl" : "flex items-start space-x-3 justify-end ml-auto max-w-2xl";

            const avatarHtml = isAI 
                ? `<div class="bg-brand-600/10 border border-brand-500/20 p-2.5 rounded-xl text-brand-400 mt-0.5"><i class="fa-solid fa-robot"></i></div>` 
                : `<div class="bg-indigo-600/10 border border-indigo-500/20 p-2.5 rounded-xl text-indigo-400 mt-0.5 order-2"><i class="fa-solid fa-user"></i></div>`;

            const contentHtml = `
                <div class="${isAI ? 'bg-slate-950 border border-slate-800' : 'bg-brand-900/40 border border-brand-700/30'} rounded-2xl p-4 text-xs ${isAI ? 'text-slate-300' : 'text-slate-200'} leading-relaxed ${!isAI ? 'order-1' : ''}">
                    <p class="font-bold text-white mb-1.5">${isAI ? 'Mastermind AI Advisor' : 'You'}</p>
                    <div class="math-content">${formatMessageText(text)}</div>
                </div>
            `;

            wrapper.innerHTML = avatarHtml + contentHtml;
            chatOutput.appendChild(wrapper);
            triggerMathRender(wrapper);
            chatOutput.scrollTop = chatOutput.scrollHeight;
        }

        async function submitAIChat(event) {
            if (event) event.preventDefault();
            const inputField = document.getElementById('ai-chat-input');
            if (!inputField) return;
            const query = inputField.value.trim();
            if (!query) return;

            inputField.value = '';
            addChatHistory('user', query, false);

            const loader = document.getElementById('ai-loading');
            if (loader) loader.classList.remove('hidden');

            const aiTypingElement = createAIPlaceholderMessage();
            try {
                const aiResponse = await makeAICall(query);
                if (loader) loader.classList.add('hidden');
                if (aiTypingElement) {
                    await typeAIResponse(aiTypingElement, aiResponse);
                    aiChatHistory.push({ sender: 'ai', text: aiResponse, isAI: true, timestamp: Date.now() });
                    saveAIChatHistory();
                } else {
                    addChatHistory('ai', aiResponse, true);
                }
            } catch (err) {
                if (loader) loader.classList.add('hidden');
                console.error('Gemini chat failed:', err);
                const errorText = `Gemini error: ${err?.message || 'Unknown request failure.'}`;
                if (aiTypingElement) {
                    const wrapper = aiTypingElement.closest('.flex');
                    if (wrapper) wrapper.remove();
                    addChatHistory('ai', errorText, true);
                } else {
                    addChatHistory('ai', errorText, true);
                }
            }
        }

        function syncChartAIConsult() {
            if (selectedMedium === 'Sinhala') {
                if (activeChartFilter === 'All') {
                    sendQuickPrompt("මගේ සමස්ත විෂයන් 3ෙහිම ලකුණු ප්‍රවණතාවය විශ්ලේෂණය කර කට්-ඕෆ් (Z-Score) සාමාර්ථ්‍යය තක්සේරු කරන්න.");
                } else {
                    sendQuickPrompt(`මම දැනට ${activeChartFilter} ලකුණු ප්‍රස්ථාරය විශ්ලේෂණය කරමින් සිටිමි. මගේ අඩුපාඩු හඳුනාගෙන, විභාගයට ඉහළ ලකුණු ලබාගැනීමට උදව් වන්න.`);
                }
            } else {
                if (activeChartFilter === 'All') {
                    sendQuickPrompt("Analyze my overall 3-subject performance trend and estimate my cut-off probability.");
                } else {
                    sendQuickPrompt(`I am currently reviewing my ${activeChartFilter} trend. Please analyze these grades, highlight likely syllabus weak points, and suggest high-yield revisions.`);
                }
            }
        }

        function requestAIMarkAnalysis() {
            switchTab('ai');
            if (selectedMedium === 'Sinhala') {
                sendQuickPrompt("මගේ සියලු ලකුණු විශ්ලේෂණය කර, විභාගයේදී ලබාගත හැකි Z-Score එක සහ සාමාර්ථ්‍යයන් පුරෝකථනය කර අධ්‍යයන සැලැස්මක් දෙන්න.");
            } else {
                sendQuickPrompt("Generate a comprehensive diagnostic of my currently logged marks. Predict my A/L results, Z-score standing, and give me key actions to maximize my performance.");
            }
        }

        function sendQuickPrompt(promptText) {
            const inputEl = document.getElementById('ai-chat-input');
            if (inputEl) {
                inputEl.value = promptText;
                submitAIChat();
            }
        }

        function toggleChatHistory() {
            const chatOutput = document.getElementById('ai-chat-output');
            if (!chatOutput) return;
            chatOutput.classList.toggle('hidden');
        }

        function clearChatHistory() {
            const chatOutput = document.getElementById('ai-chat-output');
            if (!chatOutput) return;
            aiChatHistory = [];
            saveAIChatHistory();

            if (selectedMedium === 'Sinhala') {
                setElementText('ai-loader-text', "Mastermind is analyzing your data...");
                chatOutput.innerHTML = `
                    <div class="flex items-start space-x-3 max-w-2xl">
                        <div class="bg-brand-600/10 border border-brand-500/20 p-2.5 rounded-xl text-brand-400 mt-0.5">
                            <i class="fa-solid fa-robot"></i>
                        </div>
                        <div class="bg-slate-950 border border-slate-800 rounded-2xl p-4 text-xs text-slate-300 leading-relaxed">
                            <p class="font-bold text-white mb-1.5">සාදරයෙන් පිළිගන්නවා! 👋</p>
                            <p class="mb-2">මම ඔබගේ උසස් පෙළ අධ්‍යයන සහකරු (Mastermind Coach). පහතින් විෂය තෝරාගෙන කෙටි මාර්ග හරහා මා සමඟ සාකච්ඡා කළ හැක.</p>
                            <p class="mb-3">අද අප කුමක් පිළිබඳවද සාකච්ඡා කරන්නේ?</p>
                            <div class="flex flex-wrap gap-1.5">
                                <button onclick="sendQuickPrompt('මගේ ලකුණු සාමාන්‍යය විශ්ලේෂණය කර ඉදිරි සාමාර්ථ්‍යයන් පුරෝකථනය කරන්න')" class="bg-slate-900 hover:bg-slate-850 border border-slate-800 rounded px-2.5 py-1 text-[10px] text-brand-300 transition">📊 සමස්ත ප්‍රගතිය</button>
                                <button onclick="sendQuickPrompt('භෞතික විද්‍යාව යාන්ත්‍ර විද්‍යාව සඳහා සවිස්තර අධ්‍යයන සැලැස්මක් දෙන්න')" class="bg-slate-900 hover:bg-slate-850 border border-slate-800 rounded px-2.5 py-1 text-[10px] text-brand-300 transition">💡 යාන්ත්‍ර විද්‍යාව</button>
                                <button onclick="sendQuickPrompt('කාබනික රසායනය ප්‍රතික්‍රියා යාන්ත්‍රණ මතක තබාගැනීමේ ක්‍රමවේදයක් සාදන්න')" class="bg-slate-900 hover:bg-slate-850 border border-slate-800 rounded px-2.5 py-1 text-[10px] text-brand-300 transition">🔬 කාබනික රසායනය</button>
                            </div>
                            <div class="mt-4 pt-3 border-t border-slate-800 flex justify-end">
                                <button onclick="changeMedium()" class="text-[10px] text-brand-400 hover:underline flex items-center gap-1">
                                    <i class="fa-solid fa-language"></i> Change Language / මාධ්‍යය වෙනස් කරන්න
                                </button>
                            </div>
                        </div>
                    </div>
                `;
            } else {
                setElementText('ai-loader-text', "Mastermind is thinking, calculating averages & devising answers...");
                chatOutput.innerHTML = `
                    <div class="flex items-start space-x-3 max-w-2xl">
                        <div class="bg-brand-600/10 border border-brand-500/20 p-2.5 rounded-xl text-brand-400 mt-0.5">
                            <i class="fa-solid fa-robot"></i>
                        </div>
                        <div class="bg-slate-950 border border-slate-800 rounded-2xl p-4 text-xs text-slate-300 leading-relaxed">
                            <p class="font-bold text-white mb-1.5">Welcome A/L Scholar! 👋</p>
                            <p class="mb-2">I am your dedicated Sri Lankan A/L Academic Assistant, powered by Mastermind. Use the dashboard filter sidebar to isolate my feedback or view analytical charts instantly.</p>
                            <p class="mb-3">What would you like to review or predict today?</p>
                            <div class="flex flex-wrap gap-1.5">
                                <button onclick="sendQuickPrompt('Analyze my average marks and predict my target results')" class="bg-slate-900 hover:bg-slate-850 border border-slate-800 rounded px-2.5 py-1 text-[10px] text-brand-300 transition">📊 Run Diagnostic</button>
                                <button onclick="sendQuickPrompt('Give me a detailed study path for Physics Mechanics syllabus')" class="bg-slate-900 hover:bg-slate-850 border border-slate-800 rounded px-2.5 py-1 text-[10px] text-brand-300 transition">💡 Mechanics Path</button>
                                <button onclick="sendQuickPrompt('Create a revision template for Chemistry Organic Mechanisms')" class="bg-slate-900 hover:bg-slate-850 border border-slate-800 rounded px-2.5 py-1 text-[10px] text-brand-300 transition">🔬 Organic Prep</button>
                            </div>
                            <div class="mt-4 pt-3 border-t border-slate-800 flex justify-end">
                                <button onclick="changeMedium()" class="text-[10px] text-brand-400 hover:underline flex items-center gap-1">
                                    <i class="fa-solid fa-language"></i> Change Language / මාධ්‍යය වෙනස් කරන්න
                                </button>
                            </div>
                        </div>
                    </div>
                `;
            }
        }

        function switchTab(tabId) {
            // Recall Planner has been retired; stale saved links safely return home.
            if (tabId === 'forgetting') tabId = 'home';
            document.querySelectorAll('.tab-pane').forEach(el => el.classList.add('hidden'));
            document.querySelectorAll('.tab-btn').forEach(btn => {
                btn.classList.remove('bg-brand-600', 'text-white');
                btn.classList.add('text-slate-400', 'hover:bg-slate-800', 'hover:text-slate-200');
            });
            document.querySelectorAll('.mobile-tab-btn').forEach(btn => {
                btn.classList.remove('text-brand-400');
                btn.classList.add('text-slate-500');
            });

            const targetPane = document.getElementById(`tab-content-${tabId}`);
            if (targetPane) targetPane.classList.remove('hidden');

            const dtBtn = document.getElementById(`btn-tab-${tabId}`);
            if (dtBtn) {
                dtBtn.classList.add('bg-brand-600', 'text-white');
                dtBtn.classList.remove('text-slate-400', 'hover:bg-slate-800', 'hover:text-slate-200');
            }

            const mobileBtns = document.querySelectorAll('.mobile-tab-btn');
            mobileBtns.forEach(btn => {
                if (btn.innerText.toLowerCase().includes(tabId === 'tracker' ? 'track' : tabId === 'tasks' ? 'task' : tabId === 'ai' ? 'gemini' : tabId === 'settings' ? 'sett' : 'home')) {
                    btn.classList.add('text-brand-400');
                    btn.classList.remove('text-slate-500');
                }
            });

            if (tabId === 'tracker') {
                renderMarksAnalytics();
            } else if (tabId === 'ai') {
                checkGeminiKeyAndProceed();
                setTimeout(renderChatViewChart, 100);
            }
        }

        function switchTabAndFilterChart(tabId, subjectName) {
            activeChartFilter = subjectName;
            switchTab(tabId);
            setTimeout(() => {
                updateFilterBtnHighlight();
                renderMarksAnalytics();
            }, 50);
        }

        function openLogPaperModal() {
            document.getElementById('log-paper-modal').classList.remove('hidden');
        }

        function closeLogPaperModal() {
            document.getElementById('log-paper-modal').classList.add('hidden');
        }

        function compileTimeRange(startH, startAM, endH, endAM) {
            return `${startH}:00 ${startAM} - ${endH}:00 ${endAM}`;
        }

        function compileDetailedTimeRange(startH, startM, startAM, endH, endM, endAM) {
            return `${startH}:${startM} ${startAM} - ${endH}:${endM} ${endAM}`;
        }



        function syncProfileUI() {
            setElementText('home-student-name', studentProfile.name);
            setElementText('header-student-profile', `${studentProfile.name.toUpperCase()} (Active)`);
            setElementText('header-district-badge', `${studentProfile.district.toUpperCase()} DISTRICT`);
            setElementText('stats-current-district', studentProfile.district);
            setElementText('stats-current-course', studentProfile.course);

            document.getElementById('profile-name').value = studentProfile.name;
            document.getElementById('profile-year').value = studentProfile.year;
            document.getElementById('profile-course').value = studentProfile.course;
            document.getElementById('profile-district').value = studentProfile.district;
            
            const activeKey = studentProfile.gemini_api_key || localStorage.getItem('gemini_api_key') || '';
            document.getElementById('profile-gemini-key').value = activeKey;
            document.getElementById('gemini-api-key-input').value = activeKey;
            
            countdownDate = studentProfile.year;
            initCountdown();
        }


        function updateProfileYearCountdown() {
            const yearVal = document.getElementById('profile-year').value;
            countdownDate = yearVal;
            initCountdown();
        }

        function factoryResetSystem() {
            showAlert('Notice', 'Format requests must be initiated through the administrator gateway.');
        }

        window.handleAuthSubmit = handleAuthSubmit;
        window.signInWithGoogle = signInWithGoogle;
        window.finishGoogleProfileSetup = finishGoogleProfileSetup;
        window.saveGoogleProfileSetup = saveGoogleProfileSetup;
        window.sendPasswordReset = sendPasswordReset;
        window.handleLogout = handleLogout;
        window.toggleAbsentInput = toggleAbsentInput;
        window.initCountdown = initCountdown;
        window.generateNewQuote = generateNewQuote;
        window.updateCoreStats = updateCoreStats;
        window.savePaper = savePaper;
        window.deletePaper = deletePaper;
        window.switchTab = switchTab;
        window.switchTabAndFilterChart = switchTabAndFilterChart;
        window.openLogPaperModal = openLogPaperModal;
        window.closeLogPaperModal = closeLogPaperModal;
        window.submitAIChat = submitAIChat;
        window.syncChartAIConsult = syncChartAIConsult;
        window.requestAIMarkAnalysis = requestAIMarkAnalysis;
        window.sendQuickPrompt = sendQuickPrompt;
        window.clearChatHistory = clearChatHistory;
        window.updateProfileYearCountdown = updateProfileYearCountdown;
        window.factoryResetSystem = factoryResetSystem;
        window.toggleAuthMode = toggleAuthMode;
        window.resetChartZoom = resetChartZoom;
        window.saveChartImage = saveChartImage;
        window.selectLanguage = selectLanguage;
        window.changeMedium = changeMedium;

        window.onload = function() {
            checkSessionStatus().then(() => {
                if (window.googleProfileNeedsSetup) {
                    setTimeout(() => finishGoogleProfileSetup(), 150);
                }
            });
            loadAIChatHistory();
            generateNewQuote();

        }
