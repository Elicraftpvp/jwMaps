// site/script/controle.js

const CONTROLE_TAB_STORAGE_KEY = 'jwmaps_controle_tab';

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

document.addEventListener('DOMContentLoaded', () => {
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
