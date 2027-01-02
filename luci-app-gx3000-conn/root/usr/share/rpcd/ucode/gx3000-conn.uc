'use strict';

import { popen, readfile, writefile, stat, glob } from 'fs';
import { cursor } from 'uci';

const ubus = require('ubus').connect();
const QMI_DEV = '/dev/wwan0qmi0';
const AT_DEV = '/dev/wwan0at0';
const STATIC_CACHE = '/tmp/gx3000-conn-static.json';
const SLOW_CACHE = '/tmp/gx3000-conn-slow.json';

function read_trim(path) {
	let s = readfile(path);
	return s ? trim(s) : null;
}

function run_cmd(cmd) {
	let p = popen(cmd, 'r');
	if (!p)
		return null;
	let out = p.read('all');
	p.close();
	return out ? trim(out) : null;
}

function run_json(cmd) {
	let out = run_cmd(cmd);
	if (!out || substr(out, 0, 1) != '{' && substr(out, 0, 1) != '[')
		return null;
	try {
		return json(out);
	} catch (e) {
		return null;
	}
}

function run_at(at_cmd, timeout_s) {
	if (!stat(AT_DEV))
		return null;
	let res = ubus.call('at-daemon', 'sendat', {
		at_port: AT_DEV,
		at_cmd: at_cmd,
		timeout: timeout_s || 3
	});
	if (res && res.status == 'success' && res.response)
		return trim(res.response);
	if (!stat('/usr/bin/tom_modem'))
		return null;
	let safe = replace(at_cmd, "'", "");
	return run_cmd(sprintf("/usr/bin/tom_modem -d '%s' -t %d -c '%s' 2>/dev/null", AT_DEV, timeout_s || 2, safe));
}

function run_at_checked(at_cmd, timeout_s) {
	let resp = run_at(at_cmd, timeout_s || 4);
	if (!resp)
		return { ok: false, command: at_cmd, response: '', error: 'No response from modem AT port' };
	let has_err = (index(resp, 'ERROR') >= 0);
	let has_ok = (index(resp, 'OK') >= 0);
	return {
		ok: has_ok && !has_err,
		command: at_cmd,
		response: resp,
		error: (has_ok && !has_err) ? null : ('Modem rejected command: ' + at_cmd)
	};
}

function parse_hex_int(s) {
	s = trim(s || '');
	if (!s || !match(s, /^[0-9A-Fa-f]+$/))
		return null;
	return hex(s);
}

function normalize_band(b_raw, rat) {
	let s = trim(b_raw || '');
	let is_nr = (rat == 'NR') || (substr(s, 0, 1) == 'n') || (substr(s, 0, 1) == 'N');
	let digits = replace(s, /^[A-Za-z]+/, '');
	let num = int(digits);
	if (substr(digits, 0, 2) == '50' && length(digits) >= 3) {
		is_nr = true;
		num = int(substr(digits, 2));
	} else if (num >= 100 && num < 500 && !is_nr) {
		num = num - 100;
	}
	return { is_nr: is_nr, band: num };
}

function decode_bw_mhz(raw_str, is_nr, is_endc_nr_ca) {
	let s = trim(raw_str || '');
	if (!s || !match(s, /^\d+$/))
		return null;
	let v = int(s);
	if (v <= 0)
		return null;
	if (!is_nr) {
		// Fibocom FM160 reports LTE bandwidth in Resource Blocks (PRBs):
		// 6=1.4MHz, 15=3MHz, 25=5MHz, 50=10MHz, 75=15MHz, 100=20MHz
		if (v == 6) return '1.4';
		if (v == 15) return '3';
		if (v == 25) return '5';
		if (v == 50) return '10';
		if (v == 75) return '15';
		if (v == 100) return '20';
		if (v > 20 && v <= 200)
			return sprintf('%g', v / 5.0);
		return sprintf('%d', v);
	}
	// Fibocom FM160 NR:
	// - AT+GTCCINFO? and SA AT+GTCAINFO? "PCC:" report MHz directly (e.g. 100 = 100 MHz)
	// - EN-DC AT+GTCAINFO? "NR PCC:" / "NR SCC:" reports MHz * 5 (e.g. 500 = 100 MHz)
	if (is_endc_nr_ca) {
		if (v >= 25 && (v % 5 == 0))
			v = v / 5;
	} else if (v > 100 && v <= 500 && (v % 5 == 0)) {
		v = v / 5;
	}
	if (v > 0 && v <= 400)
		return sprintf('%d', v);
	return null;
}

const MOD_NAMES = [ 'BPSK', 'QPSK', '16QAM', '64QAM', '256QAM', '1024QAM' ];
function decode_mod(s) {
	s = trim(s || '');
	if (!s || !match(s, /^\d+$/))
		return null;
	let v = int(s);
	return (v >= 0 && v < length(MOD_NAMES)) ? MOD_NAMES[v] : null;
}

function parse_psrat(raw) {
	if (!raw)
		return null;
	for (let line in split(raw, '\n')) {
		let m = match(trim(line), /^\+PSRAT:\s*(.+)$/);
		if (m)
			return trim(m[1]);
	}
	return null;
}

function parse_cireg(raw) {
	if (!raw)
		return null;
	for (let line in split(raw, '\n')) {
		let m = match(trim(line), /^\+CIREG:\s*\d+,\s*(\d+)(,\s*([0-9A-Fa-f]+))?/);
		if (m) {
			let reg = int(m[1]);
			return {
				registered: (reg == 1),
				reg_info: reg
			};
		}
	}
	return null;
}

