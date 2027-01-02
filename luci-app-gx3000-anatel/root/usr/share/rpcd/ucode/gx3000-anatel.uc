'use strict';

import { popen, readfile, writefile, stat } from 'fs';
import { cursor } from 'uci';

const ubus = require('ubus').connect();
const MODE_FILE = '/var/run/efira-diagd.mode';
const TOUCH_FILE = '/var/run/efira-diagd.touch';
const RUN_PID_FILE = '/var/run/efira-diagd-run.pid';
const DIAG_BIN = '/usr/sbin/efira-diagd';
const RUN_BIN = '/usr/sbin/efira-diagd-run';
const QUERY_BIN = '/usr/sbin/efira-diag-query';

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

function get_diag_config() {
	let u = cursor();
	let enabled = (u.get('gx3000_diag', 'main', 'enabled') == '1');
	let port_s = u.get('gx3000_diag', 'main', 'port') || '43555';
	let port = int(port_s);
	if (port < 1024 || port > 65535)
		port = 43555;
	return { enabled: enabled, port: port };
}

function get_lan_ip() {
	let st = ubus.call('network.interface.lan', 'status', {});
	if (st && st['ipv4-address'] && length(st['ipv4-address']) > 0)
		return st['ipv4-address'][0].address;
	return '192.168.1.1';
}

function get_daemon_pid() {
	let out = run_cmd('pidof efira-diagd 2>/dev/null');
	if (!out)
		return null;
	let parts = split(out, /\s+/);
	for (let p in parts) {
		let n = int(p);
		if (n > 0 && stat('/proc/' + n))
			return n;
	}
	return null;
}

function query_diag(port, json_cmd) {
	if (!stat(QUERY_BIN))
		return null;
	let safe = replace(json_cmd, "'", "");
	let out = run_cmd(sprintf("%s %d '%s' 2>/dev/null", QUERY_BIN, port, safe));
	if (!out || substr(out, 0, 1) != '{')
		return null;
	try {
		return json(out);
	} catch (e) {
		return null;
	}
}

function start_daemon(port, mode) {
	let cur = read_trim(MODE_FILE);
	if (cur == 'stopping') {
		// Wait briefly for an async background stop to finish before relaunching
		for (let i = 0; i < 15; i++) {
			let rpid = read_trim(RUN_PID_FILE);
			let ralive = (rpid && int(rpid) > 0 && stat('/proc/' + int(rpid)));
			if (!ralive && !get_daemon_pid())
				break;
			system('usleep 200000 2>/dev/null || sleep 1');
		}
	}
	let pid = get_daemon_pid();
	if (pid) {
		// Already running: promote mode if transitioning auto -> manual/boot
		cur = read_trim(MODE_FILE) || 'manual';
		if (mode == 'boot' || (mode == 'manual' && cur == 'auto'))
			writefile(MODE_FILE, mode + '\n');
		writefile(TOUCH_FILE, sprintf('%d\n', time()));
		return true;
	}
	if (!stat(RUN_BIN) || !stat(DIAG_BIN))
		return false;
	writefile(MODE_FILE, mode + '\n');
	writefile(TOUCH_FILE, sprintf('%d\n', time()));
	system(sprintf('%s %d %s >/dev/null 2>&1 </dev/null &', RUN_BIN, port, mode));
	// Give daemon ~1s to bind TCP port & start DIAG stream
	system('sleep 1');
	return true;
}

function stop_daemon_async() {
	writefile(MODE_FILE, 'stopping\n');
	let rpid = read_trim(RUN_PID_FILE);
	if (rpid && int(rpid) > 0 && stat('/proc/' + int(rpid))) {
		// Signal wrapper; its trap stops efira-diagd, sends AT+GTTESTDIAG=0, and cleans up in background
		system(sprintf('kill -TERM %d 2>/dev/null', int(rpid)));
		return true;
	}
	if (get_daemon_pid()) {
		system(`(
			killall -TERM efira-diagd 2>/dev/null || true
			sleep 1
			killall -KILL efira-diagd 2>/dev/null || true
			[ -c /dev/wwan0at0 ] && ubus call at-daemon sendat '{"at_port":"/dev/wwan0at0","at_cmd":"AT+GTTESTDIAG=0","timeout":3}' >/dev/null 2>&1 || true
			rm -f /var/run/efira-diagd.mode /var/run/efira-diagd.touch /var/run/efira-diagd-run.pid
		) >/dev/null 2>&1 </dev/null &`);
	} else {
		system('rm -f /var/run/efira-diagd.mode /var/run/efira-diagd.touch /var/run/efira-diagd-run.pid');
	}
	return true;
}

