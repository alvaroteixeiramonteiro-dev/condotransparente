// Software administrator router: user management (condominium administrators).
// Every route in this file is only for the software administrator.
// The list, create, edit and delete routes are added here, one commit each.
const express = require('express');
const exigirPapel = require('../middleware/papel'); // Role-based access control

const router = express.Router();

// Logged-out visitors go to the login; other roles get a 403 page
router.use(exigirPapel('admin_software'));

// GET /admin/utilizadores - user management page (placeholder until the next step)
router.get('/utilizadores', (req, res) => {
    res.render('admin/utilizadores', { titulo: 'Utilizadores' });
});

module.exports = router;