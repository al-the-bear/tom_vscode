// @ts-nocheck
// The Devices page of the remote (handlers/remoteDevices-handler.ts, utils/remoteDevicesPage.ts): the paired devices
// from the first-paint model (window.__INIT__.model) and every `devices` message the master posts, the device the page
// is shown on marked; Revoke posts `revokeDevice {deviceId}` and the master asks the confirmation. Pairing and starting
// the remote control stay at the desk.
(function () {
    var vscode = acquireVsCodeApi();
    var model = (window.__INIT__ && window.__INIT__.model) || { devices: [], note: '' };

    function el(tag, cls, text) {
        var e = document.createElement(tag);
        if (cls) { e.className = cls; }
        if (text !== undefined) { e.textContent = text; }
        return e;
    }

    function when(iso) {
        if (!iso) { return 'never'; }
        var d = new Date(iso);
        return isNaN(d.getTime()) ? iso : d.toLocaleString();
    }

    function render() {
        var list = document.getElementById('deviceList');
        var note = document.getElementById('deviceNote');
        if (note) { note.textContent = model.note || ''; }
        if (!list) { return; }
        list.innerHTML = '';
        var devices = Array.isArray(model.devices) ? model.devices : [];
        if (!devices.length) { list.appendChild(el('p', 'device-list-empty', 'No device is paired.')); return; }
        devices.forEach(function (d) {
            var card = el('section', 'device-card');
            card.dataset.device = d.id;
            var head = el('div', 'device-card-head');
            head.appendChild(el('span', 'device-card-name', d.name));
            if (d.self) { head.appendChild(el('span', 'device-card-self', 'this device')); }
            card.appendChild(head);
            card.appendChild(el('p', 'device-card-line', 'Last seen ' + when(d.lastSeen) + (d.lastAddress ? ' from ' + d.lastAddress : '')));
            card.appendChild(el('p', 'device-card-line', 'Paired ' + when(d.pairedAt)));
            var actions = el('div', 'device-card-actions');
            var revoke = el('button', '', 'Revoke');
            revoke.type = 'button';
            revoke.addEventListener('click', function () { vscode.postMessage({ type: 'revokeDevice', deviceId: d.id }); });
            actions.appendChild(revoke);
            card.appendChild(actions);
            list.appendChild(card);
        });
    }

    window.addEventListener('message', function (event) {
        var m = event.data;
        if (m && m.type === 'devices' && m.model) { model = m.model; render(); }
    });

    function start() { render(); vscode.postMessage({ type: 'ready' }); }
    if (document.getElementById('deviceList')) { start(); } else { document.addEventListener('DOMContentLoaded', start); }
    window.__tomRemoteDevices = { render: render, model: function () { return model; } };
})();
