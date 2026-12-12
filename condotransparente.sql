-- ============================================================
-- CondoTransparente - database script (UC00615)
-- Creates the database, the tables, the keys and some demo data.
-- WARNING: it starts with DROP DATABASE, so it deletes any existing
-- database called condotransparente. Import it in phpMyAdmin (Import tab).
-- The collation utf8mb4_unicode_ci works on MySQL 5.7+/8 and on MariaDB.
-- Demo users:
--   demo@condotransparente.pt  / Demo1234  (condominium administrator)
--   admin@condotransparente.pt / Admin1234 (software administrator: manages the users)
--   condomino@condotransparente.pt / Demo1234 (resident of Edifício Flores)
--   rui@condotransparente.pt / Demo1234 (resident of Condomínio Mira Maia)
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
  `papel` enum('admin_condominio', 'admin_software', 'condomino') NOT NULL DEFAULT 'admin_condominio',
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
  `reportada_por` int NULL,
  CONSTRAINT fk_ocorrencias_condominios FOREIGN KEY (id_condominio)
  REFERENCES condominios(id_condominio) ON DELETE RESTRICT,
  CONSTRAINT fk_ocorrencias_reportada_por FOREIGN KEY (reportada_por)
  REFERENCES utilizadores(id_utilizador) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Residents (condóminos). A resident is a user with papel = 'condomino' who belongs to ONE condominium, with
