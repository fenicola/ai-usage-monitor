// tema prima del primo disegno, per evitare lampi
(function () { try { var t = localStorage.getItem('aiud.theme'); if (t) document.documentElement.dataset.theme = t; } catch (e) { /* */ } })();
