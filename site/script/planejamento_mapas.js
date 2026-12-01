// site/script/planejamento_mapas.js

document.addEventListener('DOMContentLoaded', () => {
    if (typeof initMapaCompletoCard === 'function') {
        initMapaCompletoCard('#mapa-completo-container');
    }

    const API_PLAN = `${API_BASE_URL_CONTROLE}/planejamento_mapas_api.php`;
    const API_DIR = `${API_BASE_URL_CONTROLE}/dirigentes_api.php?show_inactive=false`;
    const API_GRP = `${API_BASE_URL_CONTROLE}/grupos_api.php?show_inactive=false`;

    const state = {
        perfis: [],
        dirigentes: [],
        grupos: [],
        selectedPerfilId: null,
        selectedPerfil: null,
        mapasProjetados: [],
        calYear: new Date().getFullYear(),
        calMonth: new Date().getMonth(),
        pendingCreateDate: null,
        pendingDeletePerfilId: null,
        sortableInstances: []
    };

    const modalCriarEl = document.getElementById('modalCriarPerfil');
    const modalExcluirEl = document.getElementById('modalExcluirPerfil');
    const modalRecolherEl = document.getElementById('modalRecolherTodos');

    const formatarDataBR = (isoDate) => {
        if (!isoDate) return '';
        const [y, m, d] = isoDate.split('-');
        return `${d}/${m}/${y}`;
    };

    const setAutosaveStatus = (text, cssClass = 'text-muted') => {
        const el = document.getElementById('plan-autosave-status');
        el.className = `small ${cssClass}`;
        el.innerHTML = text;
    };

    async function fetchJson(url, options = {}) {
        const resp = await fetch(url, options);
        const json = await resp.json().catch(() => ({}));
        if (!resp.ok) {
            throw new Error(json.error || json.message || 'Erro na requisição');
        }
        return json;
    }

    async function carregarBaseInicial() {
        try {
            const [planData, dirData, grpData] = await Promise.all([
                fetchJson(API_PLAN),
                fetchJson(API_DIR),
                fetchJson(API_GRP)
            ]);
            state.perfis = planData.perfis || [];
            state.dirigentes = dirData || [];
            state.grupos = grpData || [];

            renderCalendario();
            renderListaPerfis();

            // Seleciona automaticamente o próximo perfil pendente, se houver
            if (!state.selectedPerfilId && state.perfis.length > 0) {
                const proximo = state.perfis.find(p => p.status === 'pendente') || state.perfis[state.perfis.length - 1];
                await selecionarPerfil(proximo.id);
            }
        } catch (err) {
            document.getElementById('lista-datas-programadas').innerHTML =
                `<div class="alert alert-danger mb-0">Erro ao carregar planejamento: ${err.message}</div>`;
        }
    }

    async function recarregarPerfis() {
        const planData = await fetchJson(API_PLAN);
        state.perfis = planData.perfis || [];
        renderCalendario();
        renderListaPerfis();
    }

    function renderCalendario() {
        const grid = document.getElementById('cal-days-grid');
        const label = document.getElementById('cal-month-label');
        const firstDay = new Date(state.calYear, state.calMonth, 1);
        const lastDay = new Date(state.calYear, state.calMonth + 1, 0);

        label.textContent = firstDay.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

        const perfisPorData = {};
        state.perfis.forEach(p => { perfisPorData[p.data_agendada] = p; });

        const todayIso = new Date().toISOString().split('T')[0];
        const selectedDate = state.selectedPerfil ? state.selectedPerfil.data_agendada : null;

        let html = '';
        for (let i = 0; i < firstDay.getDay(); i++) {
            html += `<div class="plan-cal-day empty"></div>`;
        }

        for (let d = 1; d <= lastDay.getDate(); d++) {
            const mm = String(state.calMonth + 1).padStart(2, '0');
            const dd = String(d).padStart(2, '0');
            const iso = `${state.calYear}-${mm}-${dd}`;
            const perfil = perfisPorData[iso];

            const classes = ['plan-cal-day'];
            if (iso === todayIso) classes.push('today');
            if (iso === selectedDate) classes.push('selected');

            const dot = perfil
                ? `<span class="plan-cal-dot ${perfil.status}" title="${perfil.status === 'pendente' ? 'Agendado' : 'Executado'}"></span>`
                : '';

            html += `<div class="${classes.join(' ')}" data-date="${iso}">${d}${dot}</div>`;
        }

        grid.innerHTML = html;

        grid.querySelectorAll('.plan-cal-day:not(.empty)').forEach(cell => {
            cell.addEventListener('click', () => {
                const iso = cell.dataset.date;
                const existente = perfisPorData[iso];
                if (existente) {
                    selecionarPerfil(existente.id);
                } else {
                    state.pendingCreateDate = iso;
                    document.getElementById('criar-perfil-data-label').textContent = formatarDataBR(iso);
                    document.getElementById('criar-perfil-titulo').value = '';
                    bootstrap.Modal.getOrCreateInstance(modalCriarEl).show();
                }
            });
        });
    }

    function renderListaPerfis() {
        const container = document.getElementById('lista-datas-programadas');
        document.getElementById('perfis-count-badge').textContent =
            `${state.perfis.length} ${state.perfis.length === 1 ? 'perfil' : 'perfis'}`;

        if (state.perfis.length === 0) {
            container.innerHTML = `
                <div class="text-center text-muted py-4">
                    <i class="far fa-calendar-times fa-lg mb-2 d-block"></i>
                    Nenhum agendamento criado. Clique em uma data no calendário para começar.
                </div>`;
            return;
        }

        container.innerHTML = state.perfis.map(p => {
            const isSelected = Number(p.id) === Number(state.selectedPerfilId);
            const isPendente = p.status === 'pendente';
            const badgeStatus = isPendente
                ? `<span class="badge bg-success-subtle text-success border border-success-subtle">Agendado</span>`
                : `<span class="badge bg-secondary-subtle text-secondary border">Executado</span>`;

            const tituloHtml = p.titulo ? `<div class="small text-dark fw-semibold mt-1">${escapeHtml(p.titulo)}</div>` : '';
            const deleteBtn = isPendente
                ? `<button type="button" class="btn btn-sm btn-outline-danger btn-del-perfil" data-id="${p.id}" data-date="${p.data_agendada}" title="Excluir agendamento"><i class="fas fa-trash-alt"></i></button>`
                : '';

            return `
                <div class="plan-perfil-card p-2 mb-2 ${p.status} ${isSelected ? 'selected' : ''}" data-perfil-id="${p.id}">
                    <div class="d-flex justify-content-between align-items-start gap-2">
                        <div>
                            <div class="d-flex align-items-center gap-2 flex-wrap">
                                <span class="fw-bold"><i class="far fa-calendar me-1"></i>${formatarDataBR(p.data_agendada)}</span>
                                ${badgeStatus}
                            </div>
                            ${tituloHtml}
                            <div class="small text-muted mt-1">
                                ${p.total_entregas} entrega(s) &bull; ${p.total_devolucoes} devolução(ões)
                            </div>
                        </div>
                        ${deleteBtn}
                    </div>
                </div>
            `;
        }).join('');

        container.querySelectorAll('.plan-perfil-card').forEach(card => {
            card.addEventListener('click', (e) => {
                if (e.target.closest('.btn-del-perfil')) return;
                selecionarPerfil(Number(card.dataset.perfilId));
            });
        });

        container.querySelectorAll('.btn-del-perfil').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                state.pendingDeletePerfilId = Number(btn.dataset.id);
                document.getElementById('excluir-perfil-data-label').textContent = formatarDataBR(btn.dataset.date);
                bootstrap.Modal.getOrCreateInstance(modalExcluirEl).show();
            });
        });
    }

    async function selecionarPerfil(perfilId) {
        try {
            setAutosaveStatus('<span class="spinner-border spinner-border-sm me-1"></span>Carregando...');
            const data = await fetchJson(`${API_PLAN}?action=estado_perfil&perfil_id=${perfilId}`);
            state.selectedPerfilId = Number(perfilId);
            state.selectedPerfil = data.perfil;
            state.mapasProjetados = data.mapas || [];

            const [y, m] = data.perfil.data_agendada.split('-').map(Number);
            state.calYear = y;
            state.calMonth = m - 1;

            atualizarCabecalhoStatus();
            renderCalendario();
            renderListaPerfis();
            renderTabuleiro();
            setAutosaveStatus('');
        } catch (err) {
            setAutosaveStatus(`<i class="fas fa-exclamation-circle me-1"></i>${err.message}`, 'text-danger');
        }
    }

    function atualizarCabecalhoStatus() {
        const statusBadge = document.getElementById('plan-status-badge');
        const btnRecolher = document.getElementById('btn-recolher-todos');
        const readonlyAlert = document.getElementById('plan-readonly-alert');
        const emptyState = document.getElementById('plan-empty-state');
        const boardWrapper = document.getElementById('plan-board-wrapper');

        if (!state.selectedPerfil) {
            statusBadge.className = 'badge bg-light text-dark border';
            statusBadge.innerHTML = '<i class="far fa-calendar me-1"></i>Nenhum perfil selecionado';
            btnRecolher.disabled = true;
            readonlyAlert.classList.add('d-none');
            emptyState.classList.remove('d-none');
            boardWrapper.classList.add('d-none');
            return;
        }

        const isPendente = state.selectedPerfil.status === 'pendente';
        statusBadge.className = isPendente
            ? 'badge bg-success text-white'
            : 'badge bg-secondary text-white';
        statusBadge.innerHTML = `<i class="far fa-calendar-check me-1"></i>Perfil ${formatarDataBR(state.selectedPerfil.data_agendada)} (${isPendente ? 'Agendado' : 'Executado'})`;

        btnRecolher.disabled = !isPendente;
        readonlyAlert.classList.toggle('d-none', isPendente);
        emptyState.classList.add('d-none');
        boardWrapper.classList.remove('d-none');
        boardWrapper.classList.toggle('board-readonly', !isPendente);
    }

    function renderBadge(mapa, tipoClasse) {
        const label = mapa.tipo ? `${mapa.identificador} - ${mapa.tipo}` : mapa.identificador;
        const alteradoClass = mapa.alterado_neste_perfil ? 'mapa-alterado-perfil' : '';
        const iconAlterado = mapa.alterado_neste_perfil ? '<i class="far fa-clock me-1" title="Alterado neste perfil"></i>' : '';
        return `<span class="badge ${tipoClasse} mapa-item ${alteradoClass}" data-mapa-id="${mapa.id}">${iconAlterado}${escapeHtml(label)}</span>`;
    }

    function renderTabuleiro() {
        destruirSortables();

        const dirBody = document.getElementById('tabela-dirigentes-body');
        const grpBody = document.getElementById('tabela-grupos-body');
        const dispContainer = document.getElementById('lista-mapas-disponiveis');

        const porDir = {};
        const porGrp = {};
        const disponiveis = [];

        state.mapasProjetados.forEach(m => {
            if (m.dirigente_id) {
                if (!porDir[m.dirigente_id]) porDir[m.dirigente_id] = [];
                porDir[m.dirigente_id].push(m);
            } else if (m.grupo_id) {
                if (!porGrp[m.grupo_id]) porGrp[m.grupo_id] = [];
                porGrp[m.grupo_id].push(m);
            } else {
                disponiveis.push(m);
            }
        });

        dirBody.innerHTML = state.dirigentes.map(d => {
            const lista = porDir[d.id] || [];
            const badges = lista.map(m => renderBadge(m, 'mapa-atribuido-badge')).join('');
            return `
                <tr>
                    <td><strong>${escapeHtml(d.nome)}</strong></td>
                    <td><div class="mapas-dirigente-container d-flex flex-wrap gap-1" data-destino-tipo="dirigente" data-dirigente-id="${d.id}">${badges}</div></td>
                </tr>`;
        }).join('') || '<tr><td colspan="2" class="text-center text-muted">Nenhum dirigente ativo.</td></tr>';

        dispContainer.dataset.destinoTipo = 'disponivel';
        dispContainer.innerHTML = disponiveis.map(m => renderBadge(m, 'mapa-disponivel-badge')).join('');

        grpBody.innerHTML = state.grupos.map(g => {
            const lista = porGrp[g.id] || [];
            const badges = lista.map(m => renderBadge(m, 'mapa-grupo-badge')).join('');
            return `
                <tr>
                    <td><span class="text-info fw-bold"><i class="fas fa-users me-1"></i>${escapeHtml(g.nome)}</span></td>
                    <td><div class="mapas-grupo-container d-flex flex-wrap gap-1" data-destino-tipo="grupo" data-grupo-id="${g.id}">${badges}</div></td>
                </tr>`;
        }).join('') || '<tr><td colspan="2" class="text-center text-muted">Nenhum grupo ativo.</td></tr>';

        if (state.selectedPerfil && state.selectedPerfil.status === 'pendente') {
            inicializarSortables();
        }
    }

    function destruirSortables() {
        state.sortableInstances.forEach(inst => inst.destroy());
        state.sortableInstances = [];
    }

    function inicializarSortables() {
        const containers = [
            document.getElementById('lista-mapas-disponiveis'),
            ...document.querySelectorAll('.mapas-dirigente-container'),
            ...document.querySelectorAll('.mapas-grupo-container')
        ].filter(Boolean);

        containers.forEach(container => {
            const inst = new Sortable(container, {
                group: 'planejamento-mapas',
                animation: 150,
                onEnd: async (evt) => {
                    if (evt.from === evt.to) return;

                    const itemEl = evt.item;
                    const mapaId = Number(itemEl.dataset.mapaId);
                    const destinoTipo = evt.to.dataset.destinoTipo;
                    const destDir = evt.to.dataset.dirigenteId ? Number(evt.to.dataset.dirigenteId) : null;
                    const destGrp = evt.to.dataset.grupoId ? Number(evt.to.dataset.grupoId) : null;

                    // Atualiza classe visual imediatamente
                    itemEl.classList.remove('mapa-atribuido-badge', 'mapa-disponivel-badge', 'mapa-grupo-badge');
                    if (destinoTipo === 'dirigente') itemEl.classList.add('mapa-atribuido-badge');
                    else if (destinoTipo === 'grupo') itemEl.classList.add('mapa-grupo-badge');
                    else itemEl.classList.add('mapa-disponivel-badge');

                    try {
                        setAutosaveStatus('<span class="spinner-border spinner-border-sm me-1"></span>Salvando...');
                        const res = await fetchJson(API_PLAN, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                action: 'salvar_movimentacao',
                                perfil_id: state.selectedPerfilId,
                                mapa_id: mapaId,
                                destino_tipo: destinoTipo,
                                destino_dirigente_id: destDir,
                                destino_grupo_id: destGrp
                            })
                        });

                        // Atualiza destaque de alteração no perfil
                        const mapaObj = state.mapasProjetados.find(m => m.id === mapaId);
                        if (mapaObj) {
                            mapaObj.dirigente_id = destDir;
                            mapaObj.grupo_id = destGrp;
                            mapaObj.alterado_neste_perfil = !res.removido_por_redundancia;
                        }
                        itemEl.classList.toggle('mapa-alterado-perfil', !res.removido_por_redundancia);
                        const clockIcon = itemEl.querySelector('.fa-clock');
                        if (!res.removido_por_redundancia && !clockIcon) {
                            itemEl.insertAdjacentHTML('afterbegin', '<i class="far fa-clock me-1" title="Alterado neste perfil"></i>');
                        } else if (res.removido_por_redundancia && clockIcon) {
                            clockIcon.remove();
                        }

                        await recarregarPerfis();
                        setAutosaveStatus('<i class="fas fa-check me-1"></i>Salvo', 'text-success');
                    } catch (err) {
                        setAutosaveStatus(`<i class="fas fa-times me-1"></i>Erro: ${err.message}`, 'text-danger');
                        await selecionarPerfil(state.selectedPerfilId);
                    }
                }
            });
            state.sortableInstances.push(inst);
        });
    }

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    // Navegação do calendário
    document.getElementById('cal-prev-month').addEventListener('click', () => {
        state.calMonth--;
        if (state.calMonth < 0) { state.calMonth = 11; state.calYear--; }
        renderCalendario();
    });

    document.getElementById('cal-next-month').addEventListener('click', () => {
        state.calMonth++;
        if (state.calMonth > 11) { state.calMonth = 0; state.calYear++; }
        renderCalendario();
    });

    // Confirmar criação de perfil
    document.getElementById('btn-confirmar-criar-perfil').addEventListener('click', async () => {
        if (!state.pendingCreateDate) return;
        const titulo = document.getElementById('criar-perfil-titulo').value.trim();
        try {
            const res = await fetchJson(API_PLAN, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'criar_perfil',
                    data_agendada: state.pendingCreateDate,
                    titulo
                })
            });
            bootstrap.Modal.getOrCreateInstance(modalCriarEl).hide();
            await recarregarPerfis();
            await selecionarPerfil(res.perfil.id);
        } catch (err) {
            setAutosaveStatus(`<i class="fas fa-times me-1"></i>${err.message}`, 'text-danger');
        }
    });

    // Confirmar exclusão de perfil
    document.getElementById('btn-confirmar-excluir-perfil').addEventListener('click', async () => {
        if (!state.pendingDeletePerfilId) return;
        try {
            await fetchJson(API_PLAN, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'excluir_perfil',
                    perfil_id: state.pendingDeletePerfilId
                })
            });
            bootstrap.Modal.getOrCreateInstance(modalExcluirEl).hide();
            if (Number(state.selectedPerfilId) === Number(state.pendingDeletePerfilId)) {
                state.selectedPerfilId = null;
                state.selectedPerfil = null;
                state.mapasProjetados = [];
                atualizarCabecalhoStatus();
                await recarregarPerfis();
            } else {
                await recarregarPerfis();
                if (state.selectedPerfilId) {
                    await selecionarPerfil(state.selectedPerfilId);
                }
            }
        } catch (err) {
            setAutosaveStatus(`<i class="fas fa-times me-1"></i>${err.message}`, 'text-danger');
        }
    });

    // Abrir modal Recolher Todos
    document.getElementById('btn-recolher-todos').addEventListener('click', () => {
        if (!state.selectedPerfil || state.selectedPerfil.status !== 'pendente') return;
        const ocupados = state.mapasProjetados.filter(m => m.dirigente_id || m.grupo_id).length;
        document.getElementById('recolher-todos-qtd').textContent = ocupados;
        document.getElementById('recolher-todos-data').textContent = formatarDataBR(state.selectedPerfil.data_agendada);
        bootstrap.Modal.getOrCreateInstance(modalRecolherEl).show();
    });

    // Confirmar Recolher Todos
    document.getElementById('btn-confirmar-recolher-todos').addEventListener('click', async () => {
        if (!state.selectedPerfilId) return;
        try {
            setAutosaveStatus('<span class="spinner-border spinner-border-sm me-1"></span>Recolhendo...');
            await fetchJson(API_PLAN, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'recolher_todos',
                    perfil_id: state.selectedPerfilId
                })
            });
            bootstrap.Modal.getOrCreateInstance(modalRecolherEl).hide();
            await recarregarPerfis();
            await selecionarPerfil(state.selectedPerfilId);
            setAutosaveStatus('<i class="fas fa-check me-1"></i>Todos recolhidos no perfil', 'text-success');
        } catch (err) {
            setAutosaveStatus(`<i class="fas fa-times me-1"></i>${err.message}`, 'text-danger');
        }
    });

    carregarBaseInicial();
});
