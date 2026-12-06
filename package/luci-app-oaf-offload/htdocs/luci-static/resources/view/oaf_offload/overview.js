'use strict';
'require view';
'require rpc';
'require ui';

var callStatus = rpc.declare({
	object: 'luci.oaf_offload',
	method: 'status',
	expect: {}
});

var callSetAuto = rpc.declare({
	object: 'luci.oaf_offload',
	method: 'set_auto',
	params: [ 'disable', 'restore' ],
	expect: {}
});

var callApply = rpc.declare({
	object: 'luci.oaf_offload',
	method: 'apply',
	params: [ 'action' ],
	expect: {}
});

function esc(s) {
	return String(s == null ? '' : s)
		.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

function on(v) {
	return (v == '1' || v == 1 || v === true);
}

function errText(code) {
	if (code == 'no-config')
		return _('缺少 /etc/config/appfilter，请先安装 OpenAppFilter（open-app-filter）。');
	if (code == 'commit-failed')
		return _('写入配置失败，可能是存储空间不足或配置被锁定。');
	return code || _('未知错误');
}

return view.extend({
	load: function() {
		return L.resolveDefault(callStatus(), {});
	},

	render: function(st) {
		st = st || {};

		var missing = (st.installed !== true);
		var noConfig = (st.config !== true);

		function badge(text, color) {
			return E('span', { 'style': 'color:%s;font-weight:bold'.format(color) }, text);
		}

		function statusRow(label, value) {
			return E('div', { 'style': 'display:flex;gap:.8em;line-height:2' }, [
				E('span', { 'style': 'color:#888;min-width:11em' }, label),
				E('span', {}, value)
			]);
		}

		var statusBox = E('div', {}, [
			statusRow(_('卸载状态（flow_offloading）'),
				on(st.flow_offloading) ? badge(_('已开启'), '#3c9d3c') : badge(_('已关闭'), '#888')),
			statusRow(_('硬件卸载（flow_offloading_hw）'),
				on(st.flow_offloading_hw) ? badge(_('已开启'), '#3c9d3c') : badge(_('已关闭'), '#888')),
			statusRow(_('FullCone NAT'),
				on(st.fullcone) ? badge(_('已开启'), '#3c9d3c') : badge(_('已关闭'), '#888')),
			statusRow(_('OAF 服务（oafd）'),
				st.running ? badge(_('运行中'), '#3c9d3c') : badge(_('未运行'), '#888')),
			statusRow(_('已保存原始设置'),
				st.saved ? _('是，可一键恢复') : _('否（还没有关闭过卸载）'))
		]);

		var warn = (missing || noConfig)
			? E('div', { 'style': 'color:#d03030;margin:.2em 0 1em' },
				missing
					? _('没有找到 /usr/bin/oaf-offload，open-app-filter 还没装。装好之后这里才会显示可编辑的开关和手动按钮；当前状态仍可正常查看。')
					: _('没有找到 /etc/config/appfilter，开关暂时不能保存。open-app-filter 装好后会自动生成。'))
			: '';

		var cbDisable = E('input', {
			'type': 'checkbox',
			'disabled': (noConfig || missing) ? '' : null,
			'checked': on(st.auto_disable) ? '' : null
		});

		var cbRestore = E('input', {
			'type': 'checkbox',
			'disabled': (noConfig || missing) ? '' : null,
			'checked': on(st.auto_restore) ? '' : null
		});

		function checkRow(box, title, desc) {
			return E('div', { 'style': 'margin:.4em 0' }, [
				E('label', { 'style': 'display:flex;gap:.6em;align-items:center;cursor:pointer' }, [
					box,
					E('strong', {}, title)
				]),
				E('div', { 'style': 'color:#888;margin-left:1.6em' }, desc)
			]);
		}

		var saveBtn = E('button', {
			'class': 'cbi-button cbi-button-apply',
			'disabled': (noConfig || missing) ? '' : null,
			'click': ui.createHandlerFn(this, function() {
				saveBtn.disabled = true;

				return callSetAuto(cbDisable.checked ? '1' : '0', cbRestore.checked ? '1' : '0')
					.then(function(res) {
						if (!res || res.ok !== true)
							throw new Error(errText(res && res.error));

						ui.addNotification(null, E('p', {}, _('已保存，下次服务启动/停止时按新设置执行。')));
						window.setTimeout(function() { window.location.reload(); }, 800);
					})
					.catch(function(err) {
						saveBtn.disabled = false;
						ui.addNotification(null,
							E('p', {}, _('保存失败：') + (err && err.message ? err.message : err)));
					});
			})
		}, _('保存设置'));

		function manualButton(title, action, question) {
			return E('button', {
				'class': 'cbi-button cbi-button-action',
				'disabled': missing ? '' : null,
				'click': ui.createHandlerFn(this, function(ev) {
					if (!window.confirm(question))
						return;

					ev.currentTarget.disabled = true;

					return callApply(action).then(function(res) {
						if (!res || res.ok !== true)
							throw new Error(errText(res && res.error));

						ui.addNotification(null, E('p', {}, _('已执行：') + title));
						window.setTimeout(function() { window.location.reload(); }, 800);
					}).catch(function(err) {
						ev.currentTarget.disabled = false;
						ui.addNotification(null,
							E('p', {}, _('执行失败：') + (err && err.message ? err.message : err)));
					});
				})
			}, title);
		}

		// 新版「家长控制」界面（luci-app-oaf）自带关闭硬件加速（fwx.advanced.disable_hnat），
		// 它走 /usr/bin/hnat.sh 把 firewall 三个卸载值写 0 且不保存原值、不恢复，
		// 和本页的自动让路是同一件事的两套实现，同时开容易互相覆盖。
		var hnatHint = '';
		if (st.ui_oaf) {
			hnatHint = on(st.disable_hnat)
				? E('div', { 'style': 'color:#d08a00;border-left:3px solid #d08a00;padding:.5em .8em;margin:.2em 0 .8em;background:rgba(208,138,0,.08)' }, [
					E('strong', {}, _('两套机制都开着：') + ' '),
					_('「家长控制」界面的关闭硬件加速已启用（fwx.advanced.disable_hnat=1），它保存时会把防火墙卸载写 0 却不恢复，和本页的自动让路会互相覆盖。建议只留一套：要么关掉下面的「OAF 启动时关闭卸载」交给家长控制，要么把家长控制里的 disable_hnat 关掉、由本页统一管理。')
				])
				: E('div', { 'style': 'color:#888;margin:.2em 0 .8em' },
					_('检测到「家长控制」界面（luci-app-oaf）。它也能关闭硬件加速（fwx.advanced.disable_hnat，当前为关闭），两套不要同时开。'));
		}

		return E([], [
			warn,
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, _('当前状态')),
				statusBox
			]),
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, _('自动让路')),
				hnatHint,
				E('p', { 'class': 'cbi-section-descr' },
					_('由 /etc/init.d/appfilter 读取：服务启动时调用 oaf-offload on 并把原设置存下来，停止时按需写回。')),
				checkRow(cbDisable, _('OAF 启动时关闭卸载'),
					_('不关掉的话，硬件卸载会把流量直接转走，OAF 看不到连接。')),
				checkRow(cbRestore, _('OAF 停止时恢复卸载'),
					_('关掉就只能手动恢复，适合你自己在别处控制卸载的情况。')),
				E('div', { 'style': 'margin-top:1em' }, saveBtn)
			]),
			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, _('手动操作')),
				E('p', { 'class': 'cbi-section-descr' },
					_('立刻切换一次，不等服务重启。关闭后转发走 CPU，吞吐会下降；恢复会把保存的原值写回防火墙。')),
				E('div', { 'style': 'display:flex;gap:.8em;flex-wrap:wrap' }, [
					manualButton(_('立即关闭卸载'), 'on',
						_('现在关闭流卸载和硬件卸载，并把当前设置存下来？')),
					manualButton(_('恢复原始设置'), 'restore',
						_('把之前保存的流卸载/硬件卸载设置写回？'))
				])
			])
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});