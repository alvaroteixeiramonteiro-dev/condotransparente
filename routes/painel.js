// Home page router: GET / shows the landing page to visitors and a dashboard (painel) to each role.
// The dashboard only shows what the role may see: the software administrator sees statistics about
// the users; the condominium administrator sees the numbers of their own condominiums and occurrences.
const express = require('express');
const db = require('../db'); // MySQL connection pool

const router = express.Router();

// Numbers for the software administrator. Only statistics about the users: it never reads
// occurrences, and of the condominiums it only checks whether an account has any (never their data).
async function dadosSoftware() {
    // COUNT(CASE WHEN ... THEN 1 END) counts only the rows that match (and returns a number;
    // SUM would come back from MySQL as text).
    const [[totais]] = await db.query(
        `SELECT COUNT(*) AS total,
                COUNT(CASE WHEN papel = 'admin_condominio' THEN 1 END) AS condominio,
                COUNT(CASE WHEN papel = 'admin_software' THEN 1 END) AS software,
                COUNT(CASE WHEN criado_em >= DATE_SUB(NOW(), INTERVAL 30 DAY) THEN 1 END) AS novos
         FROM utilizadores`
    );
    // Condominium administrators that have not registered any condominium yet
    const [[{ sem_condominios }]] = await db.query(
        `SELECT COUNT(*) AS sem_condominios
         FROM utilizadores u
         WHERE u.papel = 'admin_condominio'
           AND NOT EXISTS (SELECT 1 FROM condominios c WHERE c.id_utilizador = u.id_utilizador)`
    );
    // The five newest accounts. The password hash is NOT selected.
    const [recentes] = await db.query(
        `SELECT id_utilizador, nome, email, papel, criado_em
         FROM utilizadores
         ORDER BY criado_em DESC, id_utilizador DESC
         LIMIT 5`
    );
    return { titulo: 'Painel', totais, sem_condominios, recentes };
}

// Numbers for a condominium administrator. Every query filters by the id of the logged-in user
// (it comes from the session), so nobody sees another user's data.
async function dadosCondominio(idUtilizador) {
    const [[{ condominios }]] = await db.query(
        'SELECT COUNT(*) AS condominios FROM condominios WHERE id_utilizador = ?',
        [idUtilizador]
    );
    // "Urgent" = high priority and not resolved yet
    const [[totais]] = await db.query(
        `SELECT COUNT(CASE WHEN o.estado = 'Pendente' THEN 1 END) AS pendentes,
                COUNT(CASE WHEN o.estado = 'Em curso' THEN 1 END) AS em_curso,
                COUNT(CASE WHEN o.estado = 'Resolvida' THEN 1 END) AS resolvidas,
                COUNT(CASE WHEN o.prioridade = 'Alta' AND o.estado <> 'Resolvida' THEN 1 END) AS urgentes
         FROM ocorrencias o
         JOIN condominios c ON c.id_condominio = o.id_condominio
         WHERE c.id_utilizador = ?`,
        [idUtilizador]
    );
    // The five occurrences that most need attention: not resolved, high priority first and,
    // inside each priority, the oldest first. FIELD() gives the position of the value in the list.
    const [porTratar] = await db.query(
        `SELECT o.id_ocorrencia, o.titulo, o.prioridade, o.estado, o.data_registo, c.nome AS condominio
         FROM ocorrencias o
         JOIN condominios c ON c.id_condominio = o.id_condominio
         WHERE c.id_utilizador = ? AND o.estado <> 'Resolvida'
         ORDER BY FIELD(o.prioridade, 'Alta', 'Média', 'Baixa'), o.data_registo ASC
         LIMIT 5`,
        [idUtilizador]
    );
    return { titulo: 'Painel', condominios, totais, porTratar };
}

// GET / - visitors see the landing page; each role sees its own dashboard
router.get('/', async (req, res) => {
    const sessao = req.session.utilizador;
    if (!sessao) {
        return res.render('index', { titulo: 'Início' });
    }
    if (sessao.papel === 'admin_software') {
        return res.render('painel/software', await dadosSoftware());
    }
    res.render('painel/condominio', await dadosCondominio(sessao.id));
});

module.exports = router;