<?php
// site/backend/planejamento_cron.php
// Endpoint dedicado para Cron Job diário (ex.: 00:05) para executar agendamentos pendentes.

header('Content-Type: application/json');
require_once __DIR__ . '/conexao.php';
require_once __DIR__ . '/planejamento_helper.php';

try {
    $resultado = executarPlanejamentosPendentes($pdo);
    echo json_encode([
        'status' => 'ok',
        'data_referencia' => date('Y-m-d'),
        'perfis_executados' => $resultado['executados'],
        'movimentacoes_aplicadas' => $resultado['movimentacoes']
    ]);
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(['status' => 'error', 'error' => $e->getMessage()]);
}