function stop_daemon() {
	let rpid = read_trim(RUN_PID_FILE);
	if (rpid && int(rpid) > 0 && stat('/proc/' + int(rpid))) {
		system(sprintf('kill -TERM %d 2>/dev/null', int(rpid)));
		for (let i = 0; i < 6; i++) {
			if (!stat('/proc/' + int(rpid)))
				break;
			system('usleep 500000 2>/dev/null || sleep 1');
		}
	}
	let dpid = get_daemon_pid();
	if (dpid) {
		system('killall -TERM efira-diagd 2>/dev/null || true');
		system('sleep 1');
		if (get_daemon_pid())
			system('killall -KILL efira-diagd 2>/dev/null || true');
	}
	// Ensure AT+GTTESTDIAG=0 is cleanly sent
	if (stat('/dev/wwan0at0')) {
		ubus.call('at-daemon', 'sendat', {
			at_port: '/dev/wwan0at0',
			at_cmd: 'AT+GTTESTDIAG=0',
			timeout: 3
		});
	}
	system('rm -f /var/run/efira-diagd.mode /var/run/efira-diagd.touch /var/run/efira-diagd-run.pid');
	return true;
}

function build_diag_status(include_stats) {
	let cfg = get_diag_config();
	let pid = get_daemon_pid();
	let raw_mode = read_trim(MODE_FILE);
	let stopping = (raw_mode == 'stopping');
	let running = (pid != null) && !stopping;
	let mode = running ? (raw_mode || (cfg.enabled ? 'boot' : 'manual')) : 'stopped';
	let user_controlled = cfg.enabled || (mode == 'boot') || (mode == 'manual');

	let ver = running ? query_diag(cfg.port, '{"cmd":"version"}') : null;
	let stats = (running && include_stats) ? query_diag(cfg.port, '{"cmd":"stats","peek":true}') : null;

	// Extract concise TA & RF summary from stats when available
	let ta = null;
	if (stats && stats.ok) {
		let nr_ta = (stats.nr_ta != null) ? int(stats.nr_ta) : null;
		let lte_ta = (stats.lte_ta != null) ? int(stats.lte_ta) : null;
		let nr_arr = (type(stats.nr) == 'array') ? stats.nr : [];
		let lte_arr = (type(stats.carriers) == 'array') ? stats.carriers : [];
		let nr0 = length(nr_arr) > 0 ? nr_arr[0] : null;
		let lte0 = length(lte_arr) > 0 ? lte_arr[0] : null;

		let ta_val = null;
		let ta_tech = null;
		let ta_scs = null;
		let ta_dist_m = null;
		let ta_source = null;

		if (nr_ta != null && nr_ta >= 0 && nr_ta <= 3846) {
			ta_val = nr_ta;
			ta_tech = 'NR';
			ta_scs = (nr0 && nr0.scs) ? int(nr0.scs) : 30;
			let step = (ta_scs <= 15) ? 78.12 : ((ta_scs <= 30) ? 39.06 : 19.53);
			ta_dist_m = +(sprintf('%.1f', nr_ta * step));
			ta_source = sprintf('DIAG 0xB88A (%dkHz)', ta_scs);
		} else if (lte_ta != null && lte_ta >= 0 && lte_ta <= 1282) {
			ta_val = lte_ta;
			ta_tech = 'LTE';
			ta_scs = 15;
			ta_dist_m = +(sprintf('%.1f', lte_ta * 78.12));
			ta_source = 'DIAG 0xB168';
		}

		let has_pmi = !!(nr0 && type(nr0.pmi) == 'array' && length(nr0.pmi) > 0);
		let ri = (nr0 && nr0.ri != null) ? nr0.ri : ((lte0 && lte0.ri != null) ? lte0.ri : null);
		let cqi = (nr0 && nr0.cqi != null) ? nr0.cqi : ((lte0 && lte0.cqi0 != null) ? lte0.cqi0 : null);

		ta = {
			timing_advance: ta_val,
			ta_distance_m: ta_dist_m,
			ta_tech: ta_tech,
			ta_scs_khz: ta_scs,
			ta_source: ta_source,
			nr_ta: nr_ta,
			lte_ta: lte_ta,
			nr_rrc: stats.nr_rrc || null,
			nr_mode: stats.nr_mode || null,
			logs: stats.logs || 0,
			md: stats.md || null,
			md_lost: stats.md_lost || 0,
			serving_ri: ri,
			serving_cqi: cqi,
			beam_massive_mimo: has_pmi && (nr0 && nr0.band == 78),
			nr: nr_arr,
			lte: lte_arr,
			nr_nb: (type(stats.nr_nb) == 'array') ? stats.nr_nb : [],
			lte_nb: (type(stats.lte_nb) == 'array') ? stats.lte_nb : []
		};
	}

	return {
		ok: true,
		running: running,
		pid: pid,
		mode: mode,
		boot_enabled: cfg.enabled,
		user_controlled: user_controlled,
		port: cfg.port,
		lan_ip: get_lan_ip(),
		version: ver ? ver.version : null,
		qmi: ver ? !!ver.qmi : false,
		qcdm_present: !!stat('/dev/wwan0qcdm0'),
		qrtr_mhi_loaded: !!stat('/sys/module/qrtr_mhi'),
		ta: ta
	};
}

