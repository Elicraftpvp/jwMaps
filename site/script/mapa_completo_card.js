/**
 * Componente reutilizável: Card retrátil com preview de Mapa_Completo.png
 * e modal em tela cheia com Zoom/Pan (ImageZoomViewer).
 */
(function (global) {
    const STORAGE_KEY = 'jwmaps_mapa_completo_collapsed';

    function ensureModal(imageUrl) {
        if (document.getElementById('mapaCompletoModal')) {
            return document.getElementById('mapaCompletoModal');
        }

        const modalWrapper = document.createElement('div');
        modalWrapper.innerHTML = `
            <div class="modal fade" id="mapaCompletoModal" tabindex="-1" aria-hidden="true">
                <div class="modal-dialog modal-fullscreen">
                    <div class="modal-content bg-black">
                        <div class="modal-header border-0 text-white" style="position:absolute; top:0; left:0; width:100%; background:rgba(0,0,0,0.65); z-index:9999; padding:12px 20px;">
                            <h5 class="modal-title mb-0"><i class="fas fa-map me-2"></i>Mapa Geral dos Territórios</h5>
                            <button type="button" class="btn-close btn-close-white" data-bs-dismiss="modal" aria-label="Fechar"></button>
                        </div>
                        <div class="modal-body p-0 d-flex justify-content-center align-items-center bg-black" id="mapa-completo-zoom-body" style="height: 100vh;">
                            <img id="mapa-completo-modal-img" src="${imageUrl}" alt="Mapa Geral dos Territórios" style="max-width:100%; max-height:100%; object-fit:contain;">
                        </div>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(modalWrapper.firstElementChild);

        const modalEl = document.getElementById('mapaCompletoModal');
        if (typeof global.ImageZoomViewer === 'function') {
            const viewer = new global.ImageZoomViewer('#mapa-completo-zoom-body');
            modalEl.addEventListener('show.bs.modal', () => viewer.reset(false));
            modalEl.addEventListener('hidden.bs.modal', () => viewer.reset(false));
        }
        return modalEl;
    }

    function initMapaCompletoCard(containerSelector, options = {}) {
        const container = typeof containerSelector === 'string'
            ? document.querySelector(containerSelector)
            : containerSelector;
        if (!container) return;

        const imageUrl = options.imageUrl || '../../backend/pdfs/Mapa_Completo.png';
        const isCollapsedInitial = sessionStorage.getItem(STORAGE_KEY) === '1';

        const modalEl = ensureModal(imageUrl);

        container.innerHTML = `
            <div class="card shadow-sm mb-4">
                <div class="card-header bg-white d-flex justify-content-between align-items-center flex-wrap gap-2">
                    <div class="d-flex align-items-center gap-2">
                        <h5 class="mb-0 fw-bold">
                            <i class="fas fa-map me-2 text-success"></i>Mapa Geral dos Territórios
                        </h5>
                        <span class="badge bg-success-subtle text-success border border-success-subtle d-none d-sm-inline">
                            Referência
                        </span>
                    </div>
                    <div class="d-flex align-items-center gap-2">
                        <button type="button" class="btn btn-sm btn-outline-success" id="btn-mapa-completo-fullscreen" title="Abrir em tela cheia">
                            <i class="fas fa-expand-alt me-1"></i>Tela Cheia
                        </button>
                        <button type="button" class="btn btn-sm btn-outline-secondary" id="btn-mapa-completo-toggle" aria-expanded="${!isCollapsedInitial}">
                            <i class="fas ${isCollapsedInitial ? 'fa-chevron-down' : 'fa-chevron-up'} me-1"></i>
                            <span>${isCollapsedInitial ? 'Expandir' : 'Minimizar'}</span>
                        </button>
                    </div>
                </div>
                <div class="card-body text-center ${isCollapsedInitial ? 'd-none' : ''}" id="mapa-completo-body" style="background-color: #f8f9fa;">
                    <img
                        src="${imageUrl}"
                        alt="Mapa Geral dos Territórios"
                        id="mapa-completo-preview"
                        class="img-fluid rounded border shadow-sm"
                        style="max-height: 360px; object-fit: contain; cursor: zoom-in; background: #fff;"
                        title="Clique para abrir em tela cheia"
                    >
                    <div id="mapa-completo-fallback" class="alert alert-warning mb-0 d-none text-start">
                        <i class="fas fa-exclamation-triangle me-2"></i>
                        Não foi possível carregar a imagem <code>Mapa_Completo.png</code>. Verifique se o arquivo existe na pasta <code>site/backend/pdfs/</code>.
                    </div>
                </div>
            </div>
        `;

        const bodyEl = container.querySelector('#mapa-completo-body');
        const toggleBtn = container.querySelector('#btn-mapa-completo-toggle');
        const fullscreenBtn = container.querySelector('#btn-mapa-completo-fullscreen');
        const previewImg = container.querySelector('#mapa-completo-preview');
        const fallbackEl = container.querySelector('#mapa-completo-fallback');

        const openModal = () => {
            if (typeof bootstrap !== 'undefined' && bootstrap.Modal) {
                bootstrap.Modal.getOrCreateInstance(modalEl).show();
            }
        };

        previewImg.addEventListener('error', () => {
            previewImg.classList.add('d-none');
            fallbackEl.classList.remove('d-none');
            fullscreenBtn.disabled = true;
        });

        previewImg.addEventListener('click', openModal);
        fullscreenBtn.addEventListener('click', openModal);

        toggleBtn.addEventListener('click', () => {
            const collapsed = bodyEl.classList.toggle('d-none');
            sessionStorage.setItem(STORAGE_KEY, collapsed ? '1' : '0');
            toggleBtn.setAttribute('aria-expanded', String(!collapsed));
            toggleBtn.innerHTML = collapsed
                ? '<i class="fas fa-chevron-down me-1"></i><span>Expandir</span>'
                : '<i class="fas fa-chevron-up me-1"></i><span>Minimizar</span>';
        });
    }

    global.initMapaCompletoCard = initMapaCompletoCard;
})(window);
