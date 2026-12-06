// Color theme: Automatic (follows the system), Light or Dark.
// The choice is saved in the browser (localStorage), so it is remembered between visits, also for visitors.
// "Automatic" is the absence of the attribute: the CSS then follows the system (see section 1 of estilos.css).
(function () {
    const CHAVE = 'tema';
    const raiz = document.documentElement; // the <html> element

    // Reads the saved choice. Only "claro" and "escuro" are accepted; anything else means automatic.
    // try/catch because some browsers block localStorage (for example in private mode).
    function ler() {
        try {
            const valor = localStorage.getItem(CHAVE);
            return valor === 'claro' || valor === 'escuro' ? valor : 'sistema';
        } catch (erro) {
            return 'sistema';
        }
    }

    function guardar(tema) {
        try {
            if (tema === 'sistema') {
                localStorage.removeItem(CHAVE);
            } else {
                localStorage.setItem(CHAVE, tema);
            }
        } catch (erro) {
            // Not saved: the theme still changes now, it just is not remembered
        }
    }

    function aplicar(tema) {
        if (tema === 'sistema') {
            raiz.removeAttribute('data-tema');
        } else {
            raiz.setAttribute('data-tema', tema);
        }
    }

    // Runs at once, because this script is loaded in the <head> BEFORE the page is drawn:
    // the right theme is there from the first paint, with no flash of the wrong colors.
    aplicar(ler());

    // When the page is read, show the selector and connect it
    document.addEventListener('DOMContentLoaded', function () {
        const caixa = document.querySelector('.tema');
        const seletor = document.getElementById('tema');
        if (!caixa || !seletor) {
            return;
        }
        seletor.value = ler();
        caixa.hidden = false;
        seletor.addEventListener('change', function () {
            aplicar(seletor.value);
            guardar(seletor.value);
        });
    });
})();