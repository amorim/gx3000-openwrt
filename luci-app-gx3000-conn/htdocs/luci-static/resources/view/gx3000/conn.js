'use strict';
'require view';
'require rpc';
'require poll';

var callConnStatus = rpc.declare({
	object: 'gx3000.conn',
	method: 'status',
	expect: {}
});

var callSetPolicy = rpc.declare({
	object: 'gx3000.conn',
	method: 'set_mwan_policy',
	params: [ 'policy' ],
	expect: {}
});

var callReconnect5G = rpc.declare({
	object: 'gx3000.conn',
	method: 'reconnect_5g',
	expect: {}
});

var callRebootModem = rpc.declare({
	object: 'gx3000.conn',
	method: 'reboot_modem',
	expect: {}
});

/* 3GPP NR-ARFCN to MHz + Band helper */
function decodeNrArfcn(arfcn) {
	if (arfcn == null || isNaN(arfcn) || arfcn <= 0)
		return null;
	var freq;
	if (arfcn < 600000)
		freq = arfcn * 0.005;
	else if (arfcn < 2016667)
		freq = 3000.0 + (arfcn - 600000) * 0.015;
	else
		freq = 24250.08 + (arfcn - 2016667) * 0.06;

	var band = null, duplex = 'TDD';
	if (freq >= 2110 && freq <= 2170) { band = 'n1'; duplex = 'FDD'; }
	else if (freq >= 1805 && freq <= 1880) { band = 'n3'; duplex = 'FDD'; }
	else if (freq >= 869 && freq <= 894) { band = 'n5'; duplex = 'FDD'; }
	else if (freq >= 2620 && freq <= 2690) { band = 'n7'; duplex = 'FDD'; }
	else if (freq >= 925 && freq <= 960) { band = 'n8'; duplex = 'FDD'; }
	else if (freq >= 758 && freq <= 803) { band = 'n28'; duplex = 'FDD'; }
	else if (freq >= 2570 && freq <= 2620) { band = 'n38'; duplex = 'TDD'; }
	else if (freq >= 2300 && freq <= 2400) { band = 'n40'; duplex = 'TDD'; }
	else if (freq >= 2496 && freq <= 2690) { band = 'n41'; duplex = 'TDD'; }
	else if (freq >= 2110 && freq <= 2200) { band = 'n66'; duplex = 'FDD'; }
	else if (freq >= 3300 && freq <= 3800) { band = 'n78'; duplex = 'TDD'; }
	else if (freq >= 3300 && freq <= 4200) { band = 'n77'; duplex = 'TDD'; }
	else if (freq >= 4400 && freq <= 5000) { band = 'n79'; duplex = 'TDD'; }

	return { band: band, freqMhz: Math.round(freq * 100) / 100, duplex: duplex };
}

/* 3GPP LTE EARFCN to MHz + Band helper */
function decodeLteEarfcn(earfcn) {
	if (earfcn == null || isNaN(earfcn) || earfcn < 0)
		return null;
	var table = [
		[0, 599, 2110, 0, 'B1', 'FDD'],
		[600, 1199, 1930, 600, 'B2', 'FDD'],
		[1200, 1949, 1805, 1200, 'B3', 'FDD'],
		[1950, 2399, 2110, 1950, 'B4', 'FDD'],
		[2400, 2649, 869, 2400, 'B5', 'FDD'],
		[2750, 3449, 2620, 2750, 'B7', 'FDD'],
		[3450, 3799, 925, 3450, 'B8', 'FDD'],
		[6150, 6449, 791, 6150, 'B20', 'FDD'],
		[9210, 9659, 758, 9210, 'B28', 'FDD'],
		[37750, 38249, 2570, 37750, 'B38', 'TDD'],
		[38650, 39649, 2300, 38650, 'B40', 'TDD'],
		[39650, 41589, 2496, 39650, 'B41', 'TDD'],
		[66436, 67335, 2110, 66436, 'B66', 'FDD']
	];
	for (var i = 0; i < table.length; i++) {
		var t = table[i];
		if (earfcn >= t[0] && earfcn <= t[1]) {
			var freq = t[2] + 0.1 * (earfcn - t[3]);
			return { band: t[4], freqMhz: Math.round(freq * 10) / 10, duplex: t[5] };
		}
	}
	return null;
}

function clamp(v, lo, hi) {
	return Math.max(lo, Math.min(hi, v));
}

function signalColor(metric, val) {
	if (val == null || isNaN(val)) return 'var(--ef-muted)';
	if (metric === 'rsrp') {
		if (val >= -85) return 'var(--ef-good)';
		if (val >= -100) return 'var(--ef-ink-nr)';
		if (val >= -110) return 'var(--ef-warn)';
		return 'var(--ef-bad)';
	}
	if (metric === 'rsrq') {
		if (val >= -10) return 'var(--ef-good)';
		if (val >= -15) return 'var(--ef-ink-nr)';
		if (val >= -18) return 'var(--ef-warn)';
		return 'var(--ef-bad)';
	}
	if (metric === 'sinr') {
		if (val >= 15) return 'var(--ef-good)';
		if (val >= 5) return 'var(--ef-ink-nr)';
		if (val >= 0) return 'var(--ef-warn)';
		return 'var(--ef-bad)';
	}
	if (metric === 'rssi') {
		if (val >= -65) return 'var(--ef-good)';
		if (val >= -80) return 'var(--ef-ink-nr)';
		if (val >= -90) return 'var(--ef-warn)';
		return 'var(--ef-bad)';
	}
	return 'var(--ef-accent)';
}

function signalPct(metric, val) {
	if (val == null || isNaN(val)) return 0;
	if (metric === 'rsrp') return clamp(((val + 125) / 65) * 100, 4, 100);
	if (metric === 'rsrq') return clamp(((val + 22) / 19) * 100, 4, 100);
	if (metric === 'sinr') return clamp(((val + 5) / 35) * 100, 4, 100);
	if (metric === 'rssi') return clamp(((val + 110) / 60) * 100, 4, 100);
	return 0;
}

function makeBar(metric, val, unit, small) {
	var cls = 'ef-bar' + (small ? ' sm' : '');
	if (val == null || isNaN(val)) {
		return E('div', { 'class': cls + ' none' }, [ E('span', {}, '—') ]);
	}
	var rounded = Math.round(val * 10) / 10;
	var txt = rounded + (unit ? ' ' + unit : '');
	var pct = Math.round(signalPct(metric, val));
	var col = signalColor(metric, val);
	return E('div', {
		'class': cls,
		'style': '--w:' + pct + '%;--c:' + col
	}, [ E('span', {}, txt) ]);
}

function fmtBytes(b) {
	if (b == null || isNaN(b)) return '—';
	var units = [ 'B', 'KB', 'MB', 'GB', 'TB' ];
	var v = Number(b), i = 0;
	while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
	return (i >= 2 ? v.toFixed(2) : v.toFixed(0)) + ' ' + units[i];
}

