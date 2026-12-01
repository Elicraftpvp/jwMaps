// site/script/planilha_mapas.js

document.addEventListener('DOMContentLoaded', () => {
    carregarDadosDaPlanilha();
});

async function carregarDadosDaPlanilha() {
    const dirigentesBody = document.getElementById('tabela-dirigentes-body');
    const gruposBody = document.getElementById('tabela-grupos-body');
    const mapasDisponiveisContainer = document.getElementById('lista-mapas-disponiveis');

    const URL_MAPAS = `${API_BASE_URL_CONTROLE}/mapas_api.php`;
    // show_inactive=false para trazer apenas quem pode receber mapas
    const URL_DIRIGENTES = `${API_BASE_URL_CONTROLE}/dirigentes_api.php?show_inactive=false`;
    const URL_GRUPOS = `${API_BASE_URL_CONTROLE}/grupos_api.php?show_inactive=false`;

    try {
        // Carrega tudo em paralelo
        const [mapasResponse, dirigentesResponse, gruposResponse] = await Promise.all([
            fetch(URL_MAPAS),
            fetch(URL_DIRIGENTES),
            fetch(URL_GRUPOS)
        ]);

        if (!mapasResponse.ok || !dirigentesResponse.ok || !gruposResponse.ok) {
            throw new Error('Erro na comunicação com a API');
        }

        const todosOsMapas = await mapasResponse.json();
        const todosOsDirigentes = await dirigentesResponse.json();
        const todosOsGrupos = await gruposResponse.json();

        // 1. Renderizar Dirigentes
        renderizarTabelaDirigentes(todosOsMapas, todosOsDirigentes, dirigentesBody);
        
        // 2. Renderizar Grupos (Nova função)
        renderizarTabelaGrupos(todosOsMapas, todosOsGrupos, gruposBody);
        
        // 3. Renderizar Disponíveis
        renderizarMapasDisponiveis(todosOsMapas, mapasDisponiveisContainer);

        // 4. Otimização mobile (alças, contadores, busca e disponíveis retrátil)
        if (typeof BoardMobileHelper !== 'undefined') {
            BoardMobileHelper.ensureHandlesIn(document);
            BoardMobileHelper.updateAllCounts(document);
            BoardMobileHelper.initFilterBar('#board-filter-container');
            BoardMobileHelper.enhanceDisponiveisCard(document.getElementById('card-mapas-disponiveis'), 'jwmaps_disp_mapas_collapsed');
        }

        // 5. Inicializar Drag and Drop
        if (typeof inicializarDragAndDrop === 'function') {
            inicializarDragAndDrop();
        }

        // 5. Inicializar Tooltip de Hover
        inicializarTooltipHistorico();

    } catch (error) {
        console.error('Erro:', error);
        const msgErro = `<tr><td colspan="2" class="text-danger p-4 text-center">Erro ao carregar dados: ${error.message}</td></tr>`;
        dirigentesBody.innerHTML = msgErro;
        gruposBody.innerHTML = msgErro;
        mapasDisponiveisContainer.innerHTML = `<div class="text-danger p-3">Erro ao carregar mapas disponíveis.</div>`;
    }
}

function renderizarTabelaDirigentes(todosOsMapas, todosOsDirigentes, tbody) {
    // Agrupa mapas por dirigente_id
    const mapasPorDirigenteId = todosOsMapas.reduce((acc, mapa) => {
        if (mapa.dirigente_id) {
            if (!acc[mapa.dirigente_id]) acc[mapa.dirigente_id] = [];
            acc[mapa.dirigente_id].push(mapa);
        }
        return acc;
    }, {});

    tbody.innerHTML = '';

    if (todosOsDirigentes.length === 0) {
        tbody.innerHTML = '<tr><td colspan="2" class="text-center text-muted">Nenhum dirigente ativo.</td></tr>';
        return;
    }

    todosOsDirigentes.forEach(dirigente => {
        const tr = document.createElement('tr');
        const mapasDoDirigente = mapasPorDirigenteId[dirigente.id] || [];
        
        let html = `<td><strong>${dirigente.nome}</strong></td>`;
        html += `<td>
            <div class="mapas-dirigente-container d-flex flex-wrap gap-1" data-dirigente-id="${dirigente.id}">`;

        mapasDoDirigente.forEach(mapa => {
            const label = mapa.tipo ? `${mapa.identificador} - ${mapa.tipo}` : mapa.identificador;
            const historicoAttr = mapa.historico ? `data-historico='${JSON.stringify(mapa.historico).replace(/'/g, "&apos;")}'` : "data-historico='[]'";
            // Badge Amarelo/Padrão para Dirigente
            html += `<span class="badge mapa-atribuido-badge mapa-item" data-mapa-id="${mapa.id}" ${historicoAttr}>${label}</span>`;
        });

        html += `</div></td>`;
        tr.innerHTML = html;
        tbody.appendChild(tr);
    });
}

