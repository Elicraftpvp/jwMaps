/**
 * Helper compartilhado para otimização mobile (9:16) do Drag-and-Drop:
 * - Alça dedicada (.drag-handle)
 * - Auto-scroll suave por borda via requestAnimationFrame
 * - Pausa da auto-ocultação da navbar do Controle durante o arraste
 * - Contadores de mapas por card, busca instantânea e barra de disponíveis retrátil/fixa
 */
(function (global) {
    let autoScrollRaf = null;
    let pointerY = null;
    let isDragging = false;

    function notifyParentDragState(dragging) {
        try {
            if (window.parent && window.parent !== window) {
                window.parent.postMessage(
                    { type: 'jwmaps-drag-state', dragging: Boolean(dragging) },
                    window.location.origin
                );
            }
        } catch (_) {
            // Ignora
        }
    }

    function onPointerTrack(e) {
        if (!isDragging) return;
        if (e.touches && e.touches.length > 0) {
            pointerY = e.touches[0].clientY;
        } else if (typeof e.clientY === 'number') {
            pointerY = e.clientY;
        }
    }

    function tickAutoScroll() {
        if (!isDragging) return;
        if (pointerY !== null) {
            const vh = window.innerHeight || document.documentElement.clientHeight;
            const zone = vh * 0.15;
            if (pointerY < zone) {
                const factor = Math.max(0.3, (zone - pointerY) / zone);
                window.scrollBy(0, -Math.round(14 * factor + 4));
            } else if (pointerY > vh - zone) {
                const factor = Math.max(0.3, (pointerY - (vh - zone)) / zone);
                window.scrollBy(0, Math.round(14 * factor + 4));
            }
        }
        autoScrollRaf = window.requestAnimationFrame(tickAutoScroll);
    }

    function startAutoScroll() {
        isDragging = true;
        notifyParentDragState(true);
        window.addEventListener('touchmove', onPointerTrack, { passive: true });
        window.addEventListener('pointermove', onPointerTrack, { passive: true });
        window.addEventListener('dragover', onPointerTrack, { passive: true });
        if (!autoScrollRaf) {
            autoScrollRaf = window.requestAnimationFrame(tickAutoScroll);
        }
    }

    function stopAutoScroll() {
        isDragging = false;
        pointerY = null;
        notifyParentDragState(false);
        window.removeEventListener('touchmove', onPointerTrack);
        window.removeEventListener('pointermove', onPointerTrack);
        window.removeEventListener('dragover', onPointerTrack);
        if (autoScrollRaf) {
            window.cancelAnimationFrame(autoScrollRaf);
            autoScrollRaf = null;
        }
    }

    function isTouchDevice() {
        return window.innerWidth < 768 || ('ontouchstart' in window) || (navigator.maxTouchPoints > 0);
    }

    function getSortableOptions(customOpts = {}) {
        const userOnStart = customOpts.onStart;
        const userOnEnd = customOpts.onEnd;

        return {
            ...customOpts,
            handle: isTouchDevice() ? '.drag-handle' : (customOpts.handle || undefined),
            forceFallback: false,
            scroll: false,
            onStart: function (evt) {
                startAutoScroll();
                if (typeof userOnStart === 'function') userOnStart.call(this, evt);
            },
            onEnd: function (evt) {
                stopAutoScroll();
                updateAllCounts();
                if (typeof userOnEnd === 'function') userOnEnd.call(this, evt);
            }
        };
    }

    function ensureHandleOnBadge(badgeEl) {
        if (!badgeEl || badgeEl.querySelector('.drag-handle')) return;
        const handle = document.createElement('span');
        handle.className = 'drag-handle';
        handle.setAttribute('aria-label', 'Arrastar');
        handle.innerHTML = '<i class="fas fa-grip-vertical"></i>';
        badgeEl.insertBefore(handle, badgeEl.firstChild);
    }

    function ensureHandlesIn(root = document) {
        root.querySelectorAll('.mapa-item').forEach(ensureHandleOnBadge);
    }

    function updateAllCounts(root = document) {
        root.querySelectorAll('.planilha-dirigentes-table tbody tr, .planilha-grupos-table tbody tr').forEach(tr => {
            const firstTd = tr.querySelector('td:first-child');
            const dropContainer = tr.querySelector('.mapas-dirigente-container, .mapas-grupo-container');
            if (!firstTd || !dropContainer) return;

            const count = dropContainer.querySelectorAll('.mapa-item').length;
            let badge = firstTd.querySelector('.board-count-badge');
            if (!badge) {
                badge = document.createElement('span');
                badge.className = 'badge bg-light text-secondary border board-count-badge ms-2';
                firstTd.appendChild(badge);
            }
            badge.textContent = `${count} ${count === 1 ? 'mapa' : 'mapas'}`;
        });
    }

    function initFilterBar(containerSelector, options = {}) {
        const container = typeof containerSelector === 'string'
            ? document.querySelector(containerSelector)
            : containerSelector;
        if (!container) return;

        container.innerHTML = `
            <div class="input-group input-group-sm mb-3 board-search-bar">
                <span class="input-group-text bg-white"><i class="fas fa-search text-muted"></i></span>
                <input type="text" class="form-control" id="board-filter-input" placeholder="${options.placeholder || 'Buscar dirigente, grupo ou mapa...'}">
                <button class="btn btn-outline-secondary d-none" type="button" id="board-filter-clear" aria-label="Limpar busca">
                    <i class="fas fa-times"></i>
                </button>
            </div>
        `;

        const input = container.querySelector('#board-filter-input');
        const clearBtn = container.querySelector('#board-filter-clear');

        const applyFilter = () => {
            const term = input.value.trim().toLowerCase();
            clearBtn.classList.toggle('d-none', term === '');

            document.querySelectorAll('.planilha-dirigentes-table tbody tr, .planilha-grupos-table tbody tr').forEach(tr => {
                if (!tr.querySelector('.mapas-dirigente-container, .mapas-grupo-container')) return;
                if (term === '') {
                    tr.classList.remove('d-none');
                    return;
                }
                const text = tr.textContent.toLowerCase();
                tr.classList.toggle('d-none', !text.includes(term));
            });

            document.querySelectorAll('#lista-mapas-disponiveis .mapa-item').forEach(item => {
                if (term === '') {
                    item.classList.remove('d-none');
                } else {
                    item.classList.toggle('d-none', !item.textContent.toLowerCase().includes(term));
                }
            });
        };

        input.addEventListener('input', applyFilter);
        clearBtn.addEventListener('click', () => {
            input.value = '';
            applyFilter();
            input.focus();
        });
    }

    function enhanceDisponiveisCard(cardEl, storageKey = 'jwmaps_disp_collapsed') {
        if (!cardEl || cardEl.dataset.enhanced === '1') return;
        cardEl.dataset.enhanced = '1';

        const header = cardEl.querySelector('.card-header');
        const body = cardEl.querySelector('#lista-mapas-disponiveis');
        if (!header || !body) return;

        header.classList.add('d-flex', 'justify-content-between', 'align-items-center', 'flex-wrap', 'gap-2');

        const controls = document.createElement('div');
        controls.className = 'd-flex align-items-center gap-1';
        controls.innerHTML = `
            <button type="button" class="btn btn-sm btn-outline-success btn-pin-disp" title="Fixar no topo">
                <i class="fas fa-thumbtack"></i>
            </button>
            <button type="button" class="btn btn-sm btn-outline-secondary btn-toggle-disp" title="Recolher/Expandir">
                <i class="fas fa-chevron-up"></i>
            </button>
        `;
        header.appendChild(controls);

        const btnPin = controls.querySelector('.btn-pin-disp');
        const btnToggle = controls.querySelector('.btn-toggle-disp');

        if (sessionStorage.getItem(storageKey) === '1') {
            body.classList.add('d-none');
            btnToggle.innerHTML = '<i class="fas fa-chevron-down"></i>';
        }

        btnToggle.addEventListener('click', () => {
            const collapsed = body.classList.toggle('d-none');
            sessionStorage.setItem(storageKey, collapsed ? '1' : '0');
            btnToggle.innerHTML = collapsed ? '<i class="fas fa-chevron-down"></i>' : '<i class="fas fa-chevron-up"></i>';
        });

        btnPin.addEventListener('click', () => {
            const pinned = cardEl.classList.toggle('board-disp-sticky');
            btnPin.classList.toggle('active', pinned);
        });
    }

    function showErrorToast(message) {
        let banner = document.getElementById('board-error-banner');
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'board-error-banner';
            banner.className = 'alert alert-danger shadow-sm position-fixed bottom-0 end-0 m-3';
            banner.style.zIndex = '1060';
            banner.style.maxWidth = '360px';
            document.body.appendChild(banner);
        }
        banner.innerHTML = `<i class="fas fa-exclamation-triangle me-2"></i><span></span>`;
        banner.querySelector('span').textContent = message;
        banner.classList.remove('d-none');
    }

    global.BoardMobileHelper = {
        getSortableOptions,
        ensureHandleOnBadge,
        ensureHandlesIn,
        updateAllCounts,
        initFilterBar,
        enhanceDisponiveisCard,
        showErrorToast,
        startAutoScroll,
        stopAutoScroll
    };
})(window);
