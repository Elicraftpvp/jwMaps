<?php
/**
 * Helper compartilhado do módulo Planejamento (Mapas e Prédios):
 * - Criação e migração automática das tabelas com suporte a escopo ('mapa' | 'predio')
 * - Motor transacional de execução automática (Fresh Start + regra < 1 dia)
 * - Cálculo de projeção de linha do tempo por escopo
 */

require_once __DIR__ . '/historico_helper.php';

function ensurePlanejamentoTables(PDO $pdo): void {
    static $checked = false;
    if ($checked) return;

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS planejamento_perfis (
            id INT AUTO_INCREMENT PRIMARY KEY,
            escopo ENUM('mapa', 'predio') NOT NULL DEFAULT 'mapa',
            data_agendada DATE NOT NULL,
            titulo VARCHAR(120) NULL,
            status ENUM('pendente', 'executado') NOT NULL DEFAULT 'pendente',
            executado_em DATETIME NULL,
            criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uq_escopo_data (escopo, data_agendada)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    // Migração automática caso a tabela já exista da Fase 1 sem coluna escopo
    $colEscopo = $pdo->query("SHOW COLUMNS FROM planejamento_perfis LIKE 'escopo'")->fetch();
    if (!$colEscopo) {
        $pdo->exec("ALTER TABLE planejamento_perfis ADD COLUMN escopo ENUM('mapa', 'predio') NOT NULL DEFAULT 'mapa' AFTER id");
        $idxOld = $pdo->query("SHOW INDEX FROM planejamento_perfis WHERE Column_name = 'data_agendada' AND Key_name <> 'uq_escopo_data'")->fetch();
        if ($idxOld && !empty($idxOld['Key_name'])) {
            $pdo->exec("ALTER TABLE planejamento_perfis DROP INDEX `{$idxOld['Key_name']}`");
        }
        $idxNew = $pdo->query("SHOW INDEX FROM planejamento_perfis WHERE Key_name = 'uq_escopo_data'")->fetch();
        if (!$idxNew) {
            $pdo->exec("ALTER TABLE planejamento_perfis ADD UNIQUE KEY uq_escopo_data (escopo, data_agendada)");
        }
    }

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS planejamento_movimentacoes (
            id INT AUTO_INCREMENT PRIMARY KEY,
            perfil_id INT NOT NULL,
            escopo ENUM('mapa', 'predio') NOT NULL DEFAULT 'mapa',
            mapa_id INT NOT NULL,
            destino_tipo ENUM('disponivel', 'dirigente', 'grupo') NOT NULL,
            destino_dirigente_id INT NULL,
            destino_grupo_id INT NULL,
            atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY uq_perfil_mapa (perfil_id, mapa_id),
            CONSTRAINT fk_plan_mov_perfil FOREIGN KEY (perfil_id) REFERENCES planejamento_perfis(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    ");

    $colMovEscopo = $pdo->query("SHOW COLUMNS FROM planejamento_movimentacoes LIKE 'escopo'")->fetch();
    if (!$colMovEscopo) {
        $pdo->exec("ALTER TABLE planejamento_movimentacoes ADD COLUMN escopo ENUM('mapa', 'predio') NOT NULL DEFAULT 'mapa' AFTER perfil_id");
    }

    $checked = true;
}

/**
 * Executa todos os perfis pendentes (Mapas e Prédios) com data_agendada <= $ateData
 * em ordem cronológica, com trava transacional para evitar execução duplicada.
 */
function executarPlanejamentosPendentes(PDO $pdo, ?string $ateData = null): array {
    date_default_timezone_set('America/Sao_Paulo');
    ensurePlanejamentoTables($pdo);
    $hoje = $ateData ?: date('Y-m-d');

    $perfisExecutados = 0;
    $movimentacoesAplicadas = 0;

    $inTransactionHere = !$pdo->inTransaction();
    if ($inTransactionHere) {
        $pdo->beginTransaction();
    }

    try {
        $stmtPerfis = $pdo->prepare("
            SELECT id, escopo, data_agendada, titulo
            FROM planejamento_perfis
            WHERE status = 'pendente' AND data_agendada <= ?
            ORDER BY data_agendada ASC, id ASC
            FOR UPDATE
        ");
        $stmtPerfis->execute([$hoje]);
        $perfis = $stmtPerfis->fetchAll(PDO::FETCH_ASSOC);

        if (empty($perfis)) {
            if ($inTransactionHere) $pdo->commit();
            return ['executados' => 0, 'movimentacoes' => 0];
        }

        $stmtMovs = $pdo->prepare("SELECT * FROM planejamento_movimentacoes WHERE perfil_id = ?");
        $stmtMarkExec = $pdo->prepare("UPDATE planejamento_perfis SET status = 'executado', executado_em = NOW() WHERE id = ?");

        foreach ($perfis as $perfil) {
            $escopo = ($perfil['escopo'] ?? 'mapa') === 'predio' ? 'predio' : 'mapa';
            $tabelaAlvo = $escopo === 'predio' ? 'mapas_predio' : 'mapas';
            $tabelaHist = $escopo === 'predio' ? 'historico_mapas_predio' : 'historico_mapas';
            $tabelaItens = $escopo === 'predio' ? 'blocos' : 'quadras';
            $colunaDados = $escopo === 'predio' ? 'dados_blocos' : 'dados_quadras';

            $stmtMapa = $pdo->prepare("SELECT id, dirigente_id, grupo_id, data_entrega FROM {$tabelaAlvo} WHERE id = ? FOR UPDATE");
            $stmtDisp = $pdo->prepare("UPDATE {$tabelaAlvo} SET dirigente_id = NULL, grupo_id = NULL, data_entrega = NULL, data_devolucao = NULL WHERE id = ?");
            $stmtEntregar = $pdo->prepare("UPDATE {$tabelaAlvo} SET dirigente_id = ?, grupo_id = ?, data_entrega = ?, data_devolucao = NULL WHERE id = ?");

            $stmtMovs->execute([$perfil['id']]);
            $movs = $stmtMovs->fetchAll(PDO::FETCH_ASSOC);

            foreach ($movs as $mov) {
                $mapaId = (int)$mov['mapa_id'];
                $stmtMapa->execute([$mapaId]);
                $mapaAtual = $stmtMapa->fetch(PDO::FETCH_ASSOC);
                if (!$mapaAtual) continue;

                $destTipo = $mov['destino_tipo'];
                $targetDir = $destTipo === 'dirigente' ? ($mov['destino_dirigente_id'] ? (int)$mov['destino_dirigente_id'] : null) : null;
                $targetGrp = $destTipo === 'grupo' ? ($mov['destino_grupo_id'] ? (int)$mov['destino_grupo_id'] : null) : null;

                $curDir = $mapaAtual['dirigente_id'] ? (int)$mapaAtual['dirigente_id'] : null;
                $curGrp = $mapaAtual['grupo_id'] ? (int)$mapaAtual['grupo_id'] : null;

                if ($curDir === $targetDir && $curGrp === $targetGrp) {
                    continue;
                }

                finalizarPosseMapa($pdo, [
                    'tabela_historico' => $tabelaHist,
                    'tabela_itens' => $tabelaItens,
                    'coluna_dados' => $colunaDados,
                    'mapa_id' => $mapaId,
                    'mapa_atual' => $mapaAtual,
                    'data_encerramento' => $perfil['data_agendada'],
                    'zerar_sempre' => true
                ]);

                if ($destTipo === 'disponivel' || ($targetDir === null && $targetGrp === null)) {
                    $stmtDisp->execute([$mapaId]);
                } else {
                    $stmtEntregar->execute([$targetDir, $targetGrp, $perfil['data_agendada'], $mapaId]);
                }
                $movimentacoesAplicadas++;
            }

            $stmtMarkExec->execute([$perfil['id']]);
            $perfisExecutados++;
        }

        if ($inTransactionHere) {
            $pdo->commit();
        }

        return ['executados' => $perfisExecutados, 'movimentacoes' => $movimentacoesAplicadas];
    } catch (Exception $e) {
        if ($inTransactionHere && $pdo->inTransaction()) {
            $pdo->rollBack();
        }
        throw $e;
    }
}

/**
 * Calcula o estado herdado imediatamente ANTES de $dataAlvo para o escopo informado.
 *
 * @return array<int, array{dirigente_id: ?int, grupo_id: ?int}>
 */
function calcularEstadoBaseAntesDe(PDO $pdo, string $dataAlvo, string $escopo = 'mapa'): array {
    $escopo = $escopo === 'predio' ? 'predio' : 'mapa';
    $tabelaAlvo = $escopo === 'predio' ? 'mapas_predio' : 'mapas';

    $mapas = $pdo->query("SELECT id, dirigente_id, grupo_id FROM {$tabelaAlvo}")->fetchAll(PDO::FETCH_ASSOC);
    $estado = [];
    foreach ($mapas as $m) {
        $estado[(int)$m['id']] = [
            'dirigente_id' => $m['dirigente_id'] !== null ? (int)$m['dirigente_id'] : null,
            'grupo_id' => $m['grupo_id'] !== null ? (int)$m['grupo_id'] : null,
        ];
    }

    $stmtMovsAnteriores = $pdo->prepare("
        SELECT pm.mapa_id, pm.destino_tipo, pm.destino_dirigente_id, pm.destino_grupo_id
        FROM planejamento_movimentacoes pm
        INNER JOIN planejamento_perfis pp ON pp.id = pm.perfil_id
        WHERE pp.escopo = ? AND pp.status = 'pendente' AND pp.data_agendada < ?
        ORDER BY pp.data_agendada ASC, pm.id ASC
    ");
    $stmtMovsAnteriores->execute([$escopo, $dataAlvo]);

    foreach ($stmtMovsAnteriores->fetchAll(PDO::FETCH_ASSOC) as $mov) {
        $mId = (int)$mov['mapa_id'];
        if (!isset($estado[$mId])) continue;

        if ($mov['destino_tipo'] === 'dirigente') {
            $estado[$mId] = [
                'dirigente_id' => $mov['destino_dirigente_id'] ? (int)$mov['destino_dirigente_id'] : null,
                'grupo_id' => null,
            ];
        } elseif ($mov['destino_tipo'] === 'grupo') {
            $estado[$mId] = [
                'dirigente_id' => null,
                'grupo_id' => $mov['destino_grupo_id'] ? (int)$mov['destino_grupo_id'] : null,
            ];
        } else {
            $estado[$mId] = ['dirigente_id' => null, 'grupo_id' => null];
        }
    }

    return $estado;
}
