'use strict';
'require view';
'require rpc';

var callBandlockStatus = rpc.declare({
	object: 'gx3000.conn',
	method: 'bandlock_status',
	expect: {}
});

var callSetRat = rpc.declare({
	object: 'gx3000.conn',
	method: 'set_rat',
	params: [ 'rat' ],
	expect: {}
});

var callSetBands = rpc.declare({
	object: 'gx3000.conn',
	method: 'set_bands',
	params: [ 'bands' ],
	expect: {}
});

var callSet5gSa = rpc.declare({
	object: 'gx3000.conn',
	method: 'set_5g_sa',
	params: [ 'enabled' ],
	expect: {}
});

var callSetCelllock = rpc.declare({
	object: 'gx3000.conn',
	method: 'set_celllock',
	params: [ 'mode', 'rat', 'type', 'arfcn', 'pci', 'scs', 'nr_band' ],
	expect: {}
});

var callResetRf = rpc.declare({
	object: 'gx3000.conn',
	method: 'reset_rf',
	expect: {}
});

var callRebootModem = rpc.declare({
	object: 'gx3000.conn',
	method: 'reboot_modem',
	expect: {}
});

var RAT_META = {
	10: { label: 'Automatic', sub: 'All RATs', order: 0 },
	14: { label: '5G Only', sub: 'NR SA', order: 1 },
	17: { label: '4G + 5G', sub: 'LTE + NR', order: 2 },
	2:  { label: '4G Only', sub: 'LTE', order: 3 },
	20: { label: '3G + 4G + 5G', sub: 'All bands', order: 4 },
	4:  { label: '3G + 4G', sub: 'WCDMA + LTE', order: 5 },
	16: { label: '3G + 5G', sub: 'WCDMA + NR', order: 6 },
	1:  { label: '3G Only', sub: 'WCDMA', order: 7 }
};

var BAND_FREQ_HINT = {
	1: '2100 MHz',
	2: '1900 MHz',
	3: '1800 MHz',
	4: '1700 MHz',
	5: '850 MHz',
	7: '2600 MHz',
	8: '900 MHz',
	20: '800 MHz',
	28: '700 MHz',
	38: '2600 TDD',
	40: '2300 TDD',
	41: '2500 TDD',
	42: '3500 TDD',
	66: 'AWS-3',
	77: '3700 TDD',
	78: '3500 TDD',
	79: '4700 TDD'
};

var NR_TDD_BANDS = { 38: true, 40: true, 41: true, 48: true, 77: true, 78: true, 79: true };

function decodeNrArfcn(arfcn) {
	if (arfcn == null || isNaN(arfcn) || arfcn <= 0) return null;
	var freq = arfcn < 600000 ? (arfcn * 0.005) : (arfcn < 2016667 ? (3000.0 + (arfcn - 600000) * 0.015) : (24250.08 + (arfcn - 2016667) * 0.06));
	if (freq >= 3300 && freq <= 3800) return { band: 78, label: 'n78' };
	if (freq >= 3300 && freq <= 4200) return { band: 77, label: 'n77' };
	if (freq >= 2620 && freq <= 2690) return { band: 7, label: 'n7' };
	if (freq >= 2570 && freq <= 2620) return { band: 38, label: 'n38' };
	if (freq >= 2300 && freq <= 2400) return { band: 40, label: 'n40' };
	if (freq >= 2110 && freq <= 2170) return { band: 1, label: 'n1' };
	if (freq >= 1805 && freq <= 1880) return { band: 3, label: 'n3' };
	if (freq >= 758 && freq <= 803) return { band: 28, label: 'n28' };
	return null;
}

function decodeLteEarfcn(earfcn) {
	if (earfcn == null || isNaN(earfcn) || earfcn < 0) return null;
	var table = [
		[0, 599, 1], [600, 1199, 2], [1200, 1949, 3], [1950, 2399, 4],
		[2400, 2649, 5], [2750, 3449, 7], [3450, 3799, 8], [6150, 6449, 20],
		[9210, 9659, 28], [37750, 38249, 38], [38650, 39649, 40],
		[39650, 41589, 41], [66436, 67335, 66]
	];
	for (var i = 0; i < table.length; i++) {
		if (earfcn >= table[i][0] && earfcn <= table[i][1])
			return { band: table[i][2], label: 'B' + table[i][2] };
	}
	return null;
}

function deriveRatFromCodes(codes) {
	var mask = 0;
	for (var i = 0; i < codes.length; i++) {
		var s = String(codes[i]);
		var n = parseInt(s, 10);
		if (s.indexOf('50') === 0 && s.length >= 3) mask |= 4;
		else if (n >= 100 && n < 500) mask |= 2;
		else if (n > 0 && n < 100) mask |= 1;
	}
	var map = { 1: 1, 2: 2, 3: 4, 4: 14, 5: 16, 6: 17, 7: 20 };
	return map[mask] || null;
}

function clamp(v, lo, hi) {
	return Math.max(lo, Math.min(hi, v));
}

