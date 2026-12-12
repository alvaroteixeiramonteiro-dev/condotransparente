# CondoTransparente

Web app for logging and tracking maintenance issues in condominium common areas.
Academic MVP built for the UC00615 course (CINEL) with Node.js, Express, EJS and MySQL.

The idea: the condominium administrator keeps every occurrence (a broken lift, a leak, a lamp that
does not light) in one place, and the residents can see what is open, what is being fixed and what
is solved, and report new problems themselves.

## Roles

| Role | What it can do |
| --- | --- |
| **Condominium administrator** | Registers by themselves. Manages their own condominiums, the occurrences of each one, their residents (accounts are created by the administrator) and an agenda of events, which can be shared with the residents. Data is isolated per administrator: nobody can see another administrator's records. |
| **Resident** (condómino) | Belongs to one condominium and one unit (fração). Sees the occurrences and the shared events of their condominium (read-only), can report a new occurrence and filter "only mine". Never sees who reported the occurrences of the others. |
| **Software administrator** | Manages the user accounts (list, create, edit, delete) and sees statistics about the users. No access to condominiums, occurrences or agendas. |

The home page after login is a dashboard, different for each role.

## Features

- Registration, login and logout, with hashed passwords and sessions
- Condominiums: list with occurrence count, create, edit, delete
- Occurrences: list with search, filters (status, priority, condominium), sorting and pagination;
  create, detail page, edit, quick status change, delete; "age" of each occurrence and a flag for the ones
  that are stalled
- Residents (condóminos): created, edited and deleted by the administrator, each with a unit
- Resident area: dashboard with own occurrences by status, list of the condominium's occurrences,
  report a new occurrence (description is optional; limit of 5 reports per hour), shared events
- Agenda: personal events (upcoming and past, create, edit, delete) that can be made visible to the
  residents of one condominium or of all the administrator's condominiums
- Month calendar on the administrator's dashboard (events and occurrences per day)
- Software administrator: user management and statistics
- Account page and account deletion (GDPR), privacy policy and explicit consent at registration
- Light, dark or automatic theme (saved in the browser)

## Tech stack

- Node.js 22 and Express 5
- EJS templates, HTML, CSS and plain JavaScript (no front-end framework, no CDN)
- MySQL 8 / MariaDB (mysql2 with a connection pool)
- bcryptjs (password hashing), express-session (sessions) and dotenv

There are no other runtime dependencies: CSRF protection, the login limit and the test script are
written in the project itself.

## Run it locally

