// site/script/controle.js

const CONTROLE_TAB_STORAGE_KEY = 'jwmaps_controle_tab';
let controleIsDragging = false;
let navbarCooldownUntil = 0;

function setNavbarHidden(hidden) {
    const tabs = document.getElementById('controleTabs');
    if (!tabs) return;
    const isCurrentlyHidden = tabs.classList.contains('navbar-hidden');
    if (isCurrentlyHidden === Boolean(hidden)) return;

    navbarCooldownUntil = Date.now() + 280;
    if (hidden) {
        const h = tabs.offsetHeight || 48;
        tabs.style.marginTop = `-${h}px`;
        tabs.classList.add('navbar-hidden');
    } else {
        tabs.style.marginTop = '0px';
        tabs.classList.remove('navbar-hidden');
    }
}

function extractPageFromLink(link) {
    if (!link) return null;
    if (link.dataset && link.dataset.page) return link.dataset.page;
    const onclickAttr = link.getAttribute('onclick') || '';
    const match = onclickAttr.match(/'([^']+)'/);
    return match ? match[1] : null;
}

// Função para carregar a página no iframe e destacar o link ativo
function loadPage(page, clickedLink) {
    const iframe = document.getElementById('display-frame');
    const links = document.querySelectorAll('#controleTabs .nav-link');

    setNavbarHidden(false);
    controleIsDragging = false;

    // Atualiza o iframe
    if (iframe) {
        iframe.src = page;
    }

    // Salva a sub-aba ativa no sessionStorage
    if (page) {
        sessionStorage.setItem(CONTROLE_TAB_STORAGE_KEY, page);
    }

    // Remove a classe 'active' de todos os links
    links.forEach(link => {
        link.classList.remove('active');
    });

    // Adiciona a classe 'active' apenas ao link clicado
    if (clickedLink) {
        clickedLink.classList.add('active');
    }
}

function attachIframeScrollListener(iframe) {
    try {
        const win = iframe.contentWindow;
        const doc = iframe.contentDocument || win.document;
        if (!win || !doc) return;

        let lastY = win.scrollY || doc.documentElement.scrollTop || 0;
        let ticking = false;

        const onScroll = () => {
            if (ticking) return;
            ticking = true;
            win.requestAnimationFrame(() => {
                ticking = false;
                if (controleIsDragging) return;

                const currentY = win.scrollY || doc.documentElement.scrollTop || doc.body.scrollTop || 0;
                if (currentY <= 16) {
                    setNavbarHidden(false);
                    lastY = currentY;
                    return;
                }

                if (Date.now() < navbarCooldownUntil) {
                    lastY = currentY;
                    return;
                }

                const delta = currentY - lastY;
                if (Math.abs(delta) < 8) return;

                if (delta > 0 && currentY > 48) {
                    setNavbarHidden(true);
                } else if (delta < 0) {
                    setNavbarHidden(false);
                }
                lastY = currentY;
            });
        };

        win.addEventListener('scroll', onScroll, { passive: true });
    } catch (_) {
        // Ignora caso não seja mesmo domínio
    }
}

window.addEventListener('message', (event) => {
    if (event.origin !== window.location.origin) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    if (data.type === 'jwmaps-navbar-visibility') {
        if (controleIsDragging && data.action === 'hide') return;
        setNavbarHidden(data.action === 'hide');
    } else if (data.type === 'jwmaps-drag-state') {
        controleIsDragging = Boolean(data.dragging);
    }
});

document.addEventListener('DOMContentLoaded', () => {
    const iframe = document.getElementById('display-frame');
    if (iframe) {
        iframe.addEventListener('load', () => {
            setNavbarHidden(false);
            attachIframeScrollListener(iframe);
        });
    }

    const links = Array.from(document.querySelectorAll('#controleTabs .nav-link'));
    if (links.length === 0) return;

    const savedPage = sessionStorage.getItem(CONTROLE_TAB_STORAGE_KEY);
    const savedLink = savedPage ? links.find(link => extractPageFromLink(link) === savedPage) : null;

    const targetLink = savedLink || links[0];
    const targetPage = extractPageFromLink(targetLink);
    if (targetPage) {
        loadPage(targetPage, targetLink);
    }
});
