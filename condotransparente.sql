-- ============================================================
-- CondoTransparente - database script (UC00615)
-- Creates the database, the tables, the keys and some demo data.
-- WARNING: it starts with DROP DATABASE, so it deletes any existing
-- database called condotransparente. Import it in phpMyAdmin (Import tab).
-- The collation utf8mb4_unicode_ci works on MySQL 5.7+/8 and on MariaDB.
-- Demo users:
--   demo@condotransparente.pt  / Demo1234  (condominium administrator)
--   admin@condotransparente.pt / Admin1234 (software administrator: manages the users)
-- ============================================================

SET NAMES utf8mb4;

DROP DATABASE IF EXISTS `condotransparente`;
CREATE DATABASE `condotransparente` /*!40100 DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci */;
USE `condotransparente`;

CREATE TABLE `utilizadores` (
  `id_utilizador` int AUTO_INCREMENT PRIMARY KEY,
  `nome` varchar(100) NOT NULL,
  `email` varchar(150) NOT NULL UNIQUE,
  `password_hash` varchar(255) NOT NULL,
  `papel` enum('admin_condominio', 'admin_software') NOT NULL DEFAULT 'admin_condominio',
  `consentimento_em` datetime NOT NULL,
  `criado_em` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `condominios` (
  `id_condominio` int AUTO_INCREMENT PRIMARY KEY,
  `id_utilizador` int NOT NULL,
  `nome` varchar(120) NOT NULL,
  `morada` varchar(200) NOT NULL,
  CONSTRAINT fk_condominios_utilizadores FOREIGN KEY (id_utilizador)
  REFERENCES utilizadores(id_utilizador) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `ocorrencias` (
  `id_ocorrencia` int AUTO_INCREMENT PRIMARY KEY,
  `id_condominio` int NOT NULL,
  `titulo` varchar(150) NOT NULL,
  `descricao` text NULL,
  `prioridade` enum('Baixa', 'Média', 'Alta') NOT NULL DEFAULT 'Média',
  `estado` enum('Pendente', 'Em curso', 'Resolvida') NOT NULL DEFAULT 'Pendente',
  `data_registo` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_ocorrencias_condominios FOREIGN KEY (id_condominio)
  REFERENCES condominios(id_condominio) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- Demo data
-- ============================================================

-- Demo users. The passwords are stored as bcrypt hashes (never in plain text).
-- papel: 'admin_condominio' (default) owns condominiums; 'admin_software' manages the users.
INSERT INTO `utilizadores` (`id_utilizador`, `nome`, `email`, `password_hash`, `papel`, `consentimento_em`) VALUES
(1, 'Utilizador Demo', 'demo@condotransparente.pt', '$2b$10$UJVfK/1V4ZHIsTq.iS1G6egydoEtQuZoUaRifo/L41oqC9c6mUFEO', 'admin_condominio', NOW()),
(2, 'Administrador do Software', 'admin@condotransparente.pt', '$2b$10$FWOruhLVCEb/9LU6LQFMU.nCchkPnC0isR1Qvt87RvJA6sMyGFory', 'admin_software', NOW());

INSERT INTO `condominios` (`id_condominio`, `id_utilizador`, `nome`, `morada`) VALUES
(1, 1, 'Edifício Flores', 'Rua das Flores 25, 4425-123 Maia'),
(2, 1, 'Condomínio Mira Maia', 'Avenida da Boa Vista 118, 4470-210 Maia');

INSERT INTO `ocorrencias` (`id_condominio`, `titulo`, `descricao`, `prioridade`, `estado`, `data_registo`) VALUES
(1, 'Elevador desativado', 'O elevador do bloco A parou no 2.º andar e está fora de serviço.', 'Alta', 'Em curso', '2026-11-29 09:15:00'),
(1, 'Lâmpada fundida na garagem', 'Lâmpada do piso -1, junto à entrada das arrecadações.', 'Baixa', 'Pendente', '2026-11-30 18:40:00'),
(1, 'Infiltração na entrada do prédio', 'Mancha de humidade no teto do hall, depois da chuva forte.', 'Média', 'Pendente', '2026-12-01 08:05:00'),
(2, 'Portão da garagem não fecha', NULL, 'Alta', 'Pendente', '2026-12-01 17:30:00'),
(2, 'Limpeza das escadas', 'Reforçar a limpeza das escadas aos fins de semana.', 'Baixa', 'Resolvida', '2026-11-25 10:00:00'),
(2, 'Interfone sem som', 'O interfone do 3.º esquerdo deixou de funcionar.', 'Média', 'Em curso', '2026-11-27 14:20:00');