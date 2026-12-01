<?php
/**
 * Helper compartilhado do módulo Planejamento de Mapas:
 * - Criação automática das tabelas caso não existam
 * - Motor transacional de execução automática (Fresh Start + regra < 1 dia)
 * - Cálculo de projeção de linha do tempo
 */

require_once __DIR__ . '/historico_helper.php';

function ensurePlanejamentoTables(PDO $pdo): void {
    static $checked = false;
    if ($checked) return;

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS planejamento_perfis (
            id INT AUTO_INCREMENT PRIMARY KEY,
            data_agendada DATE NOT NULL UNIQUE,
            titulo VARCHAR(120) NULL,
            status ENUM('pendente', 'executado') NOT NULL DEFAULT 'pendente',
            executado_em DATETIME NULL,
            criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    ");

    $pdo->exec("
        CREATE TABLE IF NOT EXISTS planejamento_movimentacoes (
            id INT AUTO_INCREMENT PRIMARY KEY,
            perfil_id INT NOT NULL,
            mapa_id INT NOT NULL,
            destino_tipo ENUM('disponivel', 'dirigente', 'grupo') NOT NULL,
            destino_dirigente_id INT NULL,
            destino_grupo_id INT NULL,
            atualizado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY uq_perfil_mapa (perfil_id, mapa_id),
            CONSTRAINT fk_plan_mov_perfil FOREIGN KEY (perfil_id) REFERENCES planejamento_perfis(id) ON DELETE CASCADE
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    ");

    $checked = true;
}

/**
 * Executa todos os perfis pendentes com data_agendada <= $ateData (padrão: hoje)
 * em ordem cronológica, com trava transacional para evitar execução duplicada.
 */
function executarPlanejamentosPendentes(PDO $pdo, ?string $ateData = null): array {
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
            SELECT id, data_agendada, titulo
            FROM planejamento_perfis
            WHERE status = 'pendente' AND data_agendada <= ?
            ORDER BY data_agendada ASC
            FOR UPDATE
        ");
        $stmtPerfis->execute([$hoje]);
        $perfis = $stmtPerfis->fetchAll(PDO::FETCH_ASSOC);

        if (empty($perfis)) {
            if ($inTransactionHere) $pdo->commit();
            return ['executados' => 0, 'movimentacoes' => 0];
        }

        $stmtMovs = $pdo->prepare("SELECT * FROM planejamento_movimentacoes WHERE perfil_id = ?");
        $stmtMapa = $pdo->prepare("SELECT id, dirigente_id, grupo_id, data_entrega FROM mapas WHERE id = ? FOR UPDATE");
        $stmtDisp = $pdo->prepare("UPDATE mapas SET dirigente_id = NULL, grupo_id = NULL, data_entrega = NULL, data_devolucao = NULL WHERE id = ?");
        $stmtEntregar = $pdo->prepare("UPDATE mapas SET dirigente_id = ?, grupo_id = ?, data_entrega = ?, data_devolucao = NULL WHERE id = ?");
        $stmtMarkExec = $pdo->prepare("UPDATE planejamento_perfis SET status = 'executado', executado_em = NOW() WHERE id = ?");

        foreach ($perfis as $perfil) {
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

                // Se já está com o mesmo destinatário, não faz alterações destrutivas
                if ($curDir === $targetDir && $curGrp === $targetGrp) {
                    continue;
                }

                // Encerra posse anterior (regra < 1 dia) e garante Fresh Start (zera quadras)
                finalizarPosseMapa($pdo, [
                    'tabela_historico' => 'historico_mapas',
                    'tabela_itens' => 'quadras',
                    'coluna_dados' => 'dados_quadras',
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
 * Calcula o estado herdado de todos os mapas imediatamente ANTES de $dataAlvo
 * aplicando todos os perfis pendentes com data_agendada < $dataAlvo.
 *
 * @return array<int, array{dirigente_id: ?int, grupo_id: ?int}> Indexado por mapa_id
 */
function calcularEstadoBaseAntesDe(PDO $pdo, string $dataAlvo): array {
    $mapas = $pdo->query("SELECT id, dirigente_id, grupo_id FROM mapas")->fetchAll(PDO::FETCH_ASSOC);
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
        WHERE pp.status = 'pendente' AND pp.data_agendada < ?
        ORDER BY pp.data_agendada ASC, pm.id ASC
    ");
    $stmtMovsAnteriores->execute([$dataAlvo]);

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