1. Install Node.js (LTS) and start MySQL 8 (for example with Laragon).
2. Import `condotransparente.sql` (phpMyAdmin: Import tab). It creates the `condotransparente`
   database, its tables and demo data (condominiums, residents, occurrences and agenda events, the dates
   are relative to the day of the import).
   **Warning:** the script starts with `DROP DATABASE IF EXISTS`, so it deletes any existing database
   with that name. To keep existing data, see [Updating an existing database](#updating-an-existing-database).
3. Copy `.env.exemplo` to `.env` and fill in your database settings. Generate a session secret with:
   `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
4. Install the dependencies: `npm install`
5. Start the server: `node app.js`
6. Open <http://localhost:3000>

Demo accounts (created by the script):

| Role | Email | Password |
| --- | --- | --- |
| Condominium administrator | `demo@condotransparente.pt` | `Demo1234` |
| Software administrator | `admin@condotransparente.pt` | `Admin1234` |
| Resident (Edifício Flores) | `condomino@condotransparente.pt` | `Demo1234` |
| Resident (Condomínio Mira Maia) | `rui@condotransparente.pt` | `Demo1234` |

These passwords are for the demo only. Never use them in a real installation.

### Environment variables (`.env`)

| Variable | Meaning |
| --- | --- |
| `PORTA` | Server port (default 3000) |
| `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | MySQL connection |
| `SESSION_SECRET` | Long random string that signs the session cookie (required) |
| `LOGIN_MAX_FALHAS`, `LOGIN_MAX_FALHAS_IP`, `LOGIN_JANELA_MIN` | Optional: login limit (defaults 5, 50 and 15 minutes) |

The real `.env` is in `.gitignore` and must never be committed.

### Updating an existing database

If you already have data and do not want to re-import the script, run the changes since your version
by hand. The agenda events that residents can see (added in the last phase) need:

```sql
ALTER TABLE `eventos`
  ADD COLUMN `visivel_condominos` tinyint(1) NOT NULL DEFAULT 0,
  ADD COLUMN `id_condominio` int NULL,
  ADD CONSTRAINT fk_eventos_condominios FOREIGN KEY (id_condominio)
  REFERENCES condominios(id_condominio) ON DELETE CASCADE;
```

Existing events stay private (`visivel_condominos = 0`). The `moradores` table, the `condomino` value of
`utilizadores.papel` and the `ocorrencias.reportada_por` column are described in `condotransparente.sql`.

## Data model

Five tables:
`utilizadores` → `condominios` → `ocorrencias`, `condominios` → `moradores` ← `utilizadores`,
and `utilizadores` → `eventos`.

- Each user has a role (`papel`: `admin_condominio`, `admin_software` or `condomino`), stored as an `ENUM`.
  New registrations are always condominium administrators; a software administrator can only be created
  by another software administrator, and a resident only by the administrator of their condominium.
- A user owns many condominiums. Deleting a user deletes their condominiums (`ON DELETE CASCADE`).
- A condominium has many occurrences and many residents. A condominium that still has occurrences or
  residents cannot be deleted (`ON DELETE RESTRICT`); the app shows a clear message instead of an error.
- `moradores` links a resident (`id_utilizador`, primary key: one condominium per resident) to a condominium
  and a unit (`fracao`).
- An occurrence has a priority (Baixa, Média, Alta) and a status (Pendente, Em curso, Resolvida), stored as
  `ENUM` columns and validated on the server. `reportada_por` says which resident reported it
  (`NULL` if the administrator registered it, or if the resident account was deleted).
- An event has a title, optional description, date and optional start time (no time means the whole day).
  `visivel_condominos` makes it visible to residents, and `id_condominio` says which ones (`NULL` = all the
  administrator's condominiums).
- The condominium of a resident is always read from the database, never from the request.

## Security

- Passwords stored as bcrypt hashes, never in plain text
- Parameterized queries everywhere (SQL injection); output escaped in the views (XSS)
- Server-side validation of every form; the `:id` of every address is checked to be a number before any
  query (MySQL strict mode refuses text compared with an id in `UPDATE` and `DELETE`)
- **CSRF protection** (`middleware/csrf.js`): every form carries a secret token tied to the session, checked on
  every `POST` in constant time; the `Origin` header must also match the server (host and port); a refused
  request gets a 403 page. Logout is a `POST` too. The session cookie is `httpOnly` and `sameSite: 'lax'`
- **Login limit** (`middleware/limiteLogin.js`): 5 failed attempts per IP and email, or 50 per IP, block the
  login for 15 minutes (429 with `Retry-After`), even with the right password. A successful login clears the
  counter. The same error message is shown for an unknown email and a wrong password
- **Security headers**: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Content-Security-Policy`
  (`frame-ancestors`, `base-uri`, `form-action`, `object-src`), `Referrer-Policy` and `Permissions-Policy`;
  no `X-Powered-By`; pages of logged-in users are sent with `Cache-Control: no-store`
- Errors: 4xx errors (for example a 2 MB body or a malformed address) keep their status instead of becoming
  a 500, and the user never sees a stack trace
- Access control: `exigirLogin` and `exigirPapel` middleware. A visitor is sent to the login, a user with the
  wrong role gets a 403 page. The role is read from the database on every request, so a change of role or a
  deleted account takes effect immediately, even with the session still open
- Data isolation: every query filters by the logged-in administrator, and creating or editing a record also
  checks that the chosen condominium belongs to them. A resident only reaches their own condominium
- A resident can only report occurrences (status Pendente and priority Média are set by the server) and never
  sees who reported the occurrences of the others
- The session id is regenerated on login and logout (session fixation)
- The last software administrator cannot delete their account; deleting a user (or one's own account) asks for
  the password again and runs in a single transaction
- Explicit privacy consent at registration, and a privacy policy page

## Tests

`testes/testes-finais.js` is a script without dependencies that talks to the running app over HTTP only
(it never reads `.env` and never opens the database):

```
node app.js                       # in one terminal
node testes/testes-finais.js      # in another one
```

Options: `--base http://localhost:3000`, `--so seguranca` or `--so carga`, `--vus 20`, `--duracao 8`,
`--p95 800`, `--limpar` (only removes test data of an interrupted run) and `--demo`, `--admin`, `--marta`,
`--rui` (`email:password`, if the demo passwords were changed). It writes `relatorio-testes-finais.txt`
(not versioned, it is in `.gitignore`).

- **Security**: access matrix by role (20 pages × 5 profiles), 315 forged `POST` requests refused by the CSRF
  check, isolation between administrators and between condominiums, resident privacy, privilege escalation
  (extra `papel` field at registration), stored XSS, about 1700 hostile parameters and ids (SQL injection,
  arrays, null bytes, huge values), oversized bodies, sessions (fixation, replay, forged cookie), the login
  limit and the security headers
- **Load**: virtual users with real sessions in several scenarios (visitor, resident, administrators, mixed
  traffic, concurrent writes, simultaneous logins) and a ramp from 5 to 100 users on the dashboard. A scenario
  passes with no error and a p95 latency under the limit
- The script only creates data prefixed with `ZZ-TESTE` (or `zz.teste.*@exemplo.pt` accounts) and deletes it
  at the end. The login test blocks the machine for 15 minutes after a few runs in a row; restart the app to
  clear it

Result on a development laptop (Windows 11, 12 CPUs, local MySQL): 84 checks OK, 0 failures. With 20 users the
slowest scenario had a p95 of 323 ms. With 50 and 100 simultaneous users on the administrator's dashboard
(the heaviest page) the p95 was 902 ms and 1093 ms, with no errors. These two are informative only. The bcrypt
cost makes 20 simultaneous logins take about 3 seconds each, which is by design.

## Known limitations

This is an academic MVP, so some things are deliberately left out:

- Sessions are kept in memory (the default store): they are lost when the server restarts, and an old form
  then gets the CSRF refusal page. The login counters are in memory too. For production, use a persistent
  session store, HTTPS with `secure: true` on the cookie, and `trust proxy` behind a reverse proxy
- The CSRF `Origin` check compares host and port, not the scheme (`http`/`https`)
- The Content-Security-Policy has no `script-src`, because the pages use small inline scripts and styles
- Checking the user in the database on every request costs one extra query per page; acceptable at this
  size, and a cache could be added if needed
- Passwords set by an administrator have to be communicated to the user outside the app (no email
  sending and no password reset), and the resident's consent is confirmed by the administrator with a checkbox
- The agenda belongs to one administrator; events only for one condominium are deleted with it
- A resident can report at most 5 occurrences per hour
- Deleting without JavaScript has no confirmation dialog
- The theme choice is saved per browser (`localStorage`)
- The calendar and the header need a modern browser (CSS `light-dark()`: Chrome 123+, Firefox 120+,
  Safari 17.5+); between 1100 and 1279 px wide the header wraps onto two lines
- The queries use some MySQL-specific functions (`FIELD`, `DATE_FORMAT`, `TIME_FORMAT`, `CURDATE`,
  `DATE_SUB`, `DATEDIFF`), so the app is meant for MySQL or MariaDB

## Design and accessibility

- Design tokens (CSS variables) in `public/css/estilos.css`: colors, radius and shadows are defined once;
  light and dark themes
- Colors follow WCAG 2.1 AA: text has at least 4.5:1 contrast and form field borders at least 3:1
- Status and priority badges use an icon and text, so color is never the only signal
- Keyboard: visible focus on every control (`:focus-visible`), logical tab order, `<nav>`/`<main>` landmarks
  and `aria-current` on the current page
- Forms: visible labels, `autocomplete` hints and validation errors linked to their fields (`aria-invalid`,
  `aria-describedby`, `aria-live`)
- Tables have a caption and `scope="col"` headings; on screens up to 600 px wide each row becomes a card
- The dashboard status bar is only a picture (`aria-hidden`); a text legend carries the same numbers
- The calendar is a real table with a caption and weekday headings; today is marked with `aria-current="date"`
  and a filled number. On screens up to 700 px wide it becomes a list of the days with events or occurrences
- System font stack, no external fonts or CDNs: no visitor data is sent to third parties
- Responsive layout, tested down to 360 px wide, and checked with axe-core on every page (desktop and 360 px)
  and by navigating with the keyboard only

## Project structure

- `app.js`: server setup, security headers, sessions, CSRF, routers and error handler
- `db.js`: MySQL connection pool
- `middleware/`: `auth.js` (`exigirLogin`), `papel.js` (`exigirPapel`), `csrf.js` (CSRF protection),
  `limiteLogin.js` (login limit) and `idNumerico.js` (validates `:id`)
- `routes/`: `painel.js` (home page and dashboards), `auth.js` (register, login, logout),
  `condominios.js`, `ocorrencias.js`, `moradores.js` (residents, managed by the administrator),
  `condomino.js` (what a resident sees), `eventos.js` (agenda), `conta.js` (account) and `admin.js`
  (user management)
- `utils/`: helpers for lists (search, sort, pagination), the age of occurrences, roles and the events
  visible to residents
- `views/`: EJS pages and partials (`painel/` dashboards, `condominios/`, `ocorrencias/`, `condominos/`
  (administrator's resident pages), `condomino/` (resident's own pages), `eventos/`, `admin/`, `partials/`)
- `public/`: static files (`css/estilos.css`; `js/` for validation, delete confirmation, menu and theme)
- `testes/testes-finais.js`: final security and load tests
- `condotransparente.sql`: database script (schema and demo data)
- `.env.exemplo`: template for the environment variables

## Use of AI

I used Claude (Anthropic) as a tutor and code reviewer while building this project.

- How I worked: I followed the course materials (the Stack B manual and the "Biblioteca" reference app) and
  wrote my own versions of the files. Claude explained the concepts, pointed out mistakes in my code and
  answered my questions.
- What Claude wrote: for some files, Claude supplied corrected or complete versions (for example
  `routes/condominios.js`, the condominium views and `public/js/validacao.js`). In the later phases it also
  wrote the role-based access control, the user management, the dashboards, the agenda and the calendar, the
  resident area, the CSRF protection (which my teacher pointed out was missing), the login limit, the security
  headers and the final test script, and it drafted this README. It tested them with automated checks (HTTP
  tests, axe-core and browser checks) before I received the files. I reviewed, ran them on my own machine and
  committed all of it, one step at a time.
- I made all the decisions regarding the structure of this project (data model, validation rules, security
  measures).
