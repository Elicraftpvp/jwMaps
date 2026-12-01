<?php
// site/backend/dashboard_api.php
session_start();
date_default_timezone_set('America/Sao_Paulo');

header('Content-Type: application/json');
require_once __DIR__ . '/conexao.php';
require_once __DIR__ . '/planejamento_helper.php';

try {
    executarPlanejamentosPendentes($pdo);
} catch (Exception $e) {
    // Fallback silencioso para não interromper o dashboard
}

if (!isset($_SESSION['user_id'])) {
    http_response_code(401);
    echo json_encode(['message' => 'Acesso não autorizado. Por favor, faça login.']);
    exit;
}

define('PERM_DIRIGENTE', 1);
define('PERM_ADMIN', 2);
define('PERM_CARRINHO', 4);
define('PERM_PUBLICADOR', 8);
define('PERM_CAMPANHA', 16);

$user_id = (int)$_SESSION['user_id'];
$user_permissoes = (int)$_SESSION['permissoes'];

try {
    // 1. Estatísticas globais
    $disponiveisMapas = (int)$pdo->query("SELECT COUNT(id) FROM mapas WHERE dirigente_id IS NULL AND grupo_id IS NULL")->fetchColumn();
    $disponiveisPredios = (int)$pdo->query("SELECT COUNT(id) FROM mapas_predio WHERE dirigente_id IS NULL AND grupo_id IS NULL")->fetchColumn();

    $emUsoMapas = (int)$pdo->query("SELECT COUNT(id) FROM mapas WHERE dirigente_id IS NOT NULL OR grupo_id IS NOT NULL")->fetchColumn();
    $emUsoPredios = (int)$pdo->query("SELECT COUNT(id) FROM mapas_predio WHERE dirigente_id IS NOT NULL OR grupo_id IS NOT NULL")->fetchColumn();

    $atrasadosMapas = (int)$pdo->query("SELECT COUNT(id) FROM mapas WHERE (dirigente_id IS NOT NULL OR grupo_id IS NOT NULL) AND data_entrega IS NOT NULL AND DATEDIFF(CURDATE(), data_entrega) >= 30")->fetchColumn();
    $atrasadosPredios = (int)$pdo->query("SELECT COUNT(id) FROM mapas_predio WHERE (dirigente_id IS NOT NULL OR grupo_id IS NOT NULL) AND data_entrega IS NOT NULL AND DATEDIFF(CURDATE(), data_entrega) >= 30")->fetchColumn();

    $concluidos30d = (int)$pdo->query("
        SELECT
            (SELECT COUNT(*) FROM historico_mapas WHERE data_devolucao >= DATE_SUB(CURDATE(), INTERVAL 30 DAY)) +
            (SELECT COUNT(*) FROM historico_mapas_predio WHERE data_devolucao >= DATE_SUB(CURDATE(), INTERVAL 30 DAY))
    ")->fetchColumn();

    $concluidos30dAnt = (int)$pdo->query("
        SELECT
            (SELECT COUNT(*) FROM historico_mapas WHERE data_devolucao >= DATE_SUB(CURDATE(), INTERVAL 60 DAY) AND data_devolucao < DATE_SUB(CURDATE(), INTERVAL 30 DAY)) +
            (SELECT COUNT(*) FROM historico_mapas_predio WHERE data_devolucao >= DATE_SUB(CURDATE(), INTERVAL 60 DAY) AND data_devolucao < DATE_SUB(CURDATE(), INTERVAL 30 DAY))
    ")->fetchColumn();

    // Próximo agendamento pendente
    $proximoAgendamento = null;
    try {
        ensurePlanejamentoTables($pdo);
        $stmtProx = $pdo->query("
            SELECT pp.id, pp.escopo, pp.data_agendada, pp.titulo, COUNT(pm.id) AS total_mov
            FROM planejamento_perfis pp
            LEFT JOIN planejamento_movimentacoes pm ON pm.perfil_id = pp.id
            WHERE pp.status = 'pendente' AND pp.data_agendada >= CURDATE()
            GROUP BY pp.id
            ORDER BY pp.data_agendada ASC
            LIMIT 1
        ");
        $rowProx = $stmtProx->fetch(PDO::FETCH_ASSOC);
        if ($rowProx) {
            $proximoAgendamento = [
                'id' => (int)$rowProx['id'],
                'escopo' => $rowProx['escopo'],
                'data_agendada' => $rowProx['data_agendada'],
                'titulo' => $rowProx['titulo'],
                'total_mov' => (int)$rowProx['total_mov']
            ];
        }
    } catch (Exception $e) {
        $proximoAgendamento = null;
    }

    // 2. Atenção & Prazos (>= 30 dias, ordenados do mais antigo para o mais recente)
    $grupoNomeUtf8 = "CONVERT(g.nome USING utf8mb4) COLLATE utf8mb4_unicode_ci";
    $atrasados = $pdo->query("
        SELECT * FROM (
            SELECT
                'mapa' AS escopo,
                m.id,
                m.identificador,
                m.data_entrega,
                DATEDIFF(CURDATE(), m.data_entrega) AS dias,
                COALESCE(u.nome, CONCAT('Grupo: ', {$grupoNomeUtf8}), 'Sem responsável') AS responsavel
            FROM mapas m
            LEFT JOIN users u ON m.dirigente_id = u.id
            LEFT JOIN grupos g ON m.grupo_id = g.id
            WHERE (m.dirigente_id IS NOT NULL OR m.grupo_id IS NOT NULL)
              AND m.data_entrega IS NOT NULL
              AND DATEDIFF(CURDATE(), m.data_entrega) >= 30

            UNION ALL

            SELECT
                'predio' AS escopo,
                mp.id,
                mp.identificador,
                mp.data_entrega,
                DATEDIFF(CURDATE(), mp.data_entrega) AS dias,
                COALESCE(u.nome, CONCAT('Grupo: ', {$grupoNomeUtf8}), 'Sem responsável') AS responsavel
            FROM mapas_predio mp
            LEFT JOIN users u ON mp.dirigente_id = u.id
            LEFT JOIN grupos g ON mp.grupo_id = g.id
            WHERE (mp.dirigente_id IS NOT NULL OR mp.grupo_id IS NOT NULL)
              AND mp.data_entrega IS NOT NULL
              AND DATEDIFF(CURDATE(), mp.data_entrega) >= 30
        ) t
        ORDER BY t.dias DESC, t.identificador ASC
    ")->fetchAll(PDO::FETCH_ASSOC);

    // 3. Pulso do Território (Últimos 6 meses)
    $pulsoMensal = $pdo->query("
        SELECT mes_iso, mes_label, SUM(conclusoes) AS conclusoes
        FROM (
            SELECT DATE_FORMAT(data_devolucao, '%Y-%m') AS mes_iso, DATE_FORMAT(data_devolucao, '%m/%Y') AS mes_label, COUNT(*) AS conclusoes
            FROM historico_mapas
            WHERE data_devolucao >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH)
            GROUP BY mes_iso, mes_label
            UNION ALL
            SELECT DATE_FORMAT(data_devolucao, '%Y-%m') AS mes_iso, DATE_FORMAT(data_devolucao, '%m/%Y') AS mes_label, COUNT(*) AS conclusoes
            FROM historico_mapas_predio
            WHERE data_devolucao >= DATE_SUB(CURDATE(), INTERVAL 6 MONTH)
            GROUP BY mes_iso, mes_label
        ) m
        GROUP BY mes_iso, mes_label
        ORDER BY mes_iso ASC
    ")->fetchAll(PDO::FETCH_ASSOC);

    // 4. Últimas 5 movimentações (entregas e devoluções)
    $ultimasMovimentacoes = $pdo->query("
        SELECT * FROM (
            SELECT 'entrega' AS tipo_mov, 'mapa' AS escopo, m.identificador, COALESCE(u.nome, {$grupoNomeUtf8}) AS responsavel, m.data_entrega AS data_ref
            FROM mapas m
            LEFT JOIN users u ON m.dirigente_id = u.id
            LEFT JOIN grupos g ON m.grupo_id = g.id
            WHERE (m.dirigente_id IS NOT NULL OR m.grupo_id IS NOT NULL) AND m.data_entrega IS NOT NULL

            UNION ALL

            SELECT 'devolucao' AS tipo_mov, 'mapa' AS escopo, m.identificador, COALESCE(u.nome, {$grupoNomeUtf8}) AS responsavel, h.data_devolucao AS data_ref
            FROM historico_mapas h
            INNER JOIN mapas m ON h.mapa_id = m.id
            LEFT JOIN users u ON h.dirigente_id = u.id
            LEFT JOIN grupos g ON h.grupo_id = g.id
            WHERE h.data_devolucao IS NOT NULL

            UNION ALL

            SELECT 'entrega' AS tipo_mov, 'predio' AS escopo, mp.identificador, COALESCE(u.nome, {$grupoNomeUtf8}) AS responsavel, mp.data_entrega AS data_ref
            FROM mapas_predio mp
            LEFT JOIN users u ON mp.dirigente_id = u.id
            LEFT JOIN grupos g ON mp.grupo_id = g.id
            WHERE (mp.dirigente_id IS NOT NULL OR mp.grupo_id IS NOT NULL) AND mp.data_entrega IS NOT NULL

            UNION ALL

            SELECT 'devolucao' AS tipo_mov, 'predio' AS escopo, mp.identificador, COALESCE(u.nome, {$grupoNomeUtf8}) AS responsavel, hp.data_devolucao AS data_ref
            FROM historico_mapas_predio hp
            INNER JOIN mapas_predio mp ON hp.mapa_id = mp.id
            LEFT JOIN users u ON hp.dirigente_id = u.id
            LEFT JOIN grupos g ON hp.grupo_id = g.id
            WHERE hp.data_devolucao IS NOT NULL
        ) movs
        ORDER BY data_ref DESC
        LIMIT 5
    ")->fetchAll(PDO::FETCH_ASSOC);

    $response = [
        'user_permissoes' => $user_permissoes,
        'stats' => [
            'disponiveis_mapas' => $disponiveisMapas,
            'disponiveis_predios' => $disponiveisPredios,
            'em_uso_mapas' => $emUsoMapas,
            'em_uso_predios' => $emUsoPredios,
            'atrasados_30d' => $atrasadosMapas + $atrasadosPredios,
            'concluidos_30d' => $concluidos30d,
            'concluidos_30d_delta' => $concluidos30d - $concluidos30dAnt,
            'proximo_agendamento' => $proximoAgendamento
        ],
        'atrasados' => $atrasados,
        'pulso_mensal' => $pulsoMensal,
        'ultimas_movimentacoes' => $ultimasMovimentacoes
    ];

    // 5. Dados para Dirigentes / Publicadores
    $is_dirigente = ($user_permissoes & PERM_DIRIGENTE) === PERM_DIRIGENTE;
    $is_publicador = ($user_permissoes & PERM_PUBLICADOR) === PERM_PUBLICADOR;

    if ($is_dirigente || $is_publicador) {
        $stmtMeusMapas = $pdo->prepare("
            SELECT 'mapa' AS escopo, m.id, m.identificador, m.data_entrega, DATEDIFF(CURDATE(), m.data_entrega) AS dias_comigo, g.nome AS grupo_nome
            FROM mapas m
            LEFT JOIN grupos g ON m.grupo_id = g.id
            WHERE m.dirigente_id = ? OR m.grupo_id IN (SELECT grupo_id FROM grupo_membros WHERE user_id = ?)
            ORDER BY m.data_entrega ASC
        ");
        $stmtMeusMapas->execute([$user_id, $user_id]);
        $meusMapas = $stmtMeusMapas->fetchAll(PDO::FETCH_ASSOC);

        $stmtMeusPredios = $pdo->prepare("
            SELECT 'predio' AS escopo, mp.id, mp.identificador, mp.data_entrega, DATEDIFF(CURDATE(), mp.data_entrega) AS dias_comigo, g.nome AS grupo_nome
            FROM mapas_predio mp
            LEFT JOIN grupos g ON mp.grupo_id = g.id
            WHERE mp.dirigente_id = ? OR mp.grupo_id IN (SELECT grupo_id FROM grupo_membros WHERE user_id = ?)
            ORDER BY mp.data_entrega ASC
        ");
        $stmtMeusPredios->execute([$user_id, $user_id]);
        $meusPredios = $stmtMeusPredios->fetchAll(PDO::FETCH_ASSOC);

        $response['meus_territorios'] = array_merge($meusMapas, $meusPredios);

        // Próximas designações agendadas para este usuário
        try {
            $stmtAgendados = $pdo->prepare("
                SELECT
                    pp.escopo,
                    pp.data_agendada,
                    pp.titulo,
                    COALESCE(m.identificador, mp.identificador) AS identificador
                FROM planejamento_movimentacoes pm
                INNER JOIN planejamento_perfis pp ON pp.id = pm.perfil_id
                LEFT JOIN mapas m ON pp.escopo = 'mapa' AND m.id = pm.mapa_id
                LEFT JOIN mapas_predio mp ON pp.escopo = 'predio' AND mp.id = pm.mapa_id
                WHERE pp.status = 'pendente'
                  AND pp.data_agendada >= CURDATE()
                  AND (
                      pm.destino_dirigente_id = ?
                      OR pm.destino_grupo_id IN (SELECT grupo_id FROM grupo_membros WHERE user_id = ?)
                  )
                ORDER BY pp.data_agendada ASC
                LIMIT 5
            ");
            $stmtAgendados->execute([$user_id, $user_id]);
            $response['proximas_designacoes'] = $stmtAgendados->fetchAll(PDO::FETCH_ASSOC);
        } catch (Exception $e) {
            $response['proximas_designacoes'] = [];
        }
    }

    echo json_encode($response);
} catch (PDOException $e) {
    http_response_code(500);
    echo json_encode(['message' => 'Erro ao buscar dados do dashboard: ' . $e->getMessage()]);
}