function renderizarTabelaGrupos(todosOsMapas, todosOsGrupos, tbody) {
    // Agrupa mapas por grupo_id
    const mapasPorGrupoId = todosOsMapas.reduce((acc, mapa) => {
        if (mapa.grupo_id) {
            if (!acc[mapa.grupo_id]) acc[mapa.grupo_id] = [];
            acc[mapa.grupo_id].push(mapa);
        }
        return acc;
    }, {});

    tbody.innerHTML = '';

    if (todosOsGrupos.length === 0) {
        tbody.innerHTML = '<tr><td colspan="2" class="text-center text-muted">Nenhum grupo ativo.</td></tr>';
        return;
    }

    todosOsGrupos.forEach(grupo => {
        const tr = document.createElement('tr');
        const mapasDoGrupo = mapasPorGrupoId[grupo.id] || [];
        
        // Nome do grupo com ícone
        let html = `<td><span class="text-info fw-bold"><i class="fas fa-users me-1"></i> ${grupo.nome}</span></td>`;
        
        // Container de Drop para Grupo
        html += `<td>
            <div class="mapas-grupo-container d-flex flex-wrap gap-1" data-grupo-id="${grupo.id}">`;

        mapasDoGrupo.forEach(mapa => {
            const label = mapa.tipo ? `${mapa.identificador} - ${mapa.tipo}` : mapa.identificador;
            const historicoAttr = mapa.historico ? `data-historico='${JSON.stringify(mapa.historico).replace(/'/g, "&apos;")}'` : "data-historico='[]'";
            // Badge Azul para Grupos
            html += `<span class="badge mapa-grupo-badge mapa-item" data-mapa-id="${mapa.id}" ${historicoAttr}>${label}</span>`;
        });

        html += `</div></td>`;
        tr.innerHTML = html;
        tbody.appendChild(tr);
    });
}

function renderizarMapasDisponiveis(todosOsMapas, container) {
    // Mapas disponíveis são aqueles que NÃO tem dirigente E NÃO tem grupo
    const mapasDisponiveis = todosOsMapas.filter(mapa => !mapa.dirigente_id && !mapa.grupo_id);

    container.innerHTML = '';
    // Atributo identificador para o Sortable saber que esta é a área de devolução
    container.setAttribute('id', 'lista-mapas-disponiveis');

    if (mapasDisponiveis.length === 0) {
        container.innerHTML = '<span class="text-muted small p-2">Nenhum mapa disponível no momento.</span>';
        return;
    }

    mapasDisponiveis.forEach(mapa => {
        const span = document.createElement('span');
        // Badge Verde para Disponível
        span.className = 'badge mapa-disponivel-badge mapa-item';
        span.setAttribute('data-mapa-id', mapa.id);
        if (mapa.historico) {
            span.setAttribute('data-historico', JSON.stringify(mapa.historico));
        } else {
            span.setAttribute('data-historico', '[]');
        }
        span.textContent = mapa.tipo ? `${mapa.identificador} - ${mapa.tipo}` : mapa.identificador;
        container.appendChild(span);
    });
}

// ==========================================
// LÓGICA DO TOOLTIP DE HISTÓRICO FLUTUANTE
// ==========================================
function inicializarTooltipHistorico() {
    let tooltip = document.getElementById('mapa-historico-tooltip');
    if (!tooltip) {
        tooltip = document.createElement('div');
        tooltip.id = 'mapa-historico-tooltip';
        tooltip.className = 'mapa-historico-tooltip';
        document.body.appendChild(tooltip);
    }

    document.body.addEventListener('mouseover', function(e) {
        const target = e.target.closest('.mapa-item');
        if (!target) return;

        const historicoStr = target.getAttribute('data-historico');
        if (!historicoStr) return;

        let historico = [];
        try {
            historico = JSON.parse(historicoStr);
        } catch (err) {
            return;
        }

        const compStyle = window.getComputedStyle(target);
        const bgColor = compStyle.backgroundColor;
        const borderColor = compStyle.borderColor;
        
        tooltip.style.borderColor = borderColor;
        tooltip.style.backgroundColor = bgColor;

        let html = `<div class="tooltip-header" style="border-bottom-color: ${borderColor}">Últimos Usos</div>`;
        
        if (historico.length === 0) {
            html += `<div class="tooltip-empty">Nenhum histórico recente</div>`;
        } else {
            historico.forEach(h => {
                html += `
                    <div class="tooltip-item">
                        <span class="tooltip-date">${h.data}</span>
                        <span class="tooltip-name text-truncate" style="max-width: 120px;" title="${h.nome}">${h.nome}</span>
                    </div>
                `;
            });
        }
        tooltip.innerHTML = html;

        // É preciso mostrar o tooltip antes de medir o tamanho
        tooltip.style.visibility = 'hidden';
        tooltip.classList.add('show');

        const rect = target.getBoundingClientRect();
        let topPos = rect.top + window.scrollY - tooltip.offsetHeight - 8;
        let leftPos = rect.left + window.scrollX + (rect.width / 2) - (tooltip.offsetWidth / 2);

        if (topPos < window.scrollY) {
            topPos = rect.bottom + window.scrollY + 8;
        }
        
        if (leftPos < 0) leftPos = 10;
        if (leftPos + tooltip.offsetWidth > window.innerWidth) {
            leftPos = window.innerWidth - tooltip.offsetWidth - 10;
        }

        tooltip.style.top = `${topPos}px`;
        tooltip.style.left = `${leftPos}px`;
        tooltip.style.visibility = 'visible';
    });

    document.body.addEventListener('mouseout', function(e) {
        const target = e.target.closest('.mapa-item');
        if (!target) return;
        
        // Verifica se estamos indo para o tooltip (não fechar se o mouse for pro tooltip)
        if (e.relatedTarget && e.relatedTarget.closest('#mapa-historico-tooltip')) {
            return;
        }
        
        tooltip.classList.remove('show');
    });

    // Permitir fechar o tooltip ao sair dele
    tooltip.addEventListener('mouseleave', function() {
        tooltip.classList.remove('show');
    });
}