function parse_gtccinfo(raw) {
	let res = { serving: null, endc_nr: null, is_endc: false, neighbors: [] };
	if (!raw)
		return res;
	let section = '';
	for (let line in split(raw, '\n')) {
		line = trim(line);
		if (!line || substr(line, 0, 1) == '+' || line == 'OK' || line == 'ERROR' || substr(line, 0, 2) == 'AT')
			continue;
		if (index(line, 'EN-DC') >= 0) {
			res.is_endc = true;
			section = 'endc';
			continue;
		}
		if (index(line, 'service cell') >= 0) {
			section = 'service';
			continue;
		}
		if (index(line, 'neighbor cell') >= 0) {
			section = 'neighbor';
			continue;
		}
		let p = split(line, ',');
		if (length(p) < 10)
			continue;
		let cell_type = int(p[0]);
		let rat_num = int(p[1]);
		let rat = rat_num == 4 ? 'LTE' : (rat_num == 9 ? 'NR' : (rat_num == 2 ? 'WCDMA' : (rat_num == 1 ? 'GSM' : 'OTHER')));
		if (rat != 'LTE' && rat != 'NR' && rat != 'WCDMA')
			continue;

		let is_srv = (cell_type == 1) || (section == 'endc' && rat == 'NR' && !res.endc_nr);
		let tac_dec = parse_hex_int(p[4]);
		let cid_dec = parse_hex_int(p[5]);
		let arfcn_dec = parse_hex_int(p[6]);
		let pci_dec = parse_hex_int(p[7]);
		let nb = (is_srv && length(p) > 8 && trim(p[8]) != '') ? normalize_band(p[8], rat) : { is_nr: (rat == 'NR'), band: null };

		let entry = {
			role: is_srv ? ((res.is_endc && rat == 'NR') ? 'NR PSCell' : 'PCell') : 'Neighbor',
			rat: rat,
			mcc: trim(p[2] || ''),
			mnc: trim(p[3] || ''),
			tac: tac_dec != null ? sprintf('%d', tac_dec) : trim(p[4] || ''),
			cell_id: cid_dec != null ? sprintf('%d', cid_dec) : trim(p[5] || ''),
			arfcn: arfcn_dec != null ? arfcn_dec : (trim(p[6]) != '' ? int(p[6]) : null),
			pci: pci_dec != null ? pci_dec : (trim(p[7]) != '' ? int(p[7]) : null),
			band: nb.band,
			bw_mhz: null,
			rsrp: null,
			rsrq: null,
			sinr: null
		};

		if (rat == 'NR') {
			if (is_srv && length(p) >= 14) {
				// FM160 GTCCINFO NR serving/ENDC: type,rat,mcc,mnc,tac,nci,arfcn,pci,band,bw,sinr,rxlev,rsrp,rsrq
				entry.bw_mhz = decode_bw_mhz(p[9], true, false);
				let raw_sinr = int(p[10]);
				let raw_rsrp = int(p[12]);
				let raw_rsrq = int(p[13]);
				entry.sinr = (raw_sinr > 0 && raw_sinr != 255 && raw_sinr != 999) ? (raw_sinr / 2.0 - 23.5) : null;
				entry.rsrp = (raw_rsrp != 255 && raw_rsrp != 999) ? (raw_rsrp - 156) : null;
				entry.rsrq = (raw_rsrq != 255 && raw_rsrq != 999) ? (raw_rsrq / 2.0 - 43.0) : null;
			} else if (!is_srv && length(p) >= 12) {
				// FM160 GTCCINFO NR neighbor: type,rat,,,,,arfcn,pci,sinr,rxlev,rsrp,rsrq
				let raw_sinr = int(p[8]);
				let raw_rsrp = int(p[10]);
				let raw_rsrq = int(p[11]);
				entry.sinr = (raw_sinr > 0 && raw_sinr != 255 && raw_sinr != 999) ? (raw_sinr / 2.0 - 23.5) : null;
				entry.rsrp = (raw_rsrp != 255 && raw_rsrp != 999) ? (raw_rsrp - 156) : null;
				entry.rsrq = (raw_rsrq != 255 && raw_rsrq != 999) ? (raw_rsrq / 2.0 - 43.0) : null;
			}
		} else if (rat == 'LTE') {
			if (is_srv && length(p) >= 14) {
				// FM160 GTCCINFO LTE serving: type,rat,mcc,mnc,tac,ci,earfcn,pci,band,rb_bw,sinr,rxlev,rsrp,rsrq
				entry.bw_mhz = decode_bw_mhz(p[9], false, false);
				let raw_sinr = int(p[10]);
				let raw_rsrp = int(p[12]);
				let raw_rsrq = int(p[13]);
				entry.sinr = (raw_sinr != 255 && raw_sinr != 999) ? ((raw_sinr - 47) / 2.0) : null;
				entry.rsrp = (raw_rsrp != 255 && raw_rsrp != 999) ? (raw_rsrp - 140) : null;
				entry.rsrq = (raw_rsrq != 255 && raw_rsrq != 999) ? (raw_rsrq / 2.0 - 19.5) : null;
			} else if (!is_srv && length(p) >= 12) {
				// FM160 GTCCINFO LTE neighbor: type,rat,,,,,earfcn,pci,bw,rxlev,rsrp,rsrq
				entry.bw_mhz = decode_bw_mhz(p[8], false, false);
				let raw_rsrp = int(p[10]);
				let raw_rsrq = int(p[11]);
				entry.rsrp = (raw_rsrp != 255 && raw_rsrp != 999) ? (raw_rsrp - 140) : null;
				entry.rsrq = (raw_rsrq != 255 && raw_rsrq != 999) ? (raw_rsrq / 2.0 - 19.5) : null;
			}
		} else if (rat == 'WCDMA') {
			if (is_srv && length(p) >= 12) {
				let raw_rscp = int(p[10]);
				entry.rsrp = (raw_rscp != 255 && raw_rscp != 999) ? (raw_rscp - 121) : null;
			}
		}

		if (entry.rsrp != null && (entry.rsrp < -150 || entry.rsrp > -20))
			entry.rsrp = null;
		if (entry.rsrq != null && (entry.rsrq < -40 || entry.rsrq > 0))
			entry.rsrq = null;
		if (entry.sinr != null && (entry.sinr < -30 || entry.sinr > 50))
			entry.sinr = null;

		if (is_srv) {
			if (!res.serving)
				res.serving = entry;
			else if (rat == 'NR' && !res.endc_nr) {
				res.is_endc = true;
				entry.role = 'NR PSCell';
				res.endc_nr = entry;
			}
		} else if (length(res.neighbors) < 12) {
			push(res.neighbors, entry);
		}
	}
	return res;
}

