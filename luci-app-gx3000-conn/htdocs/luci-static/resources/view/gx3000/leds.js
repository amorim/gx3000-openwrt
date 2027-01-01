'use strict';
'require view';
'require form';
'require rpc';
'require uci';

var callReloadLedd = rpc.declare({
	object: 'gx3000.conn',
	method: 'reload_leds',
	expect: {}
});

function addColorChoices(o) {
	o.value('white', _('White'));
	o.value('amber', _('Amber'));
	o.value('yellow', _('Yellow'));
	o.value('red', _('Red'));
	o.value('green', _('Green'));
	o.value('blue', _('Blue'));
	o.value('cyan', _('Cyan'));
	o.value('purple', _('Purple'));
	o.value('off', _('Off'));
	o.editable = true;
	o.datatype = 'or(string,rangelength(1,16))';
}

function addEffectChoices(o) {
	o.value('solid', _('Solid'));
	o.value('blink_slow', _('Blink (Slow)'));
	o.value('blink_fast', _('Blink (Fast)'));
	o.value('off', _('Off'));
}

return view.extend({
	render: function() {
		var m, s, o;

		m = new form.Map('gx3000_leds', _('GX3000 Front LEDs'),
			_('Configure the front panel status RGB LED and automatic icon indicators (5G, 4G, Wi-Fi). Custom hex colors like #FF8800 are also accepted in color fields.'));

		s = m.section(form.NamedSection, 'global', 'leds', _('General Settings'));
		s.anonymous = false;
		s.addremove = false;

		o = s.option(form.Flag, 'enabled', _('Enable Front LEDs'),
			_('Master switch for the AW9523B front panel LED controller.'));
		o.default = '1';
		o.rmempty = false;

		o = s.option(form.Value, 'brightness', _('Brightness (%)'),
			_('Master LED brightness from 5% to 100%.'));
		o.datatype = 'range(5,100)';
		o.default = '75';
		o.rmempty = false;

		o = s.option(form.Flag, 'front_icons', _('Automatic Front Icon LEDs (5G / 4G / Wi-Fi)'),
			_('Automatically indicate active 5G/4G radio signal and Wi-Fi status on the top icon LEDs.'));
		o.default = '1';
		o.rmempty = false;

		s = m.section(form.NamedSection, 'status', 'rgb', _('Bottom RGB Status LED'));
		s.anonymous = false;
		s.addremove = false;

		o = s.option(form.ListValue, 'mode', _('Operating Mode'),
			_('Choose automatic Multi-WAN status indication, a fixed color/effect, off, or manual OpenWrt LED triggers (System → LED Configuration).'));
		o.value('auto', _('Auto (Multi-WAN Connection Status)'));
		o.value('fixed', _('Fixed Color / Effect'));
		o.value('manual', _('Manual (Standard OpenWrt LED Triggers)'));
		o.value('off', _('Off'));
		o.default = 'auto';
		o.rmempty = false;

		/* Auto mode states */
		o = s.option(form.ListValue, 'primary_color', _('Primary WAN Online — Color'),
			_('Shown when the preferred WAN link is online (e.g. Wired WAN on Prefer WAN, or 5G on Prefer 5G).'));
		addColorChoices(o);
		o.default = 'white';
		o.depends('mode', 'auto');

		o = s.option(form.ListValue, 'primary_effect', _('Primary WAN Online — Effect'));
		addEffectChoices(o);
		o.default = 'solid';
		o.depends('mode', 'auto');

		o = s.option(form.ListValue, 'secondary_color', _('Secondary / Fallback Link — Color'),
			_('Shown when connected to the internet via the fallback WAN link.'));
		addColorChoices(o);
		o.default = 'amber';
		o.depends('mode', 'auto');

		o = s.option(form.ListValue, 'secondary_effect', _('Secondary / Fallback Link — Effect'));
		addEffectChoices(o);
		o.default = 'solid';
		o.depends('mode', 'auto');

		o = s.option(form.ListValue, 'connecting_color', _('Connecting / Recovering — Color'),
			_('Shown while attempting to establish or recover an internet connection.'));
		addColorChoices(o);
		o.default = 'amber';
		o.depends('mode', 'auto');

		o = s.option(form.ListValue, 'connecting_effect', _('Connecting / Recovering — Effect'));
		addEffectChoices(o);
		o.default = 'blink_fast';
		o.depends('mode', 'auto');

		o = s.option(form.ListValue, 'offline_color', _('Offline / No Internet — Color'),
			_('Shown when no WAN link has internet connectivity.'));
		addColorChoices(o);
		o.default = 'red';
		o.depends('mode', 'auto');

		o = s.option(form.ListValue, 'offline_effect', _('Offline / No Internet — Effect'));
		addEffectChoices(o);
		o.default = 'solid';
		o.depends('mode', 'auto');

		/* Fixed mode */
		o = s.option(form.ListValue, 'fixed_color', _('Fixed Color'),
			_('Preset color or custom hex (#RRGGBB).'));
		addColorChoices(o);
		o.default = 'white';
		o.depends('mode', 'fixed');

		o = s.option(form.ListValue, 'fixed_effect', _('Fixed Effect'));
		addEffectChoices(o);
		o.default = 'solid';
		o.depends('mode', 'fixed');

		return m.render();
	},

	handleSaveApply: function(ev, mode) {
		return this.handleSave(ev).then(function() {
			return uci.apply();
		}).then(function() {
			return callReloadLedd().catch(function() {});
		});
	}
});
