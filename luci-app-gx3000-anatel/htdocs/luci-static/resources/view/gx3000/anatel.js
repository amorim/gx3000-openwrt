'use strict';
'require view';
'require rpc';

var callConnStatus = rpc.declare({
	object: 'gx3000.conn',
	method: 'status',
	expect: {}
});

var callAnatelAcquire = rpc.declare({
	object: 'gx3000.anatel',
	method: 'anatel_acquire',
	expect: {}
});

var callAnatelHeartbeat = rpc.declare({
	object: 'gx3000.anatel',
	method: 'anatel_heartbeat',
	expect: {}
});

var callAnatelRelease = rpc.declare({
	object: 'gx3000.anatel',
	method: 'anatel_release',
	expect: {}
});

var callForceTa = rpc.declare({
	object: 'gx3000.anatel',
	method: 'force_ta',
	expect: {}
});

var callGetPrefs = rpc.declare({
	object: 'gx3000.anatel',
	method: 'get_prefs',
	expect: {}
});

var callSetLocation = rpc.declare({
	object: 'gx3000.anatel',
	method: 'set_location',
	params: [ 'lat', 'lon' ],
	expect: {}
});

return view.extend({
	unmountFn: null,

	injectStyles: function() {
		var addCss = function(id, href) {
			if (document.getElementById(id)) return;
			var link = document.createElement('link');
			link.id = id;
			link.rel = 'stylesheet';
			link.href = href;
			document.head.appendChild(link);
		};
		addCss('ef-gx3000-css', L.resource('gx3000/efira-conn.css') + '?v=8');
		addCss('gx3000-anatel-css', L.resource('gx3000-anatel/anatel-app.css') + '?v=7');
	},

	load: function() {
		this.injectStyles();
		return Promise.resolve();
	},

	render: function() {
		var self = this;
		var host = E('div', { 'id': 'gx3000-anatel-root', 'style': 'width:100%' }, [
			E('div', { 'style': 'padding:24px;text-align:center;opacity:0.7' }, _('Loading Anatel Map…'))
		]);

		var modUrl = L.resource('gx3000-anatel/anatel-app.js') + '?v=7';
		import(modUrl).then(function(mod) {
			if (self.unmountFn) {
				try { self.unmountFn(); } catch (e) {}
				self.unmountFn = null;
			}
			self.unmountFn = mod.mountAnatelMap(host, {
				getSessionId: function() {
					return (typeof rpc.getSessionID === 'function' && rpc.getSessionID()) ||
						(L.env && L.env.sessionid) || '';
				},
				getConnStatus: function() { return callConnStatus(); },
				anatelAcquire: function() { return callAnatelAcquire(); },
				anatelHeartbeat: function() { return callAnatelHeartbeat(); },
				anatelRelease: function() {
					var sid = (typeof rpc.getSessionID === 'function' && rpc.getSessionID()) ||
						(L.env && L.env.sessionid) || '';
					var baseUrl = (typeof rpc.getBaseURL === 'function' && rpc.getBaseURL()) || '/ubus/';
					if (sid && typeof window.fetch === 'function') {
						return window.fetch(baseUrl, {
							method: 'POST',
							credentials: 'same-origin',
							keepalive: true,
							headers: { 'Content-Type': 'application/json' },
							body: JSON.stringify({
								jsonrpc: '2.0',
								id: 1,
								method: 'call',
								params: [ sid, 'gx3000.anatel', 'anatel_release', {} ]
							})
						}).catch(function() {});
					}
					return callAnatelRelease();
				},
				forceTa: function() { return callForceTa(); },
				getPrefs: function() { return callGetPrefs(); },
				setLocation: function(lat, lon) { return callSetLocation(lat, lon); },
				diagUrl: L.url('admin/modem/gx3000-diag'),
				connUrl: L.url('admin/status/gx3000-conn')
			});
		}).catch(function(err) {
			host.innerHTML = '';
			host.appendChild(E('div', { 'class': 'alert-message warning' },
				_('Failed to load Anatel Map module: ') + String(err)));
		});

		return host;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