function parse_gtcainfo(raw) {
	let carriers = [];
	if (!raw)
		return carriers;
	for (let line in split(raw, '\n')) {
		line = trim(line);
		if (!line || substr(line, 0, 1) == '+' || line == 'OK' || line == 'ERROR' || substr(line, 0, 2) == 'AT')
			continue;

		let m_pcc = match(line, /^(LTE|NR)?\s*PCC\s*:\s*(.*)$/);
		let m_scc = match(line, /^(LTE|NR)?\s*SCC\s*(\d*)\s*:\s*(.*)$/);

		if (m_pcc) {
			let prefix = m_pcc[1] || '';
			let p = split(trim(m_pcc[2]), ',');
			if (length(p) < 4)
				continue;
			// FM160 PCC: band,pci,arfcn,bw_dl,dl_mimo,ul_mimo,dl_mod,ul_mod,rsrp
			let nb = normalize_band(p[0], prefix == 'NR' ? 'NR' : (prefix == 'LTE' ? 'LTE' : null));
			let rsrp_val = null;
			if (length(p) > 8 && trim(p[8]) != '') {
				let raw_r = int(p[8]);
				if (raw_r > 0 && raw_r < 255)
					rsrp_val = nb.is_nr ? (raw_r - 156) : (raw_r - 140);
			}
			let role = prefix == 'NR' ? 'NR PSCell' : (prefix == 'LTE' ? 'LTE PCell' : 'PCell');
			push(carriers, {
				role: role,
				is_pcc: true,
				activated: true,
				ulca: false,
				rat: nb.is_nr ? 'NR' : 'LTE',
				band: nb.band,
				pci: trim(p[1]) != '' ? int(p[1]) : null,
				arfcn: trim(p[2]) != '' ? int(p[2]) : null,
				bw_mhz: decode_bw_mhz(p[3], nb.is_nr, prefix == 'NR'),
				dl_mimo: (length(p) > 4 && trim(p[4]) != '') ? int(p[4]) : null,
				ul_mimo: (length(p) > 5 && trim(p[5]) != '') ? int(p[5]) : null,
				dl_mod: (length(p) > 6) ? decode_mod(p[6]) : null,
				ul_mod: (length(p) > 7) ? decode_mod(p[7]) : null,
				rsrp: rsrp_val,
				rsrq: null,
				sinr: null
			});
		} else if (m_scc) {
			let prefix = m_scc[1] || '';
			let scc_num = trim(m_scc[2] || '');
			let p = split(trim(m_scc[3]), ',');
			if (length(p) < 6)
				continue;
			// FM160 SCC: state,ulca,band,pci,arfcn,bw_dl,bw_ul,dl_mimo,ul_mimo,dl_mod,ul_mod,rsrp
			let state = int(p[0]);
			let ulca = (int(p[1]) == 1);
			let nb = normalize_band(p[2], prefix == 'NR' ? 'NR' : (prefix == 'LTE' ? 'LTE' : null));
			let rsrp_val = null;
			if (length(p) > 11 && trim(p[11]) != '') {
				let raw_r = int(p[11]);
				if (raw_r > 0 && raw_r < 255)
					rsrp_val = nb.is_nr ? (raw_r - 156) : (raw_r - 140);
			}
			let role = (prefix ? (prefix + ' ') : '') + 'SCell' + (scc_num != '' ? (' ' + scc_num) : '');
			push(carriers, {
				role: role,
				is_pcc: false,
				activated: (state == 2),
				state: state,
				ulca: ulca,
				rat: nb.is_nr ? 'NR' : 'LTE',
				band: nb.band,
				pci: trim(p[3]) != '' ? int(p[3]) : null,
				arfcn: trim(p[4]) != '' ? int(p[4]) : null,
				bw_mhz: decode_bw_mhz(p[5], nb.is_nr, prefix == 'NR'),
				bw_ul_mhz: (length(p) > 6) ? decode_bw_mhz(p[6], nb.is_nr, prefix == 'NR') : null,
				dl_mimo: (length(p) > 7 && trim(p[7]) != '') ? int(p[7]) : null,
				ul_mimo: (length(p) > 8 && trim(p[8]) != '') ? int(p[8]) : null,
				dl_mod: (length(p) > 9) ? decode_mod(p[9]) : null,
				ul_mod: (length(p) > 10) ? decode_mod(p[10]) : null,
				rsrp: rsrp_val,
				rsrq: null,
				sinr: null
			});
		}
	}
	return carriers;
}

