// site/script/evolucao_mapas.js

document.addEventListener('DOMContentLoaded', () => {
    const config = Object.assign({
        escopo: 'mapa',
        primaryColor: '#51BE41',
        primaryRgba: 'rgba(81, 190, 65, 0.75)'
    }, window.EVOLUCAO_CONFIG || {});

    const API_URL = `${API_BASE_URL_CONTROLE}/evolucao_mapas_api.php`;

    const state = {
        escopo: config.escopo,
        data: null,
        charts: {},
        rankMode: 'conclusoes',
        pessoasMode: 'total',
        distMode: 'regiao',
        sortKey: 'total_conclusoes',
        sortDir: 'desc',
        optionsLoaded: false
    };

    const periodoEl = document.getElementById('filtro-periodo');
    const dataInicioWrap = document.getElementById('wrap-data-inicio');
    const dataFimWrap = document.getElementById('wrap-data-fim');
    const dataInicioEl = document.getElementById('filtro-data-inicio');
    const dataFimEl = document.getElementById('filtro-data-fim');
    const tipoEl = document.getElementById('filtro-tipo');
    const regiaoEl = document.getElementById('filtro-regiao');
    const posseEl = document.getElementById('filtro-posse');
    const erroEl = document.getElementById('evolucao-erro');

    periodoEl.addEventListener('change', () => {
        const isCustom = periodoEl.value === 'personalizado';
        dataInicioWrap.classList.toggle('d-none', !isCustom);
        dataFimWrap.classList.toggle('d-none', !isCustom);
        if (!isCustom) carregarDados();
    });

    [tipoEl, regiaoEl, posseEl].forEach(el => el.addEventListener('change', carregarDados));
    document.getElementById('btn-aplicar-filtros').addEventListener('click', carregarDados);

    async function carregarDados() {
        erroEl.classList.add('d-none');
        const params = new URLSearchParams({
            escopo: state.escopo,
            periodo: periodoEl.value,
            tipo: tipoEl.value,
            regiao: regiaoEl.value,
            posse: posseEl.value
        });
        if (periodoEl.value === 'personalizado') {
            if (dataInicioEl.value) params.set('data_inicio', dataInicioEl.value);
            if (dataFimEl.value) params.set('data_fim', dataFimEl.value);
        }

        try {
            const resp = await fetch(`${API_URL}?${params.toString()}`);
            const json = await resp.json();
            if (!resp.ok) throw new Error(json.error || 'Falha ao carregar estatísticas.');

            state.data = json;
            if (!state.optionsLoaded) {
                popularOpcoesFiltros(json.filtros_opcoes);
                state.optionsLoaded = true;
            }

            renderKpis(json.kpis);
            renderGraficoEvolucaoMensal();
            renderGraficoRanking();
            renderGraficoPermanencia();
            renderGraficoTopPessoas();
            renderGraficoDistribuicao();
            renderTabelaConsolidada();
        } catch (err) {
            erroEl.textContent = err.message;
            erroEl.classList.remove('d-none');
        }
    }

    function popularOpcoesFiltros(opcoes) {
        if (!opcoes) return;
        (opcoes.tipos || []).forEach(t => {
            const opt = document.createElement('option');
            opt.value = t;
            opt.textContent = t;
            tipoEl.appendChild(opt);
        });
        (opcoes.regioes || []).forEach(r => {
            const opt = document.createElement('option');
            opt.value = r;
            opt.textContent = r;
            regiaoEl.appendChild(opt);
        });
    }

    function renderKpis(kpis) {
        document.getElementById('kpi-concluidos').textContent = kpis.mapas_concluidos ?? 0;
        document.getElementById('kpi-tempo-medio').textContent = `${kpis.tempo_medio_dias ?? 0}d`;
        document.getElementById('kpi-pessoas').textContent = kpis.total_pessoas ?? 0;
        document.getElementById('kpi-pessoas-media').textContent = `média de ${kpis.media_pessoas_conclusao ?? 0} por conclusão`;
        document.getElementById('kpi-lider-nome').textContent = kpis.lider_conclusoes?.nome || '—';
        const totalLider = kpis.lider_conclusoes?.total || 0;
        document.getElementById('kpi-lider-total').textContent = `${totalLider} ${totalLider === 1 ? 'conclusão' : 'conclusões'}`;
    }

    function upsertChart(key, canvasId, config) {
        if (state.charts[key]) {
            state.charts[key].destroy();
        }
        const ctx = document.getElementById(canvasId).getContext('2d');
        state.charts[key] = new Chart(ctx, config);
    }

    function renderGraficoEvolucaoMensal() {
        const rows = state.data.evolucao_mensal || [];
        upsertChart('mensal', 'chart-evolucao-mensal', {
            type: 'bar',
            data: {
                labels: rows.map(r => r.mes_label),
                datasets: [
                    {
                        label: state.escopo === 'predio' ? 'Prédios Concluídos' : 'Mapas Concluídos',
                        data: rows.map(r => Number(r.conclusoes)),
                        backgroundColor: config.primaryRgba,
                        borderColor: config.primaryColor,
                        borderWidth: 1,
                        yAxisID: 'y'
                    },
                    {
                        type: 'line',
                        label: 'Pessoas Faladas',
                        data: rows.map(r => Number(r.pessoas_faladas)),
                        borderColor: '#4190be',
                        backgroundColor: 'rgba(65, 144, 190, 0.2)',
                        tension: 0.25,
                        yAxisID: 'y1'
                    }
                ]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                interaction: { mode: 'index', intersect: false },
                scales: {
                    y: { beginAtZero: true, position: 'left', title: { display: true, text: 'Conclusões' } },
                    y1: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'Pessoas' } }
                }
            }
        });
    }

    function renderGraficoRanking() {
        const list = state.rankMode === 'pessoas'
            ? (state.data.ranking_responsaveis?.por_pessoas || [])
            : (state.data.ranking_responsaveis?.por_conclusoes || []);

        upsertChart('ranking', 'chart-ranking', {
            type: 'bar',
            data: {
                labels: list.map(r => `${r.nome} (${r.categoria === 'Grupo' ? 'G' : 'D'})`),
                datasets: [{
                    label: state.rankMode === 'pessoas' ? 'Pessoas Faladas' : 'Mapas Concluídos',
                    data: list.map(r => Number(state.rankMode === 'pessoas' ? r.total_pessoas : r.total_conclusoes)),
                    backgroundColor: state.rankMode === 'pessoas' ? 'rgba(65, 144, 190, 0.75)' : 'rgba(81, 190, 65, 0.75)'
                }]
            },
            options: {
                indexAxis: 'y',
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: { x: { beginAtZero: true } }
            }
        });
    }

    function renderGraficoPermanencia() {
        const list = state.data.permanencia_por_mapa || [];
        const colors = list.map(r => {
            const d = Number(r.media_dias);
            if (d > 60) return 'rgba(220, 53, 69, 0.8)';
            if (d >= 30) return 'rgba(255, 193, 7, 0.85)';
            return 'rgba(81, 190, 65, 0.75)';
        });

        upsertChart('permanencia', 'chart-permanencia', {
            type: 'bar',
            data: {
                labels: list.map(r => r.identificador),
                datasets: [{
                    label: 'Média (dias)',
                    data: list.map(r => Number(r.media_dias)),
                    backgroundColor: colors
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: { y: { beginAtZero: true, title: { display: true, text: 'Dias' } } }
            }
        });
    }

    function renderGraficoTopPessoas() {
        const isCob = state.pessoasMode === 'cobertura';
        const list = isCob
            ? (state.data.top_mapas_pessoas?.por_cobertura || [])
            : (state.pessoasMode === 'media'
                ? (state.data.top_mapas_pessoas?.por_media || [])
                : (state.data.top_mapas_pessoas?.por_total || []));

        upsertChart('topPessoas', 'chart-pessoas-mapa', {
            type: 'bar',
            data: {
                labels: list.map(r => r.identificador),
                datasets: [{
                    label: isCob ? 'Cobertura (%)' : (state.pessoasMode === 'media' ? 'Média por Saída' : 'Total de Pessoas'),
                    data: list.map(r => Number(isCob ? (r.taxa_cobertura ?? 0) : (state.pessoasMode === 'media' ? r.media_pessoas : r.total_pessoas))),
                    backgroundColor: isCob ? config.primaryRgba : 'rgba(65, 144, 190, 0.75)'
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: { legend: { display: false } },
                scales: {
                    y: isCob
                        ? { beginAtZero: true, max: 100, title: { display: true, text: '%' } }
                        : { beginAtZero: true }
                }
            }
        });
    }

    function renderGraficoDistribuicao() {
        const list = state.distMode === 'tipo'
            ? (state.data.distribuicao?.tipo || [])
            : (state.data.distribuicao?.regiao || []);

        const palette = ['#51BE41', '#4190be', '#E91E63', '#f59e0b', '#6f42c1', '#20c997', '#fd7e14', '#6c757d'];

        upsertChart('distribuicao', 'chart-distribuicao', {
            type: 'doughnut',
            data: {
                labels: list.map(r => r.label),
                datasets: [{
                    data: list.map(r => Number(r.conclusoes)),
                    backgroundColor: list.map((_, i) => palette[i % palette.length])
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                plugins: {
                    legend: { position: 'right' }
                }
            }
        });
    }

    function renderTabelaConsolidada() {
        const tbody = document.getElementById('tabela-consolidada-body');
        const rows = [...(state.data.tabela_consolidada || [])];

        rows.sort((a, b) => {
            const va = a[state.sortKey];
            const vb = b[state.sortKey];
            let cmp = 0;
            if (state.sortKey === 'identificador' || state.sortKey === 'ultima_conclusao') {
                cmp = String(va || '').localeCompare(String(vb || ''), 'pt-BR', { numeric: true });
            } else {
                cmp = (Number(va) || 0) - (Number(vb) || 0);
            }
            return state.sortDir === 'asc' ? cmp : -cmp;
        });

        if (rows.length === 0) {
            const cols = state.escopo === 'predio' ? 9 : 8;
            tbody.innerHTML = `<tr><td colspan="${cols}" class="text-center p-4 text-muted">Nenhum registro encontrado para os filtros aplicados.</td></tr>`;
            return;
        }

        tbody.innerHTML = rows.map(r => {
            const dataBR = r.ultima_conclusao ? r.ultima_conclusao.split('-').reverse().join('/') : '—';
            const coberturaTd = state.escopo === 'predio'
                ? `<td><span class="badge bg-light text-dark border">${r.taxa_cobertura ?? 0}%</span></td>`
                : '';
            return `
                <tr>
                    <td class="fw-semibold">${escapeHtml(r.identificador)}</td>
                    <td><span class="badge bg-success-subtle text-success">${r.total_conclusoes}</span></td>
                    <td>${r.menor_tempo}d</td>
                    <td class="fw-semibold">${r.tempo_medio}d</td>
                    <td>${r.maior_tempo}d</td>
                    <td>${r.total_pessoas}</td>
                    <td>${r.media_pessoas}</td>
                    ${coberturaTd}
                    <td>${dataBR}</td>
                </tr>
            `;
        }).join('');
    }

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // Toggles dos gráficos
    document.querySelectorAll('[data-rank-mode]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('[data-rank-mode]').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            state.rankMode = btn.dataset.rankMode;
            if (state.data) renderGraficoRanking();
        });
    });

    document.querySelectorAll('[data-pessoas-mode]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('[data-pessoas-mode]').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            state.pessoasMode = btn.dataset.pessoasMode;
            if (state.data) renderGraficoTopPessoas();
        });
    });

    document.querySelectorAll('[data-dist-mode]').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('[data-dist-mode]').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            state.distMode = btn.dataset.distMode;
            if (state.data) renderGraficoDistribuicao();
        });
    });

    // Ordenação da tabela
    document.querySelectorAll('#tabela-consolidada .sortable-th').forEach(th => {
        th.addEventListener('click', () => {
            const key = th.dataset.sort;
            if (state.sortKey === key) {
                state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
            } else {
                state.sortKey = key;
                state.sortDir = key === 'identificador' ? 'asc' : 'desc';
            }
            if (state.data) renderTabelaConsolidada();
        });
    });

    carregarDados();
});