return {
	'gx3000.anatel': {
		diag_status: {
			call: function() {
				return build_diag_status(true);
			}
		},
		diag_manual_start: {
			call: function() {
				let cfg = get_diag_config();
				let target_mode = cfg.enabled ? 'boot' : 'manual';
				let ok = start_daemon(cfg.port, target_mode);
				let st = build_diag_status(true);
				st.ok = ok;
				return st;
			}
		},
		diag_manual_stop: {
			call: function() {
				let cfg = get_diag_config();
				if (cfg.enabled) {
					system('/etc/init.d/efira-diagd stop >/dev/null 2>&1 || true');
				}
				stop_daemon();
				return build_diag_status(false);
			}
		},
		diag_set_boot: {
			args: { enabled: false, port: 43555 },
			call: function(req) {
				let en = !!req.args.enabled;
				let port = int(req.args.port || 43555);
				if (port < 1024 || port > 65535)
					return { ok: false, error: 'Port must be between 1024 and 65535' };

				let prev = get_diag_config();
				let u = cursor();
				u.set('gx3000_diag', 'main', 'enabled', en ? '1' : '0');
				u.set('gx3000_diag', 'main', 'port', sprintf('%d', port));
				u.commit('gx3000_diag');

				let port_changed = (prev.port != port);
				if (en) {
					system('/etc/init.d/efira-diagd enable >/dev/null 2>&1 || true');
					if (port_changed || !get_daemon_pid()) {
						stop_daemon();
						system('/etc/init.d/efira-diagd start >/dev/null 2>&1 || true');
						system('sleep 1');
					} else {
						writefile(MODE_FILE, 'boot\n');
					}
				} else {
					system('/etc/init.d/efira-diagd disable >/dev/null 2>&1 || true');
					let cur_mode = read_trim(MODE_FILE);
					if (port_changed && get_daemon_pid()) {
						stop_daemon();
						start_daemon(port, 'manual');
					} else if (cur_mode == 'boot') {
						// Demote from boot -> manual? No, if user turns off boot toggle, stop procd service cleanly
						system('/etc/init.d/efira-diagd stop >/dev/null 2>&1 || true');
						stop_daemon();
					}
				}
				return build_diag_status(true);
			}
		},
		anatel_acquire: {
			call: function() {
				let cfg = get_diag_config();
				let pid = get_daemon_pid();
				let cur_mode = pid ? (read_trim(MODE_FILE) || (cfg.enabled ? 'boot' : 'manual')) : 'stopped';

				// Override rule: if enabled at boot or started manually, Anatel MUST NOT start/stop it
				if (cfg.enabled || cur_mode == 'boot' || cur_mode == 'manual') {
					let st = build_diag_status(true);
					st.owned_by_anatel = false;
					return st;
				}
				if (!pid || cur_mode == 'stopping') {
					start_daemon(cfg.port, 'auto');
				} else {
					writefile(TOUCH_FILE, sprintf('%d\n', time()));
				}
				let st = build_diag_status(true);
				st.owned_by_anatel = (st.mode == 'auto');
				return st;
			}
		},
		anatel_heartbeat: {
			call: function() {
				let pid = get_daemon_pid();
				let cur_mode = pid ? read_trim(MODE_FILE) : null;
				if (pid && cur_mode == 'auto')
					writefile(TOUCH_FILE, sprintf('%d\n', time()));
				return build_diag_status(true);
			}
		},
		anatel_release: {
			call: function() {
				let cfg = get_diag_config();
				let cur_mode = read_trim(MODE_FILE);
				// Override rule: ONLY stop if still in 'auto' mode AND boot is disabled
				if (!cfg.enabled && cur_mode == 'auto') {
					stop_daemon_async();
					return { ok: true, stopping: true };
				}
				return { ok: true, stopped: false, reason: 'Daemon is user/boot controlled' };
			}
		},
		force_ta: {
			call: function() {
				let cfg = get_diag_config();
				if (!get_daemon_pid() && !cfg.enabled)
					start_daemon(cfg.port, 'auto');
				// Background radio cycle (AT+CFUN=4 -> AT+CFUN=1 + ifdown/ifup wan_5g) so RACH 0xB88A / 0xB168 fires cleanly
				system(`(
					PIDFILE=/tmp/gx3000-force-ta.pid
					[ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE" 2>/dev/null)" 2>/dev/null && exit 0
					echo $$ > "$PIDFILE"
					ubus call at-daemon sendat '{"at_port":"/dev/wwan0at0","at_cmd":"AT+CFUN=4","timeout":5}' >/dev/null 2>&1
					sleep 2
					ubus call at-daemon sendat '{"at_port":"/dev/wwan0at0","at_cmd":"AT+CFUN=1","timeout":5}' >/dev/null 2>&1
					sleep 2
					ifdown wan_5g >/dev/null 2>&1
					sleep 1
					ifup wan_5g >/dev/null 2>&1
					rm -f "$PIDFILE"
				) >/dev/null 2>&1 &`);
				return { ok: true };
			}
		},
		get_prefs: {
			call: function() {
				let u = cursor();
				let lat_s = u.get('gx3000_anatel', 'location', 'lat');
				let lon_s = u.get('gx3000_anatel', 'location', 'lon');
				let lat = (lat_s != null && lat_s != '') ? +lat_s : null;
				let lon = (lon_s != null && lon_s != '') ? +lon_s : null;
				return { ok: true, lat: lat, lon: lon };
			}
		},
		set_location: {
			args: { lat: '', lon: '' },
			call: function(req) {
				let u = cursor();
				let lat = trim(sprintf('%s', req.args.lat ?? ''));
				let lon = trim(sprintf('%s', req.args.lon ?? ''));
				if (lat == '' || lon == '') {
					u.set('gx3000_anatel', 'location', 'lat', '');
					u.set('gx3000_anatel', 'location', 'lon', '');
				} else {
					let f_lat = +lat;
					let f_lon = +lon;
					if (f_lat < -90 || f_lat > 90 || f_lon < -180 || f_lon > 180)
						return { ok: false, error: 'Coordinates out of range' };
					u.set('gx3000_anatel', 'location', 'lat', sprintf('%.6f', f_lat));
					u.set('gx3000_anatel', 'location', 'lon', sprintf('%.6f', f_lon));
				}
				u.commit('gx3000_anatel');
				return { ok: true };
			}
		}
	}
};