function parse_gtrxpwr(raw) {
	let chains = [];
	if (!raw)
		return chains;
	for (let line in split(raw, '\n')) {
		line = trim(line);
		let m = match(line, /^\+GTRXPWR:\s*(\d+),\s*(-?[0-9.]+),\s*(-?[0-9.]+),\s*(-?[0-9.]+)/);
		if (!m)
			continue;
		let idx = int(m[1]);
		let rsrp = +(m[2]);
		let rsrq = +(m[3]);
		let sinr = +(m[4]);
		if (rsrp > -160 && rsrp < 0) {
			push(chains, {
				chain: idx,
				rsrp: rsrp,
				rsrq: (rsrq > -40 && rsrq <= 0) ? rsrq : null,
				sinr: (sinr > -19.9 && sinr < 50) ? sinr : null
			});
		}
	}
	return chains;
}

function parse_modem_temp(raw) {
	if (!raw)
		return null;
	let max_t = null;
	for (let line in split(raw, '\n')) {
		let m = match(line, /^\+GTSENRDTEMP:\s*\d+,\s*(-?\d+)/);
		if (m) {
			let v = int(m[1]);
			let c = v > 1000 ? (v / 1000.0) : (v > 150 ? (v / 10.0) : v);
			if (c > 0 && c < 130 && (max_t == null || c > max_t))
				max_t = c;
		}
	}
	return max_t;
}

function parse_modem_voltage(raw) {
	if (!raw)
		return null;
	for (let line in split(raw, '\n')) {
		let m = match(line, /^\+CBC:\s*\d+,\s*(\d+)/);
		if (m) {
			let mv = int(m[1]);
			if (mv > 1000 && mv < 10000)
				return mv;
		}
	}
	return null;
}

/* --- Band / RAT / Cell Lock / 5G SA Parsers --- */
function parse_band_entry(code) {
	let s = trim(code || '');
	if (!s || !match(s, /^\d+$/))
		return null;
	let v = int(s);
	if (substr(s, 0, 2) == '50' && length(s) >= 3) {
		let n = int(substr(s, 2));
		return { code: s, type: 'NR', num: n, label: 'n' + n };
	}
	if (v >= 100 && v < 500) {
		let n = v - 100;
		return { code: s, type: 'LTE', num: n, label: 'B' + n };
	}
	if (v > 0 && v < 100) {
		return { code: s, type: 'WCDMA', num: v, label: 'B' + v };
	}
	return null;
}

function parse_gtact_supported(raw) {
	let res = { rats: [], wcdma: [], lte: [], nr: [] };
	if (!raw)
		return res;
	for (let line in split(raw, '\n')) {
		let m = match(trim(line), /^\+GTACT:\s*(.*)$/);
		if (!m)
			continue;
		let body = trim(m[1]);
		if (substr(body, 0, 1) == '(')
			body = substr(body, 1);
		if (substr(body, -1) == ')')
			body = substr(body, 0, length(body) - 1);
		let groups = split(body, '),(');
		if (length(groups) > 0 && trim(groups[0]) != '') {
			for (let r in split(groups[0], ',')) {
				let rv = int(trim(r));
				if (rv > 0) push(res.rats, rv);
			}
		}
		if (length(groups) > 4 && trim(groups[4]) != '') {
			for (let b in split(groups[4], ',')) {
				let pe = parse_band_entry(b);
				if (pe) push(res.wcdma, pe);
			}
		}
		if (length(groups) > 5 && trim(groups[5]) != '') {
			for (let b in split(groups[5], ',')) {
				let pe = parse_band_entry(b);
				if (pe) push(res.lte, pe);
			}
		}
		if (length(groups) > 8 && trim(groups[8]) != '') {
			for (let b in split(groups[8], ',')) {
				let pe = parse_band_entry(b);
				if (pe) push(res.nr, pe);
			}
		}
		break;
	}
	return res;
}

function parse_gtact_current(raw) {
	let res = { rat: null, wcdma: [], lte: [], nr: [], raw_codes: [] };
	if (!raw)
		return res;
	for (let line in split(raw, '\n')) {
		let m = match(trim(line), /^\+GTACT:\s*(.*)$/);
		if (!m)
			continue;
		let items = split(trim(m[1]), ',');
		if (length(items) > 0 && trim(items[0]) != '')
			res.rat = int(trim(items[0]));
		for (let i = 3; i < length(items); i++) {
			let pe = parse_band_entry(items[i]);
			if (!pe)
				continue;
			push(res.raw_codes, pe.code);
			if (pe.type == 'NR') push(res.nr, pe.code);
			else if (pe.type == 'LTE') push(res.lte, pe.code);
			else if (pe.type == 'WCDMA') push(res.wcdma, pe.code);
		}
		break;
	}
	return res;
}

function parse_gtcelllock(raw) {
	let res = { supported: true, mode: 0, rat: 0, type: 0, arfcn: null, pci: null, scs: 1, nr_band: null };
	if (!raw || index(raw, 'ERROR') >= 0) {
		res.supported = false;
		return res;
	}
	for (let line in split(raw, '\n')) {
		let m = match(trim(line), /^\+GTCELLLOCK:\s*(.*)$/);
		if (!m)
			continue;
		let items = split(trim(m[1]), ',');
		res.mode = int(trim(items[0] || '0'));
		if (res.mode == 0)
			return res;
		res.rat = int(trim(items[1] || '0'));
		res.type = int(trim(items[2] || '0'));
		res.arfcn = trim(items[3] || '') != '' ? int(trim(items[3])) : null;
		if (res.type == 0) {
			res.pci = trim(items[4] || '') != '' ? int(trim(items[4])) : null;
			if (res.rat == 1 && length(items) >= 7) {
				res.scs = int(trim(items[5] || '1'));
				let nb = parse_band_entry(items[6]);
				res.nr_band = nb ? nb.num : int(trim(items[6] || '0'));
			}
		} else if (res.rat == 1 && length(items) >= 6) {
			res.scs = int(trim(items[4] || '1'));
			let nb = parse_band_entry(items[5]);
			res.nr_band = nb ? nb.num : int(trim(items[5] || '0'));
		}
		break;
	}
	return res;
}

