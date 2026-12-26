// @ts-nocheck
// The remote control's pairing page — see src/handlers/remotePairing-handler.ts. First paint from
// window.__INIT__ = { secure, localhost, next }. POST /pair {name} answers {id, code, timeoutSeconds} (or 429 with
// {error}); GET /pair/wait?id= is a long poll answering {state: pending | allowed | denied | timeout}; on allowed the
// answer carries the device cookie (HttpOnly: this script never sees the token) and the page goes on to `next`.
(function () {
    var init = window.__INIT__ || {};
    // Going on after pairing; a test sets window.__remotePairGo (a page's location cannot be replaced in a DOM test).
    var goTo = window.__remotePairGo || function (url) { window.location.replace(url); };
    function $(id) { return document.getElementById(id); }

    /** A device name from the browser: "iPhone Safari", "Mac Chrome", … */
    function guessName() {
        var ua = navigator.userAgent || '';
        var device = /iPhone/.test(ua) ? 'iPhone'
            : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad'
            : /Android/.test(ua) ? 'Android'
            : /Macintosh/.test(ua) ? 'Mac'
            : /Windows/.test(ua) ? 'Windows'
            : /Linux/.test(ua) ? 'Linux' : 'Device';
        var browser = /Edg\//.test(ua) ? 'Edge'
            : /Firefox\/|FxiOS/.test(ua) ? 'Firefox'
            : /Chrome\/|CriOS/.test(ua) ? 'Chrome'
            : /Safari\//.test(ua) ? 'Safari' : 'Browser';
        var installed = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
        return device + ' ' + (installed ? 'home screen' : browser);
    }

    function show(id) {
        ['pairForm', 'pairWaiting', 'pairOutcome'].forEach(function (s) { $(s).hidden = s !== id; });
    }

    function outcome(text, again) {
        $('pairOutcomeText').textContent = text;
        $('pairAgain').hidden = !again;
        show('pairOutcome');
    }

    var countdown;
    function startCountdown(seconds) {
        var end = Date.now() + seconds * 1000;
        clearInterval(countdown);
        function tick() {
            var left = Math.max(0, Math.round((end - Date.now()) / 1000));
            $('pairCountdown').textContent = 'Waiting for an answer in VS Code (' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0') + ' left)';
            if (!left) { clearInterval(countdown); }
        }
        tick();
        countdown = setInterval(tick, 1000);
    }

    function wait(id) {
        fetch('/pair/wait?id=' + encodeURIComponent(id), { credentials: 'same-origin', cache: 'no-store' })
            .then(function (r) { return r.json().catch(function () { return { state: 'unknown' }; }); })
            .then(function (body) {
                if (body.state === 'pending') { wait(id); return; }
                clearInterval(countdown);
                if (body.state === 'allowed') {
                    outcome('Paired. Opening the remote control…', false);
                    setTimeout(function () { goTo(init.next || '/'); }, 600);
                } else if (body.state === 'denied') {
                    outcome('Refused in VS Code.', true);
                } else if (body.state === 'timeout') {
                    outcome('Nobody answered in VS Code within two minutes.', true);
                } else {
                    outcome('This pairing is no longer known (the remote control restarted?).', true);
                }
            })
            .catch(function () { setTimeout(function () { wait(id); }, 2000); });
    }

    $('pairName').value = guessName();
    $('pairCertificateNote').hidden = !init.secure;
    $('pairForm').addEventListener('submit', function (e) {
        e.preventDefault();
        var name = $('pairName').value.trim() || guessName();
        $('pairStart').disabled = true;
        fetch('/pair', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name: name }),
        })
            .then(function (r) { return r.json().then(function (body) { return { status: r.status, body: body }; }); })
            .then(function (r) {
                $('pairStart').disabled = false;
                if (r.status !== 201) { outcome(r.body.error || 'The pairing could not start.', true); return; }
                $('pairShownName').textContent = name;
                $('pairCode').textContent = r.body.code;
                startCountdown(r.body.timeoutSeconds || 120);
                show('pairWaiting');
                wait(r.body.id);
            })
            .catch(function () {
                $('pairStart').disabled = false;
                outcome('The remote control did not answer.', true);
            });
    });
    $('pairAgain').addEventListener('click', function () { show('pairForm'); });
})();
