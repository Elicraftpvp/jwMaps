<?php
/**
 * ============================================================================
 * LOCAL DE DESTINO NA VPS (IMPORTANTE PARA DEPLOY):
 * Mover este arquivo de: public_html/site/backend/cron_planejamento.php
 * Para fora da pasta pública: private_cron_jobs/cron_planejamento.php
 *
 * Comando recomendado no Cron Jobs do cPanel (execução diária às 00:05):
 *   5 0 * * * /usr/local/bin/php -q /home/SEU_USUARIO/private_cron_jobs/cron_planejamento.php >/dev/null 2>&1
 * ============================================================================
 */

date_default_timezone_set('America/Sao_Paulo');

$isCli = (PHP_SAPI === 'cli');

if (!$isCli) {
    // Bloqueia execução via navegador quando movido para fora de public_html ou sem token válido
    if (!defined('JWMAPS_CRON_TOKEN')) {
        define('JWMAPS_CRON_TOKEN', getenv('JWMAPS_CRON_TOKEN') ?: '');
    }
    header('Content-Type: application/json; charset=utf-8');
    $providedToken = $_GET['token'] ?? ($_SERVER['HTTP_X_CRON_TOKEN'] ?? '');
    if (JWMAPS_CRON_TOKEN === '' || $providedToken === '' || !hash_equals((string)JWMAPS_CRON_TOKEN, (string)$providedToken)) {
        http_response_code(403);
        echo json_encode([
            'status' => 'forbidden',
            'error' => 'Acesso HTTP bloqueado. Execute via PHP CLI no Cron Jobs do cPanel.'
        ]);
        exit;
    }
}

// Resolve caminhos automaticamente tanto em private_cron_jobs/ quanto em site/backend/
$caminhosBackend = [
    dirname(__DIR__) . '/public_html/site/backend', // Quando em ~/private_cron_jobs/
    __DIR__,                                         // Quando em ~/public_html/site/backend/
];

$backendDir = null;
foreach ($caminhosBackend as $dir) {
    if (file_exists($dir . '/conexao.php') && file_exists($dir . '/planejamento_helper.php')) {
        $backendDir = $dir;
        break;
    }
}

if (!$backendDir) {
    $msg = 'Não foi possível localizar conexao.php e planejamento_helper.php.';
    if ($isCli) {
        fwrite(STDERR, $msg . PHP_EOL);
        exit(1);
    }
    http_response_code(500);
    echo json_encode(['status' => 'error', 'error' => $msg]);
    exit(1);
}

require_once $backendDir . '/conexao.php';
require_once $backendDir . '/planejamento_helper.php';

try {
    $resultado = executarPlanejamentosPendentes($pdo);
    $payload = [
        'status' => 'ok',
        'modo' => $isCli ? 'cli' : 'http',
        'data_execucao' => date('Y-m-d H:i:s'),
        'executados' => $resultado['executados'],
        'movimentacoes' => $resultado['movimentacoes']
    ];

    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT) . ($isCli ? PHP_EOL : '');
} catch (Exception $e) {
    if (!$isCli) {
        http_response_code(500);
    }
    echo json_encode([
        'status' => 'error',
        'data_execucao' => date('Y-m-d H:i:s'),
        'error' => $e->getMessage()
    ], JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT) . ($isCli ? PHP_EOL : '');
    if ($isCli) {
        exit(1);
    }
}
