// Confirmation before a destructive action, in a <dialog> box instead of the browser's confirm().
// Any form with a data-confirmar attribute asks first. The attributes of the form are:
//   data-confirmar          the question (required: its presence turns the confirmation on)
//   data-confirmar-titulo   the title of the box (optional, default "Confirmar")
//   data-confirmar-botao    the text of the confirm button (optional, default "Apagar")
// The box itself (<dialog id="dialogo-confirmar">) is in views/partials/rodape.ejs.
(function () {
    const dialogo = document.getElementById('dialogo-confirmar');
    let formulario = null; // the form waiting for the answer

    // One listener for the whole page: a "submit" event goes up from the form to the document
    document.addEventListener('submit', function (evento) {
        const form = evento.target;
        const pergunta = form.dataset.confirmar; // reads the data-confirmar attribute
        if (!pergunta) {
            return; // this form needs no confirmation
        }
        evento.preventDefault(); // do not send the form yet

        // Very old browsers have no <dialog>: use the browser's own confirm() box instead
        if (!dialogo || typeof dialogo.showModal !== 'function') {
            if (window.confirm(pergunta)) {
                form.submit(); // submit() does not fire the "submit" event again, so there is no loop
            }
            return;
        }

        formulario = form;
        document.getElementById('dialogo-titulo').textContent = form.dataset.confirmarTitulo || 'Confirmar';
        document.getElementById('dialogo-mensagem').textContent = pergunta; // textContent: never interpreted as HTML
        document.getElementById('dialogo-botao').textContent = form.dataset.confirmarBotao || 'Apagar';
        dialogo.returnValue = ''; // forget the answer of the previous time
        dialogo.showModal(); // modal: the page behind is blocked, Tab stays inside, Escape closes it
    });

    if (!dialogo) {
        return;
    }

    // When the box closes, returnValue says which button was used ("confirmar") or is empty (Cancel, Escape, click outside)
    dialogo.addEventListener('close', function () {
        if (dialogo.returnValue === 'confirmar' && formulario) {
            formulario.submit();
        }
        formulario = null;
    });

    // A click on the dark area around the box (the backdrop) counts as Cancel
    dialogo.addEventListener('click', function (evento) {
        if (evento.target === dialogo) {
            dialogo.close();
        }
    });
})();