// What the lists of occurrences have in common: the allowed values, the reading and cleaning of the address
// (?q=...&estado=...&pagina=2), the sorting and the pagination. Used by the administrator's list
// (routes/ocorrencias.js) and by the resident's list (routes/condomino.js), so both behave the same way.

// Allowed values of the estado column. They must match the ENUM in condotransparente.sql exactly.
// Used to ignore invalid filter values and to validate the create and edit forms.
const ESTADOS = ['Pendente', 'Em curso', 'Resolvida'];
const PRIORIDADES = ['Baixa', 'Média', 'Alta'];

// How many occurrences each page of the list shows
const POR_PAGINA = 10;

// Columns the list can be sorted by. The key is what appears in the address (?ordem=prioridade);
// the value is the SQL, written HERE. Text typed by the user never goes into the SQL: an unknown key
// is simply ignored. FIELD() sorts by the position in the list (Baixa, Média, Alta), not alphabetically.
const COLUNAS = {
    titulo: { texto: 'Título', sql: 'o.titulo' },
    condominio: { texto: 'Condomínio', sql: 'c.nome' },
    prioridade: { texto: 'Prioridade', sql: "FIELD(o.prioridade, 'Baixa', 'Média', 'Alta')" },
    estado: { texto: 'Estado', sql: "FIELD(o.estado, 'Pendente', 'Em curso', 'Resolvida')" },
    data: { texto: 'Data de registo', sql: 'o.data_registo' },
};
const ORDEM_PADRAO = 'data'; // default: most recent first
const SENTIDO_PADRAO = 'desc';

// Reads and CLEANS everything the list accepts in the address (?q=...&estado=...&pagina=2).
// Every value is checked against a list or a pattern, so whatever comes out is safe to use and to put back in links.
// "texto" turns anything that is not a plain string (for example ?q=a&q=b makes an array) into ''.
// "chaves" are the columns this list may be sorted by (all of them by default); the resident's list has fewer.
function lerParametros(query, chaves = Object.keys(COLUNAS)) {
    const texto = valor => (typeof valor === 'string' ? valor.trim() : '');
    const ordem = texto(query.ordem);
    const sentido = texto(query.dir);
    const pagina = parseInt(texto(query.pagina), 10);
    return {
        q: texto(query.q).slice(0, 100),
        estado: ESTADOS.includes(query.estado) ? query.estado : '',
        prioridade: PRIORIDADES.includes(query.prioridade) ? query.prioridade : '',
        condominio: /^\d{1,10}$/.test(texto(query.condominio)) ? texto(query.condominio) : '',
        ordem: chaves.includes(ordem) ? ordem : ORDEM_PADRAO,
        // Without a valid direction: the date starts with the newest, the other columns from A to Z
        sentido: sentido === 'asc' || sentido === 'desc' ? sentido : (ordem === 'data' || !chaves.includes(ordem) ? SENTIDO_PADRAO : 'asc'),
        pagina: pagina >= 1 && pagina <= 1000000 ? pagina : 1,
    };
}

// Builds the query string (without the "?") from the cleaned parameters.
// "mudancas" replaces some of them, for example { pagina: 2 } for the link to the next page.
// Empty values and the defaults are left out, so the address stays short.
function construirConsulta(parametros, mudancas = {}) {
    const p = { ...parametros, ...mudancas };
    const consulta = new URLSearchParams(); // encodes the values (for example the space in "Em curso")
    ['q', 'estado', 'prioridade', 'condominio'].forEach(campo => {
        if (p[campo] !== '') {
            consulta.set(campo, p[campo]);
        }
    });
    if (p.ordem !== ORDEM_PADRAO || p.sentido !== SENTIDO_PADRAO) {
        consulta.set('ordem', p.ordem);
        consulta.set('dir', p.sentido);
    }
    if (p.pagina > 1) {
        consulta.set('pagina', String(p.pagina));
    }
    return consulta.toString();
}

// The column headings with their sort link, and the options of the "Ordenar por" dropdown, for the columns in
// "chaves". A click on the active column reverses the direction; on another column it starts ascending
// (the date starts with the newest). Sorting goes back to page 1. "ligacao" builds a link to the same list.
function cabecalhosOrdenacao(p, ligacao, chaves = Object.keys(COLUNAS)) {
    const cabecalhos = chaves.map(chave => {
        const ativa = p.ordem === chave;
        const proximo = ativa ? (p.sentido === 'asc' ? 'desc' : 'asc') : (chave === 'data' ? 'desc' : 'asc');
        return {
            texto: COLUNAS[chave].texto,
            href: ligacao({ ordem: chave, sentido: proximo, pagina: 1 }),
            aria: ativa ? (p.sentido === 'asc' ? 'ascending' : 'descending') : 'none', // read by screen readers
            seta: ativa ? (p.sentido === 'asc' ? '▲' : '▼') : '↕',
        };
    });
    // The same columns, for the "Ordenar por" dropdown (the heading row is hidden on small screens)
    const colunas = chaves.map(chave => ({ chave, texto: COLUNAS[chave].texto }));
    return { cabecalhos, colunas };
}

module.exports = {
    ESTADOS, PRIORIDADES, POR_PAGINA, COLUNAS, ORDEM_PADRAO, SENTIDO_PADRAO,
    lerParametros, construirConsulta, cabecalhosOrdenacao,
};