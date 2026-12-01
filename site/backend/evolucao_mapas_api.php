<?php
// site/backend/evolucao_mapas_api.php
session_start();

header('Content-Type: application/json');
require_once __DIR__ . '/conexao.php';

if (!isset($_SESSION['user_id'])) {
    http_response_code(401);
    echo json_encode(['error' => 'Acesso não autorizado. Por favor, faça login.']);
    exit;
}

define('PERM_ADMIN', 2);
define('PERM_CAMPANHA', 16);

$perms = (int)($_SESSION['permissoes'] ?? 0);
if (($perms & PERM_ADMIN) !== PERM_ADMIN && ($perms & PERM_CAMPANHA) !== PERM_CAMPANHA) {
    http_response_code(403);
    echo json_encode(['error' => 'Permissão insuficiente para acessar a Evolução dos Mapas.']);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    http_response_code(405);
    echo json_encode(['error' => 'Método não permitido.']);
    exit;
}

try {
    $escopo = (($_GET['escopo'] ?? 'mapa') === 'predio') ? 'predio' : 'mapa';
    $tabelaHist = $escopo === 'predio' ? 'historico_mapas_predio' : 'historico_mapas';
    $tabelaMapas = $escopo === 'predio' ? 'mapas_predio' : 'mapas';

    $periodo = $_GET['periodo'] ?? '6meses';
    $dataInicio = $_GET['data_inicio'] ?? '';
    $dataFim = $_GET['data_fim'] ?? '';
    $tipo = $_GET['tipo'] ?? 'todos';
    $regiao = $_GET['regiao'] ?? 'todos';
    $posse = $_GET['posse'] ?? 'todos';

    $where = ['1=1'];
    $params = [];

    switch ($periodo) {
        case '3meses':
            $where[] = 'h.data_devolucao >= DATE_SUB(CURDATE(), INTERVAL 3 MONTH)';
            break;
        case '6meses':
            $where[] = 'h.data_devolucao >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH)';
            break;
        case '1ano':
            $where[] = 'h.data_devolucao >= DATE_SUB(CURDATE(), INTERVAL 1 YEAR)';
            break;
        case 'personalizado':
            if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $dataInicio)) {
                $where[] = 'h.data_devolucao >= ?';
                $params[] = $dataInicio;
            }
            if (preg_match('/^\d{4}-\d{2}-\d{2}$/', $dataFim)) {
                $where[] = 'h.data_devolucao <= ?';
                $params[] = $dataFim;
            }
            break;
        case 'completo':
        default:
            break;
    }

    if ($tipo !== 'todos' && $tipo !== '') {
        $where[] = 'm.tipo = ?';
        $params[] = $tipo;
    }
    if ($regiao !== 'todos' && $regiao !== '') {
        $where[] = 'm.regiao = ?';
        $params[] = $regiao;
    }
    if ($posse === 'dirigentes') {
        $where[] = 'h.dirigente_id IS NOT NULL';
    } elseif ($posse === 'grupos') {
        $where[] = 'h.grupo_id IS NOT NULL';
    }

    $whereSql = implode(' AND ', $where);
    $diasExpr = "GREATEST(0, DATEDIFF(h.data_devolucao, h.data_entrega))";

    // Opções de filtros
    $tiposDisponiveis = $pdo->query("SELECT DISTINCT tipo FROM {$tabelaMapas} WHERE tipo IS NOT NULL AND tipo <> '' ORDER BY tipo ASC")->fetchAll(PDO::FETCH_COLUMN);
    $regioesDisponiveis = $pdo->query("SELECT DISTINCT regiao FROM {$tabelaMapas} WHERE regiao IS NOT NULL AND regiao <> '' ORDER BY regiao ASC")->fetchAll(PDO::FETCH_COLUMN);

    // 1. KPIs
    $stmtKpi = $pdo->prepare("
        SELECT
            COUNT(*) AS mapas_concluidos,
            COALESCE(ROUND(AVG({$diasExpr}), 1), 0) AS tempo_medio_dias,
            COALESCE(SUM(h.pessoas_faladas_total), 0) AS total_pessoas,
            COALESCE(ROUND(AVG(h.pessoas_faladas_total), 1), 0) AS media_pessoas_conclusao
        FROM {$tabelaHist} h
        INNER JOIN {$tabelaMapas} m ON h.mapa_id = m.id
        WHERE {$whereSql}
    ");
    $stmtKpi->execute($params);
    $kpis = $stmtKpi->fetch(PDO::FETCH_ASSOC);

    // Líder de conclusões
    $grupoNomeUtf8 = "CONVERT(g.nome USING utf8mb4) COLLATE utf8mb4_unicode_ci";
    $stmtLider = $pdo->prepare("
        SELECT
            COALESCE(u.nome, {$grupoNomeUtf8}, 'Não identificado') AS nome,
            COUNT(*) AS total
        FROM {$tabelaHist} h
        INNER JOIN {$tabelaMapas} m ON h.mapa_id = m.id
        LEFT JOIN users u ON h.dirigente_id = u.id
        LEFT JOIN grupos g ON h.grupo_id = g.id
        WHERE {$whereSql}
        GROUP BY COALESCE(u.nome, {$grupoNomeUtf8}, 'Não identificado')
        ORDER BY total DESC
        LIMIT 1
    ");
    $stmtLider->execute($params);
    $lider = $stmtLider->fetch(PDO::FETCH_ASSOC) ?: ['nome' => '—', 'total' => 0];

    // 2. Evolução Mensal
    $stmtMensal = $pdo->prepare("
        SELECT
            DATE_FORMAT(h.data_devolucao, '%Y-%m') AS mes_iso,
            DATE_FORMAT(h.data_devolucao, '%m/%Y') AS mes_label,
            COUNT(*) AS conclusoes,
            COALESCE(SUM(h.pessoas_faladas_total), 0) AS pessoas_faladas
        FROM {$tabelaHist} h
        INNER JOIN {$tabelaMapas} m ON h.mapa_id = m.id
        WHERE {$whereSql} AND h.data_devolucao IS NOT NULL
        GROUP BY mes_iso, mes_label
        ORDER BY mes_iso ASC
    ");
    $stmtMensal->execute($params);
    $evolucaoMensal = $stmtMensal->fetchAll(PDO::FETCH_ASSOC);

    // 3. Ranking de Dirigentes/Grupos (Top 10 por conclusões e por pessoas)
    $sqlRankingBase = "
        SELECT
            COALESCE(u.nome, {$grupoNomeUtf8}, 'Não identificado') AS nome,
            CASE WHEN h.dirigente_id IS NOT NULL THEN 'Dirigente' ELSE 'Grupo' END AS categoria,
            COUNT(*) AS total_conclusoes,
            COALESCE(SUM(h.pessoas_faladas_total), 0) AS total_pessoas
        FROM {$tabelaHist} h
        INNER JOIN {$tabelaMapas} m ON h.mapa_id = m.id
        LEFT JOIN users u ON h.dirigente_id = u.id
        LEFT JOIN grupos g ON h.grupo_id = g.id
        WHERE {$whereSql}
        GROUP BY nome, categoria
    ";
    $stmtRankConc = $pdo->prepare($sqlRankingBase . " ORDER BY total_conclusoes DESC, total_pessoas DESC LIMIT 10");
    $stmtRankConc->execute($params);
    $rankPorConclusoes = $stmtRankConc->fetchAll(PDO::FETCH_ASSOC);

    $stmtRankPess = $pdo->prepare($sqlRankingBase . " ORDER BY total_pessoas DESC, total_conclusoes DESC LIMIT 10");
    $stmtRankPess->execute($params);
    $rankPorPessoas = $stmtRankPess->fetchAll(PDO::FETCH_ASSOC);

    // 4. Permanência média por mapa/prédio
    $stmtPerm = $pdo->prepare("
        SELECT
            m.id,
            m.identificador,
            ROUND(AVG({$diasExpr}), 1) AS media_dias,
            COUNT(*) AS total_conclusoes
        FROM {$tabelaHist} h
        INNER JOIN {$tabelaMapas} m ON h.mapa_id = m.id
        WHERE {$whereSql}
        GROUP BY m.id, m.identificador
        ORDER BY media_dias DESC
        LIMIT 20
    ");
    $stmtPerm->execute($params);
    $permanenciaPorMapa = $stmtPerm->fetchAll(PDO::FETCH_ASSOC);

    // Expressão de cobertura para Prédios
    $coberturaSelect = $escopo === 'predio'
        ? ", ROUND(LEAST(100, (AVG(h.pessoas_faladas_total) / GREATEST(1, (m.apt_fim - m.apt_inicio + 1) * GREATEST(1, COALESCE(NULLIF((SELECT COUNT(*) FROM blocos b WHERE b.mapa_id = m.id), 0), (m.bloco_fim - m.bloco_inicio + 1))))) * 100), 1) AS taxa_cobertura"
        : "";
    $groupExtraPredio = $escopo === 'predio' ? ", m.apt_inicio, m.apt_fim, m.bloco_inicio, m.bloco_fim" : "";

    // 5. Mapas/Prédios com mais pessoas faladas (total, média e cobertura para prédios)
    $sqlTopMapasBase = "
        SELECT
            m.id,
            m.identificador,
            COUNT(*) AS total_conclusoes,
            COALESCE(SUM(h.pessoas_faladas_total), 0) AS total_pessoas,
            ROUND(AVG(h.pessoas_faladas_total), 1) AS media_pessoas
            {$coberturaSelect}
        FROM {$tabelaHist} h
        INNER JOIN {$tabelaMapas} m ON h.mapa_id = m.id
        WHERE {$whereSql}
        GROUP BY m.id, m.identificador {$groupExtraPredio}
    ";
    $stmtTopTotal = $pdo->prepare($sqlTopMapasBase . " ORDER BY total_pessoas DESC LIMIT 15");
    $stmtTopTotal->execute($params);
    $topMapasTotal = $stmtTopTotal->fetchAll(PDO::FETCH_ASSOC);

    $stmtTopMedia = $pdo->prepare($sqlTopMapasBase . " ORDER BY media_pessoas DESC LIMIT 15");
    $stmtTopMedia->execute($params);
    $topMapasMedia = $stmtTopMedia->fetchAll(PDO::FETCH_ASSOC);

    $topMapasCobertura = [];
    if ($escopo === 'predio') {
        $stmtTopCob = $pdo->prepare($sqlTopMapasBase . " ORDER BY taxa_cobertura DESC LIMIT 15");
        $stmtTopCob->execute($params);
        $topMapasCobertura = $stmtTopCob->fetchAll(PDO::FETCH_ASSOC);
    }

    // 6. Distribuição por Região e Tipo
    $stmtDistRegiao = $pdo->prepare("
        SELECT
            COALESCE(NULLIF(m.regiao, ''), 'Sem região') AS label,
            COUNT(*) AS conclusoes,
            COALESCE(SUM(h.pessoas_faladas_total), 0) AS pessoas_faladas
        FROM {$tabelaHist} h
        INNER JOIN {$tabelaMapas} m ON h.mapa_id = m.id
        WHERE {$whereSql}
        GROUP BY label
        ORDER BY conclusoes DESC
    ");
    $stmtDistRegiao->execute($params);
    $distRegiao = $stmtDistRegiao->fetchAll(PDO::FETCH_ASSOC);

    $stmtDistTipo = $pdo->prepare("
        SELECT
            COALESCE(NULLIF(m.tipo, ''), 'Sem tipo') AS label,
            COUNT(*) AS conclusoes,
            COALESCE(SUM(h.pessoas_faladas_total), 0) AS pessoas_faladas
        FROM {$tabelaHist} h
        INNER JOIN {$tabelaMapas} m ON h.mapa_id = m.id
        WHERE {$whereSql}
        GROUP BY label
        ORDER BY conclusoes DESC
    ");
    $stmtDistTipo->execute($params);
    $distTipo = $stmtDistTipo->fetchAll(PDO::FETCH_ASSOC);

    // 7. Tabela Consolidada
    $stmtTabela = $pdo->prepare("
        SELECT
            m.id,
            m.identificador,
            m.tipo,
            m.regiao,
            COUNT(*) AS total_conclusoes,
            MIN({$diasExpr}) AS menor_tempo,
            ROUND(AVG({$diasExpr}), 1) AS tempo_medio,
            MAX({$diasExpr}) AS maior_tempo,
            COALESCE(SUM(h.pessoas_faladas_total), 0) AS total_pessoas,
            ROUND(AVG(h.pessoas_faladas_total), 1) AS media_pessoas,
            MAX(h.data_devolucao) AS ultima_conclusao
            {$coberturaSelect}
        FROM {$tabelaHist} h
        INNER JOIN {$tabelaMapas} m ON h.mapa_id = m.id
        WHERE {$whereSql}
        GROUP BY m.id, m.identificador, m.tipo, m.regiao {$groupExtraPredio}
        ORDER BY total_conclusoes DESC, m.identificador ASC
    ");
    $stmtTabela->execute($params);
    $tabelaConsolidada = $stmtTabela->fetchAll(PDO::FETCH_ASSOC);

    echo json_encode([
        'filtros_opcoes' => [
            'tipos' => $tiposDisponiveis,
            'regioes' => $regioesDisponiveis
        ],
        'kpis' => [
            'mapas_concluidos' => (int)$kpis['mapas_concluidos'],
            'tempo_medio_dias' => (float)$kpis['tempo_medio_dias'],
            'total_pessoas' => (int)$kpis['total_pessoas'],
            'media_pessoas_conclusao' => (float)$kpis['media_pessoas_conclusao'],
            'lider_conclusoes' => [
                'nome' => $lider['nome'],
                'total' => (int)$lider['total']
            ]
        ],
        'evolucao_mensal' => $evolucaoMensal,
        'ranking_responsaveis' => [
            'por_conclusoes' => $rankPorConclusoes,
            'por_pessoas' => $rankPorPessoas
        ],
        'permanencia_por_mapa' => $permanenciaPorMapa,
        'top_mapas_pessoas' => [
            'por_total' => $topMapasTotal,
            'por_media' => $topMapasMedia,
            'por_cobertura' => $topMapasCobertura
        ],
        'distribuicao' => [
            'regiao' => $distRegiao,
            'tipo' => $distTipo
        ],
        'tabela_consolidada' => $tabelaConsolidada
    ]);
} catch (PDOException $e) {
    http_response_code(500);
    echo json_encode(['error' => 'Erro ao consultar dados analíticos: ' . $e->getMessage()]);
}