function fmtUptime(s) {
	if (!s || s <= 0) return '—';
	var d = Math.floor(s / 86400);
	var h = Math.floor((s % 86400) / 3600);
	var m = Math.floor((s % 3600) / 60);
	var sec = Math.floor(s % 60);
	if (d > 0) return d + 'd ' + h + 'h ' + m + 'm';
	if (h > 0) return h + 'h ' + m + 'm ' + sec + 's';
	if (m > 0) return m + 'm ' + sec + 's';
	return sec + 's';
}

function fmtMbps(v) {
	if (v == null || isNaN(v)) return '—';
	if (v >= 100) return v.toFixed(0) + ' Mbps';
	if (v >= 10) return v.toFixed(1) + ' Mbps';
	return v.toFixed(2) + ' Mbps';
}

function maskImei(imei, revealed) {
	if (!imei) return '—';
	if (revealed || imei.length < 8) return imei;
	return imei.slice(0, 6) + '••••••' + imei.slice(-3);
}

var POLICY_LABELS = {
	prefer_wan: 'Prefer WAN',
	prefer_5g: 'Prefer 5G',
	balanced: 'Balanced',
	wan_only: 'WAN Only',
	only_5g: '5G Only'
};

return view.extend({
	history: {
		ts: [],
		rsrp: [],
		sinr: [],
		dl: [],
		ul: []
	},
	prevBytes: {},
	paused: false,
	revealImei: false,
	themePref: 'auto',
	switchingPolicy: false,
	targetPolicy: null,
	policyScrollLeft: 0,
	toastMsg: null,
	toastErr: false,

	load: function() {
		try {
			this.themePref = window.localStorage.getItem('ef_gx3000_theme') || 'auto';
		} catch (e) {}
		return callConnStatus().catch(function() { return {}; });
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

	extractRadioSummary: function(modem) {
		var s = {
			ratLabel: 'No Signal',
			ratClass: 'muted',
			combo: '',
			carrier: '—',
			plmn: '',
			reg: 'unknown',
			roaming: false,
			rsrp: null,
			rsrq: null,
			sinr: null,
			rssi: null,
			band: null,
			freqMhz: null,
			duplex: null,
			arfcn: null,
			pci: null,
			bw: null,
			gnb: null,
			cellId: null,
			tac: null,
			cells: []
		};
		if (!modem || !modem.present) {
			s.ratLabel = 'Modem Offline';
			return s;
		}

		var srv = modem.serving || {};
		var sig = modem.signal || {};
		var loc = modem.cell_location || {};
		var atcc = modem.at_cells || {};
		var atsv = atcc.serving || null;
		var atendc = atcc.endc_nr || null;
		var atca = modem.at_carriers || [];

		s.reg = srv.registration || 'unknown';
		s.roaming = !!srv.roaming;
		if (srv.plmn_description) s.carrier = srv.plmn_description;
		if (srv.plmn_mcc != null && srv.plmn_mnc != null) {
			var mncStr = String(srv.plmn_mnc);
			if (mncStr.length === 1) mncStr = '0' + mncStr;
			s.plmn = srv.plmn_mcc + '-' + mncStr;
		}

		var radios = srv.radio_interface || [];
		var hasCaNr = atca.some(function(c) { return c.rat === 'NR'; });
		var hasCaLte = atca.some(function(c) { return c.rat === 'LTE'; });
		var isEndc = !!(atcc.is_endc || atendc || (hasCaNr && hasCaLte));
		var isNr = isEndc || (sig.type === '5gnr') || (radios.indexOf('5gnr') >= 0) || (atsv && atsv.rat === 'NR') || hasCaNr;
		var isLte = isEndc || (sig.type === 'lte') || (radios.indexOf('lte') >= 0) || (atsv && atsv.rat === 'LTE') || hasCaLte;

		if (isEndc || (isNr && isLte)) {
			s.ratLabel = '5G NSA';
			s.ratClass = 'nr';
		} else if (isNr) {
			s.ratLabel = '5G NR SA';
			s.ratClass = 'nr';
		} else if (isLte) {
			s.ratLabel = '4G LTE';
			s.ratClass = 'lte';
		} else if (atsv && atsv.rat === 'WCDMA') {
			s.ratLabel = '3G WCDMA';
			s.ratClass = 'muted';
		} else if (radios.length > 0) {
			s.ratLabel = String(radios[0]).toUpperCase();
			s.ratClass = 'muted';
		} else {
			s.ratLabel = 'Searching';
			s.ratClass = 'warn';
		}

		/* Serving cell location (5G NR or LTE) */
		var nrCell = loc.nr5g_cell_information || null;
		var nrArfcnObj = loc.nr5g_arfcn || null;

		/* Signal metrics: on 5G NR SA prefer QMI cell_location (SS-RSRP/SS-RSRQ/SS-SINR matching DIAG)
		 * over QMI signal-info (which reports best-RX RSRP and CSI-SINR). */
		if (nrCell && !isEndc) {
			s.rsrp = (nrCell.rsrp != null) ? nrCell.rsrp : ((sig.rsrp != null) ? sig.rsrp : (atsv ? atsv.rsrp : null));
			s.rsrq = (nrCell.rsrq != null) ? nrCell.rsrq : ((sig.rsrq != null) ? sig.rsrq : (atsv ? atsv.rsrq : null));
			s.sinr = (nrCell.snr != null) ? nrCell.snr : ((sig.snr != null) ? sig.snr : (atsv ? atsv.sinr : null));
		} else {
			s.rsrp = (sig.rsrp != null) ? sig.rsrp : (atsv ? atsv.rsrp : null);
			s.rsrq = (sig.rsrq != null) ? sig.rsrq : (atsv ? atsv.rsrq : null);
			s.sinr = (sig.snr != null) ? sig.snr : (atsv ? atsv.sinr : null);
		}
		s.rssi = (sig.rssi != null) ? sig.rssi : null;
		if (s.rssi == null && modem.rx_chains && modem.rx_chains.length > 0) {
			var bestRssi = null;
			for (var rc = 0; rc < modem.rx_chains.length; rc++) {
				var rVal = modem.rx_chains[rc].rssi;
				if (rVal != null && (bestRssi == null || rVal > bestRssi))
					bestRssi = rVal;
			}
			s.rssi = bestRssi;
		}

		if (nrCell && !isEndc) {
			s.pci = nrCell.physical_cell_id;
			s.gnb = nrCell.enodeb_id;
			s.cellId = nrCell.cell_id;
		}
		if (nrArfcnObj && nrArfcnObj.arfcn && !isEndc) {
			s.arfcn = nrArfcnObj.arfcn;
			var decNr = decodeNrArfcn(s.arfcn);
			if (decNr) {
				s.band = decNr.band;
				s.freqMhz = decNr.freqMhz;
				s.duplex = decNr.duplex;
			}
		}

		/* Fallback / enrichment from AT+GTCCINFO serving cell */
		if (atsv) {
			if (s.arfcn == null && atsv.arfcn) s.arfcn = atsv.arfcn;
			if (s.pci == null && atsv.pci != null) s.pci = atsv.pci;
			if (atsv.tac) s.tac = atsv.tac;
			if (s.cellId == null && atsv.cell_id) s.cellId = atsv.cell_id;
			if (!s.bw && atsv.bw_mhz) s.bw = atsv.bw_mhz;
			if (!s.band && atsv.band) {
				s.band = (atsv.rat === 'NR' ? 'n' : 'B') + atsv.band;
			}
			if (s.freqMhz == null && s.arfcn) {
				var d2 = (atsv.rat === 'NR') ? decodeNrArfcn(s.arfcn) : decodeLteEarfcn(s.arfcn);
				if (d2) {
					if (!s.band) s.band = d2.band;
					s.freqMhz = d2.freqMhz;
					s.duplex = d2.duplex;
				}
			}
		}

		/* LTE fallback from cell_location */
		if (!nrCell && loc.umts_info == null && loc.earfcn != null) {
			if (s.arfcn == null) s.arfcn = loc.earfcn;
			var decLte = decodeLteEarfcn(loc.earfcn);
			if (decLte) {
				if (!s.band) s.band = decLte.band;
				if (s.freqMhz == null) s.freqMhz = decLte.freqMhz;
				if (!s.duplex) s.duplex = decLte.duplex;
			}
			if (s.pci == null && loc.physical_cell_id != null) s.pci = loc.physical_cell_id;
			if (!s.tac && loc.tracking_area_code != null) s.tac = loc.tracking_area_code;
			if (s.cellId == null && loc.global_cell_id != null) s.cellId = loc.global_cell_id;
		}

		/* Build Cell & Carrier Aggregation Table */
		var bandsCombo = [];
		var totalBw = 0;
		var hasNrInTable = false;

		if (atca.length > 0) {
			for (var ci = 0; ci < atca.length; ci++) {
				var c = atca[ci];
				var dec = (c.rat === 'NR') ? decodeNrArfcn(c.arfcn) : decodeLteEarfcn(c.arfcn);
				var bStr = c.band ? ((c.rat === 'NR' ? 'n' : 'B') + c.band) : (dec ? dec.band : '—');
				var bwStr = c.bw_mhz || null;
				if (c.rat === 'NR') {
					hasNrInTable = true;
					if (!bwStr && atendc && atendc.bw_mhz) bwStr = atendc.bw_mhz;
				}
				if (c.is_pcc && c.rat !== 'NR' && bwStr) s.bw = bwStr;
				else if (c.role === 'PCell' && bwStr) s.bw = bwStr;

				var isPrimaryRow = (c.role === 'PCell' || c.role === 'LTE PCell');
				var isNrPscell = (c.role === 'NR PSCell');
				var rowRsrp = c.rsrp;
				var rowRsrq = c.rsrq;
				var rowSinr = c.sinr;
				if (isPrimaryRow) {
					if (atsv && atsv.rat === c.rat) {
						if (rowRsrp == null) rowRsrp = atsv.rsrp;
						rowRsrq = atsv.rsrq;
						rowSinr = atsv.sinr;
					} else {
						if (rowRsrp == null) rowRsrp = s.rsrp;
						rowRsrq = s.rsrq;
						rowSinr = s.sinr;
					}
					if (!isEndc && s.rsrp != null) rowRsrp = s.rsrp;
					if (!isEndc && s.sinr != null) rowSinr = s.sinr;
				} else if (isNrPscell && atendc) {
					if (atendc.rsrp != null) rowRsrp = atendc.rsrp;
					if (atendc.rsrq != null) rowRsrq = atendc.rsrq;
					if (atendc.sinr != null) rowSinr = atendc.sinr;
					if (atendc.bw_mhz) bwStr = atendc.bw_mhz;
				}

				var activeCarrier = (c.activated !== false);
				if (bStr && bStr !== '—')
					bandsCombo.push(bStr);
				if (bwStr) {
					var bwNum = parseFloat(bwStr);
					if (!isNaN(bwNum)) totalBw += bwNum;
				}

				var metaParts = [];
				if (c.dl_mimo) metaParts.push(c.dl_mimo + 'x' + (c.ul_mimo || c.dl_mimo));
				if (c.dl_mod) metaParts.push(c.dl_mod);

				s.cells.push({
					role: c.role,
					rat: c.rat,
					band: bStr,
					freqMhz: dec ? dec.freqMhz : null,
					arfcn: c.arfcn,
					pci: c.pci,
					bw: bwStr,
					meta: metaParts.join(' · '),
					activated: activeCarrier,
					ulca: !!c.ulca,
					rsrp: rowRsrp,
					rsrq: rowRsrq,
					sinr: rowSinr,
					isServing: true
				});
			}
		} else if (s.pci != null || s.arfcn != null) {
			if (s.band) bandsCombo.push(s.band);
			if (s.bw && !isNaN(parseFloat(s.bw))) totalBw += parseFloat(s.bw);
			s.cells.push({
				role: isEndc ? 'LTE PCell' : 'PCell',
				rat: (atsv && atsv.rat) ? atsv.rat : (isNr && !isEndc ? 'NR' : (isLte ? 'LTE' : s.ratLabel)),
				band: s.band || '—',
				freqMhz: s.freqMhz,
				arfcn: s.arfcn,
				pci: s.pci,
				bw: s.bw,
				activated: true,
				rsrp: s.rsrp,
				rsrq: s.rsrq,
				sinr: s.sinr,
				isServing: true
			});
		}

		/* Ensure EN-DC NR Secondary leg is shown even if AT+GTCAINFO? omitted NR */
		if (atendc && !hasNrInTable) {
			var decEndc = decodeNrArfcn(atendc.arfcn);
			var endcBand = atendc.band ? ('n' + atendc.band) : (decEndc ? decEndc.band : '—');
			if (endcBand && endcBand !== '—') bandsCombo.push(endcBand);
			if (atendc.bw_mhz && !isNaN(parseFloat(atendc.bw_mhz))) totalBw += parseFloat(atendc.bw_mhz);
			s.cells.push({
				role: 'NR PSCell',
				rat: 'NR',
				band: endcBand,
				freqMhz: decEndc ? decEndc.freqMhz : null,
				arfcn: atendc.arfcn,
				pci: atendc.pci,
				bw: atendc.bw_mhz || null,
				activated: true,
				rsrp: atendc.rsrp,
				rsrq: atendc.rsrq,
				sinr: atendc.sinr,
				isServing: true
			});
		}

		/* Append neighbors from AT+GTCCINFO if present */
		if (atcc.neighbors && atcc.neighbors.length > 0) {
			for (var ni = 0; ni < atcc.neighbors.length; ni++) {
				var nb = atcc.neighbors[ni];
				var nd = (nb.rat === 'NR') ? decodeNrArfcn(nb.arfcn) : decodeLteEarfcn(nb.arfcn);
				var nbBand = nb.band ? ((nb.rat === 'NR' ? 'n' : 'B') + nb.band) : (nd ? nd.band : '—');
				s.cells.push({
					role: 'Neighbor',
					rat: nb.rat,
					band: nbBand,
					freqMhz: nd ? nd.freqMhz : null,
					arfcn: nb.arfcn,
					pci: nb.pci,
					bw: nb.bw_mhz || null,
					activated: true,
					rsrp: nb.rsrp,
					rsrq: nb.rsrq,
					sinr: nb.sinr,
					isServing: false
				});
			}
		}

		if (bandsCombo.length > 0) {
			var caTag = bandsCombo.length > 1 ? (bandsCombo.length + 'CC · ') : '';
			s.combo = caTag + bandsCombo.join(' + ');
			if (totalBw > 0) s.combo += ' · ' + (Math.round(totalBw * 10) / 10) + ' MHz';
			else if (s.bw) s.combo += ' · ' + s.bw + ' MHz';
			else if (s.freqMhz) s.combo += ' · ' + Math.round(s.freqMhz) + ' MHz';
		}

		return s;
	},

	recordHistory: function(data, radio) {
		var now = Date.now();
		var mwan = data.mwan3 || {};
		var ifaces = data.interfaces || {};
		var activeKey = (mwan.active_wan === 'wan_5g') ? 'wan_5g' : 'wan';
		var activeIf = ifaces[activeKey] || ifaces.wan_5g || ifaces.wan;
		var dlMbps = null, ulMbps = null;

		if (activeIf && activeIf.stats) {
			var dev = activeIf.stats.device;
			var prev = this.prevBytes[dev];
			var rx = activeIf.stats.rx_bytes;
			var tx = activeIf.stats.tx_bytes;
			if (prev && now > prev.ts && rx >= prev.rx && tx >= prev.tx) {
				var dt = (now - prev.ts) / 1000.0;
				if (dt > 0.2) {
					dlMbps = ((rx - prev.rx) * 8.0) / (dt * 1000000.0);
					ulMbps = ((tx - prev.tx) * 8.0) / (dt * 1000000.0);
				}
			}
			this.prevBytes[dev] = { ts: now, rx: rx, tx: tx };
		}

		var h = this.history;
		h.ts.push(now);
		h.rsrp.push(radio.rsrp);
		h.sinr.push(radio.sinr);
		h.dl.push(dlMbps != null ? dlMbps : 0);
		h.ul.push(ulMbps != null ? ulMbps : 0);
		var maxPts = 60;
		if (h.ts.length > maxPts) {
			h.ts.shift();
			h.rsrp.shift();
			h.sinr.shift();
			h.dl.shift();
			h.ul.shift();
		}
		return { dlMbps: dlMbps, ulMbps: ulMbps, activeKey: activeKey };
	},

	drawDualChart: function(canvas, seriesA, seriesB, opts) {
		if (!canvas) return;
		var dpr = window.devicePixelRatio || 1;
		var rect = canvas.getBoundingClientRect();
		var w = Math.max(240, Math.floor(rect.width));
		var h = Math.max(100, Math.floor(rect.height));
		canvas.width = w * dpr;
		canvas.height = h * dpr;
		var ctx = canvas.getContext('2d');
		ctx.scale(dpr, dpr);
		ctx.clearRect(0, 0, w, h);

		var cs = window.getComputedStyle(canvas);
		var lineCol = cs.getPropertyValue('--ef-line').trim() || 'rgba(128,128,128,0.18)';
		var mutedCol = cs.getPropertyValue('--ef-muted').trim() || '#777';
		var colA = cs.getPropertyValue(opts.colorVarA).trim() || '#0089B0';
		var colB = cs.getPropertyValue(opts.colorVarB).trim() || '#2E6B3F';

		var padL = 36, padR = 8, padT = 8, padB = 18;
		var pw = w - padL - padR;
		var ph = h - padT - padB;

		/* Compute Y range for series A */
		var minA = opts.minA, maxA = opts.maxA;
		if (opts.autoMax) {
			var peak = 1;
			for (var i = 0; i < seriesA.length; i++) {
				if (seriesA[i] != null && seriesA[i] > peak) peak = seriesA[i];
				if (seriesB[i] != null && seriesB[i] > peak) peak = seriesB[i];
			}
			maxA = Math.ceil(peak * 1.2);
			if (maxA < 5) maxA = 5;
		}
		var minB = opts.minB != null ? opts.minB : minA;
		var maxB = opts.maxB != null ? opts.maxB : maxA;

		/* Grid lines */
		ctx.strokeStyle = lineCol;
		ctx.fillStyle = mutedCol;
		ctx.lineWidth = 1;
		ctx.font = '10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
		ctx.textAlign = 'right';
		ctx.textBaseline = 'middle';
		for (var g = 0; g <= 3; g++) {
			var y = padT + (ph * g) / 3;
			ctx.beginPath();
			ctx.moveTo(padL, y);
			ctx.lineTo(padL + pw, y);
			ctx.stroke();
			var lblVal = maxA - ((maxA - minA) * g) / 3;
			ctx.fillText(Math.round(lblVal), padL - 5, y);
		}

		function plotLine(arr, mn, mx, color, dashed, fillArea) {
			var n = arr.length;
			if (n < 2) return;
			ctx.save();
			ctx.strokeStyle = color;
			ctx.lineWidth = 2;
			if (dashed) ctx.setLineDash([4, 3]);
			ctx.beginPath();
			var started = false;
			var lastX = padL, firstX = padL;
			for (var k = 0; k < n; k++) {
				var v = arr[k];
				if (v == null || isNaN(v)) { started = false; continue; }
				var x = padL + (k / (Math.max(1, n - 1))) * pw;
				var norm = clamp((v - mn) / Math.max(0.001, mx - mn), 0, 1);
				var yy = padT + (1 - norm) * ph;
				if (!started) {
					ctx.moveTo(x, yy);
					firstX = x;
					started = true;
				} else {
					ctx.lineTo(x, yy);
				}
				lastX = x;
			}
			ctx.stroke();
			if (fillArea && started) {
				ctx.setLineDash([]);
				ctx.lineTo(lastX, padT + ph);
				ctx.lineTo(firstX, padT + ph);
				ctx.closePath();
				ctx.globalAlpha = 0.12;
				ctx.fillStyle = color;
				ctx.fill();
			}
			ctx.restore();
		}

		plotLine(seriesA, minA, maxA, colA, false, true);
		plotLine(seriesB, minB, maxB, colB, true, false);
	},

	buildContent: function(data) {
		var self = this;
		var modem = data.modem || {};
		var mwan = data.mwan3 || {};
		var ifaces = data.interfaces || {};
		var sys = data.system || {};
		var radio = this.extractRadioSummary(modem);
		var rate = this.recordHistory(data, radio);

		var wanIf = ifaces.wan || {};
		var wan6If = ifaces.wan6 || {};
		var g5If = ifaces.wan_5g || {};
		var mwanWan = (mwan.interfaces && mwan.interfaces.wan) || {};
		var mwan5g = (mwan.interfaces && mwan.interfaces.wan_5g) || {};

		var wanOnline = mwanWan.status === 'online';
		var g5Online = mwan5g.status === 'online';
		var activeWan = mwan.active_wan || 'none';

		/* Header */
		var regChipCls = radio.reg === 'registered' ? 'ef-chip good' : 'ef-chip warn';
		var regText = radio.reg === 'registered' ? (radio.roaming ? 'Roaming' : 'Registered') : radio.reg;
		var imsInfo = modem.ims || null;
		var imsChip = imsInfo ? E('span', { 'class': imsInfo.registered ? 'ef-chip good' : 'ef-chip warn' }, imsInfo.registered ? 'IMS Registered' : 'IMS Unregistered') : '';

		var head = E('div', { 'class': 'ef-head' }, [
			E('div', { 'class': 'ef-brand' }, [
				E('h2', { 'class': 'ef-title' }, radio.ratLabel),
				radio.combo ? E('div', { 'class': 'ef-agg' }, radio.combo) : '',
				E('div', { 'class': 'ef-sub' }, [
					E('span', {}, [
						E('i', { 'class': 'ef-dot ' + (this.paused ? 'warn' : 'live') }),
						this.paused ? 'Paused' : 'Live · 3s'
					]),
					E('span', {}, '·'),
					E('strong', { 'style': 'color:var(--ef-ink)' }, radio.carrier),
					radio.plmn ? E('span', {}, 'PLMN ' + radio.plmn) : '',
					E('span', { 'class': regChipCls }, regText),
					imsChip
				])
			]),
			E('div', { 'class': 'ef-acts' }, [
				E('div', { 'class': 'ef-seg', 'role': 'group', 'aria-label': 'Appearance' }, [
					E('button', {
						'type': 'button',
						'aria-pressed': this.themePref === 'auto' ? 'true' : 'false',
						'click': function() { self.setTheme('auto'); }
					}, 'Auto'),
					E('button', {
						'type': 'button',
						'aria-pressed': this.themePref === 'light' ? 'true' : 'false',
						'click': function() { self.setTheme('light'); }
					}, 'Light'),
					E('button', {
						'type': 'button',
						'aria-pressed': this.themePref === 'dark' ? 'true' : 'false',
						'click': function() { self.setTheme('dark'); }
					}, 'Dark')
				]),
				E('a', {
					'class': 'ef-btn',
					'style': 'text-decoration:none',
					'href': L.url('admin/modem/gx3000-bandlock')
				}, 'Band / Cell Lock'),
				E('button', {
					'type': 'button',
					'class': 'ef-btn',
					'click': function() {
						self.paused = !self.paused;
						self.refreshNow();
					}
				}, this.paused ? 'Resume' : 'Pause'),
				E('button', {
					'type': 'button',
					'class': 'ef-btn',
					'click': function() { self.refreshNow(true); }
				}, 'Refresh')
			])
		]);

		/* Multi-WAN Hero Strip + Policy Switcher */
		var policyButtons = [];
		var order = [ 'prefer_wan', 'prefer_5g', 'balanced', 'wan_only', 'only_5g' ];
		var avail = {};
		(mwan.policies || []).forEach(function(p) { avail[p.name] = true; });
		order.forEach(function(pname) {
			if (!avail[pname]) return;
			var isLoading = self.switchingPolicy && self.targetPolicy === pname;
			policyButtons.push(E('button', {
				'type': 'button',
				'aria-pressed': (!self.switchingPolicy && mwan.active_policy === pname) ? 'true' : 'false',
				'data-loading': isLoading ? 'true' : null,
				'disabled': self.switchingPolicy ? 'disabled' : null,
				'click': function() { self.switchPolicy(pname); }
			}, [
				isLoading ? E('span', { 'class': 'ef-spin', 'aria-hidden': 'true' }) : '',
				POLICY_LABELS[pname] || pname
			]));
		});

		var wanBadge = wanOnline ? (activeWan === 'wan' || activeWan === 'balanced' ? [ 'good', 'Active' ] : [ 'muted', 'Standby' ]) : [ 'bad', wanIf.up ? 'Unreachable' : 'Offline' ];
		var g5Badge = g5Online ? (activeWan === 'wan_5g' || activeWan === 'balanced' ? [ 'nr', 'Active' ] : [ 'muted', 'Standby' ]) : [ 'bad', g5If.up ? 'Unreachable' : 'Offline' ];

		var mwanBar = E('div', { 'class': 'ef-mwan' }, [
			E('div', { 'class': 'ef-mwan-links' }, [
				E('div', { 'class': 'ef-wan-pill' + ((activeWan === 'wan' || activeWan === 'balanced') ? ' active' : '') }, [
					E('i', { 'class': 'ef-dot ' + (wanOnline ? 'live' : 'bad') }),
					E('div', { 'class': 'ef-wp-meta' }, [
						E('div', { 'class': 'ef-wp-name' }, [
							'Wired WAN',
							E('span', { 'class': 'ef-chip ' + wanBadge[0] }, wanBadge[1])
						]),
						E('div', { 'class': 'ef-wp-sub' },
							wanIf.ipv4 && wanIf.ipv4[0] ? String(wanIf.ipv4[0]).split('/')[0] : 'No IPv4')
					])
				]),
				E('div', { 'class': 'ef-wan-pill' + ((activeWan === 'wan_5g' || activeWan === 'balanced') ? ' active' : '') }, [
					E('i', { 'class': 'ef-dot ' + (g5Online ? 'live' : 'bad') }),
					E('div', { 'class': 'ef-wp-meta' }, [
						E('div', { 'class': 'ef-wp-name' }, [
							'5G Cellular',
							E('span', { 'class': 'ef-chip ' + g5Badge[0] }, g5Badge[1])
						]),
						E('div', { 'class': 'ef-wp-sub' },
							g5If.ipv4 && g5If.ipv4[0] ? String(g5If.ipv4[0]).split('/')[0] : 'Disconnected')
					])
				])
			]),
			E('div', { 'class': 'ef-mwan-ctrl' }, [
				E('span', { 'class': 'ef-mwan-label' }, self.switchingPolicy ? 'Switching Policy…' : 'Failover Policy'),
				E('div', {
					'class': 'ef-seg',
					'role': 'group',
					'aria-label': 'Multi-WAN Policy',
					'scroll': function(ev) { self.policyScrollLeft = ev.currentTarget.scrollLeft; }
				}, policyButtons)
			])
		]);

		/* Left Column: Serving Cell & Signal Quality + MIMO RX Chains */
		var signalCard = E('div', { 'class': 'ef-card' }, [
			E('div', { 'class': 'ef-card-hd' }, [
				E('h3', {}, 'Serving Cell & Signal Quality'),
				E('span', { 'class': 'ef-hd-right' },
					radio.freqMhz ? (radio.freqMhz + ' MHz' + (radio.duplex ? ' · ' + radio.duplex : '')) : 'Awaiting cell lock')
			]),
			E('div', { 'class': 'ef-facts' }, [
				E('div', { 'class': 'ef-f' }, [ E('span', {}, 'RSRP'), makeBar('rsrp', radio.rsrp, 'dBm', false) ]),
				E('div', { 'class': 'ef-f' }, [ E('span', {}, 'RSRQ'), makeBar('rsrq', radio.rsrq, 'dB', false) ]),
				E('div', { 'class': 'ef-f' }, [ E('span', {}, 'SINR'), makeBar('sinr', radio.sinr, 'dB', false) ]),
				E('div', { 'class': 'ef-f' }, [ E('span', {}, 'RSSI'), makeBar('rssi', radio.rssi, 'dBm', false) ])
			]),
			E('hr', { 'class': 'ef-divider' }),
			E('div', { 'class': 'ef-facts' }, [
				E('div', { 'class': 'ef-f' }, [
					E('span', {}, 'Band'),
					E('b', {}, radio.band || '—'),
					radio.bw ? E('small', {}, radio.bw + ' MHz') : ''
				]),
				E('div', { 'class': 'ef-f' }, [
					E('span', {}, 'ARFCN'),
					E('b', { 'class': 'mono' }, radio.arfcn != null ? String(radio.arfcn) : '—')
				]),
				E('div', { 'class': 'ef-f' }, [
					E('span', {}, 'PCI'),
					E('b', { 'class': 'mono' }, radio.pci != null ? String(radio.pci) : '—')
				]),
				E('div', { 'class': 'ef-f' }, [
					E('span', {}, 'gNB / eNB'),
					E('b', { 'class': 'mono' }, radio.gnb != null ? String(radio.gnb) : '—')
				]),
				E('div', { 'class': 'ef-f' }, [
					E('span', {}, 'Cell ID'),
					E('b', { 'class': 'mono' }, radio.cellId != null ? String(radio.cellId) : '—')
				]),
				E('div', { 'class': 'ef-f' }, [
					E('span', {}, 'TAC'),
					E('b', { 'class': 'mono' }, radio.tac != null && radio.tac !== '' ? String(radio.tac) : '—')
				]),
				E('div', { 'class': 'ef-f' }, [
					E('span', {}, 'SIM State'),
					E('b', {}, (modem.sim && modem.sim.card_application_state) ? modem.sim.card_application_state : '—')
				]),
				E('div', { 'class': 'ef-f' }, [
					E('span', {}, 'IMS Status'),
					E('b', {
						'style': imsInfo ? ('color:' + (imsInfo.registered ? 'var(--ef-good)' : 'var(--ef-warn)')) : null,
						'class': imsInfo ? null : 'muted'
					}, imsInfo ? (imsInfo.registered ? 'Registered' : 'Unregistered') : '—')
				])
			])
		]);

		/* MIMO RX Chains Card */
		var rxChains = modem.rx_chains || [];
		var mimoItems = [];
		if (rxChains.length > 0) {
			rxChains.forEach(function(ch) {
				var meta = [];
				if (ch.rsrq != null) meta.push('RSRQ ' + (Math.round(ch.rsrq * 10) / 10) + ' dB');
				if (ch.sinr != null) meta.push('SINR ' + (Math.round(ch.sinr * 10) / 10) + ' dB');
				if (meta.length === 0 && ch.rssi != null) meta.push((Math.round(ch.rssi * 10) / 10) + ' dBm RSSI');
				mimoItems.push(E('div', { 'class': 'ef-mimo-ch' }, [
					E('div', { 'class': 'ef-mc-hd' }, [
						E('span', {}, 'RX' + ch.chain),
						E('span', {}, meta.length ? meta.join(' · ') : 'Tuned')
					]),
					makeBar('rsrp', ch.rsrp, 'dBm', true)
				]));
			});
		} else {
			mimoItems.push(E('div', { 'style': 'color:var(--ef-muted);font-size:13px' }, 'No active RX chain readings yet.'));
		}

		var mimoCard = E('div', { 'class': 'ef-card' }, [
			E('div', { 'class': 'ef-card-hd' }, [
				E('h3', {}, 'RF Antenna Chains (MIMO)'),
				E('span', { 'class': 'ef-hd-right' }, rxChains.length + ' active')
			]),
			E('div', { 'class': 'ef-mimo' }, mimoItems)
		]);

		/* Right Column: Live Charts + Carrier Aggregation & Cells Table */
		var sigCanvas = E('canvas', {});
		var thrCanvas = E('canvas', {});

		var chartsCard = E('div', { 'class': 'ef-card' }, [
			E('div', { 'class': 'ef-chart-head' }, [
				E('h3', {}, 'Signal Trend (3 min)'),
				E('div', { 'class': 'ef-legend' }, [
					E('span', {}, [
						E('i', { 'style': '--c:var(--ef-ink-nr)' }),
						'RSRP ',
						E('b', {}, radio.rsrp != null ? (radio.rsrp + ' dBm') : '—')
					]),
					E('span', { 'class': 'dash' }, [
						E('i', { 'style': '--c:var(--ef-good)' }),
						'SINR ',
						E('b', {}, radio.sinr != null ? (radio.sinr + ' dB') : '—')
					])
				])
			]),
			E('div', { 'class': 'ef-canvas-wrap' }, [ sigCanvas ]),
			E('hr', { 'class': 'ef-divider' }),
			E('div', { 'class': 'ef-chart-head' }, [
				E('h3', {}, 'Active WAN Throughput (' + (rate.activeKey === 'wan_5g' ? '5G' : 'Wired WAN') + ')'),
				E('div', { 'class': 'ef-legend' }, [
					E('span', {}, [
						E('i', { 'style': '--c:var(--ef-accent)' }),
						'DL ',
						E('b', {}, fmtMbps(rate.dlMbps))
					]),
					E('span', { 'class': 'dash' }, [
						E('i', { 'style': '--c:var(--ef-ink-up)' }),
						'UL ',
						E('b', {}, fmtMbps(rate.ulMbps))
					])
				])
			]),
			E('div', { 'class': 'ef-canvas-wrap' }, [ thrCanvas ])
		]);

		/* Cells & Carrier Aggregation Table */
		var cellRows = [];
		var sccIdx = 0;
		(radio.cells || []).forEach(function(c) {
			var roleCls = 'ef-role';
			if (!c.isServing || c.activated === false) {
				roleCls += ' nb';
			} else if (c.role === 'PCell' || c.role === 'LTE PCell' || c.role === 'NR PSCell') {
				roleCls += (c.rat === 'NR' ? ' nr' : '');
			} else {
				sccIdx++;
				roleCls += ' scc' + (((sccIdx - 1) % 4) + 1);
			}
			var roleLabel = c.role + (c.activated === false ? ' (idle)' : '') + (c.ulca ? ' · UL' : '');
			cellRows.push(E('tr', { 'class': (c.isServing && c.activated !== false) ? 'sv' : 'nb' }, [
				E('td', { 'class': 'ef-c-role', 'data-label': 'Role' }, [ E('span', { 'class': roleCls }, roleLabel) ]),
				E('td', { 'class': 'ef-c-rat', 'data-label': 'RAT' }, c.rat || '—'),
				E('td', { 'class': 'ef-c-band', 'data-label': 'Band' }, [
					E('strong', {}, c.band || '—'),
					c.freqMhz ? E('span', { 'style': 'color:var(--ef-muted);margin-left:5px;font-size:11.5px' }, Math.round(c.freqMhz) + ' MHz') : ''
				]),
				E('td', { 'class': 'ef-c-ch', 'data-label': 'Channel', 'style': 'font-family:var(--ef-mono)' }, c.arfcn != null ? String(c.arfcn) : '—'),
				E('td', { 'class': 'ef-c-pci', 'data-label': 'PCI', 'style': 'font-family:var(--ef-mono)' }, c.pci != null ? String(c.pci) : '—'),
				E('td', { 'class': 'ef-c-bw', 'data-label': 'BW' }, [
					E('span', {}, c.bw ? (c.bw + ' MHz') : '—'),
					c.meta ? E('span', { 'style': 'display:block;color:var(--ef-muted);font-size:10.5px' }, c.meta) : ''
				]),
				E('td', { 'class': 'ef-c-rsrp', 'data-label': 'RSRP' }, [ makeBar('rsrp', c.rsrp, 'dBm', true) ]),
				E('td', { 'class': 'ef-c-sinr', 'data-label': 'SINR' }, [ makeBar('sinr', c.sinr, 'dB', true) ])
			]));
		});
		if (cellRows.length === 0) {
			cellRows.push(E('tr', { 'class': 'ef-c-empty' }, [
				E('td', { 'colspan': '8', 'style': 'text-align:center;color:var(--ef-muted);padding:14px' }, 'No serving or neighbor cell records available.')
			]));
		}

		var cellsCard = E('div', { 'class': 'ef-card' }, [
			E('div', { 'class': 'ef-card-hd' }, [
				E('h3', {}, 'Carriers & Cells'),
				E('span', { 'class': 'ef-hd-right' }, (radio.cells || []).length + ' entries')
			]),
			E('div', { 'class': 'ef-tw' }, [
				E('table', { 'class': 'ef-cells' }, [
					E('thead', {}, [
						E('tr', {}, [
							E('th', {}, 'Role'),
							E('th', {}, 'RAT'),
							E('th', {}, 'Band'),
							E('th', {}, 'Channel'),
							E('th', {}, 'PCI'),
							E('th', {}, 'BW'),
							E('th', {}, 'RSRP'),
							E('th', {}, 'SINR')
						])
					]),
					E('tbody', {}, cellRows)
				])
			])
		]);

		/* Bottom 3 Session & Health Cards */
		var wiredCard = E('div', { 'class': 'ef-card' }, [
			E('div', { 'class': 'ef-card-hd' }, [
				E('h3', {}, 'Wired WAN (lan1)'),
				E('span', { 'class': 'ef-chip ' + (wanOnline ? 'good' : (wanIf.up ? 'warn' : 'bad')) },
					wanOnline ? 'Online' : (wanIf.up ? 'Link Up · No Ping' : 'Offline'))
			]),
			E('div', { 'class': 'ef-kv' }, [
				E('span', {}, 'IPv4'), E('b', { 'class': 'mono' }, (wanIf.ipv4 && wanIf.ipv4.length) ? wanIf.ipv4.join(', ') : '—'),
				E('span', {}, 'Gateway'), E('b', { 'class': 'mono' }, wanIf.gateway4 || '—'),
				E('span', {}, 'IPv6'), E('b', { 'class': 'mono' }, (wan6If.ipv6 && wan6If.ipv6.length) ? wan6If.ipv6[0] : '—'),
				E('span', {}, 'DNS'), E('b', { 'class': 'mono' }, (wanIf.dns && wanIf.dns.length) ? wanIf.dns.slice(0, 2).join(', ') : '—'),
				E('span', {}, 'Link Speed'), E('b', {}, (wanIf.stats && wanIf.stats.speed) ? (wanIf.stats.speed + ' Mbps') : '—'),
				E('span', {}, 'Uptime'), E('b', {}, fmtUptime(wanIf.uptime)),
				E('span', {}, 'Traffic'), E('b', {}, wanIf.stats ? ('↓ ' + fmtBytes(wanIf.stats.rx_bytes) + ' · ↑ ' + fmtBytes(wanIf.stats.tx_bytes)) : '—')
			])
		]);

		var cellSessionCard = E('div', { 'class': 'ef-card' }, [
			E('div', { 'class': 'ef-card-hd' }, [
				E('h3', {}, '5G Session (wan_5g)'),
				E('div', { 'class': 'ef-act-group' }, [
					E('button', {
						'type': 'button',
						'class': 'ef-btn sm',
						'click': function() { self.triggerReconnect5G(); }
					}, 'Reconnect 5G'),
					E('button', {
						'type': 'button',
						'class': 'ef-btn sm danger',
						'click': function() { self.triggerRebootModem(); }
					}, 'Reboot Modem')
				])
			]),
			E('div', { 'class': 'ef-kv' }, [
				E('span', {}, 'IPv4'), E('b', { 'class': 'mono' }, (g5If.ipv4 && g5If.ipv4.length) ? g5If.ipv4.join(', ') : '—'),
				E('span', {}, 'Gateway'), E('b', { 'class': 'mono' }, g5If.gateway4 || '—'),
				E('span', {}, 'IPv6'), E('b', { 'class': 'mono' }, (g5If.ipv6 && g5If.ipv6.length) ? g5If.ipv6[0] : '—'),
				E('span', {}, 'IPv6 Prefix'), E('b', { 'class': 'mono' }, (g5If.ipv6_prefix && g5If.ipv6_prefix.length) ? g5If.ipv6_prefix[0] : '—'),
				E('span', {}, 'DNS'), E('b', { 'class': 'mono' }, (g5If.dns && g5If.dns.length) ? g5If.dns.slice(0, 2).join(', ') : '—'),
				E('span', {}, 'Uptime'), E('b', {}, fmtUptime(g5If.uptime)),
				E('span', {}, 'Traffic'), E('b', {}, g5If.stats ? ('↓ ' + fmtBytes(g5If.stats.rx_bytes) + ' · ↑ ' + fmtBytes(g5If.stats.tx_bytes)) : '—')
			])
		]);

		var ident = modem.identity || {};
		var healthCard = E('div', { 'class': 'ef-card' }, [
			E('div', { 'class': 'ef-card-hd' }, [
				E('h3', {}, 'Hardware & NSS Offload'),
				E('span', { 'class': 'ef-chip ' + (sys.ecm_connections != null ? 'good' : 'muted') },
					sys.ecm_connections != null ? ('NSS ECM · ' + sys.ecm_connections + ' flows') : 'NSS')
			]),
			E('div', { 'class': 'ef-kv' }, [
				E('span', {}, 'Modem'), E('b', {}, ident.model || 'Fibocom FM160-EAU'),
				E('span', {}, 'Firmware'), E('b', { 'class': 'mono' }, ident.firmware || '—'),
				E('span', {}, 'IMEI'), E('b', {
					'class': 'mono ef-reveal',
					'title': 'Click to show/hide IMEI',
					'click': function() {
						self.revealImei = !self.revealImei;
						self.renderData(data);
					}
				}, maskImei(ident.imei, this.revealImei)),
				E('span', {}, 'SoC Temp'), E('b', {}, sys.soc_max_c != null ? (sys.soc_max_c.toFixed(1) + ' °C') : '—'),
				E('span', {}, 'Modem Temp'), E('b', {}, (modem.modem_temp_c != null ? (modem.modem_temp_c.toFixed(1) + ' °C') : '—') + (modem.voltage_mv ? (' · ' + (modem.voltage_mv / 1000).toFixed(2) + ' V') : '')),
				E('span', {}, 'ECM mwan3'), E('b', {}, sys.ecm_mwan3 ? 'Enabled' : 'Disabled'),
				E('span', {}, 'Router Uptime'), E('b', {}, fmtUptime(sys.uptime) + (sys.load1 ? ' · load ' + sys.load1 : ''))
			])
		]);

		var nodes = [
			head,
			this.toastMsg ? E('div', { 'class': 'ef-toast' + (this.toastErr ? ' err' : '') }, this.toastMsg) : '',
			mwanBar,
			E('div', { 'class': 'ef-grid' }, [
				E('div', { 'class': 'ef-col' }, [ signalCard, mimoCard ]),
				E('div', { 'class': 'ef-col' }, [ chartsCard, cellsCard ])
			]),
			E('div', { 'class': 'ef-sessions' }, [ wiredCard, cellSessionCard, healthCard ])
		];

		window.requestAnimationFrame(function() {
			self.drawDualChart(sigCanvas, self.history.rsrp, self.history.sinr, {
				minA: -125, maxA: -60,
				minB: -5, maxB: 30,
				colorVarA: '--ef-ink-nr',
				colorVarB: '--ef-good'
			});
			self.drawDualChart(thrCanvas, self.history.dl, self.history.ul, {
				minA: 0, maxA: 10,
				autoMax: true,
				colorVarA: '--ef-accent',
				colorVarB: '--ef-ink-up'
			});
		});

		return nodes;
	},

	setTheme: function(mode) {
		this.themePref = mode;
		try { window.localStorage.setItem('ef_gx3000_theme', mode); } catch (e) {}
		if (this.rootEl) {
			if (mode === 'auto') this.rootEl.removeAttribute('data-ef-theme');
			else this.rootEl.setAttribute('data-ef-theme', mode);
		}
		if (this.lastData) this.renderData(this.lastData);
	},

	switchPolicy: function(policyName) {
		var self = this;
		this.switchingPolicy = true;
		this.targetPolicy = policyName;
		this.toastErr = false;
		this.toastMsg = 'Switching Multi-WAN policy to ' + (POLICY_LABELS[policyName] || policyName) + '…';
		if (this.lastData) this.renderData(this.lastData);

		return callSetPolicy(policyName).then(function(res) {
			self.switchingPolicy = false;
			self.targetPolicy = null;
			if (res && res.ok) {
				self.toastErr = false;
				self.toastMsg = 'Active policy updated to ' + (POLICY_LABELS[policyName] || policyName) + '.';
			} else {
				self.toastErr = true;
				self.toastMsg = (res && res.error) ? res.error : 'Failed to update mwan3 policy.';
			}
			self.refreshNow(true);
		}).catch(function(err) {
			self.switchingPolicy = false;
			self.targetPolicy = null;
			self.toastErr = true;
			self.toastMsg = 'RPC error: ' + err;
			if (self.lastData) self.renderData(self.lastData);
		});
	},

	triggerReconnect5G: function() {
		var self = this;
		this.toastErr = false;
		this.toastMsg = 'Reconnecting 5G interface (wan_5g)…';
		if (this.lastData) this.renderData(this.lastData);
		return callReconnect5G().then(function() {
			window.setTimeout(function() { self.refreshNow(true); }, 3000);
		});
	},

	triggerRebootModem: function() {
		var self = this;
		this.toastErr = false;
		this.toastMsg = 'Hardware-resetting FM160-EAU modem (takes ~20s)…';
		if (this.lastData) this.renderData(this.lastData);
		return callRebootModem().then(function(res) {
			if (res && !res.ok) {
				self.toastErr = true;
				self.toastMsg = res.error || 'Modem reset failed.';
				if (self.lastData) self.renderData(self.lastData);
				return;
			}
			window.setTimeout(function() { self.refreshNow(true); }, 18000);
		});
	},

	renderData: function(data) {
		this.lastData = data;
		if (!this.rootEl) return;
		var oldSeg = this.rootEl.querySelector('.ef-mwan-ctrl .ef-seg');
		if (oldSeg) this.policyScrollLeft = oldSeg.scrollLeft;
		var savedScroll = this.policyScrollLeft || 0;
		var nodes = this.buildContent(data);
		while (this.rootEl.firstChild)
			this.rootEl.removeChild(this.rootEl.firstChild);
		nodes.forEach(function(n) {
			if (n) this.rootEl.appendChild(n);
		}, this);
		var newSeg = this.rootEl.querySelector('.ef-mwan-ctrl .ef-seg');
		if (newSeg && savedScroll > 0)
			newSeg.scrollLeft = savedScroll;
	},

	refreshNow: function(force) {
		var self = this;
		if (this.paused && !force) return Promise.resolve();
		return callConnStatus().then(function(data) {
			if (self.toastMsg && !self.switchingPolicy) {
				window.setTimeout(function() { self.toastMsg = null; }, 4000);
			}
			self.renderData(data || {});
		}).catch(function() {});
	},

	render: function(initialData) {
		var self = this;
		this.injectStyles();
		this.rootEl = E('div', { 'class': 'ef-root' });
		if (this.themePref !== 'auto')
			this.rootEl.setAttribute('data-ef-theme', this.themePref);
		this.renderData(initialData || {});

		poll.add(function() {
			return self.refreshNow(false);
		}, 3);

		return this.rootEl;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