-- the unit ("fração", for example '3.º Esq.'). id_utilizador is the primary key, so a user can only be in one row.
-- Deleting the user deletes the row (CASCADE). A condominium with residents cannot be deleted (RESTRICT),
-- the same rule as for occurrences. ocorrencias.reportada_por says which resident reported an occurrence
-- (NULL when the administrator registered it, or when the resident account was deleted: SET NULL).
CREATE TABLE `moradores` (
  `id_utilizador` int PRIMARY KEY,
  `id_condominio` int NOT NULL,
  `fracao` varchar(30) NOT NULL,
  CONSTRAINT fk_moradores_utilizadores FOREIGN KEY (id_utilizador)
  REFERENCES utilizadores(id_utilizador) ON DELETE CASCADE,
  CONSTRAINT fk_moradores_condominios FOREIGN KEY (id_condominio)
  REFERENCES condominios(id_condominio) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Agenda: the own events of a condominium administrator (meetings, inspections, deadlines).
-- hora_inicio is optional: without it the event lasts the whole day.
-- Deleting a user deletes their events (ON DELETE CASCADE).
-- visivel_condominos: 0 = private (only the administrator sees it, the default); 1 = the residents also see it,
--   on their "Eventos" page. id_condominio says WHICH residents: NULL = the residents of every condominium of
--   the administrator, a number = only the residents of that condominium. It only matters when the event is visible.
--   Deleting a condominium deletes the events that were only for it (CASCADE): turning them into NULL would show
--   them to the residents of the other condominiums.
CREATE TABLE `eventos` (
  `id_evento` int AUTO_INCREMENT PRIMARY KEY,
  `id_utilizador` int NOT NULL,
  `titulo` varchar(120) NOT NULL,
  `descricao` text NULL,
  `data_evento` date NOT NULL,
  `hora_inicio` time NULL,
  `visivel_condominos` tinyint(1) NOT NULL DEFAULT 0,
  `id_condominio` int NULL,
  CONSTRAINT fk_eventos_utilizadores FOREIGN KEY (id_utilizador)
  REFERENCES utilizadores(id_utilizador) ON DELETE CASCADE,
  CONSTRAINT fk_eventos_condominios FOREIGN KEY (id_condominio)
  REFERENCES condominios(id_condominio) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ============================================================
-- Demo data
-- ============================================================

-- Demo users. The passwords are stored as bcrypt hashes (never in plain text).
-- papel: 'admin_condominio' (default) owns condominiums; 'admin_software' manages the users;
-- 'condomino' is a resident of one condominium (see the moradores table).
INSERT INTO `utilizadores` (`id_utilizador`, `nome`, `email`, `password_hash`, `papel`, `consentimento_em`) VALUES
(1, 'Utilizador Demo', 'demo@condotransparente.pt', '$2b$10$UJVfK/1V4ZHIsTq.iS1G6egydoEtQuZoUaRifo/L41oqC9c6mUFEO', 'admin_condominio', NOW()),
(2, 'Administrador do Software', 'admin@condotransparente.pt', '$2b$10$FWOruhLVCEb/9LU6LQFMU.nCchkPnC0isR1Qvt87RvJA6sMyGFory', 'admin_software', NOW()),
(3, 'Marta Condómina', 'condomino@condotransparente.pt', '$2b$10$UJVfK/1V4ZHIsTq.iS1G6egydoEtQuZoUaRifo/L41oqC9c6mUFEO', 'condomino', NOW()),
(4, 'Rui Moreira', 'rui@condotransparente.pt', '$2b$10$UJVfK/1V4ZHIsTq.iS1G6egydoEtQuZoUaRifo/L41oqC9c6mUFEO', 'condomino', NOW());

INSERT INTO `condominios` (`id_condominio`, `id_utilizador`, `nome`, `morada`) VALUES
(1, 1, 'Edifício Flores', 'Rua das Flores 25, 4425-123 Maia'),
(2, 1, 'Condomínio Mira Maia', 'Avenida da Boa Vista 118, 4470-210 Maia');

-- Demo residents: one in each condominium of the demo administrator (the unit is free text).
INSERT INTO `moradores` (`id_utilizador`, `id_condominio`, `fracao`) VALUES
(3, 1, '3.º Esq.'),
(4, 2, '1.º Dto.');

-- The registration dates are relative to the day the script is imported (NOW), so the demo always
-- shows occurrences of different ages (and some stalled ones).
INSERT INTO `ocorrencias` (`id_condominio`, `titulo`, `descricao`, `prioridade`, `estado`, `data_registo`) VALUES
(1, 'Elevador desativado', 'O elevador do bloco A parou no 2.º andar e está fora de serviço.', 'Alta', 'Em curso', DATE_SUB(NOW(), INTERVAL 9 DAY)),
(1, 'Lâmpada fundida na garagem', 'Lâmpada do piso -1, junto à entrada das arrecadações.', 'Baixa', 'Pendente', DATE_SUB(NOW(), INTERVAL 6 DAY)),
(1, 'Infiltração na entrada do prédio', 'Mancha de humidade no teto do hall, depois da chuva forte.', 'Média', 'Pendente', DATE_SUB(NOW(), INTERVAL 3 DAY)),
(2, 'Portão da garagem não fecha', NULL, 'Alta', 'Pendente', DATE_SUB(NOW(), INTERVAL 1 DAY)),
(2, 'Limpeza das escadas', 'Reforçar a limpeza das escadas aos fins de semana.', 'Baixa', 'Resolvida', DATE_SUB(NOW(), INTERVAL 14 DAY)),
(2, 'Interfone sem som', 'O interfone do 3.º esquerdo deixou de funcionar.', 'Média', 'Em curso', DATE_SUB(NOW(), INTERVAL 12 DAY));

-- Demo events. The dates are relative to the day the script is imported (CURDATE),
-- so the agenda always shows past and upcoming events.
-- Some are visible to the residents: the elevator inspection only to the Edifício Flores (id 1), the assembly to
-- every condominium, and the other two stay private to the administrator.
INSERT INTO `eventos` (`id_utilizador`, `titulo`, `descricao`, `data_evento`, `hora_inicio`, `visivel_condominos`, `id_condominio`) VALUES
(1, 'Reunião com a empresa de limpeza', 'Rever o plano de limpeza das escadas.', DATE_ADD(CURDATE(), INTERVAL -2 DAY), '15:00:00', 0, NULL),
(1, 'Inspeção anual do elevador', 'Acompanhar o técnico no Edifício Flores.', DATE_ADD(CURDATE(), INTERVAL 3 DAY), '10:30:00', 1, 1),
(1, 'Assembleia de condóminos', 'Ordem de trabalhos: obras na garagem e orçamento do próximo ano.', DATE_ADD(CURDATE(), INTERVAL 10 DAY), '19:00:00', 1, NULL),
(1, 'Renovação do seguro do condomínio', NULL, DATE_ADD(CURDATE(), INTERVAL 18 DAY), NULL, 0, NULL);