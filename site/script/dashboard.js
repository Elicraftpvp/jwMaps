// site/script/dashboard.js
document.addEventListener('DOMContentLoaded', () => {
    const PERM_DIRIGENTE = 1;
    const PERM_ADMIN = 2;
    const PERM_PUBLICADOR = 8;
    const PERM_CAMPANHA = 16;

    const adminView = document.getElementById('admin-view');
    const dirigenteView = document.getElementById('dirigente-view');
    const erroEl = document.getElementById('dash-erro');
    let pulsoChart = null;

    const hojeLabel = document.getElementById('dash-hoje-label');
    if (hojeLabel) {
        hojeLabel.textContent = new Date().toLocaleDateString('pt-BR', {
            weekday: 'short',
            day: '2-digit',
            month: 'short'
        });
    }

    const formatDataBR = (iso) => {
        if (!iso) return '—';
        const parts = iso.substring(0, 10).split('-');
        return parts.length === 3 ? `${parts[2]}/${parts[1]}` : iso;
    };

    const escapeHtml = (str) => String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

    const userRaw = sessionStorage.getItem('user');
    if (!userRaw) return;
    const user = JSON.parse(userRaw);
    const perms = parseInt(user.permissoes, 10) || 0;
    const isAdminOrCampanha = (perms & PERM_ADMIN) === PERM_ADMIN || (perms & PERM_CAMPANHA) === PERM_CAMPANHA;
    const isDirigenteOrPub = (perms & PERM_DIRIGENTE) === PERM_DIRIGENTE || (perms & PERM_PUBLICADOR) === PERM_PUBLICADOR;

    async function carregarDashboard() {
        try {
            const resp = await fetch(`${API_BASE_URL}/dashboard_api.php`);
            const data = await resp.json();
            if (!resp.ok) throw new Error(data.message || 'Erro ao carregar dashboard.');

            if (isAdminOrCampanha) {
                adminView.classList.remove('d-none');
                renderAdmin(data);
            } else if (isDirigenteOrPub) {
                dirigenteView.classList.remove('d-none');
                renderDirigente(data);
            } else {
                adminView.classList.remove('d-none');
                renderAdmin(data);
            }
        } catch (err) {
            erroEl.textContent = err.message;
            erroEl.classList.remove('d-none');
        }
    }

    function renderAdmin(data) {
        const s = data.stats || {};

        // 1. KPIs
        document.getElementById('kpi-disponiveis').textContent = s.disponiveis_mapas ?? 0;
        document.getElementById('kpi-disponiveis-sub').textContent = `+ ${s.disponiveis_predios ?? 0} prédios`;

        const emUsoTotal = (s.em_uso_mapas ?? 0) + (s.em_uso_predios ?? 0);
        document.getElementById('kpi-em-uso').textContent = emUsoTotal;
        const atrasadosCount = s.atrasados_30d ?? 0;
        const emUsoSub = document.getElementById('kpi-em-uso-sub');
        emUsoSub.textContent = atrasadosCount > 0 ? `${atrasadosCount} acima de 30d` : 'todos dentro do prazo';
        emUsoSub.className = `dash-kpi-sub ${atrasadosCount > 0 ? 'text-danger fw-semibold' : ''}`;

        document.getElementById('kpi-concluidos').textContent = s.concluidos_30d ?? 0;
        const delta = s.concluidos_30d_delta ?? 0;
        const deltaTxt = delta > 0 ? `+${delta} vs. 30d ant.` : (delta < 0 ? `${delta} vs. 30d ant.` : 'estável vs. 30d ant.');
        document.getElementById('kpi-concluidos-sub').textContent = deltaTxt;

        const prox = s.proximo_agendamento;
        if (prox) {
            document.getElementById('kpi-agendamento').textContent = `${formatDataBR(prox.data_agendada)} • ${prox.total_mov} mov.`;
            document.getElementById('kpi-agendamento-sub').textContent = prox.escopo === 'predio' ? 'Prédios' : 'Mapas';
        } else {
            document.getElementById('kpi-agendamento').textContent = 'Sem pendências';
            document.getElementById('kpi-agendamento-sub').textContent = 'abrir planejamento';
        }

        // Atalho para aba Planejamento no Controle
        const cardAgend = document.getElementById('card-proximo-agendamento');
        cardAgend.onclick = () => {
            const targetTab = prox && prox.escopo === 'predio'
                ? 'controle/planejamento_mapas_predio.html'
                : 'controle/planejamento_mapas.html';
            sessionStorage.setItem('jwmaps_controle_tab', targetTab);
            sessionStorage.setItem('jwmaps_active_page', 'pages/controle.html');
            window.location.href = 'controle.html';
        };

        // 2. Atenção & Prazos (>= 30d) agrupados por responsável
        const listaAtrasados = document.getElementById('lista-atrasados');
        const atrasados = data.atrasados || [];
        document.getElementById('badge-total-atrasados').textContent = atrasados.length;

        if (atrasados.length === 0) {
            listaAtrasados.innerHTML = '<li class="list-group-item text-center text-muted py-4">Nenhum território acima de 30 dias.</li>';
        } else {
            const agrupado = {};
            atrasados.forEach(item => {
                const resp = item.responsavel || 'Sem responsável';
                if (!agrupado[resp]) agrupado[resp] = [];
                agrupado[resp].push(item);
            });

            listaAtrasados.innerHTML = Object.entries(agrupado).map(([resp, itens]) => {
                const linhas = itens.map(m => {
                    const dias = Number(m.dias) || 0;
                    const pillCls = dias >= 60 ? 'dash-days-danger' : 'dash-days-warn';
                    const tagEscopo = m.escopo === 'predio' ? '<span class="text-muted small me-1">[Prédio]</span>' : '';
                    return `
                        <div class="d-flex justify-content-between align-items-center py-1">
                            <span class="small">${tagEscopo}${escapeHtml(m.identificador)}</span>
                            <span class="dash-days-pill ${pillCls}">${dias}d</span>
                        </div>
                    `;
                }).join('');

                return `
                    <li class="list-group-item px-3 py-2">
                        <div class="fw-semibold small text-dark mb-1">${escapeHtml(resp)} <span class="text-muted fw-normal">(${itens.length})</span></div>
                        ${linhas}
                    </li>
                `;
            }).join('');
        }

        // 3. Pulso do Território (Últimos 6 meses)
        const pulso = data.pulso_mensal || [];
        if (pulsoChart) pulsoChart.destroy();
        const ctx = document.getElementById('chart-pulso-mensal').getContext('2d');
        pulsoChart = new Chart(ctx, {
            type: 'bar',
            data: {
                labels: pulso.map(p => p.mes_label),
                datasets: [{
                    label: 'Conclusões',
                    data: pulso.map(p => Number(p.conclusoes)),
                    backgroundColor: 'rgba(81, 190, 65, 0.75)',
                    borderRadius: 4,
                    maxBarThickness: 32
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    x: { grid: { display: false } },
                    y: { beginAtZero: true, ticks: { precision: 0 } }
                }
            }
        });

        // 4. Últimas 5 Movimentações
        const listaMovs = document.getElementById('lista-ultimas-movs');
        const movs = data.ultimas_movimentacoes || [];
        if (movs.length === 0) {
            listaMovs.innerHTML = '<div class="small text-muted py-2">Nenhuma movimentação recente.</div>';
        } else {
            listaMovs.innerHTML = movs.map(m => {
                const isEntrega = m.tipo_mov === 'entrega';
                const icon = isEntrega
                    ? '<i class="fas fa-arrow-right text-warning me-2"></i>'
                    : '<i class="fas fa-check text-success me-2"></i>';
                const acao = isEntrega ? 'Entregue' : 'Devolvido';
                const resp = m.responsavel ? ` &bull; ${escapeHtml(m.responsavel)}` : '';
                return `
                    <div class="dash-mov-line d-flex justify-content-between align-items-center gap-2">
                        <div class="text-truncate">${icon}<strong>${escapeHtml(m.identificador)}</strong> <span class="text-muted">${acao}${resp}</span></div>
                        <span class="small text-muted flex-shrink-0">${formatDataBR(m.data_ref)}</span>
                    </div>
                `;
            }).join('');
        }
    }

    function renderDirigente(data) {
        const lista = document.getElementById('lista-meus-territorios');
        const territorios = data.meus_territorios || [];

        if (territorios.length === 0) {
            lista.innerHTML = '<li class="list-group-item text-center text-muted py-4">Você não possui mapas ou prédios designados no momento.</li>';
        } else {
            lista.innerHTML = territorios.map(t => {
                const dias = Number(t.dias_comigo) || 0;
                const pillCls = dias >= 60 ? 'dash-days-danger' : (dias >= 30 ? 'dash-days-warn' : 'bg-light text-dark border');
                const tag = t.escopo === 'predio'
                    ? '<span class="badge bg-danger-subtle text-danger me-2">Prédio</span>'
                    : '<span class="badge bg-success-subtle text-success me-2">Mapa</span>';
                const grupoInfo = t.grupo_nome ? `<span class="small text-muted ms-1">(${escapeHtml(t.grupo_nome)})</span>` : '';

                return `
                    <li class="list-group-item d-flex justify-content-between align-items-center px-3 py-2">
                        <div>${tag}<strong>${escapeHtml(t.identificador)}</strong>${grupoInfo}</div>
                        <span class="dash-days-pill ${pillCls}">${dias}d</span>
                    </li>
                `;
            }).join('');
        }

        const prox = data.proximas_designacoes || [];
        if (prox.length > 0) {
            document.getElementById('wrap-proximas-designacoes').classList.remove('d-none');
            document.getElementById('lista-proximas-designacoes').innerHTML = prox.map(p => `
                <li class="list-group-item d-flex justify-content-between align-items-center px-3 py-2">
                    <div>
                        <span class="badge bg-light text-dark border me-2">${p.escopo === 'predio' ? 'Prédio' : 'Mapa'}</span>
                        <strong>${escapeHtml(p.identificador || 'Território')}</strong>
                        ${p.titulo ? `<span class="small text-muted ms-1">&bull; ${escapeHtml(p.titulo)}</span>` : ''}
                    </div>
                    <span class="small fw-semibold text-primary">${formatDataBR(p.data_agendada)}</span>
                </li>
            `).join('');
        }
    }

    carregarDashboard();
});
