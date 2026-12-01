-- ============================================================================
-- Migração para Produção — Banco: congforq_maps (MariaDB 10.11 / InnoDB)
-- Charset/Collation alinhados com tabelas existentes (utf8mb4_unicode_ci)
-- ============================================================================

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS `planejamento_perfis` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `escopo` enum('mapa','predio') NOT NULL DEFAULT 'mapa',
  `data_agendada` date NOT NULL,
  `titulo` varchar(120) DEFAULT NULL,
  `status` enum('pendente','executado') NOT NULL DEFAULT 'pendente',
  `executado_em` datetime DEFAULT NULL,
  `criado_em` timestamp NOT NULL DEFAULT current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_escopo_data` (`escopo`,`data_agendada`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `planejamento_movimentacoes` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `perfil_id` int(11) NOT NULL,
  `escopo` enum('mapa','predio') NOT NULL DEFAULT 'mapa',
  `mapa_id` int(11) NOT NULL,
  `destino_tipo` enum('disponivel','dirigente','grupo') NOT NULL,
  `destino_dirigente_id` int(11) DEFAULT NULL,
  `destino_grupo_id` int(11) DEFAULT NULL,
  `atualizado_em` timestamp NOT NULL DEFAULT current_timestamp() ON UPDATE current_timestamp(),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_perfil_mapa` (`perfil_id`,`mapa_id`),
  CONSTRAINT `fk_plan_mov_perfil` FOREIGN KEY (`perfil_id`) REFERENCES `planejamento_perfis` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