function parse_gtset_sa(raw) {
	if (!raw)
		return null;
	for (let line in split(raw, '\n')) {
		let m = match(trim(line), /^\+GTSET:\s*"5GSACTR"\s*,\s*(\d+)/);
		if (m)
			return (int(m[1]) == 1);
	}
	return null;
}

function get_static_modem_info() {
	let cached = readfile(STATIC_CACHE);
	if (cached) {
		try {
			let obj = json(cached);
			if (obj && obj.imei && obj.firmware)
				return obj;
		} catch (e) {}
	}
	let info = {
		imei: null,
		model: 'Fibocom FM160-EAU (SDX62)',
		firmware: null,
		iccid: null
	};
	if (stat(QMI_DEV)) {
		let imei = run_cmd(sprintf("timeout -k 1 3 uqmi -s -d '%s' -t 1500 --get-imei 2>/dev/null", QMI_DEV));
		if (imei && match(imei, /^"[0-9]+"$/))
			info.imei = replace(imei, '"', '');
	}
	if (stat(AT_DEV)) {
		let cgmm = run_at('AT+CGMM?');
		if (cgmm) {
			let m = match(cgmm, /\+CGMM:\s*"([^"]+)"/);
			if (m) info.model = m[1];
		}
		let cgmr = run_at('AT+CGMR?');
		if (cgmr) {
			let m = match(cgmr, /\+CGMR:\s*"([^"]+)"/);
			if (m) info.firmware = m[1];
		}
		let iccid = run_at('AT+ICCID');
		if (iccid) {
			let m = match(iccid, /\+ICCID:\s*([0-9A-Za-z]+)/);
			if (m) info.iccid = m[1];
		}
	}
	if (info.imei || info.firmware)
		writefile(STATIC_CACHE, sprintf('%J', info));
	return info;
}

function get_net_stats(dev) {
	if (!dev)
		return null;
	let base = sprintf('/sys/class/net/%s', dev);
	if (!stat(base))
		return null;
	let rx = read_trim(base + '/statistics/rx_bytes');
	let tx = read_trim(base + '/statistics/tx_bytes');
	let spd = read_trim(base + '/speed');
	let carrier = read_trim(base + '/carrier');
	let oper = read_trim(base + '/operstate');
	let mtu = read_trim(base + '/mtu');
	return {
		device: dev,
		rx_bytes: rx ? int(rx) : 0,
		tx_bytes: tx ? int(tx) : 0,
		speed: (spd && int(spd) > 0) ? int(spd) : null,
		carrier: carrier ? (int(carrier) == 1) : null,
		operstate: oper || 'unknown',
		mtu: mtu ? int(mtu) : null
	};
}

function get_iface_info(name) {
	let st = ubus.call('network.interface.' + name, 'status', {});
	if (!st)
		return { name: name, exists: false, up: false };
	let dev = st.l3_device || st.device || null;
	let ipv4 = [];
	if (st['ipv4-address']) {
		for (let a in st['ipv4-address'])
			push(ipv4, sprintf('%s/%d', a.address, a.mask));
	}
	let ipv6 = [];
	if (st['ipv6-address']) {
		for (let a in st['ipv6-address'])
			push(ipv6, sprintf('%s/%d', a.address, a.mask));
	}
	let ipv6_prefix = [];
	if (st['ipv6-prefix']) {
		for (let a in st['ipv6-prefix'])
			push(ipv6_prefix, sprintf('%s/%d', a.address, a.mask));
	}
	let gw4 = null;
	let gw6 = null;
	if (st.route) {
		for (let r in st.route) {
			if (r.target == '0.0.0.0' && r.mask == 0 && r.nexthop && r.nexthop != '0.0.0.0')
				gw4 = r.nexthop;
			if (r.target == '::' && r.mask == 0 && r.nexthop && r.nexthop != '::')
				gw6 = r.nexthop;
		}
	}
	return {
		name: name,
		exists: true,
		up: !!st.up,
		pending: !!st.pending,
		proto: st.proto || null,
		uptime: st.uptime || 0,
		metric: st.metric != null ? st.metric : null,
		device: dev,
		ipv4: ipv4,
		ipv6: ipv6,
		ipv6_prefix: ipv6_prefix,
		gateway4: gw4,
		gateway6: gw6,
		dns: st['dns-server'] || [],
		stats: get_net_stats(dev)
	};
}

