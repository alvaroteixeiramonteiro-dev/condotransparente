// Collapsible menu on small screens.
// The menu is a <details class="menu"> that the server always sends OPEN, so without JavaScript
// every link is visible. Here the menu is closed on narrow screens (the "Menu" button opens it)
// and kept open on wide ones, where the button is hidden by the CSS.
(function () {
    const menu = document.querySelector('details.menu');
    if (!menu) {
        return; // visitors have no menu (only two links), so there is nothing to do
    }

    // true while the window is 600px wide or less (the same limit as the small-screens block of the CSS)
    const estreito = window.matchMedia('(max-width: 600px)');

    function ajustar() {
        menu.open = !estreito.matches; // closed on narrow screens, open on wide ones
    }
    ajustar();
    estreito.addEventListener('change', ajustar); // also when the window is resized or the phone is rotated

    // Escape closes the open menu on narrow screens and puts the focus back on the button
    menu.addEventListener('keydown', function (evento) {
        if (evento.key === 'Escape' && estreito.matches && menu.open) {
            menu.open = false;
            menu.querySelector('summary').focus();
        }
    });
})();