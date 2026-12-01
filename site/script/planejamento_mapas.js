// site/script/planejamento_mapas.js

document.addEventListener('DOMContentLoaded', () => {
    const config = Object.assign({
        escopo: 'mapa',
        enableMapaCompleto: true,
        enableGrupos: true,
        atribuidoBadgeClass: 'mapa-atribuido-badge',
        filterPlaceholder: 'Buscar dirigente, grupo ou mapa...',
        dispStorageKey: 'jwmaps_plan_disp_collapsed'
    }, window.PLANEJAMENTO_CONFIG || {});

    if (config.enableMapaCompleto && typeof initMapaCompletoCard === 'function' && document.getElementById('mapa-completo-container')) {
        initMapaCompletoCard('#mapa-completo-container');
    }

    const cardGruposEl = document.getElementById('card-plan-grupos');
    if (cardGruposEl && !config.enableGrupos) {
        cardGruposEl.classList.add('d-none');
    }

    const API_PLAN = `${API_BASE_URL_CONTROLE}/planejamento_mapas_api.php`;
    const API_DIR = `${API_BASE_URL_CONTROLE}/dirigentes_api.php?show_inactive=false`;
    const API_GRP = `${API_BASE_URL_CONTROLE}/grupos_api.php?show_inactive=false`;

    const getHojeSaoPaulo = () => {
        try {
            return new Intl.DateTimeFormat('en-CA', {
                timeZone: 'America/Sao_Paulo',
                year: 'numeric',
                month: '2-digit',
                day: '2-digit'
            }).format(new Date());
        } catch (_) {
            return new Date().toISOString().split('T')[0];
        }
    };

    const state = {
        escopo: config.escopo,
        hoje: getHojeSaoPaulo(),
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
        sortableInstances: [],
        filterInitialized: false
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
        if (!el) return;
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
            const requests = [
                fetchJson(`${API_PLAN}?escopo=${state.escopo}`),
                fetchJson(API_DIR)
            ];
            if (config.enableGrupos) {
                requests.push(fetchJson(API_GRP));
            }

            const [planData, dirData, grpData] = await Promise.all(requests);
            state.perfis = planData.perfis || [];
            if (planData.hoje) state.hoje = planData.hoje;
            state.dirigentes = dirData || [];
            state.grupos = grpData || [];

            renderCalendario();
            renderListaPerfis();

            const proximoPendente = state.perfis.find(p => p.status === 'pendente' && p.data_agendada >= state.hoje);
            if (!state.selectedPerfilId && proximoPendente) {
                await selecionarPerfil(proximoPendente.id);
            }
        } catch (err) {
            document.getElementById('lista-datas-programadas').innerHTML =
                `<div class="alert alert-danger mb-0">Erro ao carregar planejamento: ${err.message}</div>`;
        }
    }

    async function recarregarPerfis() {
        const planData = await fetchJson(`${API_PLAN}?escopo=${state.escopo}`);
        state.perfis = planData.perfis || [];
        if (planData.hoje) state.hoje = planData.hoje;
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

        const todayIso = state.hoje;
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
            const isPast = iso < todayIso;

            const classes = ['plan-cal-day'];
            if (iso === todayIso) classes.push('today');
            if (iso === selectedDate) classes.push('selected');
            if (isPast && !perfil) classes.push('cal-day-past-disabled');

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
                    return;
                }
                // Task 3: Bloqueia criação em datas passadas (< hoje)
                if (iso < state.hoje) {
                    return;
                }
                state.pendingCreateDate = iso;
                document.getElementById('criar-perfil-data-label').textContent = formatarDataBR(iso);
                document.getElementById('criar-perfil-titulo').value = '';
                bootstrap.Modal.getOrCreateInstance(modalCriarEl).show();
            });
        });
    }

    function renderListaPerfis() {
        const container = document.getElementById('lista-datas-programadas');
        // Task 4: Exibir apenas perfis pendentes e >= hoje na coluna lateral
        const pendentes = state.perfis.filter(p => p.status === 'pendente' && p.data_agendada >= state.hoje);

        document.getElementById('perfis-count-badge').textContent =
            `${pendentes.length} ${pendentes.length === 1 ? 'pendente' : 'pendentes'}`;

        if (pendentes.length === 0) {
            container.innerHTML = `
                <div class="text-center text-muted py-4">
                    <i class="far fa-calendar-times fa-lg mb-2 d-block"></i>
                    Nenhum agendamento pendente. Clique em uma data futura no calendário para programar.
                </div>`;
            return;
        }

        container.innerHTML = pendentes.map(p => {
            const isSelected = Number(p.id) === Number(state.selectedPerfilId);
            const tituloHtml = p.titulo ? `<div class="small text-dark fw-semibold mt-1">${escapeHtml(p.titulo)}</div>` : '';

            return `
                <div class="plan-perfil-card p-2 mb-2 pendente ${isSelected ? 'selected' : ''}" data-perfil-id="${p.id}">
                    <div class="d-flex justify-content-between align-items-start gap-2">
                        <div>
                            <div class="d-flex align-items-center gap-2 flex-wrap">
                                <span class="fw-bold"><i class="far fa-calendar me-1"></i>${formatarDataBR(p.data_agendada)}</span>
                                <span class="badge bg-success-subtle text-success border border-success-subtle">Agendado</span>
                            </div>
                            ${tituloHtml}
                            <div class="small text-muted mt-1">
                                ${p.total_entregas} entrega(s) &bull; ${p.total_devolucoes} devolução(ões)
                            </div>
                        </div>
                        <button type="button" class="btn btn-sm btn-outline-danger btn-del-perfil" data-id="${p.id}" data-date="${p.data_agendada}" title="Excluir agendamento">
                            <i class="fas fa-trash-alt"></i>
                        </button>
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
            const data = await fetchJson(`${API_PLAN}?action=estado_perfil&escopo=${state.escopo}&perfil_id=${perfilId}`);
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
        const readonlyText = document.getElementById('plan-readonly-text');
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

        const isPendente = state.selectedPerfil.status === 'pendente' && state.selectedPerfil.data_agendada >= state.hoje;
        const dataBR = formatarDataBR(state.selectedPerfil.data_agendada);

        statusBadge.className = isPendente
            ? 'badge bg-success text-white'
            : 'badge bg-secondary text-white';
        statusBadge.innerHTML = `<i class="far fa-calendar-check me-1"></i>Perfil ${dataBR} (${isPendente ? 'Agendado' : 'Executado'})`;

        btnRecolher.disabled = !isPendente;
        if (!isPendente && readonlyText) {
            readonlyText.textContent = `Visualizando histórico planejado executado em ${dataBR} (Somente leitura).`;
        }
        readonlyAlert.classList.toggle('d-none', isPendente);
        emptyState.classList.add('d-none');
        boardWrapper.classList.remove('d-none');
        boardWrapper.classList.toggle('board-readonly', !isPendente);
    }

    function renderBadge(mapa, tipoClasse) {
        const label = mapa.tipo ? `${mapa.identificador} - ${mapa.tipo}` : mapa.identificador;
        const alteradoClass = mapa.alterado_neste_perfil ? 'mapa-alterado-perfil' : '';
        const iconAlterado = mapa.alterado_neste_perfil ? '<i class="far fa-clock me-1" title="Alterado neste perfil"></i>' : '';
        const isEditable = state.selectedPerfil && state.selectedPerfil.status === 'pendente' && state.selectedPerfil.data_agendada >= state.hoje;
        const handleHtml = isEditable ? '<span class="drag-handle" aria-label="Arrastar"><i class="fas fa-grip-vertical"></i></span>' : '';
        return `<span class="badge ${tipoClasse} mapa-item ${alteradoClass}" data-mapa-id="${mapa.id}">${handleHtml}${iconAlterado}${escapeHtml(label)}</span>`;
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
            } else if (m.grupo_id && config.enableGrupos) {
                if (!porGrp[m.grupo_id]) porGrp[m.grupo_id] = [];
                porGrp[m.grupo_id].push(m);
            } else {
                disponiveis.push(m);
            }
        });

        dirBody.innerHTML = state.dirigentes.map(d => {
            const lista = porDir[d.id] || [];
            const badges = lista.map(m => renderBadge(m, config.atribuidoBadgeClass)).join('');
            return `
                <tr>
                    <td><strong>${escapeHtml(d.nome)}</strong></td>
                    <td><div class="mapas-dirigente-container d-flex flex-wrap gap-1" data-destino-tipo="dirigente" data-dirigente-id="${d.id}">${badges}</div></td>
                </tr>`;
        }).join('') || '<tr><td colspan="2" class="text-center text-muted">Nenhum dirigente ativo.</td></tr>';

        dispContainer.dataset.destinoTipo = 'disponivel';
        dispContainer.innerHTML = disponiveis.map(m => renderBadge(m, 'mapa-disponivel-badge')).join('');

        if (config.enableGrupos && grpBody) {
            grpBody.innerHTML = state.grupos.map(g => {
                const lista = porGrp[g.id] || [];
                const badges = lista.map(m => renderBadge(m, 'mapa-grupo-badge')).join('');
                return `
                    <tr>
                        <td><span class="text-info fw-bold"><i class="fas fa-users me-1"></i>${escapeHtml(g.nome)}</span></td>
                        <td><div class="mapas-grupo-container d-flex flex-wrap gap-1" data-destino-tipo="grupo" data-grupo-id="${g.id}">${badges}</div></td>
                    </tr>`;
            }).join('') || '<tr><td colspan="2" class="text-center text-muted">Nenhum grupo ativo.</td></tr>';
        }

        if (typeof BoardMobileHelper !== 'undefined') {
            BoardMobileHelper.updateAllCounts(document);
            if (!state.filterInitialized) {
                BoardMobileHelper.initFilterBar('#board-filter-container', { placeholder: config.filterPlaceholder });
                BoardMobileHelper.enhanceDisponiveisCard(document.getElementById('card-mapas-disponiveis'), config.dispStorageKey);
                state.filterInitialized = true;
            }
        }

        const isEditable = state.selectedPerfil && state.selectedPerfil.status === 'pendente' && state.selectedPerfil.data_agendada >= state.hoje;
        if (isEditable) {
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
            ...(config.enableGrupos ? document.querySelectorAll('.mapas-grupo-container') : [])
        ].filter(Boolean);

        const groupName = `planejamento-${state.escopo}`;

        containers.forEach(container => {
            const baseOpts = {
                group: groupName,
                animation: 150,
                draggable: '.mapa-item',
                onEnd: async (evt) => {
                    if (evt.from === evt.to) return;

                    const itemEl = evt.item;
                    const mapaId = Number(itemEl.dataset.mapaId);
                    const destinoTipo = evt.to.dataset.destinoTipo;
                    const destDir = evt.to.dataset.dirigenteId ? Number(evt.to.dataset.dirigenteId) : null;
                    const destGrp = evt.to.dataset.grupoId ? Number(evt.to.dataset.grupoId) : null;

                    itemEl.classList.remove('mapa-atribuido-badge', 'mapa-predio-badge', 'mapa-disponivel-badge', 'mapa-grupo-badge');
                    if (destinoTipo === 'dirigente') itemEl.classList.add(config.atribuidoBadgeClass);
                    else if (destinoTipo === 'grupo') itemEl.classList.add('mapa-grupo-badge');
                    else itemEl.classList.add('mapa-disponivel-badge');

                    try {
                        setAutosaveStatus('<span class="spinner-border spinner-border-sm me-1"></span>Salvando...');
                        const res = await fetchJson(API_PLAN, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                action: 'salvar_movimentacao',
                                escopo: state.escopo,
                                perfil_id: state.selectedPerfilId,
                                mapa_id: mapaId,
                                destino_tipo: destinoTipo,
                                destino_dirigente_id: destDir,
                                destino_grupo_id: destGrp
                            })
                        });

                        const mapaObj = state.mapasProjetados.find(m => m.id === mapaId);
                        if (mapaObj) {
                            mapaObj.dirigente_id = destDir;
                            mapaObj.grupo_id = destGrp;
                            mapaObj.alterado_neste_perfil = !res.removido_por_redundancia;
                        }
                        itemEl.classList.toggle('mapa-alterado-perfil', !res.removido_por_redundancia);
                        const clockIcon = itemEl.querySelector('.fa-clock');
                        if (!res.removido_por_redundancia && !clockIcon) {
                            const handle = itemEl.querySelector('.drag-handle');
                            if (handle) {
                                handle.insertAdjacentHTML('afterend', '<i class="far fa-clock me-1" title="Alterado neste perfil"></i>');
                            } else {
                                itemEl.insertAdjacentHTML('afterbegin', '<i class="far fa-clock me-1" title="Alterado neste perfil"></i>');
                            }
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
            };

            const opts = (typeof BoardMobileHelper !== 'undefined')
                ? BoardMobileHelper.getSortableOptions(baseOpts)
                : baseOpts;

            state.sortableInstances.push(new Sortable(container, opts));
        });
    }

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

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

    document.getElementById('btn-confirmar-criar-perfil').addEventListener('click', async () => {
        if (!state.pendingCreateDate) return;
        const titulo = document.getElementById('criar-perfil-titulo').value.trim();
        try {
            const res = await fetchJson(API_PLAN, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'criar_perfil',
                    escopo: state.escopo,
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

    document.getElementById('btn-confirmar-excluir-perfil').addEventListener('click', async () => {
        if (!state.pendingDeletePerfilId) return;
        try {
            await fetchJson(API_PLAN, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'excluir_perfil',
                    escopo: state.escopo,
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

    document.getElementById('btn-recolher-todos').addEventListener('click', () => {
        if (!state.selectedPerfil || state.selectedPerfil.status !== 'pendente') return;
        const ocupados = state.mapasProjetados.filter(m => m.dirigente_id || m.grupo_id).length;
        document.getElementById('recolher-todos-qtd').textContent = ocupados;
        document.getElementById('recolher-todos-data').textContent = formatarDataBR(state.selectedPerfil.data_agendada);
        bootstrap.Modal.getOrCreateInstance(modalRecolherEl).show();
    });

    document.getElementById('btn-confirmar-recolher-todos').addEventListener('click', async () => {
        if (!state.selectedPerfilId) return;
        try {
            setAutosaveStatus('<span class="spinner-border spinner-border-sm me-1"></span>Recolhendo...');
            await fetchJson(API_PLAN, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'recolher_todos',
                    escopo: state.escopo,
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