function get_mwan3_info() {
	let u = cursor();
	let active_policy = u.get('mwan3', 'default_rule_v4', 'use_policy') || 'prefer_wan';
	let policies = [];
	u.foreach('mwan3', 'policy', (s) => {
		push(policies, {
			name: s['.name'],
			members: s.use_member || []
		});
	});

	let ifaces = {};
	u.foreach('mwan3', 'interface', (s) => {
		let name = s['.name'];
		let enabled = (s.enabled == '1');
		let dir = '/var/run/mwan3track/' + name;
		let st_str = read_trim(dir + '/STATUS');
		let score = read_trim(dir + '/SCORE');
		let lost = read_trim(dir + '/LOST');
		let online_t = read_trim(dir + '/ONLINE');
		let offline_t = read_trim(dir + '/OFFLINE');
		let pid = read_trim(dir + '/PID');
		let running = !!(pid && stat('/proc/' + pid));
		if (!st_str)
			st_str = enabled ? 'offline' : 'disabled';
		ifaces[name] = {
			enabled: enabled,
			running: running,
			status: st_str,
			online: online_t ? int(online_t) : 0,
			offline: offline_t ? int(offline_t) : 0,
			score: score != null ? int(score) : null,
			lost: lost != null ? int(lost) : null,
			tracking: running ? 'active' : 'down'
		};
	});
	let active_wan = 'none';
	let wan_ok = ifaces.wan && ifaces.wan.status == 'online';
	let g5_ok = ifaces.wan_5g && ifaces.wan_5g.status == 'online';
	if (active_policy == 'prefer_wan')
		active_wan = wan_ok ? 'wan' : (g5_ok ? 'wan_5g' : 'none');
	else if (active_policy == 'prefer_5g')
		active_wan = g5_ok ? 'wan_5g' : (wan_ok ? 'wan' : 'none');
	else if (active_policy == 'wan_only')
		active_wan = wan_ok ? 'wan' : 'none';
	else if (active_policy == 'only_5g')
		active_wan = g5_ok ? 'wan_5g' : 'none';
	else if (active_policy == 'balanced')
		active_wan = (wan_ok && g5_ok) ? 'balanced' : (wan_ok ? 'wan' : (g5_ok ? 'wan_5g' : 'none'));
	else
		active_wan = wan_ok ? 'wan' : (g5_ok ? 'wan_5g' : 'none');

	return {
		active_policy: active_policy,
		active_wan: active_wan,
		policies: policies,
		interfaces: ifaces
	};
}

function get_thermals() {
	let zones = [];
	let max_c = null;
	let paths = glob('/sys/class/thermal/thermal_zone*/temp');
	for (let p in paths) {
		let v = read_trim(p);
		if (v) {
			let c = int(v) / 1000.0;
			push(zones, c);
			if (max_c == null || c > max_c)
				max_c = c;
		}
	}
	return { soc_zones: zones, soc_max: max_c };
}

function get_system_health() {
	let mhi_raw = read_trim('/sys/kernel/debug/mhi/mhi0/states');
	let mhi_state = null;
	let mhi_ee = null;
	if (mhi_raw) {
		let m1 = match(mhi_raw, /MHI state:\s*(\S+)/);
		let m2 = match(mhi_raw, /EE:\s*(.+?)\s+wake:/);
		if (m1) mhi_state = m1[1];
		if (m2) mhi_ee = m2[1];
	}
	let ecm_conns = read_trim('/sys/kernel/debug/ecm/ecm_db/connection_count');
	let ecm_mwan3 = read_trim('/proc/sys/net/ecm/mwan3_enable');
	let uptime_raw = read_trim('/proc/uptime');
	let uptime = uptime_raw ? int(split(uptime_raw, '.')[0]) : 0;
	let load_raw = read_trim('/proc/loadavg');
	let load = load_raw ? split(load_raw, ' ')[0] : null;
	let therm = get_thermals();
	return {
		uptime: uptime,
		load1: load,
		mhi_state: mhi_state,
		mhi_ee: mhi_ee,
		ecm_connections: ecm_conns ? int(ecm_conns) : null,
		ecm_mwan3: ecm_mwan3 ? (int(ecm_mwan3) == 1) : null,
		soc_max_c: therm.soc_max,
		soc_zones_c: therm.soc_zones
	};
}

function collect_modem() {
	let has_qmi = !!stat(QMI_DEV);
	let has_at = !!stat(AT_DEV);
	let ident = get_static_modem_info();
	let now = time();

	// Load 30-second cache for slow-changing QMI/AT telemetry (reduces MHI/QMI pressure during speedtests)
	let slow = null;
	let slow_raw = readfile(SLOW_CACHE);
	if (slow_raw) {
		try {
			let obj = json(slow_raw);
			if (obj && obj.ts && (now - obj.ts) < 30)
				slow = obj;
		} catch (e) {}
	}

	let serving = has_qmi ? run_json(sprintf("timeout -k 1 3 uqmi -s -d '%s' -t 1500 --get-serving-system 2>/dev/null", QMI_DEV)) : null;
	let signal = has_qmi ? run_json(sprintf("timeout -k 1 3 uqmi -s -d '%s' -t 1500 --get-signal-info 2>/dev/null", QMI_DEV)) : null;

	let cell_loc = slow ? slow.cell_location : (has_qmi ? run_json(sprintf("timeout -k 1 3 uqmi -s -d '%s' -t 1500 --get-cell-location-info 2>/dev/null", QMI_DEV)) : null);
	let sim = slow ? slow.sim : (has_qmi ? run_json(sprintf("timeout -k 1 3 uqmi -s -d '%s' -t 1500 --uim-get-sim-state 2>/dev/null", QMI_DEV)) : null);

	let at_cc = null;
	let at_ca = [];
	let at_rx = [];
	let psrat = null;
	let ims = null;
	let modem_temp = slow ? slow.modem_temp_c : null;
	let voltage_mv = slow ? slow.voltage_mv : null;
	if (has_at) {
		psrat = parse_psrat(run_at('AT+PSRAT?'));
		ims = parse_cireg(run_at('AT+CIREG?'));
		at_cc = parse_gtccinfo(run_at('AT+GTCCINFO?'));
		at_ca = parse_gtcainfo(run_at('AT+GTCAINFO?'));
		at_rx = parse_gtrxpwr(run_at('AT+GTRXPWR?'));
		if (!slow) {
			modem_temp = parse_modem_temp(run_at('AT+GTSENRDTEMP=1'));
			voltage_mv = parse_modem_voltage(run_at('AT+CBC'));
		}
	}

	if (!slow && (has_qmi || has_at)) {
		writefile(SLOW_CACHE, sprintf('%J', {
			ts: now,
			cell_location: cell_loc,
			sim: sim,
			modem_temp_c: modem_temp,
			voltage_mv: voltage_mv
		}));
	}

	let rat_type = (signal && signal.type) ? signal.type : '5gnr';
	let txrx = null;
	if (has_qmi && length(at_rx) == 0) {
		let radio_arg = (rat_type == 'lte') ? 'lte' : '5gnr';
		txrx = run_json(sprintf("timeout -k 1 3 uqmi -s -d '%s' -t 1500 --get-tx-rx-info %s 2>/dev/null", QMI_DEV, radio_arg));
	}
	let lte_ca = (has_qmi && rat_type == 'lte' && length(at_ca) == 0) ? run_json(sprintf("timeout -k 1 3 uqmi -s -d '%s' -t 1500 --get-lte-cphy-ca-info 2>/dev/null", QMI_DEV)) : null;

	let rx_chains = [];
	if (length(at_rx) > 0) {
		rx_chains = at_rx;
	} else if (txrx) {
		for (let i = 0; i < 4; i++) {
			let k = 'rx_chain_' + i;
			let c = txrx[k];
			if (c && c.tuned) {
				let rsrp_val = c.rsrp != null ? (c.rsrp > 0 ? -c.rsrp : c.rsrp) : null;
				push(rx_chains, {
					chain: i,
					rsrp: rsrp_val,
					rssi: c.rssi != null ? c.rssi : null
				});
			}
		}
	}

	return {
		present: has_qmi,
		has_at: has_at,
		identity: ident,
		sim: sim,
		serving: serving,
		signal: signal,
		cell_location: cell_loc,
		lte_ca: lte_ca,
		psrat: psrat,
		ims: ims,
		at_cells: at_cc,
		at_carriers: at_ca,
		rx_chains: rx_chains,
		modem_temp_c: modem_temp,
		voltage_mv: voltage_mv
	};
}

