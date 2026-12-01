<?php
// site/backend/planejamento_mapas_api.php
session_start();

header('Content-Type: application/json');
require_once __DIR__ . '/conexao.php';
require_once __DIR__ . '/planejamento_helper.php';

header("Access-Control-Allow-Origin: *");
header("Access-Control-Allow-Methods: GET, POST, OPTIONS");
header("Access-Control-Allow-Headers: Content-Type, Authorization");

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    exit(0);
}

$method = $_SERVER['REQUEST_METHOD'];

try {
    ensurePlanejamentoTables($pdo);
    // Fallback automático (lazy execution) caso existam agendamentos vencidos
    executarPlanejamentosPendentes($pdo);

    if ($method === 'GET') {
        $action = $_GET['action'] ?? 'listar';

        if ($action === 'estado_perfil') {
            $perfilId = isset($_GET['perfil_id']) ? (int)$_GET['perfil_id'] : 0;
            if ($perfilId <= 0) {
                throw new Exception('perfil_id inválido.', 400);
            }

            $stmtPerfil = $pdo->prepare("SELECT * FROM planejamento_perfis WHERE id = ?");
            $stmtPerfil->execute([$perfilId]);
            $perfil = $stmtPerfil->fetch(PDO::FETCH_ASSOC);
            if (!$perfil) {
                throw new Exception('Perfil de planejamento não encontrado.', 404);
            }

            $mapasRows = $pdo->query("
                SELECT m.id, m.identificador, m.tipo, m.regiao, m.dirigente_id, m.grupo_id
                FROM mapas m
                ORDER BY CAST(REGEXP_SUBSTR(m.identificador, '[0-9]+') AS UNSIGNED) ASC, m.identificador ASC
            ")->fetchAll(PDO::FETCH_ASSOC);

            $estadoBase = ($perfil['status'] === 'pendente')
                ? calcularEstadoBaseAntesDe($pdo, $perfil['data_agendada'])
                : [];

            $stmtMovs = $pdo->prepare("SELECT * FROM planejamento_movimentacoes WHERE perfil_id = ?");
            $stmtMovs->execute([$perfilId]);
            $movsPorMapa = [];
            foreach ($stmtMovs->fetchAll(PDO::FETCH_ASSOC) as $mov) {
                $movsPorMapa[(int)$mov['mapa_id']] = $mov;
            }

            $mapasProjetados = [];
            foreach ($mapasRows as $m) {
                $mId = (int)$m['id'];
                if ($perfil['status'] === 'pendente') {
                    $baseDir = $estadoBase[$mId]['dirigente_id'] ?? null;
                    $baseGrp = $estadoBase[$mId]['grupo_id'] ?? null;
                } else {
                    $baseDir = $m['dirigente_id'] !== null ? (int)$m['dirigente_id'] : null;
                    $baseGrp = $m['grupo_id'] !== null ? (int)$m['grupo_id'] : null;
                }

                $finalDir = $baseDir;
                $finalGrp = $baseGrp;
                $alteradoNestePerfil = false;

                if (isset($movsPorMapa[$mId])) {
                    $mov = $movsPorMapa[$mId];
                    $alteradoNestePerfil = true;
                    if ($mov['destino_tipo'] === 'dirigente') {
                        $finalDir = $mov['destino_dirigente_id'] ? (int)$mov['destino_dirigente_id'] : null;
                        $finalGrp = null;
                    } elseif ($mov['destino_tipo'] === 'grupo') {
                        $finalDir = null;
                        $finalGrp = $mov['destino_grupo_id'] ? (int)$mov['destino_grupo_id'] : null;
                    } else {
                        $finalDir = null;
                        $finalGrp = null;
                    }
                }

                $mapasProjetados[] = [
                    'id' => $mId,
                    'identificador' => $m['identificador'],
                    'tipo' => $m['tipo'],
                    'regiao' => $m['regiao'],
                    'dirigente_id' => $finalDir,
                    'grupo_id' => $finalGrp,
                    'base_dirigente_id' => $baseDir,
                    'base_grupo_id' => $baseGrp,
                    'alterado_neste_perfil' => $alteradoNestePerfil
                ];
            }

            echo json_encode([
                'perfil' => $perfil,
                'mapas' => $mapasProjetados
            ]);
            exit;
        }

        // Padrão: listar todos os perfis com contagem de entregas e devoluções
        $perfis = $pdo->query("
            SELECT
                pp.id,
                pp.data_agendada,
                pp.titulo,
                pp.status,
                pp.executado_em,
                pp.criado_em,
                COALESCE(SUM(CASE WHEN pm.destino_tipo IN ('dirigente', 'grupo') THEN 1 ELSE 0 END), 0) AS total_entregas,
                COALESCE(SUM(CASE WHEN pm.destino_tipo = 'disponivel' THEN 1 ELSE 0 END), 0) AS total_devolucoes
            FROM planejamento_perfis pp
            LEFT JOIN planejamento_movimentacoes pm ON pm.perfil_id = pp.id
            GROUP BY pp.id
            ORDER BY pp.data_agendada ASC
        ")->fetchAll(PDO::FETCH_ASSOC);

        echo json_encode(['perfis' => $perfis]);
        exit;
    }

    if ($method === 'POST') {
        $data = json_decode(file_get_contents('php://input'), true) ?: [];
        $action = $data['action'] ?? '';

        switch ($action) {
            case 'criar_perfil':
                $dataAgendada = trim($data['data_agendada'] ?? '');
                $titulo = trim($data['titulo'] ?? '');
                if (!preg_match('/^\d{4}-\d{2}-\d{2}$/', $dataAgendada)) {
                    throw new Exception('Data agendada inválida.', 400);
                }

                $stmtCheck = $pdo->prepare("SELECT * FROM planejamento_perfis WHERE data_agendada = ?");
                $stmtCheck->execute([$dataAgendada]);
                $existente = $stmtCheck->fetch(PDO::FETCH_ASSOC);

                if ($existente) {
                    echo json_encode(['perfil' => $existente, 'created' => false]);
                    break;
                }

                $stmtIns = $pdo->prepare("INSERT INTO planejamento_perfis (data_agendada, titulo, status) VALUES (?, ?, 'pendente')");
                $stmtIns->execute([$dataAgendada, $titulo !== '' ? $titulo : null]);
                $newId = (int)$pdo->lastInsertId();

                $stmtFetch = $pdo->prepare("SELECT * FROM planejamento_perfis WHERE id = ?");
                $stmtFetch->execute([$newId]);
                echo json_encode(['perfil' => $stmtFetch->fetch(PDO::FETCH_ASSOC), 'created' => true]);
                break;

            case 'excluir_perfil':
                $perfilId = (int)($data['perfil_id'] ?? 0);
                if ($perfilId <= 0) throw new Exception('perfil_id inválido.', 400);

                $stmtCheck = $pdo->prepare("SELECT status FROM planejamento_perfis WHERE id = ?");
                $stmtCheck->execute([$perfilId]);
                $perfil = $stmtCheck->fetch(PDO::FETCH_ASSOC);
                if (!$perfil) throw new Exception('Perfil não encontrado.', 404);
                if ($perfil['status'] === 'executado') {
                    throw new Exception('Perfis já executados não podem ser excluídos.', 400);
                }

                $pdo->prepare("DELETE FROM planejamento_perfis WHERE id = ?")->execute([$perfilId]);
                echo json_encode(['message' => 'Agendamento excluído com sucesso.']);
                break;

            case 'salvar_movimentacao':
                $perfilId = (int)($data['perfil_id'] ?? 0);
                $mapaId = (int)($data['mapa_id'] ?? 0);
                $destinoTipo = $data['destino_tipo'] ?? '';
                $destDir = !empty($data['destino_dirigente_id']) ? (int)$data['destino_dirigente_id'] : null;
                $destGrp = !empty($data['destino_grupo_id']) ? (int)$data['destino_grupo_id'] : null;

                if ($perfilId <= 0 || $mapaId <= 0 || !in_array($destinoTipo, ['disponivel', 'dirigente', 'grupo'], true)) {
                    throw new Exception('Dados inválidos para movimentação.', 400);
                }
                if ($destinoTipo === 'dirigente' && !$destDir) {
                    throw new Exception('Dirigente de destino não informado.', 400);
                }
                if ($destinoTipo === 'grupo' && !$destGrp) {
                    throw new Exception('Grupo de destino não informado.', 400);
                }
                if ($destinoTipo === 'disponivel') {
                    $destDir = null;
                    $destGrp = null;
                } elseif ($destinoTipo === 'dirigente') {
                    $destGrp = null;
                } else {
                    $destDir = null;
                }

                $stmtPerfil = $pdo->prepare("SELECT * FROM planejamento_perfis WHERE id = ?");
                $stmtPerfil->execute([$perfilId]);
                $perfil = $stmtPerfil->fetch(PDO::FETCH_ASSOC);
                if (!$perfil) throw new Exception('Perfil não encontrado.', 404);
                if ($perfil['status'] !== 'pendente') {
                    throw new Exception('Este perfil já foi executado e está bloqueado para edição.', 400);
                }

                // Verifica estado herdado antes deste perfil para remover redundância se voltou ao mesmo dono
                $estadoBase = calcularEstadoBaseAntesDe($pdo, $perfil['data_agendada']);
                $baseDir = $estadoBase[$mapaId]['dirigente_id'] ?? null;
                $baseGrp = $estadoBase[$mapaId]['grupo_id'] ?? null;

                $removidoPorRedundancia = false;
                if ($baseDir === $destDir && $baseGrp === $destGrp) {
                    $pdo->prepare("DELETE FROM planejamento_movimentacoes WHERE perfil_id = ? AND mapa_id = ?")
                        ->execute([$perfilId, $mapaId]);
                    $removidoPorRedundancia = true;
                } else {
                    $pdo->prepare("
                        INSERT INTO planejamento_movimentacoes
                            (perfil_id, mapa_id, destino_tipo, destino_dirigente_id, destino_grupo_id)
                        VALUES (?, ?, ?, ?, ?)
                        ON DUPLICATE KEY UPDATE
                            destino_tipo = VALUES(destino_tipo),
                            destino_dirigente_id = VALUES(destino_dirigente_id),
                            destino_grupo_id = VALUES(destino_grupo_id)
                    ")->execute([$perfilId, $mapaId, $destinoTipo, $destDir, $destGrp]);
                }

                $stmtCounts = $pdo->prepare("
                    SELECT
                        COALESCE(SUM(CASE WHEN destino_tipo IN ('dirigente', 'grupo') THEN 1 ELSE 0 END), 0) AS total_entregas,
                        COALESCE(SUM(CASE WHEN destino_tipo = 'disponivel' THEN 1 ELSE 0 END), 0) AS total_devolucoes
                    FROM planejamento_movimentacoes
                    WHERE perfil_id = ?
                ");
                $stmtCounts->execute([$perfilId]);
                $counts = $stmtCounts->fetch(PDO::FETCH_ASSOC);

                echo json_encode([
                    'status' => 'ok',
                    'removido_por_redundancia' => $removidoPorRedundancia,
                    'total_entregas' => (int)$counts['total_entregas'],
                    'total_devolucoes' => (int)$counts['total_devolucoes']
                ]);
                break;

            case 'recolher_todos':
                $perfilId = (int)($data['perfil_id'] ?? 0);
                if ($perfilId <= 0) throw new Exception('perfil_id inválido.', 400);

                $stmtPerfil = $pdo->prepare("SELECT * FROM planejamento_perfis WHERE id = ?");
                $stmtPerfil->execute([$perfilId]);
                $perfil = $stmtPerfil->fetch(PDO::FETCH_ASSOC);
                if (!$perfil) throw new Exception('Perfil não encontrado.', 404);
                if ($perfil['status'] !== 'pendente') {
                    throw new Exception('Este perfil já foi executado.', 400);
                }

                $estadoBase = calcularEstadoBaseAntesDe($pdo, $perfil['data_agendada']);

                $stmtMovs = $pdo->prepare("SELECT mapa_id, destino_tipo, destino_dirigente_id, destino_grupo_id FROM planejamento_movimentacoes WHERE perfil_id = ?");
                $stmtMovs->execute([$perfilId]);
                $movsAtuais = [];
                foreach ($stmtMovs->fetchAll(PDO::FETCH_ASSOC) as $m) {
                    $movsAtuais[(int)$m['mapa_id']] = $m;
                }

                $pdo->beginTransaction();
                $recolhidos = 0;

                $stmtDelete = $pdo->prepare("DELETE FROM planejamento_movimentacoes WHERE perfil_id = ? AND mapa_id = ?");
                $stmtUpsert = $pdo->prepare("
                    INSERT INTO planejamento_movimentacoes (perfil_id, mapa_id, destino_tipo, destino_dirigente_id, destino_grupo_id)
                    VALUES (?, ?, 'disponivel', NULL, NULL)
                    ON DUPLICATE KEY UPDATE destino_tipo = 'disponivel', destino_dirigente_id = NULL, destino_grupo_id = NULL
                ");

                foreach ($estadoBase as $mapaId => $base) {
                    $projDir = $base['dirigente_id'];
                    $projGrp = $base['grupo_id'];

                    if (isset($movsAtuais[$mapaId])) {
                        $mov = $movsAtuais[$mapaId];
                        if ($mov['destino_tipo'] === 'dirigente') {
                            $projDir = $mov['destino_dirigente_id'] ? (int)$mov['destino_dirigente_id'] : null;
                            $projGrp = null;
                        } elseif ($mov['destino_tipo'] === 'grupo') {
                            $projDir = null;
                            $projGrp = $mov['destino_grupo_id'] ? (int)$mov['destino_grupo_id'] : null;
                        } else {
                            $projDir = null;
                            $projGrp = null;
                        }
                    }

                    // Se na projeção atual o mapa está ocupado, recolher para disponível
                    if ($projDir !== null || $projGrp !== null) {
                        if ($base['dirigente_id'] === null && $base['grupo_id'] === null) {
                            // Herdado já era disponível, então basta remover a entrega feita neste mesmo perfil
                            $stmtDelete->execute([$perfilId, $mapaId]);
                        } else {
                            $stmtUpsert->execute([$perfilId, $mapaId]);
                        }
                        $recolhidos++;
                    }
                }

                $pdo->commit();
                echo json_encode(['status' => 'ok', 'recolhidos' => $recolhidos]);
                break;

            default:
                throw new Exception('Ação inválida.', 400);
        }
        exit;
    }

    throw new Exception('Método não permitido.', 405);
} catch (Exception $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    $code = $e->getCode();
    http_response_code(($code >= 400 && $code < 600) ? $code : 500);
    echo json_encode(['error' => $e->getMessage()]);
}
