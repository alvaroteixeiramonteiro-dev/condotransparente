// Helpers that say how old an occurrence is ("hoje", "ontem", "há 5 dias") and whether it
// has been waiting for too long. Used by the occurrences list, the detail page and the dashboard.

// An occurrence that is not resolved after this many days is shown as "parada" (stalled)
const DIAS_PARADA = 7;

// Turns a number of days into text: days up to 59, then months, then years
function textoIdade(dias) {
    if (dias === 0) {
        return 'hoje';
    }
    if (dias === 1) {
        return 'ontem';
    }
    if (dias < 60) {
        return `há ${dias} dias`;
    }
    if (dias < 365) {
        return `há ${Math.floor(dias / 30)} meses`;
    }
    const anos = Math.floor(dias / 365);
    return `há ${anos} ${anos === 1 ? 'ano' : 'anos'}`;
}

// Adds two fields to each row: "idade" (the text) and "parada" (true when it is not resolved and
// has waited DIAS_PARADA days or more). Each row must have "dias" (calculated by the database with
// DATEDIFF) and "estado". Math.max keeps a date in the future from giving a negative number.
function acrescentarIdade(linhas) {
    linhas.forEach(linha => {
        const dias = Math.max(0, Number(linha.dias));
        linha.idade = textoIdade(dias);
        linha.parada = linha.estado !== 'Resolvida' && dias >= DIAS_PARADA;
    });
}

module.exports = { DIAS_PARADA, textoIdade, acrescentarIdade };