function derive_rat_from_bands(band_codes) {
	let mask = 0;
	for (let code in band_codes) {
		let pe = parse_band_entry(code);
		if (!pe) continue;
		if (pe.type == 'WCDMA') mask |= 1;
		else if (pe.type == 'LTE') mask |= 2;
		else if (pe.type == 'NR') mask |= 4;
	}
	if (mask == 1) return 1;
	if (mask == 2) return 2;
	if (mask == 3) return 4;
	if (mask == 4) return 14;
	if (mask == 5) return 16;
	if (mask == 6) return 17;
	if (mask == 7) return 20;
	return null;
}

function schedule_wan5g_reconnect() {
	// After AT+GTACT / AT+GTSET="5GSACTR" / AT+GTCELLLOCK, the FM160 tears down
	// its QMI WDS bearer during re-attach and netifd's qmi proto does not notice
	// the stale session. Debounce and cleanly bounce wan_5g once re-attached.
	let u = cursor();
	if (u.get('network', 'wan_5g', 'auto') == '0')
		return;
	system(`(
		PIDFILE=/tmp/gx3000-wan5g-reconn.pid
		if [ -f "$PIDFILE" ]; then
			OLDPID=$(cat "$PIDFILE" 2>/dev/null)
			[ -n "$OLDPID" ] && kill "$OLDPID" 2>/dev/null
		fi
		echo $$ > "$PIDFILE"
		sleep 3
		for _i in 1 2 3 4 5; do
			reg=$(timeout -k 1 3 uqmi -s -d /dev/wwan0qmi0 -t 1500 --get-serving-system 2>/dev/null | jsonfilter -e '@.registration' 2>/dev/null)
			[ "$reg" = "registered" ] && break
			sleep 2
		done
		logger -t gx3000-conn "Reconnecting wan_5g after modem RF change"
		ifdown wan_5g
		sleep 1
		ifup wan_5g
		rm -f "$PIDFILE"
	) >/dev/null 2>&1 &`);
}

const VALID_RATS = [ 1, 2, 4, 10, 14, 16, 17, 20 ];

