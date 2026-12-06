// The three roles of the application and how they are written on the screen.
// Used by the views (through res.locals.papeis, see app.js), so no page needs its own "if papel === ..." text.
//   nome  - full name, for the account page and the confirmation pages
//   curto - short name, for the badges in the tables
const PAPEIS = {
    admin_condominio: { nome: 'Administrador de condomínio', curto: 'Admin. condomínio' },
    admin_software: { nome: 'Administrador do software', curto: 'Admin. software' },
    condomino: { nome: 'Condómino', curto: 'Condómino' },
};

module.exports = PAPEIS;