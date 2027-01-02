'use strict';
'require view';
'require rpc';
'require poll';
'require ui';

var callDiagStatus = rpc.declare({
	object: 'gx3000.anatel',
	method: 'diag_status',
	expect: {}
});

var callManualStart = rpc.declare({
	object: 'gx3000.anatel',
	method: 'diag_manual_start',
	expect: {}
});

var callManualStop = rpc.declare({
	object: 'gx3000.anatel',
	method: 'diag_manual_stop',
	expect: {}
});

var callSetBoot = rpc.declare({
	object: 'gx3000.anatel',
	method: 'diag_set_boot',
	params: [ 'enabled', 'port' ],
	expect: {}
});

var MODE_BADGES = {
	boot:    { cls: 'good', label: 'Always-On (Boot)' },
	manual:  { cls: 'nr',   label: 'Manual (Active)' },
	auto:    { cls: 'warn', label: 'Auto (Anatel Map)' },
	stopped: { cls: 'muted', label: 'Stopped' }
};

return view.extend({
	busy: false,
	lastStatus: null,
	rootEl: null,
	portInputVal: null,

	injectStyles: function() {
		var existing = document.getElementById('ef-gx3000-css');
		var href = L.resource('gx3000/efira-conn.css') + '?v=8';
		if (!existing) {
			var link = document.createElement('link');
			link.id = 'ef-gx3000-css';
			link.rel = 'stylesheet';
			link.href = href;
			document.head.appendChild(link);
		}
	},

	load: function() {
		this.injectStyles();
		return callDiagStatus().catch(function() { return {}; });
	},

	copyEndpoint: function(text) {
		if (navigator.clipboard && navigator.clipboard.writeText) {
			navigator.clipboard.writeText(text).then(function() {
				ui.addNotification(null, E('p', _('Copied endpoint: ') + text), 'info');
			}).catch(function() {});
		} else {
			ui.addNotification(null, E('p', _('Endpoint: ') + text), 'info');
		}
	},

	buildNodes: function(st) {
		var self = this;
		st = st || {};
		this.lastStatus = st;
		if (this.portInputVal === null && st.port)
			this.portInputVal = String(st.port);

		var running = !!st.running;
		var mode = st.mode || (running ? 'manual' : 'stopped');
		var badge = MODE_BADGES[mode] || MODE_BADGES.stopped;
		var endpoint = (st.lan_ip || '192.168.1.1') + ':' + (st.port || 43555);
		var ta = st.ta || null;

		var head = E('div', { 'class': 'ef-head' }, [
			E('div', { 'class': 'ef-brand' }, [
				E('h2', { 'class': 'ef-title' }, _('Modem Diagnostics')),
				E('div', { 'class': 'ef-sub' }, [
					E('span', {}, [ E('i', { 'class': 'ef-dot ' + (running ? 'live' : 'bad') }), running ? _('Running') : _('Stopped') ]),
					E('span', {}, '·'),
					E('span', { 'class': 'ef-chip ' + badge.cls }, badge.label),
					st.version ? E('span', { 'class': 'ef-chip muted' }, st.version) : ''
				])
			]),
			E('div', { 'class': 'ef-acts' }, [
				E('a', { 'class': 'ef-btn', 'style': 'text-decoration:none', 'href': L.url('admin/modem/gx3000-anatel') }, _('Anatel Map →')),
				E('a', { 'class': 'ef-btn', 'style': 'text-decoration:none', 'href': L.url('admin/status/gx3000-conn') }, _('Connection Info'))
			])
		]);

		var toggleBtn = E('button', {
			'type': 'button',
			'class': 'ef-btn ' + (running ? 'danger' : 'primary'),
			'disabled': self.busy ? 'disabled' : null,
			'click': function() {
				if (self.busy) return;
				self.busy = true;
				self.redraw(self.lastStatus);
				var fn = running ? callManualStop : callManualStart;
				fn().then(function(res) {
					self.busy = false;
					self.redraw(res || self.lastStatus);
				}).catch(function(e) {
					self.busy = false;
					self.redraw(self.lastStatus);
					ui.addNotification(null, E('p', String(e)), 'error');
				});
			}
		}, self.busy ? _('Working…') : (running ? _('Stop Efira Daemon') : _('Start Efira Daemon')));

		var bootCheckbox = E('input', {
			'type': 'checkbox',
			'id': 'ef-diag-boot',
			'checked': st.boot_enabled ? 'checked' : null,
			'disabled': self.busy ? 'disabled' : null,
			'style': 'width:18px;height:18px;cursor:pointer;accent-color:var(--ef-accent)',
			'change': function(ev) {
				var want = !!ev.target.checked;
				var portNum = parseInt(self.portInputVal || String(st.port || 43555), 10) || 43555;
				self.busy = true;
				self.redraw(self.lastStatus);
				callSetBoot(want, portNum).then(function(res) {
					self.busy = false;
					if (res && res.error)
						ui.addNotification(null, E('p', res.error), 'error');
					self.redraw(res || self.lastStatus);
				}).catch(function(e) {
					self.busy = false;
					self.redraw(self.lastStatus);
					ui.addNotification(null, E('p', String(e)), 'error');
				});
			}
		});

		var portInput = E('input', {
			'type': 'number',
			'min': '1024',
			'max': '65535',
			'value': self.portInputVal || String(st.port || 43555),
			'style': 'width:105px;padding:6px 10px;border-radius:8px;border:1px solid var(--ef-line);background:var(--ef-paper-2);color:var(--ef-ink);font-family:var(--ef-mono)',
			'input': function(ev) { self.portInputVal = ev.target.value; }
		});

		var savePortBtn = E('button', {
			'type': 'button',
			'class': 'ef-btn',
			'disabled': self.busy ? 'disabled' : null,
			'click': function() {
				var portNum = parseInt(self.portInputVal || '43555', 10);
				if (isNaN(portNum) || portNum < 1024 || portNum > 65535) {
					ui.addNotification(null, E('p', _('Port must be between 1024 and 65535')), 'error');
					return;
				}
				self.busy = true;
				self.redraw(self.lastStatus);
				callSetBoot(!!st.boot_enabled, portNum).then(function(res) {
					self.busy = false;
					if (res && res.error)
						ui.addNotification(null, E('p', res.error), 'error');
					else
						ui.addNotification(null, E('p', _('Saved TCP port ') + portNum), 'info');
					self.redraw(res || self.lastStatus);
				}).catch(function(e) {
					self.busy = false;
					self.redraw(self.lastStatus);
					ui.addNotification(null, E('p', String(e)), 'error');
				});
			}
		}, _('Save Port'));

		var controlCard = E('div', { 'class': 'ef-card' }, [
			E('div', { 'class': 'ef-card-hd' }, [
				E('h3', {}, _('Efira DIAG & QMI Daemon')),
				E('span', { 'class': 'ef-hd-right' }, _('Single shared daemon for Efira App + Anatel Map'))
			]),
			E('p', { 'style': 'margin:0 0 14px;color:var(--ef-muted);font-size:13px;line-height:1.5' },
				_('Streams full 16 KB PCIe MHI Qualcomm DIAG (/dev/wwan0qcdm0) and native QRTR QMI (CA combos, band capabilities, forcing) over LAN TCP. When started manually or enabled at boot, the Anatel Map page will automatically reuse this daemon without starting or stopping it.')),
			E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:12px;align-items:center;margin-bottom:14px' }, [
				toggleBtn,
				E('button', {
					'type': 'button',
					'class': 'ef-btn',
					'click': function() { self.copyEndpoint(endpoint); }
				}, _('Copy ') + endpoint)
			]),
			E('hr', { 'class': 'ef-divider' }),
			E('div', { 'style': 'display:flex;flex-wrap:wrap;gap:18px;align-items:center;justify-content:space-between;padding-top:4px' }, [
				E('label', { 'for': 'ef-diag-boot', 'style': 'display:flex;align-items:center;gap:10px;cursor:pointer;font-size:13.5px;font-weight:600;color:var(--ef-ink)' }, [
					bootCheckbox,
					E('span', {}, _('Always start on boot (overrides Anatel auto start/stop)'))
				]),
				E('div', { 'style': 'display:flex;align-items:center;gap:8px' }, [
					E('span', { 'style': 'font-size:12.5px;color:var(--ef-muted)' }, _('TCP Port')),
					portInput,
					savePortBtn
				])
			])
		]);

		var taSummary = '—';
		if (ta && ta.timing_advance != null) {
			taSummary = 'TA ' + ta.timing_advance + (ta.ta_distance_m != null ? (' · ' + Math.round(ta.ta_distance_m) + ' m') : '') + (ta.ta_source ? (' (' + ta.ta_source + ')') : '');
		} else if (running) {
			taSummary = _('Waiting for RACH (0xB88A / 0xB168)');
		}

		var statusCard = E('div', { 'class': 'ef-card' }, [
			E('div', { 'class': 'ef-card-hd' }, [
				E('h3', {}, _('Live Stream & Transport Status')),
				E('span', { 'class': 'ef-hd-right' }, running ? ('PID ' + st.pid) : _('Idle'))
			]),
			E('div', { 'class': 'ef-facts' }, [
				E('div', { 'class': 'ef-f' }, [
					E('span', {}, _('LAN Endpoint')),
					E('b', { 'class': 'mono' }, endpoint),
					E('small', {}, _('Blocked on WAN by firewall'))
				]),
				E('div', { 'class': 'ef-f' }, [
					E('span', {}, _('DIAG Channel')),
					E('b', { 'style': 'color:' + (st.qcdm_present ? 'var(--ef-good)' : 'var(--ef-bad)') },
						st.qcdm_present ? '/dev/wwan0qcdm0' : _('Missing')),
					E('small', {}, (ta && ta.md) ? ta.md : (running ? _('Connecting…') : _('AT+GTTESTDIAG=0')))
				]),
				E('div', { 'class': 'ef-f' }, [
					E('span', {}, _('QRTR QMI')),
					E('b', { 'style': 'color:' + ((st.qmi || st.qrtr_mhi_loaded) ? 'var(--ef-good)' : 'var(--ef-warn)') },
						st.qmi ? _('Active') : (st.qrtr_mhi_loaded ? _('Ready (daemon stopped)') : _('Module not loaded'))),
					E('small', {}, _('CA combos & band locks'))
				]),
				E('div', { 'class': 'ef-f' }, [
					E('span', {}, _('Ownership Mode')),
					E('b', {}, badge.label),
					E('small', {}, st.user_controlled ? _('Anatel will not stop daemon') : _('Anatel manages on-demand'))
				]),
				E('div', { 'class': 'ef-f' }, [
					E('span', {}, _('DIAG Logs Received')),
					E('b', { 'class': 'mono' }, ta ? String(ta.logs || 0) : '—'),
					E('small', {}, ta ? ('Lost: ' + (ta.md_lost || 0)) : '')
				]),
				E('div', { 'class': 'ef-f' }, [
					E('span', {}, _('Live Timing Advance')),
					E('b', { 'class': 'mono' }, taSummary),
					E('small', {}, (ta && ta.nr_rrc) ? ('NR RRC: ' + ta.nr_rrc + (ta.nr_mode ? (' · ' + ta.nr_mode) : '')) : '')
				])
			])
		]);

		return [
			head,
			E('div', { 'style': 'display:flex;flex-direction:column;gap:14px;margin-top:14px' }, [
				controlCard,
				statusCard
			])
		];
	},

	redraw: function(st) {
		if (!this.rootEl) return;
		var nodes = this.buildNodes(st);
		while (this.rootEl.firstChild)
			this.rootEl.removeChild(this.rootEl.firstChild);
		nodes.forEach(function(n) {
			if (n) this.rootEl.appendChild(n);
		}, this);
	},

	render: function(data) {
		var self = this;
		var themePref = 'auto';
		try { themePref = window.localStorage.getItem('ef_gx3000_theme') || 'auto'; } catch (e) {}
		this.rootEl = E('div', { 'class': 'ef-root' });
		if (themePref !== 'auto')
			this.rootEl.setAttribute('data-ef-theme', themePref);
		this.redraw(data);

		poll.add(function() {
			if (self.busy) return Promise.resolve();
			return callDiagStatus().then(function(fresh) {
				if (!self.busy) self.redraw(fresh);
			}).catch(function() {});
		}, 3);

		return this.rootEl;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