return {
	'gx3000.conn': {
		status: {
			call: function() {
				return {
					timestamp: time(),
					modem: collect_modem(),
					mwan3: get_mwan3_info(),
					interfaces: {
						wan: get_iface_info('wan'),
						wan6: get_iface_info('wan6'),
						wan_5g: get_iface_info('wan_5g')
					},
					system: get_system_health()
				};
			}
		},
		bandlock_status: {
			call: function() {
				if (!stat(AT_DEV))
					return { ok: false, error: 'Modem AT port (/dev/wwan0at0) not available' };
				let sup = parse_gtact_supported(run_at('AT+GTACT=?'));
				let cur = parse_gtact_current(run_at('AT+GTACT?'));
				let cl = parse_gtcelllock(run_at('AT+GTCELLLOCK?'));
				let sa = parse_gtset_sa(run_at('AT+GTSET?'));
				let psrat = parse_psrat(run_at('AT+PSRAT?'));
				let cc = parse_gtccinfo(run_at('AT+GTCCINFO?'));
				let ca = parse_gtcainfo(run_at('AT+GTCAINFO?'));
				return {
					ok: true,
					timestamp: time(),
					psrat: psrat,
					supported: sup,
					current: cur,
					cell_lock: cl,
					sa_enabled: sa,
					at_cells: cc,
					at_carriers: ca
				};
			}
		},
		set_rat: {
			args: { rat: 0 },
			call: function(req) {
				let rat = int(req.args.rat);
				if (index(VALID_RATS, rat) < 0)
					return { ok: false, error: 'Unsupported RAT value: ' + rat };
				let r = run_at_checked(sprintf('AT+GTACT=%d', rat), 5);
				if (r.ok) schedule_wan5g_reconnect();
				return r;
			}
		},
		set_bands: {
			args: { bands: [] },
			call: function(req) {
				let raw_list = req.args.bands;
				if (type(raw_list) != 'array' || length(raw_list) == 0)
					return { ok: false, error: 'Select at least one band to lock.' };
				let clean = [];
				let seen = {};
				for (let item in raw_list) {
					let pe = parse_band_entry(sprintf('%s', item));
					if (pe && !seen[pe.code]) {
						seen[pe.code] = true;
						push(clean, pe.code);
					}
				}
				if (length(clean) == 0)
					return { ok: false, error: 'No valid Fibocom band codes provided.' };
				let rat = derive_rat_from_bands(clean);
				if (rat == null)
					return { ok: false, error: 'Could not derive RAT from selected bands.' };
				let cmd = sprintf('AT+GTACT=%d,,,%s', rat, join(',', clean));
				let r = run_at_checked(cmd, 6);
				r.rat = rat;
				r.bands = clean;
				if (r.ok) schedule_wan5g_reconnect();
				return r;
			}
		},
		set_5g_sa: {
			args: { enabled: true },
			call: function(req) {
				let en = req.args.enabled ? 1 : 0;
				let r = run_at_checked(sprintf('AT+GTSET="5GSACTR",%d', en), 5);
				r.enabled = (en == 1);
				if (r.ok) schedule_wan5g_reconnect();
				return r;
			}
		},
		set_celllock: {
			args: {
				mode: 0,
				rat: 0,
				type: 0,
				arfcn: 0,
				pci: 0,
				scs: 1,
				nr_band: 0
			},
			call: function(req) {
				let mode = int(req.args.mode);
				if (mode == 0) {
					let r0 = run_at_checked('AT+GTCELLLOCK=0', 5);
					if (r0.ok) schedule_wan5g_reconnect();
					return r0;
				}
				if (mode != 1)
					return { ok: false, error: 'Invalid mode (must be 0 or 1)' };
				let rat = int(req.args.rat);
				let ltype = int(req.args.type);
				let arfcn = int(req.args.arfcn);
				let pci = int(req.args.pci);
				let scs = int(req.args.scs);
				let nr_band = int(req.args.nr_band);
				if (rat != 0 && rat != 1)
					return { ok: false, error: 'Invalid RAT (0=LTE, 1=NR)' };
				if (ltype != 0 && ltype != 1)
					return { ok: false, error: 'Invalid lock type (0=PCI, 1=Frequency)' };
				if (arfcn <= 0)
					return { ok: false, error: 'ARFCN / EARFCN must be a positive integer' };
				if (ltype == 0 && (pci < 0 || pci > 1007))
					return { ok: false, error: 'PCI must be between 0 and 1007' };
				let cmd = sprintf('AT+GTCELLLOCK=1,%d,%d,%d', rat, ltype, arfcn);
				if (ltype == 0)
					cmd += sprintf(',%d', pci);
				if (rat == 1) {
					if (scs != 0 && scs != 1)
						return { ok: false, error: 'Invalid SCS (0=15kHz, 1=30kHz)' };
					if (nr_band <= 0 || nr_band > 261)
						return { ok: false, error: 'NR Band must be between 1 and 261 (e.g. 78)' };
					cmd += sprintf(',%d,50%d', scs, nr_band);
				}
				let r = run_at_checked(cmd, 6);
				if (r.ok) schedule_wan5g_reconnect();
				return r;
			}
		},
		reset_rf: {
			call: function() {
				let r1 = run_at_checked('AT+GTCELLLOCK=0', 4);
				let r2 = run_at_checked('AT+GTSET="5GSACTR",1', 4);
				let r3 = run_at_checked('AT+GTACT=10', 6);
				let ok = r1.ok && r2.ok && r3.ok;
				if (ok) schedule_wan5g_reconnect();
				return {
					ok: ok,
					steps: [ r1, r2, r3 ],
					error: ok ? null : (r1.error || r2.error || r3.error)
				};
			}
		},
		set_mwan_policy: {
			args: { policy: 'string' },
			call: function(req) {
				let pol = req.args.policy;
				if (!pol || !match(pol, /^[A-Za-z0-9_]+$/))
					return { ok: false, error: 'Invalid policy name' };
				let u = cursor();
				let exists = u.get('mwan3', pol);
				if (exists != 'policy' && pol != 'default')
					return { ok: false, error: 'Policy not found: ' + pol };
				u.set('mwan3', 'default_rule_v4', 'use_policy', pol);
				u.commit('mwan3');
				if (stat('/proc/sys/net/ecm/mwan3_enable'))
					writefile('/proc/sys/net/ecm/mwan3_enable', '1\n');
				system('/etc/init.d/mwan3 reload >/dev/null 2>&1');
				if (stat('/usr/sbin/gx3000-sync-ipv6'))
					system('/usr/sbin/gx3000-sync-ipv6 >/dev/null 2>&1');
				if (stat('/sys/kernel/debug/ecm/ecm_db/defunct_all'))
					writefile('/sys/kernel/debug/ecm/ecm_db/defunct_all', '1\n');
				system('/etc/init.d/gx3000-ledd reload >/dev/null 2>&1');
				return { ok: true, policy: pol };
			}
		},
		reload_leds: {
			call: function() {
				system('/etc/init.d/gx3000-ledd reload >/dev/null 2>&1');
				return { ok: true };
			}
		},
		reconnect_5g: {
			call: function() {
				system('(ifdown wan_5g; sleep 1; ifup wan_5g) >/dev/null 2>&1 &');
				return { ok: true };
			}
		},
		reboot_modem: {
			call: function() {
				if (!stat('/sys/class/leds/gx3000:modem-reset/brightness'))
					return { ok: false, error: 'Hardware modem reset GPIO not available on this kernel' };
				system('/usr/sbin/gx3000-modem-reset >/dev/null 2>&1 &');
				return { ok: true };
			}
		}
	}
};
