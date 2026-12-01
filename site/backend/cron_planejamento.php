<?php
/**
 * site/backend/cron_planejamento.php
 *
 * Arquivo único de Cron Job para cPanel com suporte duplo:
 * 1) PHP CLI (Recomendado):
 *    5 0 * * * /usr/local/bin/php -q /home/SEU_USUARIO/public_html/jwMaps/site/backend/cron_planejamento.php >/dev/null 2>&1
 * 2) URL HTTP via curl/wget com token secreto:
 *    5 0 * * * /usr/bin/curl -fsS "https://SEU_DOMINIO/jwMaps/site/backend/cron_planejamento.php?token=SUA_CHAVE_SECRETA" >/dev/null 2>&1
 */

date_default_timezone_set('America/Sao_Paulo');

if (!defined('JWMAPS_CRON_TOKEN')) {
    define('JWMAPS_CRON_TOKEN', getenv('JWMAPS_CRON_TOKEN') ?: 'jwmaps_cron_secret_token');
}

$isCli = (PHP_SAPI === 'cli');

if (!$isCli) {
    header('Content-Type: application/json; charset=utf-8');
    $providedToken = $_GET['token'] ?? ($_SERVER['HTTP_X_CRON_TOKEN'] ?? '');
    if ($providedToken === '' || !hash_equals((string)JWMAPS_CRON_TOKEN, (string)$providedToken)) {
        http_response_code(403);
        echo json_encode([
            'status' => 'forbidden',
            'error' => 'Token de execução inválido ou ausente.'
        ]);
        exit;
    }
}

require_once __DIR__ . '/conexao.php';
require_once __DIR__ . '/planejamento_helper.php';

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
