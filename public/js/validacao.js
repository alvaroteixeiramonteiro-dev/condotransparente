// Browser-side form validation.
// It only gives instant feedback, before the form is sent. It does NOT replace the
// validation on the server: JavaScript can be turned off or bypassed, so the routes
// (routes/*.js) always validate again.
// It acts only on pages that have a <form id="form-principal"> and a <ul id="erros-js">.
// Each error is shown twice: in the list at the top (summary) and next to its own field.
// The field is marked with aria-invalid and linked to its message with aria-describedby,
// so screen readers read the message when the field gets the focus.

document.addEventListener('DOMContentLoaded', function () {
    const form = document.getElementById('form-principal');
    if (!form) {
        return; // this page has no form to validate
    }

    form.addEventListener('submit', function (event) {
        // Each error remembers the field it belongs to: { campo: <input>, texto: 'message' }
        const erros = [];

        // Name of a field for the messages: the text of its <label>, or its name attribute
        function nomeDoCampo(campo) {
            const label = form.querySelector('label[for="' + campo.id + '"]');
            return (label ? label.textContent : campo.name).trim();
        }

        // Value of a field as the server sees it: text fields are trimmed
        // (lerCondominio does trim()), the password is NOT (routes/auth.js keeps it as typed)
        function valorDoCampo(campo) {
            return campo.type === 'password' ? campo.value : campo.value.trim();
        }

        // 0. Clean up what a previous attempt left behind
        form.querySelectorAll('.erro-campo').forEach(function (mensagem) {
            mensagem.remove();
        });
        form.querySelectorAll('[aria-invalid]').forEach(function (campo) {
            campo.removeAttribute('aria-invalid');
            campo.removeAttribute('aria-describedby');
        });

        // 1. Required fields (the ones with the required attribute)
        form.querySelectorAll('[required]').forEach(function (campo) {
            if (campo.type === 'checkbox') {
                if (!campo.checked) {
                    // data-erro lets a page use its own message (default: the registration one)
                    erros.push({ campo: campo, texto: campo.dataset.erro || 'Tem de aceitar a política de privacidade.' });
                }
            } else if (valorDoCampo(campo) === '') {
                erros.push({ campo: campo, texto: 'Preencha o campo "' + nomeDoCampo(campo) + '".' });
            }
        });

        // 2. Email with a valid format (same rule as routes/auth.js)
        const email = document.getElementById('email');
        if (email && email.value.trim() !== '' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.value.trim())) {
            erros.push({ campo: email, texto: 'O email não parece válido.' });
        }

        // 3. Minimum length: every field with data-minimo (password, name, address...).
        // Empty fields are skipped here because rule 1 already reports them.
        form.querySelectorAll('[data-minimo]').forEach(function (campo) {
            const minimo = Number(campo.dataset.minimo);
            const valor = valorDoCampo(campo);
            if (valor !== '' && valor.length < minimo) {
                erros.push({
                    campo: campo,
                    texto: 'O campo "' + nomeDoCampo(campo) + '" tem de ter pelo menos ' + minimo + ' caracteres.'
                });
            }
        });

        // If there are errors: stop the submission and show them
        if (erros.length > 0) {
            event.preventDefault();

            // The summary list at the top
            const caixa = document.getElementById('erros-js');
            if (caixa) {
                caixa.innerHTML = '';
                erros.forEach(function (erro) {
                    const li = document.createElement('li');
                    li.textContent = erro.texto; // textContent, never innerHTML (avoids XSS)
                    caixa.appendChild(li);
                });
                caixa.style.display = 'block';
            }

            // The message next to each field (only the first one of each field)
            erros.forEach(function (erro) {
                const campo = erro.campo;
                if (campo.hasAttribute('aria-invalid')) {
                    return; // this field already has its message
                }
                const mensagem = document.createElement('p');
                mensagem.className = 'erro-campo';
                mensagem.id = 'erro-' + campo.id;
                mensagem.textContent = erro.texto;

                // The checkbox lives inside its <label>, so the message goes after the label
                const referencia = campo.closest('label') || campo;
                referencia.insertAdjacentElement('afterend', mensagem);

                campo.setAttribute('aria-invalid', 'true');
                campo.setAttribute('aria-describedby', mensagem.id);
            });

            // Move the focus to the first field with a problem (the browser scrolls to it)
            form.querySelector('[aria-invalid="true"]').focus();
        }
    });
});
