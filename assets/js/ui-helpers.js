/* ============================================================================
   Shared UI helpers: alert modal, password toggle
   ============================================================================ */

function showAlert(title, message) {
            const modal = document.getElementById('custom-alert-modal');
            const titleEl = document.getElementById('alert-title');
            const msgEl = document.getElementById('alert-message');
            if (modal && titleEl && msgEl) {
                titleEl.innerText = title;
                msgEl.innerText = message;
                modal.classList.remove('hidden');
            }
        }

        function closeAlertModal() {
            const modal = document.getElementById('custom-alert-modal');
            if (modal) {
                modal.classList.add('hidden');
            }
        }

        window.showAlert = showAlert;
        window.closeAlertModal = closeAlertModal;

        function togglePasswordVisibility(inputId, iconId) {
            const field = document.getElementById(inputId);
            const icon = document.getElementById(iconId);
            if (!field || !icon) return;

            if (field.type === 'password') {
                field.type = 'text';
                icon.classList.remove('fa-eye');
                icon.classList.add('fa-eye-slash');
            } else {
                field.type = 'password';
                icon.classList.remove('fa-eye-slash');
                icon.classList.add('fa-eye');
            }
        }
