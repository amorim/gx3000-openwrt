#!/usr/bin/env ucode
'use strict';

import { stat } from 'fs';
import * as ubus from 'ubus';
import * as uloop from 'uloop';

const AT_DEV = '/dev/wwan0at0';
const POLL_IDLE_MS = 1000;
const POLL_ACTIVE_MS = 400;

let ctx = null;
let last_calls = {};      // id -> { call_id, call_state, call_type, direction, is_multiparty, number }
let pcm_initialized = false;
let last_pcm_try = 0;

function log(msg) {
	system(sprintf("logger -t gx3000-voiced '%s'", replace(msg, "'", "'\\''")));
}

function at_cmd(cmd, timeout_s) {
	if (!ctx || !stat(AT_DEV))
		return '';
	let res = ctx.call('at-daemon', 'sendat', {
		at_port: AT_DEV,
		at_cmd: cmd,
		timeout: timeout_s || 2,
		owner: 'gx3000-voiced'
	});
	if (!res)
		return '';
	if (type(res.res) == 'string')
		return res.res;
	if (type(res.data) == 'string')
		return res.data;
	if (type(res.response) == 'string')
		return res.response;
	if (type(res.output) == 'string')
		return res.output;
	return sprintf('%J', res);
}

function init_modem_voice() {
	if (!stat(AT_DEV)) {
		pcm_initialized = false;
		return false;
	}
	let r1 = at_cmd('AT+GTPCMOUT=1', 2);
	let r2 = at_cmd('AT+CLIP=1', 2);
	let r3 = at_cmd('AT+CAVIMS?', 2);
	if (index(r3, '+CAVIMS: 0') >= 0)
		at_cmd('AT+CAVIMS=1', 2);
	let r4 = at_cmd('AT+CVMOD?', 2);
	if (index(r4, '+CVMOD: 3') < 0 && index(r4, 'ERROR') < 0)
		at_cmd('AT+CVMOD=3', 2);
	let ok = (index(r1, 'OK') >= 0);
	if (ok) {
		pcm_initialized = true;
		log('Modem voice initialized: GTPCMOUT=1, CLIP=1, CAVIMS=' + (index(r3, '+CAVIMS: 1') >= 0 ? '1' : 'enabled') + ', CVMOD=3');
	} else {
		log('Modem voice init returned: ' + replace(r1, /[\r\n]+/g, ' '));
	}
	return ok;
}

function map_clcc_state(st) {
	if (st == 0) return 3; // CONVERSATION
	if (st == 1) return 6; // HOLD
	if (st == 2) return 1; // ORIGINATION
	if (st == 3) return 5; // ALERTING
	if (st == 4) return 2; // INCOMING
	if (st == 5) return 7; // WAITING
	return 8;              // DISCONNECTING
}

function emit_ril_call(items) {
	if (!ctx || length(items) == 0)
		return;
	let payload = sprintf('%J', { call_info: items });
	system(sprintf("ubus send ril_call '%s' >/dev/null 2>&1", replace(payload, "'", "'\\''")));
}

function parse_clcc(raw) {
	let cur = {};
	let clean = replace(raw || '', '\r', '');
	for (let line in split(clean, '\n')) {
		let m = match(line, /^\+CLCC:\s*([0-9]+),([0-9]+),([0-9]+),([0-9]+),([0-9]+)(,"([^"]*)",[0-9]+)?/);
		if (!m) continue;
		let id = int(m[1]);
		let dir = int(m[2]);     // 0=MO, 1=MT
		let st = int(m[3]);
		let mode = int(m[4]);    // 0=VOICE, 1=DATA, 2=FAX
		let mpty = int(m[5]);
		let num = m[7] || '';
		if (mode != 0) continue; // Ignore DATA/FAX PDP contexts
		cur[id] = {
			call_id: id,
			call_state: map_clcc_state(st),
			call_type: 0,
			direction: dir + 1,
			is_multiparty: mpty,
			number: num
		};
	}
	return cur;
}

function poll_calls() {
	if (!stat(AT_DEV)) {
		pcm_initialized = false;
		return POLL_IDLE_MS;
	}
	if (!pcm_initialized) {
		let now = time();
		if ((now - last_pcm_try) >= 5) {
			last_pcm_try = now;
			init_modem_voice();
		}
	}

	let raw = at_cmd('AT+CLCC', 2);
	let cur = parse_clcc(raw);
	let events = [];

	// Ended calls
	for (let id, prev in last_calls) {
		if (!cur[id]) {
			log(sprintf('Call %s ended (was state=%d, num=%s)', id, prev.call_state, prev.number));
			push(events, {
				call_id: prev.call_id,
				call_state: 9, // END
				call_type: 0,
				direction: prev.direction,
				is_multiparty: prev.is_multiparty,
				number: prev.number
			});
		}
	}

	// New or changed calls
	for (let id, c in cur) {
		let prev = last_calls[id];
		if (!prev || prev.call_state != c.call_state || prev.number != c.number) {
			log(sprintf('Call %s state=%d dir=%d num=%s', id, c.call_state, c.direction, c.number));
			push(events, c);
		}
	}

	last_calls = cur;
	if (length(events) > 0)
		emit_ril_call(events);

	return length(keys(cur)) > 0 ? POLL_ACTIVE_MS : POLL_IDLE_MS;
}

function handle_ril_execute(msg) {
	if (!msg || !msg.cmd)
		return;
	let cmd = trim(msg.cmd);
	if (length(cmd) == 0)
		return;
	log('ril_execute: ' + cmd);

	if (substr(cmd, 0, 5) == 'dial ') {
		let num = replace(trim(substr(cmd, 5)), /[^0-9+*#,]/g, '');
		if (length(num) > 0) {
			log('Dialing: ' + num);
			let r = at_cmd('ATD' + num + ';', 3);
			log('ATD resp: ' + replace(r, /[\r\n]+/g, ' '));
			if (index(r, 'ERROR') >= 0 || index(r, 'NO CARRIER') >= 0 || index(r, 'BUSY') >= 0 || index(r, 'NO DIALTONE') >= 0) {
				log('ATD failed immediately, emitting END event');
				emit_ril_call([{
					call_id: 1,
					call_state: 9,
					call_type: 0,
					direction: 1,
					is_multiparty: 0,
					number: num
				}]);
			}
		}
	} else if (cmd == 'call_answer') {
		log('Answering incoming call');
		at_cmd('ATA', 3);
	} else if (cmd == 'call_hold') {
		log('Toggling call hold/swap');
		at_cmd('AT+CHLD=2', 3);
	}
}

uloop.init();
ctx = ubus.connect();
if (!ctx) {
	log('Failed to connect to ubus');
	exit(1);
}

ctx.publish('at_ril', {
	hangup_call: {
		call: function() {
			log('hangup_call requested');
			let r = at_cmd('AT+CHUP', 3);
			if (index(r, 'ERROR') >= 0)
				at_cmd('ATH', 3);
			return { ok: true };
		}
	},
	status: {
		call: function() {
			return {
				ok: true,
				pcm_initialized: pcm_initialized,
				calls: last_calls
			};
		}
	},
	raw_at: {
		args: { cmd: 'string' },
		call: function(req) {
			return { res: at_cmd(req.args.cmd, 3) };
		}
	}
});

ctx.listener('ril_execute', function(ev, msg) {
	handle_ril_execute(msg);
});

init_modem_voice();

let timer = null;
function schedule(ms) {
	timer = uloop.timer(ms, function() {
		let next = poll_calls();
		schedule(next);
	});
}
schedule(POLL_IDLE_MS);

log('gx3000-voiced started');
uloop.run();