function signalColor(val) {
	if (val == null || isNaN(val)) return 'var(--ef-muted)';
	if (val >= -85) return 'var(--ef-good)';
	if (val >= -100) return 'var(--ef-ink-nr)';
	if (val >= -110) return 'var(--ef-warn)';
	return 'var(--ef-bad)';
}

function makeRsrpBar(val) {
	if (val == null || isNaN(val))
		return E('div', { 'class': 'ef-bar sm none' }, [ E('span', {}, '—') ]);
	var pct = Math.round(clamp(((val + 125) / 65) * 100, 4, 100));
	return E('div', {
		'class': 'ef-bar sm',
		'style': '--w:' + pct + '%;--c:' + signalColor(val)
	}, [ E('span', {}, Math.round(val) + ' dBm') ]);
}

return view.extend({
	data: null,
	selectedBands: {},
	bandsDirty: false,
	cellForm: {
		rat: 0,
		type: 0,
		arfcn: '',
		pci: '',
		scs: 1,
		nr_band: ''
	},
	cellFormInitialized: false,
	busy: false,
	toastMsg: null,
	toastErr: false,
	themePref: 'auto',

	load: function() {
		try {
			this.themePref = window.localStorage.getItem('ef_gx3000_theme') || 'auto';
		} catch (e) {}
		return callBandlockStatus().catch(function(e) {
			return { ok: false, error: String(e) };
		});
	},

	injectStyles: function() {
		var existing = document.getElementById('ef-gx3000-css');
		var href = L.resource('gx3000/efira-conn.css') + '?v=8';
		if (existing) {
			if (existing.getAttribute('href') !== href)
				existing.setAttribute('href', href);
			return;
		}
		var link = document.createElement('link');
		link.id = 'ef-gx3000-css';
		link.rel = 'stylesheet';
		link.href = href;
		document.head.appendChild(link);
	},

	syncStateFromData: function(d, resetForm) {
		this.data = d || {};
		var cur = this.data.current || {};
		var sup = this.data.supported || {};

		if (!this.bandsDirty || resetForm) {
			this.selectedBands = {};
			var codes = cur.raw_codes || [];
			if (codes.length > 0) {
				for (var i = 0; i < codes.length; i++)
					this.selectedBands[String(codes[i])] = true;
			} else if (cur.rat != null) {
				/* If modem returned no explicit band list (e.g. Auto), mark supported bands for active RATs */
				var r = cur.rat;
				var incW = (r === 1 || r === 4 || r === 10 || r === 16 || r === 20);
				var incL = (r === 2 || r === 4 || r === 10 || r === 17 || r === 20);
				var incN = (r === 14 || r === 16 || r === 17 || r === 10 || r === 20);
				if (incW) (sup.wcdma || []).forEach(function(b) { this.selectedBands[b.code] = true; }, this);
				if (incL) (sup.lte || []).forEach(function(b) { this.selectedBands[b.code] = true; }, this);
				if (incN) (sup.nr || []).forEach(function(b) { this.selectedBands[b.code] = true; }, this);
			}
			this.bandsDirty = false;
		}

		var cl = this.data.cell_lock || {};
		if (cl.mode === 1) {
			this.cellForm = {
				rat: cl.rat || 0,
				type: cl.type || 0,
				arfcn: cl.arfcn != null ? String(cl.arfcn) : '',
				pci: cl.pci != null ? String(cl.pci) : '',
				scs: cl.scs != null ? cl.scs : 1,
				nr_band: cl.nr_band != null ? String(cl.nr_band) : ''
			};
			this.cellFormInitialized = true;
		} else if (!this.cellFormInitialized || resetForm) {
			var sv = (this.data.at_cells && this.data.at_cells.serving) || null;
			var isNrSv = sv && sv.rat === 'NR';
			var nrBandNum = isNrSv && sv.band ? sv.band : '';
			this.cellForm = {
				rat: isNrSv ? 1 : 0,
				type: 0,
				arfcn: (sv && sv.arfcn != null) ? String(sv.arfcn) : '',
				pci: (sv && sv.pci != null) ? String(sv.pci) : '',
				scs: (nrBandNum && NR_TDD_BANDS[nrBandNum]) ? 1 : (isNrSv ? 0 : 1),
				nr_band: nrBandNum ? String(nrBandNum) : ''
			};
			this.cellFormInitialized = true;
		}
	},

	fillFromCell: function(cell) {
		if (!cell) return;
		var isNr = (cell.rat === 'NR');
		var bNum = cell.bandNum || null;
		if (!bNum && cell.arfcn != null) {
			var dec = isNr ? decodeNrArfcn(cell.arfcn) : decodeLteEarfcn(cell.arfcn);
			if (dec) bNum = dec.band;
		}
		this.cellForm = {
			rat: isNr ? 1 : 0,
			type: cell.pci != null ? 0 : 1,
			arfcn: cell.arfcn != null ? String(cell.arfcn) : '',
			pci: cell.pci != null ? String(cell.pci) : '',
			scs: (bNum && NR_TDD_BANDS[bNum]) ? 1 : (isNr ? 0 : 1),
			nr_band: (isNr && bNum) ? String(bNum) : (this.cellForm.nr_band || '78')
		};
		this.toastErr = false;
		this.toastMsg = 'Filled Cell Lock form from ' + cell.role + ' (' + cell.bandLabel + ', PCI ' + (cell.pci != null ? cell.pci : '—') + ', ARFCN ' + (cell.arfcn != null ? cell.arfcn : '—') + ').';
		this.redraw();
	},

	getSelectedBandList: function() {
		var list = [];
		var sup = (this.data && this.data.supported) || {};
		[ 'wcdma', 'lte', 'nr' ].forEach(function(k) {
			(sup[k] || []).forEach(function(b) {
				if (this.selectedBands[b.code])
					list.push(b.code);
			}, this);
		}, this);
		return list;
	},

	collectVisibleCells: function() {
		var rows = [];
		var seen = {};
		var cc = (this.data && this.data.at_cells) || {};
		var ca = (this.data && this.data.at_carriers) || [];

		function addRow(role, rat, bandNum, arfcn, pci, bw, rsrp, isServing) {
			if (rat !== 'LTE' && rat !== 'NR') return;
			var key = rat + ':' + (arfcn != null ? arfcn : '') + ':' + (pci != null ? pci : '');
			if (seen[key]) return;
			seen[key] = true;
			if (!bandNum && arfcn != null) {
				var dec = rat === 'NR' ? decodeNrArfcn(arfcn) : decodeLteEarfcn(arfcn);
				if (dec) bandNum = dec.band;
			}
			rows.push({
				role: role,
				rat: rat,
				bandNum: bandNum || null,
				bandLabel: bandNum ? ((rat === 'NR' ? 'n' : 'B') + bandNum) : '—',
				arfcn: arfcn,
				pci: pci,
				bw: bw || null,
				rsrp: rsrp,
				isServing: isServing
			});
		}

		if (cc.serving) {
			var sv = cc.serving;
			addRow(cc.is_endc ? 'LTE PCell' : 'PCell', sv.rat, sv.band, sv.arfcn, sv.pci, sv.bw_mhz, sv.rsrp, true);
		}
		if (cc.endc_nr) {
			var en = cc.endc_nr;
			addRow('NR PSCell', 'NR', en.band, en.arfcn, en.pci, en.bw_mhz, en.rsrp, true);
		}
		for (var i = 0; i < ca.length; i++) {
			var c = ca[i];
			addRow(c.role, c.rat, c.band, c.arfcn, c.pci, c.bw_mhz, c.rsrp, true);
		}
		var nbs = cc.neighbors || [];
		for (var j = 0; j < nbs.length; j++) {
			var nb = nbs[j];
			addRow('Neighbor', nb.rat, nb.band, nb.arfcn, nb.pci, nb.bw_mhz, nb.rsrp, false);
		}
		return rows;
	},

	refresh: function(resetForm, delayMs) {
		var self = this;
		var run = function() {
			return callBandlockStatus().then(function(d) {
				self.busy = false;
				self.syncStateFromData(d, resetForm);
				self.redraw();
			}).catch(function(e) {
				self.busy = false;
				self.toastErr = true;
				self.toastMsg = 'Refresh failed: ' + e;
				self.redraw();
			});
		};
		if (delayMs && delayMs > 0) {
			return new Promise(function(resolve) {
				window.setTimeout(function() { run().then(resolve); }, delayMs);
			});
		}
		return run();
	},

	applyRat: function(ratNum) {
		var self = this;
		if (this.busy) return;
		this.busy = true;
		this.toastErr = false;
		var rm = RAT_META[ratNum];
		this.toastMsg = 'Switching RAT to ' + (rm ? rm.label : ratNum) + '…';
		this.redraw();

		callSetRat(ratNum).then(function(res) {
			if (res && res.ok) {
				self.toastErr = false;
				self.toastMsg = 'RAT switched to ' + (rm ? rm.label : ratNum) + ' (' + res.command + '). Reconnecting cellular data session…';
				self.bandsDirty = false;
				self.redraw();
				return self.refresh(true, 1800);
			} else {
				self.busy = false;
				self.toastErr = true;
				self.toastMsg = (res && res.error) || 'Failed to switch RAT.';
				self.redraw();
			}
		}).catch(function(e) {
			self.busy = false;
			self.toastErr = true;
			self.toastMsg = 'RPC error: ' + e;
			self.redraw();
		});
	},

	applyBands: function() {
		var self = this;
		if (this.busy) return;
		var list = this.getSelectedBandList();
		if (list.length === 0) {
			this.toastErr = true;
			this.toastMsg = 'Select at least one band before applying.';
			this.redraw();
			return;
		}
		this.busy = true;
		this.toastErr = false;
		this.toastMsg = 'Applying band lock (' + list.length + ' band' + (list.length === 1 ? '' : 's') + ')…';
		this.redraw();

		callSetBands(list).then(function(res) {
			if (res && res.ok) {
				self.toastErr = false;
				self.toastMsg = 'Band lock applied (' + res.command + '). Reconnecting cellular data session…';
				self.bandsDirty = false;
				self.redraw();
				return self.refresh(true, 2000);
			} else {
				self.busy = false;
				self.toastErr = true;
				self.toastMsg = (res && res.error) || 'Failed to apply band lock.';
				self.redraw();
			}
		}).catch(function(e) {
			self.busy = false;
			self.toastErr = true;
			self.toastMsg = 'RPC error: ' + e;
			self.redraw();
		});
	},

	apply5gSa: function(enabled) {
		var self = this;
		if (this.busy) return;
		this.busy = true;
		this.toastErr = false;
		this.toastMsg = (enabled ? 'Enabling' : 'Disabling') + ' 5G Standalone (SA)…';
		this.redraw();

		callSet5gSa(!!enabled).then(function(res) {
			if (res && res.ok) {
				self.toastErr = false;
				self.toastMsg = enabled
					? '5G SA enabled (AT+GTSET="5GSACTR",1). Reconnecting cellular data session…'
					: '5G SA disabled (AT+GTSET="5GSACTR",0). Reconnecting cellular data session (5G NSA / 4G)…';
				self.redraw();
				return self.refresh(false, 2500);
			} else {
				self.busy = false;
				self.toastErr = true;
				self.toastMsg = (res && res.error) || 'Failed to update 5G SA setting.';
				self.redraw();
			}
		}).catch(function(e) {
			self.busy = false;
			self.toastErr = true;
			self.toastMsg = 'RPC error: ' + e;
			self.redraw();
		});
	},

	applyCellLock: function(mode) {
		var self = this;
		if (this.busy) return;
		var f = this.cellForm;
		var arfcn = parseInt(f.arfcn, 10) || 0;
		var pci = parseInt(f.pci, 10);
		if (isNaN(pci)) pci = -1;
		var nrBand = parseInt(f.nr_band, 10) || 0;

		if (mode === 1) {
			if (arfcn <= 0) {
				this.toastErr = true;
				this.toastMsg = 'Enter a valid ARFCN / EARFCN before locking.';
				this.redraw();
				return;
			}
			if (f.type === 0 && (pci < 0 || pci > 1007)) {
				this.toastErr = true;
				this.toastMsg = 'Enter a valid PCI (0–1007) for PCI lock.';
				this.redraw();
				return;
			}
			if (f.rat === 1 && (nrBand <= 0 || nrBand > 261)) {
				this.toastErr = true;
				this.toastMsg = 'Select or enter a valid 5G NR band (e.g. 78).';
				this.redraw();
				return;
			}
		}

		this.busy = true;
		this.toastErr = false;
		this.toastMsg = mode === 1 ? 'Applying Cell / PCI lock…' : 'Clearing Cell / PCI lock…';
		this.redraw();

		callSetCelllock(mode, f.rat, f.type, arfcn, pci < 0 ? 0 : pci, f.scs, nrBand).then(function(res) {
			if (res && res.ok) {
				self.toastErr = false;
				self.toastMsg = mode === 1
					? ('Cell lock applied (' + res.command + '). Reconnecting cellular data session…')
					: 'Cell lock cleared (AT+GTCELLLOCK=0). Reconnecting cellular data session…';
				self.redraw();
				return self.refresh(true, 2000);
			} else {
				self.busy = false;
				self.toastErr = true;
				self.toastMsg = (res && res.error) || 'Failed to update cell lock.';
				self.redraw();
			}
		}).catch(function(e) {
			self.busy = false;
			self.toastErr = true;
			self.toastMsg = 'RPC error: ' + e;
			self.redraw();
		});
	},

	resetAllRf: function() {
		var self = this;
		if (this.busy) return;
		this.busy = true;
		this.toastErr = false;
		this.toastMsg = 'Resetting all RF locks (Unlock Cell, Enable 5G SA, Automatic RAT)…';
		this.redraw();

		callResetRf().then(function(res) {
			if (res && res.ok) {
				self.toastErr = false;
				self.toastMsg = 'All RF locks cleared: Automatic RAT, all bands & 5G SA enabled, cell unlocked. Reconnecting cellular data session…';
				self.bandsDirty = false;
				self.redraw();
				return self.refresh(true, 2500);
			} else {
				self.busy = false;
				self.toastErr = true;
				self.toastMsg = (res && res.error) || 'Reset encountered an error.';
				self.redraw();
			}
		}).catch(function(e) {
			self.busy = false;
			self.toastErr = true;
			self.toastMsg = 'RPC error: ' + e;
			self.redraw();
		});
	},

	buildBandGroup: function(title, chipClass, bands, isNr) {
		var self = this;
		if (!bands || bands.length === 0) return null;

		var pills = bands.map(function(b) {
			var on = !!self.selectedBands[b.code];
			var hint = BAND_FREQ_HINT[b.num] || '';
			return E('button', {
				'type': 'button',
				'class': 'ef-band-pill' + (isNr ? ' nr' : ''),
				'aria-pressed': on ? 'true' : 'false',
				'disabled': self.busy ? 'disabled' : null,
				'click': function() {
					if (self.selectedBands[b.code]) delete self.selectedBands[b.code];
					else self.selectedBands[b.code] = true;
					self.bandsDirty = true;
					self.redraw();
				}
			}, [
				E('b', {}, b.label),
				hint ? E('small', {}, hint) : ''
			]);
		});

		var selCount = 0;
		bands.forEach(function(b) { if (self.selectedBands[b.code]) selCount++; });

		return E('div', { 'class': 'ef-band-group' }, [
			E('div', { 'class': 'ef-bg-hd' }, [
				E('span', { 'class': 'ef-bg-title' }, [
					E('span', { 'class': 'ef-chip ' + chipClass }, title),
					E('span', {}, selCount + ' / ' + bands.length)
				]),
				E('div', { 'class': 'ef-bg-acts' }, [
					E('button', {
						'type': 'button',
						'class': 'ef-btn sm',
						'disabled': self.busy ? 'disabled' : null,
						'click': function() {
							bands.forEach(function(b) { self.selectedBands[b.code] = true; });
							self.bandsDirty = true;
							self.redraw();
						}
					}, 'All'),
					E('button', {
						'type': 'button',
						'class': 'ef-btn sm',
						'disabled': self.busy ? 'disabled' : null,
						'click': function() {
							bands.forEach(function(b) { delete self.selectedBands[b.code]; });
							self.bandsDirty = true;
							self.redraw();
						}
					}, 'None')
				])
			]),
			E('div', { 'class': 'ef-band-grid' }, pills)
		]);
	},

	buildContent: function() {
		var self = this;
		var d = this.data || {};
		var sup = d.supported || {};
		var cur = d.current || {};
		var cl = d.cell_lock || {};
		var cc = d.at_cells || {};
		var sv = cc.serving || null;
		var en = cc.endc_nr || null;
		var visibleCells = this.collectVisibleCells();

		/* Live Serving Summary Chips */
		var activeText = d.psrat || (sv ? sv.rat : 'Modem');
		if (cc.is_endc && sv && en) {
			activeText = '5G NSA · B' + (sv.band || '?') + ' + n' + (en.band || '?');
		} else if (sv && sv.band) {
			activeText = (sv.rat === 'NR' ? '5G NR SA · n' : (sv.rat === 'LTE' ? '4G LTE · B' : (sv.rat + ' · B'))) + sv.band;
			if (sv.bw_mhz) activeText += ' (' + sv.bw_mhz + ' MHz)';
		}
		var saKnown = (d.sa_enabled === true || d.sa_enabled === false);
		var isCellLocked = (cl.mode === 1);

		/* Header */
		var head = E('div', { 'class': 'ef-head' }, [
			E('div', { 'class': 'ef-brand' }, [
				E('h2', { 'class': 'ef-title' }, 'Band & Cell Lock'),
				E('div', { 'class': 'ef-agg' }, activeText),
				E('div', { 'class': 'ef-sub' }, [
					E('span', {}, [
						E('i', { 'class': 'ef-dot ' + (d.ok ? 'live' : 'bad') }),
						d.ok ? 'FM160-EAU' : 'Modem Offline'
					]),
					sv && sv.pci != null ? E('span', {}, 'PCI ' + sv.pci) : '',
					sv && sv.rsrp != null ? E('span', {}, Math.round(sv.rsrp) + ' dBm') : '',
					saKnown ? E('span', { 'class': 'ef-chip ' + (d.sa_enabled ? 'nr' : 'warn') },
						d.sa_enabled ? '5G SA Enabled' : '5G SA Disabled (NSA)') : '',
					isCellLocked ? E('span', { 'class': 'ef-chip warn' },
						'Cell Locked · ' + (cl.rat === 1 ? 'NR' : 'LTE') + (cl.type === 0 ? (' PCI ' + cl.pci) : (' ARFCN ' + cl.arfcn))) : ''
				])
			]),
			E('div', { 'class': 'ef-acts' }, [
				E('a', {
					'class': 'ef-btn',
					'style': 'text-decoration:none',
					'href': L.url('admin/status/gx3000-conn')
				}, 'Connection Info'),
				E('button', {
					'type': 'button',
					'class': 'ef-btn',
					'disabled': this.busy ? 'disabled' : null,
					'click': function() {
						self.busy = true;
						self.toastMsg = 'Refreshing modem state…';
						self.toastErr = false;
						self.redraw();
						self.refresh(true, 0);
					}
				}, 'Refresh'),
				E('button', {
					'type': 'button',
					'class': 'ef-btn danger',
					'disabled': this.busy ? 'disabled' : null,
					'click': function() { self.resetAllRf(); }
				}, 'Reset All (Auto)'),
				E('button', {
					'type': 'button',
					'class': 'ef-btn danger',
					'disabled': this.busy ? 'disabled' : null,
					'click': function() {
						self.busy = true;
						self.toastErr = false;
						self.toastMsg = 'Hardware-resetting FM160-EAU modem (takes ~20s)…';
						self.redraw();
						callRebootModem().then(function(res) {
							if (res && !res.ok) {
								self.busy = false;
								self.toastErr = true;
								self.toastMsg = res.error || 'Modem reset failed.';
								self.redraw();
								return;
							}
							self.refresh(true, 20000);
						}).catch(function(e) {
							self.busy = false;
							self.toastErr = true;
							self.toastMsg = 'RPC error: ' + e;
							self.redraw();
						});
					}
				}, 'Reboot Modem')
			])
		]);

		if (!d.ok) {
			return [
				head,
				E('div', { 'class': 'ef-toast err' }, d.error || 'Could not query modem AT port (/dev/wwan0at0).')
			];
		}

		/* Card 1: 5G SA Control & Network Mode (RAT) */
		var saRow = E('div', { 'class': 'ef-sa-row' }, [
			E('div', { 'class': 'ef-sa-info' }, [
				E('div', { 'class': 'ef-sa-title' }, [
					'5G Standalone (SA)',
					saKnown ? E('span', { 'class': 'ef-chip ' + (d.sa_enabled ? 'good' : 'warn') },
						d.sa_enabled ? 'Enabled' : 'Disabled') : E('span', { 'class': 'ef-chip muted' }, 'Unknown')
				])
			]),
			E('div', { 'class': 'ef-seg', 'role': 'group', 'aria-label': '5G SA Mode' }, [
				E('button', {
					'type': 'button',
					'aria-pressed': d.sa_enabled === true ? 'true' : 'false',
					'disabled': this.busy ? 'disabled' : null,
					'click': function() { if (d.sa_enabled !== true) self.apply5gSa(true); }
				}, 'SA + NSA'),
				E('button', {
					'type': 'button',
					'aria-pressed': d.sa_enabled === false ? 'true' : 'false',
					'disabled': this.busy ? 'disabled' : null,
					'click': function() { if (d.sa_enabled !== false) self.apply5gSa(false); }
				}, 'NSA Only')
			])
		]);

		var rats = (sup.rats || []).slice().sort(function(a, b) {
			var oa = RAT_META[a] ? RAT_META[a].order : 99;
			var ob = RAT_META[b] ? RAT_META[b].order : 99;
			return oa - ob;
		});

		var ratButtons = rats.map(function(rv) {
			var rm = RAT_META[rv] || { label: 'RAT ' + rv, sub: '' };
			var active = (cur.rat === rv);
			return E('button', {
				'type': 'button',
				'class': 'ef-rat-btn',
				'aria-pressed': active ? 'true' : 'false',
				'disabled': self.busy ? 'disabled' : null,
				'click': function() { self.applyRat(rv); }
			}, [
				E('strong', {}, rm.label),
				E('small', {}, rm.sub)
			]);
		});

		var ratCard = E('div', { 'class': 'ef-card' }, [
			E('div', { 'class': 'ef-card-hd' }, [
				E('h3', {}, 'Radio Access Mode & 5G SA'),
				E('span', { 'class': 'ef-hd-right' },
					cur.rat != null && RAT_META[cur.rat] ? ('Current: ' + RAT_META[cur.rat].label) : '')
			]),
			saRow,
			E('hr', { 'class': 'ef-divider' }),
			E('div', { 'class': 'ef-rat-grid' }, ratButtons)
		]);

		/* Card 2: Band Lock */
		var selList = this.getSelectedBandList();
		var derivedRat = deriveRatFromCodes(selList);
		var derivedMeta = derivedRat ? RAT_META[derivedRat] : null;

		var bandCard = E('div', { 'class': 'ef-card' }, [
			E('div', { 'class': 'ef-card-hd' }, [
				E('h3', {}, 'Frequency Band Lock'),
				E('span', { 'class': 'ef-hd-right' }, selList.length + ' selected' + (this.bandsDirty ? ' · unsaved' : ''))
			]),
			this.buildBandGroup('5G NR', 'nr', sup.nr || [], true),
			this.buildBandGroup('4G LTE', 'lte', sup.lte || [], false),
			this.buildBandGroup('3G WCDMA', 'muted', sup.wcdma || [], false),
			E('div', { 'class': 'ef-band-foot' }, [
				E('div', { 'class': 'ef-band-summary' }, selList.length > 0
					? [ 'Will apply ', E('b', {}, derivedMeta ? derivedMeta.label : ('RAT ' + derivedRat)), ' with ', E('b', {}, String(selList.length)), ' band' + (selList.length === 1 ? '' : 's') ]
					: 'Select at least one band to lock.'),
				E('div', { 'class': 'ef-act-group' }, [
					E('button', {
						'type': 'button',
						'class': 'ef-btn',
						'disabled': this.busy ? 'disabled' : null,
						'click': function() {
							(sup.nr || []).concat(sup.lte || [], sup.wcdma || []).forEach(function(b) {
								self.selectedBands[b.code] = true;
							});
							self.bandsDirty = true;
							self.redraw();
						}
					}, 'Select All'),
					E('button', {
						'type': 'button',
						'class': 'ef-btn primary',
						'disabled': (this.busy || selList.length === 0) ? 'disabled' : null,
						'click': function() { self.applyBands(); }
					}, 'Apply Band Lock')
				])
			])
		]);

		/* Card 3: Cell / PCI Lock */
		var f = this.cellForm;
		var inputsDisabled = this.busy || isCellLocked;

		var nrBandOptions = [ E('option', { 'value': '' }, '— Select NR Band —') ];
		var nrKnownMap = {};
		(sup.nr || []).forEach(function(b) {
			nrKnownMap[String(b.num)] = true;
			var hint = BAND_FREQ_HINT[b.num] ? (' (' + BAND_FREQ_HINT[b.num] + ')') : '';
			nrBandOptions.push(E('option', {
				'value': String(b.num),
				'selected': String(f.nr_band) === String(b.num) ? 'selected' : null
			}, 'n' + b.num + hint));
		});
		if (f.nr_band && !nrKnownMap[String(f.nr_band)]) {
			nrBandOptions.push(E('option', { 'value': String(f.nr_band), 'selected': 'selected' }, 'n' + f.nr_band));
		}

		var cellFields = [
			E('div', { 'class': 'ef-field' }, [
				E('label', {}, 'Technology'),
				E('div', { 'class': 'ef-seg', 'role': 'group', 'aria-label': 'Cell Lock Technology' }, [
					E('button', {
						'type': 'button',
						'aria-pressed': f.rat === 0 ? 'true' : 'false',
						'disabled': inputsDisabled ? 'disabled' : null,
						'click': function() { f.rat = 0; self.redraw(); }
					}, '4G LTE'),
					E('button', {
						'type': 'button',
						'aria-pressed': f.rat === 1 ? 'true' : 'false',
						'disabled': inputsDisabled ? 'disabled' : null,
						'click': function() { f.rat = 1; self.redraw(); }
					}, '5G NR')
				])
			]),
			E('div', { 'class': 'ef-field' }, [
				E('label', {}, 'Lock Type'),
				E('div', { 'class': 'ef-seg', 'role': 'group', 'aria-label': 'Cell Lock Type' }, [
					E('button', {
						'type': 'button',
						'aria-pressed': f.type === 0 ? 'true' : 'false',
						'disabled': inputsDisabled ? 'disabled' : null,
						'click': function() { f.type = 0; self.redraw(); }
					}, 'PCI + ARFCN'),
					E('button', {
						'type': 'button',
						'aria-pressed': f.type === 1 ? 'true' : 'false',
						'disabled': inputsDisabled ? 'disabled' : null,
						'click': function() { f.type = 1; self.redraw(); }
					}, 'Frequency Only')
				])
			]),
			E('div', { 'class': 'ef-field' + (f.type === 1 ? ' full' : '') }, [
				E('label', {}, f.rat === 1 ? 'NR-ARFCN' : 'EARFCN'),
				E('input', {
					'type': 'number',
					'class': 'ef-input',
					'placeholder': f.rat === 1 ? 'e.g. 629952' : 'e.g. 500',
					'value': f.arfcn,
					'disabled': inputsDisabled ? 'disabled' : null,
					'input': function(ev) { f.arfcn = ev.target.value; }
				})
			])
		];

		if (f.type === 0) {
			cellFields.push(E('div', { 'class': 'ef-field' }, [
				E('label', {}, 'PCI (0–1007)'),
				E('input', {
					'type': 'number',
					'class': 'ef-input',
					'placeholder': 'e.g. 238',
					'min': '0',
					'max': '1007',
					'value': f.pci,
					'disabled': inputsDisabled ? 'disabled' : null,
					'input': function(ev) { f.pci = ev.target.value; }
				})
			]));
		}

		if (f.rat === 1) {
			cellFields.push(E('div', { 'class': 'ef-field' }, [
				E('label', {}, 'Subcarrier Spacing (SCS)'),
				E('div', { 'class': 'ef-seg', 'role': 'group', 'aria-label': 'NR SCS' }, [
					E('button', {
						'type': 'button',
						'aria-pressed': f.scs === 0 ? 'true' : 'false',
						'disabled': inputsDisabled ? 'disabled' : null,
						'click': function() { f.scs = 0; self.redraw(); }
					}, '15 kHz (FDD)'),
					E('button', {
						'type': 'button',
						'aria-pressed': f.scs === 1 ? 'true' : 'false',
						'disabled': inputsDisabled ? 'disabled' : null,
						'click': function() { f.scs = 1; self.redraw(); }
					}, '30 kHz (TDD)')
				])
			]));
			cellFields.push(E('div', { 'class': 'ef-field' }, [
				E('label', {}, '5G NR Band'),
				E('select', {
					'class': 'ef-select',
					'disabled': inputsDisabled ? 'disabled' : null,
					'change': function(ev) {
						f.nr_band = ev.target.value;
						var bn = parseInt(f.nr_band, 10);
						if (!isNaN(bn))
							f.scs = NR_TDD_BANDS[bn] ? 1 : 0;
						self.redraw();
					}
				}, nrBandOptions)
			]));
		}

		var cellCard = E('div', { 'class': 'ef-card' }, [
			E('div', { 'class': 'ef-card-hd' }, [
				E('h3', {}, 'Cell / PCI Lock'),
				E('span', { 'class': 'ef-chip ' + (isCellLocked ? 'warn' : 'good') },
					isCellLocked ? 'Locked' : 'Unlocked')
			]),
			cl.supported === false
				? E('div', { 'class': 'ef-toast err' }, 'AT+GTCELLLOCK is not supported by this modem firmware.')
				: E('div', {}, [
					E('div', { 'class': 'ef-form-grid' }, cellFields),
					E('div', { 'class': 'ef-form-acts' }, [
						E('div', { 'class': 'ef-act-group' }, [
							!isCellLocked && visibleCells.length > 0 ? E('button', {
								'type': 'button',
								'class': 'ef-btn',
								'disabled': this.busy ? 'disabled' : null,
								'click': function() { self.fillFromCell(visibleCells[0]); }
							}, 'Fill from Serving Cell') : ''
						]),
						E('div', { 'class': 'ef-act-group' }, [
							isCellLocked ? E('button', {
								'type': 'button',
								'class': 'ef-btn danger',
								'disabled': this.busy ? 'disabled' : null,
								'click': function() { self.applyCellLock(0); }
							}, 'Clear Cell Lock') : E('button', {
								'type': 'button',
								'class': 'ef-btn primary',
								'disabled': this.busy ? 'disabled' : null,
								'click': function() { self.applyCellLock(1); }
							}, 'Apply Cell Lock')
						])
					])
				])
		]);

		/* Card 4: Visible Cells Quick-Pick */
		var pickRows = visibleCells.map(function(c) {
			var roleCls = 'ef-role' + (!c.isServing ? ' nb' : (c.rat === 'NR' ? ' nr' : ''));
			return E('tr', { 'class': c.isServing ? 'sv' : 'nb' }, [
				E('td', { 'class': 'ef-c-role', 'data-label': 'Role' }, [ E('span', { 'class': roleCls }, c.role) ]),
				E('td', { 'class': 'ef-c-rat', 'data-label': 'RAT' }, c.rat),
				E('td', { 'class': 'ef-c-band', 'data-label': 'Band' }, [ E('strong', {}, c.bandLabel) ]),
				E('td', { 'class': 'ef-c-ch', 'data-label': 'ARFCN', 'style': 'font-family:var(--ef-mono)' }, c.arfcn != null ? String(c.arfcn) : '—'),
				E('td', { 'class': 'ef-c-pci', 'data-label': 'PCI', 'style': 'font-family:var(--ef-mono)' }, c.pci != null ? String(c.pci) : '—'),
				E('td', { 'class': 'ef-c-rsrp', 'data-label': 'RSRP' }, [ makeRsrpBar(c.rsrp) ]),
				E('td', { 'class': 'ef-c-act', 'data-label': 'Action' }, [
					E('button', {
						'type': 'button',
						'class': 'ef-btn sm',
						'disabled': inputsDisabled ? 'disabled' : null,
						'click': function() { self.fillFromCell(c); }
					}, 'Use')
				])
			]);
		});

		if (pickRows.length === 0) {
			pickRows.push(E('tr', { 'class': 'ef-c-empty' }, [
				E('td', { 'colspan': '7', 'style': 'text-align:center;color:var(--ef-muted);padding:14px' }, 'No serving or neighbor cells detected right now.')
			]));
		}

		var cellsPickCard = E('div', { 'class': 'ef-card' }, [
			E('div', { 'class': 'ef-card-hd' }, [
				E('h3', {}, 'Detected Cells (Quick-Fill)'),
				E('span', { 'class': 'ef-hd-right' }, visibleCells.length + ' cells')
			]),
			E('div', { 'class': 'ef-tw' }, [
				E('table', { 'class': 'ef-cells ef-pick' }, [
					E('thead', {}, [
						E('tr', {}, [
							E('th', {}, 'Role'),
							E('th', {}, 'RAT'),
							E('th', {}, 'Band'),
							E('th', {}, 'ARFCN'),
							E('th', {}, 'PCI'),
							E('th', {}, 'RSRP'),
							E('th', {}, '')
						])
					]),
					E('tbody', {}, pickRows)
				])
			])
		]);

		return [
			head,
			this.toastMsg ? E('div', { 'class': 'ef-toast' + (this.toastErr ? ' err' : '') }, this.toastMsg) : '',
			E('div', { 'class': 'ef-grid' }, [
				E('div', { 'class': 'ef-col' }, [ ratCard, bandCard ]),
				E('div', { 'class': 'ef-col' }, [ cellCard, cellsPickCard ])
			])
		];
	},

	redraw: function() {
		if (!this.rootEl) return;
		var nodes = this.buildContent();
		while (this.rootEl.firstChild)
			this.rootEl.removeChild(this.rootEl.firstChild);
		nodes.forEach(function(n) {
			if (n) this.rootEl.appendChild(n);
		}, this);
	},

	render: function(initialData) {
		this.injectStyles();
		this.syncStateFromData(initialData, true);
		this.rootEl = E('div', { 'class': 'ef-root' });
		if (this.themePref !== 'auto')
			this.rootEl.setAttribute('data-ef-theme', this.themePref);
		this.redraw();
		return this.rootEl;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
