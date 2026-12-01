<?php
/**
 * Helper compartilhado para validação da regra de carência (< 1 dia)
 * e gravação de histórico de mapas comuns e de prédios.
 */

function calcularDiasPosse(?string $dataEntrega, string $dataEncerramento): int {
    if (empty($dataEntrega) || empty($dataEncerramento)) {
        return 0;
    }
    try {
        $dtInicio = new DateTimeImmutable(substr($dataEntrega, 0, 10));
        $dtFim = new DateTimeImmutable(substr($dataEncerramento, 0, 10));
        return (int)$dtInicio->diff($dtFim)->format('%r%a');
    } catch (Exception $e) {
        return 0;
    }
}

/**
 * Encerra a posse anterior de um mapa (comum ou prédio), gravando no histórico
 * apenas se a posse durou >= 1 dia.
 *
 * @return bool true se gravou registro no histórico, false se omitido (< 1 dia ou sem posse)
 */
function finalizarPosseMapa(PDO $pdo, array $opts): bool {
    $tabelaHistorico = $opts['tabela_historico']; // 'historico_mapas' | 'historico_mapas_predio'
    $tabelaItens = $opts['tabela_itens'];         // 'quadras' | 'blocos'
    $colunaDados = $opts['coluna_dados'];         // 'dados_quadras' | 'dados_blocos'
    $mapaId = (int)$opts['mapa_id'];
    $mapaAtual = $opts['mapa_atual'];
    $dataEncerramento = $opts['data_encerramento'];
    $zerarSempre = !empty($opts['zerar_sempre']);
    $zerarSeGravou = !empty($opts['zerar_se_gravou']);

    $temPosse = $mapaAtual && (!empty($mapaAtual['dirigente_id']) || !empty($mapaAtual['grupo_id']));
    if (!$temPosse) {
        if ($zerarSempre) {
            $pdo->prepare("UPDATE {$tabelaItens} SET pessoas_faladas = 0 WHERE mapa_id = ?")->execute([$mapaId]);
        }
        return false;
    }

    $dias = calcularDiasPosse($mapaAtual['data_entrega'] ?? null, $dataEncerramento);
    $historicoRegistrado = false;

    if ($dias >= 1) {
        $stmtItens = $pdo->prepare("SELECT numero, pessoas_faladas FROM {$tabelaItens} WHERE mapa_id = ?");
        $stmtItens->execute([$mapaId]);
        $itensData = $stmtItens->fetchAll(PDO::FETCH_ASSOC);

        $totalFaladas = array_sum(array_map('intval', array_column($itensData, 'pessoas_faladas')));
        $dadosJson = json_encode($itensData);

        $sqlHist = "INSERT INTO {$tabelaHistorico}
                    (mapa_id, dirigente_id, grupo_id, data_entrega, data_devolucao, pessoas_faladas_total, {$colunaDados})
                    VALUES (?, ?, ?, ?, ?, ?, ?)";
        $pdo->prepare($sqlHist)->execute([
            $mapaId,
            $mapaAtual['dirigente_id'],
            $mapaAtual['grupo_id'],
            $mapaAtual['data_entrega'],
            $dataEncerramento,
            $totalFaladas,
            $dadosJson
        ]);
        $historicoRegistrado = true;
    }

    if ($zerarSempre || ($zerarSeGravou && $historicoRegistrado)) {
        $pdo->prepare("UPDATE {$tabelaItens} SET pessoas_faladas = 0 WHERE mapa_id = ?")->execute([$mapaId]);
    }

    return $historicoRegistrado;
}
