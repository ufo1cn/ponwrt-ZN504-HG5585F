'use strict';
'require view';
'require form';
'require uci';
'require fs';
'require ui';

function parseKv(text) {
	var out = {};

	(text || '').split('\n').forEach(function(line) {
		var i = line.indexOf('=');

		if (i > 0)
			out[line.slice(0, i)] = line.slice(i + 1);
	});

	return out;
}

function esc(s) {
	return String(s == null ? '' : s)
		.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

function rowByTitle(title) {
	var found = null;

	document.querySelectorAll('.cbi-value').forEach(function(row) {
		var t = row.querySelector('.cbi-value-title');

		if (!found && t && t.textContent.trim() === title)
			found = row;
	});

	return found;
}

function toggleRows(titles, show) {
	titles.forEach(function(title) {
		var row = rowByTitle(title);

		if (row)
			row.style.display = show ? '' : 'none';
	});
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('iptvscan').catch(function() { return null; }),
			uci.load('rtp2httpd').catch(function() { return null; }),
			fs.read('/tmp/iptvscan.status').catch(function() { return ''; }),
			fs.read('/etc/iptvscan-groups.db').catch(function() { return ''; }),
			fs.read('/proc/net/dev').catch(function() { return ''; }),
			fs.read('/tmp/iptvscan.cred').catch(function() { return ''; }),
			fs.read('/etc/iptvscan-names.db').catch(function() { return ''; }),
			fs.read('/etc/iptvscan-token').catch(function() { return ''; }),
			fs.read('/etc/iptvscan-ident').catch(function() { return ''; })
		]);
	},

	render: function(data) {
		var st = parseKv(data[2]);
		var db = (data[3] || '').split('\n').filter(function(l) { return l.indexOf('239.') === 0; });
		var cred = parseKv(data[5]);
		var nameMap = {};

		(data[6] || '').split('\n').forEach(function(line) {
			var i = line.indexOf(' ');

			if (i > 0)
				nameMap[line.slice(0, i).trim()] = line.slice(i + 1).trim();
		});
		var nics = (data[4] || '').split('\n').map(function(l) {
			return l.split(':')[0].trim();
		}).filter(function(n) {
			return n && n !== 'Inter-|' && n !== ' face';
		});

		var listenRaw = uci.get('rtp2httpd', 'main', 'listen');
		var listen = Array.isArray(listenRaw) ? listenRaw[0] : listenRaw;
		var port = '4022';

		if (typeof(listen) === 'string' && listen.length)
			port = listen.split(':').pop();

		var playUrl = 'http://%s:%s/playlist.m3u'.format(window.location.hostname, port);

		/* token 时间戳：后端每次换到新地址会写 /etc/iptvscan-token（epoch 秒） */
		var tokTs = parseInt((data[7] || '').trim(), 10) || 0;
		var tokTtl = parseInt(uci.get('iptvscan', 'main', 'token_ttl'), 10) || 0;
		var tokAgeMin = tokTs ? Math.max(0, Math.floor((Date.now() / 1000 - tokTs) / 60)) : -1;
		var idTs = parseInt((data[8] || '').trim(), 10) || 0;
		var idTtl = parseInt(uci.get('iptvscan', 'main', 'ident_ttl'), 10) || 30;
		var idAgeMin = idTs ? Math.max(0, Math.floor((Date.now() / 1000 - idTs) / 60)) : -1;

		var statusText, statusColor;

		if (st.state === 'running')      { statusText = _('抓包中'); statusColor = '#f0a020'; }
		else if (st.state === 'done')    { statusText = _('已完成'); statusColor = '#3c9d3c'; }
		else if (st.state === 'failed')  { statusText = _('失败');   statusColor = '#d03030'; }
		else                             { statusText = _('空闲');   statusColor = '#888'; }

		var statusHtml = '<span class="iptvscan-state" style="color:%s;font-weight:bold">%s</span>'
			.format(statusColor, statusText);

		if (st.msg)
			statusHtml += ' &nbsp;<span class="cbi-value-description">%s</span>'.format(esc(st.msg));

		statusHtml += '<div class="iptvscan-live" style="margin-top:.35em;line-height:1.6"></div>';

		var tableHtml = '<div style="max-height:22em;overflow:auto"><table class="cbi-section-table" style="width:100%">' +
			'<tr><th>' + _('组播地址') + '</th><th>' + _('端口') + '</th><th>' + _('名称') + '</th></tr>';

		if (db.length === 0)
			tableHtml += '<tr><td colspan="3">' + _('还没有频道，点下面的「立即扫描」') + '</td></tr>';
		else
			db.forEach(function(line) {
				var f = line.trim().split(/\s+/);
				var nm = nameMap[f[0]] || f[2] || '';

				tableHtml += '<tr><td>%s</td><td>%s</td><td>%s</td></tr>'
					.format(esc(f[0]), esc(f[1] || '-'), esc(nm));
			});

		tableHtml += '</table></div>';

		var m = new form.Map('iptvscan', _('IPTV 组播接入与频道扫描'),
			_('两种线路形态二选一：组播 VLAN 上能收到裸组播就走 mvlan；组播锁在机顶盒 PPPoE 会话里就让路由器接管拨号走 pppoe。选 auto 会先探测再决定。'));

		/* 使用说明：把「先点哪个、再点哪个」直接摆在页面上，不用对着按钮猜顺序 */
		var s0 = m.section(form.NamedSection, 'main', 'iptvscan', _('使用说明：按顺序点'));
		s0.anonymous = true;

		o = s0.option(form.DummyValue, '_guide', _('三种情况'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<div style="border-left:3px solid #1a73e8;background:rgba(26,115,232,.07);' +
				'padding:.6em .9em;line-height:1.85">' +
				'<div><b>' + _('一、不用机顶盒（最快，推荐）') + '</b>：' +
				_('到下面「主动扫描」区先点 ① 自动识别并填入，再点 ② 开始主动扫描；扫完到最下面「播放列表」区点 ③ 应用到播放列表。') +
				'</div>' +
				'<div><b>' + _('二、有机顶盒、能拿遥控换台') + '</b>：' +
				_('到「状态与操作」区先点 ① 自动识别并填入（线路参数），再点 ② 应用线路，最后点 ③ 开始抓包，然后逐个换台。') +
				'</div>' +
				'<div><b>' + _('三、只知道机顶盒的拨号账号') + '</b>：' +
				_('路线模式选 PPPoE 接管拨号，先点「嗅探拨号凭据」（期间把机顶盒断电重启），再点「填入 PPPoE 字段」，之后按第二条走。') +
				'</div>' +
				'<div style="color:#888">' + _('扫描只写暂存文件，不影响 rtp2httpd 正在播的表；点「应用到播放列表」才生效，旧表会自动备份成 .bak。') +
				'</div></div>';
		};

		/* 播放入口：rtp2httpd 的管理页只有配置项，这里补三个常用访问点，省得记端口 */
		var sp = m.section(form.NamedSection, 'main', 'iptvscan', _('播放入口'));
		sp.anonymous = true;

		o = sp.option(form.DummyValue, '_portal', _('rtp2httpd 页面'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			var base = playUrl.replace('/playlist.m3u', '');

			return '<a class="cbi-button cbi-button-action" style="margin-right:.6em" target="_blank" href="%s">%s</a>'
					.format(base + '/status', _('状态面板')) +
				'<a class="cbi-button cbi-button-action" style="margin-right:.6em" target="_blank" href="%s">%s</a>'
					.format(base + '/player', _('网页播放器')) +
				'<a class="cbi-button cbi-button-action" target="_blank" href="%s">%s</a>'
					.format(playUrl, _('播放列表')) +
				'<div class="cbi-value-description" style="margin-top:.4em">' +
					_('状态面板看当前谁在拉流、码率多少；网页播放器可以直接在浏览器里试台；播放列表给电视盒子和手机用。') +
				'</div>';
		};

		o = sp.option(form.Button, '_copym3u', _('播放列表地址'));
		o.inputtitle = _('复制');
		o.inputstyle = 'action';
		o.onclick = function(ev) {
			ev.preventDefault();

			var url = playUrl;

			if (window.navigator.clipboard && window.navigator.clipboard.writeText)
				window.navigator.clipboard.writeText(url).then(function() {
					ui.addNotification(null, E('p', {}, _('已复制：') + url));
				}, function() {
					window.prompt(_('手动复制'), url);
				});
			else
				window.prompt(_('手动复制'), url);
		};

		o = sp.option(form.DummyValue, '_playurl', _('当前地址'));
		o.cfgvalue = function() { return playUrl; };

		/* 单播取流：三种模式，决定 401 这类单播频道从哪来 */
		var sfeed = m.section(form.NamedSection, 'main', 'iptvscan', _('单播取流模式'));
		sfeed.anonymous = true;

		o = sfeed.option(form.DummyValue, '_feednote', _('三种模式的区别'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<div style="border-left:3px solid #3c8ac9;background:rgba(60,138,201,.10);' +
				'padding:.6em .9em;line-height:1.9">' +
				'<b>' + _('组播频道不受这里影响，永远走组播源。这里只管单播（401 广东4K 这类）。') + '</b><br>' +
				'<b>' + _('只出组播') + '</b>：' + _('最保守，单播频道不进播放列表，绝不会和机顶盒冲突。') + '<br>' +
				'<b>' + _('接管身份自己取流') + '</b>：' + _('把 br-iptv 的 MAC 换成机顶盒的、DHCP 拿它的 IP，自己向服务器取流。已实测 32 Mbps。要求机顶盒离线，它一上线 guard 立刻让路。') + '<br>' +
				'<b>' + _('旁路试取') + '</b>：' + _('不动机顶盒的 MAC 和 IP，只另配一个同网段地址，用学到的 token 试取。这条线路大概率按 MAC 绑定，试不通就只剩组播，属预期，不会影响机顶盒。') +
				'</div>';
		};

		o = sfeed.option(form.ListValue, 'feed', _('当前模式'));
		o.value('off', _('只出组播（最保守）'));
		o.value('standalone', _('接管身份自己取流（已验证）'));
		o.value('mirror', _('旁路试取（不动机顶盒）'));
		o.default = 'standalone';
		o.description = _('改完保存后点「重新生成播放列表」才会生效。');

		o = sfeed.option(form.Value, 'learn_time', _('学习时抓包秒数'),
			_('按「开始抓取」后，这段时间内让机顶盒播放一次要学的单播频道，地址和 token 就学到了。'));
		o.datatype = 'range(15,600)';
		o.default = '90';
		o.depends('feed', 'standalone');
		o.depends('feed', 'mirror');

		o = sfeed.option(form.Value, 'mirror_ip', _('旁路用的地址'),
			_('留空则自动取 IPTV 网段的 .200。这个地址必须没被别的设备占用。'));
		o.placeholder = '自动';
		o.datatype = 'ip4addr';
		o.depends('feed', 'mirror');

		o = sfeed.option(form.Button, '_learn', _('学习单播地址'));
		o.inputtitle = _('开始抓取');
		o.inputstyle = 'action';
		o.onclick = function(ev) {
			ev.preventDefault();
			return runAndReport('learn-bg', [ 'learn-bg' ], _('学习'));
		};

		o = sfeed.option(form.Button, '_fetch', _('测试取流'));
		o.inputtitle = _('测一条');
		o.inputstyle = 'action';
		o.description = _('用库里第一条地址试拉一次，看返回码和字节数。');
		o.onclick = function(ev) {
			ev.preventDefault();
			return runAndReport('fetch', [ 'fetch' ], _('取流测试'));
		};

		o = sfeed.option(form.Button, '_feedstat', _('模式状态'));
		o.inputtitle = _('查看');
		o.inputstyle = 'action';
		o.onclick = function(ev) {
			ev.preventDefault();
			return fs.exec('/usr/sbin/iptvscan', [ 'feedstat' ]).then(function(res) {
				var kv = parseKv((res && res.stdout) || '');
				var lines = [
					_('模式：') + (kv.feed || '-'),
					_('机顶盒：') + (kv.stb || '-') + _('；持有身份：') +
						(kv.held === '1' ? _('是') : _('否')),
					_('已学单播：') + (kv.learned || '0') + _(' 条'),
					kv.unicast ? _('状态：') + kv.unicast : '',
					kv.learn ? _('学习：') + kv.learn : ''
				];

				ui.addNotification(null, E('div', {}, lines.filter(function(l) {
					return l;
				}).map(function(l) { return E('p', {}, l); })));
			}).catch(function(err) {
				ui.addNotification(null, E('p', {}, _('读取失败：') +
					(err && err.message ? err.message : err)));
			});
		};

		/* 机顶盒优先：真机顶盒在线时，路由器要把借来的身份还回去 */
		var sstb = m.section(form.NamedSection, 'main', 'iptvscan', _('机顶盒优先：接管让路'));
		sstb.anonymous = true;

		o = sstb.option(form.DummyValue, '_stbnote', _('规则'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<div style="border-left:3px solid #3c9d3c;background:rgba(60,157,60,.10);' +
				'padding:.6em .9em;line-height:1.8">' +
				'<b>' + _('机顶盒正常工作优先，路由器只是替补。') + '</b><br>' +
				_('机顶盒在线时路由器不占用它的 MAC 和地址；一旦检测到它上线（端口有链路且能看到它的 MAC），10 秒内自动把借来的身份还回去——删掉 IPTV 地址和单播路由、MAC 还原、token 记录清空。') +
				'<br>' + _('让路只影响单播（401 这类），组播频道照常播放。机顶盒离线超过「等待秒数」后，才允许重新接管。') +
				'</div>';
		};

		o = sstb.option(form.Flag, 'stb_guard', _('机顶盒在线时自动让路'),
			_('关掉后路由器不会主动退出，会和机顶盒抢同一个 MAC，不建议关。'));
		o.default = '1';

		o = sstb.option(form.Value, 'stb_port', _('机顶盒接在哪个口'),
			_('判断链路状态用，机顶盒断电时这个口会掉成 NO-CARRIER。'));
		o.placeholder = 'lan2';
		o.depends('stb_guard', '1');

		o = sstb.option(form.Value, 'stb_mac', _('机顶盒 MAC'),
			_('用来在桥转发表和 ARP 表里认出它。留空就只看端口链路，判不准时按「被占用」处理（保守）。'));
		o.placeholder = '14:30:04:EF:6B:BE';
		o.datatype = 'macaddr';
		o.depends('stb_guard', '1');

		o = sstb.option(form.Value, 'stb_grace', _('机顶盒离线多久才允许接管（秒）'),
			_('防止它瞬断就被抢身份。默认 60 秒。'));
		o.datatype = 'range(0,3600)';
		o.default = '60';
		o.depends('stb_guard', '1');

		o = sstb.option(form.Button, '_stbcheck', _('当前判定'));
		o.inputtitle = _('立即检测');
		o.inputstyle = 'action';
		o.onclick = function(ev) {
			ev.preventDefault();
			return fs.exec('/usr/sbin/iptvscan', [ 'stbstat' ]).then(function(res) {
				var kv = parseKv((res && res.stdout) || '');
				var st = (kv.state === 'online') ? _('在线')
					: (kv.state === 'offline') ? _('离线') : _('不确定');

				ui.addNotification(null, E('p', {},
					_('机顶盒：') + st + _('（') + (kv.why || '-') + _('）')));
			}).catch(function(err) {
				ui.addNotification(null, E('p', {}, _('检测失败：') +
					(err && err.message ? err.message : err)));
			});
		};

		o = sstb.option(form.Button, '_takeover', _('手动接管与让路'));
		o.inputtitle = _('立即接管');
		o.inputstyle = 'action';
		o.description = _('改 MAC + 按 token 里记的地址点名要，把身份接过来。机顶盒还在线时别点。');
		o.onclick = function(ev) {
			ev.preventDefault();
			return runAndReport('takeover', [ 'takeover' ], _('接管'));
		};

		o = sstb.option(form.Button, '_stbrel', _('让路'));
		o.inputtitle = _('立即让路');
		o.inputstyle = 'action';
		o.description = _('不用等 guard，马上把借来的身份还回去。');
		o.onclick = function(ev) {
			ev.preventDefault();
			return runAndReport('release', [ 'release' ], _('让路'));
		};

		/* 单播取流的两条腿：token 会过期，借来的身份也会过期，各管一条计时 */
		var stk = m.section(form.NamedSection, 'main', 'iptvscan', _('单播取流：token 与身份续期'));
		stk.anonymous = true;

		function ttlRow(ageMin, ttl, noneMsg) {
			if (ttl <= 0)
				return '<span style="color:#3c9d3c;font-weight:bold">' + _('不过期') + '</span>' +
					'<span class="cbi-value-description"> &nbsp;%s</span>'
						.format(ageMin < 0 ? noneMsg : _('最近一次记录：%s 分钟前').format(ageMin));

			if (ageMin < 0)
				return '<span class="cbi-value-description">' + noneMsg + '</span>';

			var left = ttl - ageMin;
			var color = (left <= 0) ? '#d03030' : (left <= 5 ? '#f0a020' : '#3c9d3c');
			var txt = (left <= 0) ? _('已到期（超过 %s 分钟）').format(ttl)
				: _('还剩 %s 分钟到期').format(left);

			return '<span style="color:%s;font-weight:bold">%s</span>' +
				'<span class="cbi-value-description"> &nbsp;%s</span>'
					.format(color, txt, _('最近续期：%s 分钟前，上限 %s 分钟').format(ageMin, ttl));
		}

		o = stk.option(form.DummyValue, '_toknote', _('说明'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<div style="border-left:3px solid #f0a020;background:rgba(240,160,32,.10);' +
				'padding:.6em .9em;line-height:1.8">' +
				'<b>' + _('只有单播频道（如 401 广东4K）走这条路，组播频道不看这两个开关。') + '</b><br>' +
				_('① token：2026-12-07 实测，URL 里的 it 参数、accountinfo 的时间戳、accountinfo 里记的源 IP，服务端一个都不校验——昨天学的 URL 隔 3 小时、换 IP、改时间戳、删 it 全部仍然 200。所以 token 实际上不会过期，默认按「不过期」处理。') +
				'<br>' + _('② 身份：路由器借的是机顶盒的 MAC 和地址。这一条真的会掉：DHCP 租约 1800 秒，或者机顶盒上线触发让路。单播断流基本都是这一条没了，不是 token 失效。') +
				'<br>' + _('所以：token 计时只当记录用，身份按 30 分钟跟租约走；看到 503 先查有没有 IP 和路由。') +
				'<br>' + _('「身份常驻续租」开着时，机顶盒不在线就一直续着租约，租约到期也不会掉；机顶盒插回来一秒让路。') +
				'</div>';
		};

		o = stk.option(form.Flag, 'token_renew', _('记录 token 获取时间'),
			_('只是把「最近一次学到地址的时间」记下来，用于观察。实测 token 不会过期，所以这里不再触发任何重取动作。'));
		o.default = '1';

		o = stk.option(form.Value, 'token_ttl', _('token 按多少分钟算过期（0 = 不过期）'),
			_('默认 0。实测服务端不校验 it、时间戳和源 IP，所以不需要计时；留 0 只显示「不过期」。'));
		o.datatype = 'range(0,1440)';
		o.default = '0';
		o.depends('token_renew', '1');

		o = stk.option(form.Flag, 'hold_auto', _('身份常驻续租（机顶盒离线时一直挂着）'),
			_('开着时，机顶盒不在线就让 udhcpc 以前台方式常驻在 br-iptv 上，租约 1800 秒到期自动续，不用再手动点「接管」。机顶盒链路一回来立刻退出并让路；手工点「让路」会暂停它，直到下次手动接管。'));
		o.default = '1';

		o = stk.option(form.DummyValue, '_tokstat', _('token 状态'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return ttlRow(tokAgeMin, tokTtl,
				_('本机还没有记录过 token 获取时间（A 模式还没跑过，或还没取到过单播地址）。'));
		};

		o = stk.option(form.Flag, 'ident_renew', _('身份到期自动重取'),
			_('到期前重新申请一次 IPTV 地址（重新 DHCP/接管）。关掉后身份一掉，单播就断到机顶盒重新上线为止。'));
		o.default = '1';

		o = stk.option(form.Value, 'ident_ttl', _('身份按多少分钟算过期'),
			_('默认 30。IPTV 的 DHCP 租约是 1800 秒，正好 30 分钟，填得比租约短才有意义。'));
		o.datatype = 'range(1,1440)';
		o.default = '30';
		o.depends('ident_renew', '1');

		o = stk.option(form.DummyValue, '_idstat', _('身份状态'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return ttlRow(idAgeMin, idTtl,
				_('本机还没有记录过接管时间（A 模式还没接管过机顶盒身份）。'));
		};

		var s = m.section(form.NamedSection, 'main', 'iptvscan', _('线路与扫描设置'));
		s.anonymous = true;

		var o = s.option(form.ListValue, 'mode', _('线路模式'),
			_('mvlan=只收 VLAN 组播（不碰账号密码，最省事）；pppoe=接管 45 号 VLAN 拨号（会占用机顶盒的会话）；raw=直接用指定网卡抓'));
		o.default = 'auto';
		o.value('auto', _('自动（先试 mvlan，失败退 pppoe）'));
		o.value('mvlan', _('MVLAN 组播收流'));
		o.value('pppoe', _('PPPoE 接管拨号'));
		o.value('raw', _('直接指定网卡'));

		o = s.option(form.Value, 'pon_iface', _('PON 侧网卡'),
			_('承载 VLAN 的物理网卡，留空则自动查找挂着 45 号 VLAN 的那张网卡'));
		o.placeholder = 'eth1';

		o = s.option(form.Value, 'biz_vid', _('业务 VLAN ID'), _('IPTV 业务 VLAN，深圳电信是 45'));
		o.datatype = 'uinteger';
		o.default = '45';

		o = s.option(form.Value, 'mvlan_vid', _('组播 VLAN ID'), _('MVLAN，深圳电信是 50；这一层上才是裸组播'));
		o.datatype = 'uinteger';
		o.default = '50';

		o = s.option(form.Value, 'raw_dev', _('直接指定网卡'), _('raw 模式用，例如 pon.50 或 br-iptv'));
		o.placeholder = 'pon.50';

		o = s.option(form.Value, 'sniff_dev', _('嗅探接口'),
			_('机顶盒 PPPoE 帧经过的口，一般是桥接机顶盒的那个 br-iptv；留空自动选'));
		o.placeholder = 'br-iptv';

		o = s.option(form.Value, 'sniff_sec', _('嗅探时长（秒）'),
			_('上限。开始嗅探后在这段时间内重启机顶盒；抓到拨号报文会自动提前结束'));
		o.datatype = 'uinteger';
		o.default = '45';

		o = s.option(form.Value, 'pppoe_user', _('PPPoE 账号（IPTV）'),
			_('机顶盒里那个拨号账号，通常是装机单上的 @vod / @iptv 账号，和宽带上网的 @163.gd 不是同一个'));
		o.placeholder = 'xxxx@vod';

		o = s.option(form.Value, 'pppoe_pass', _('PPPoE 密码（IPTV）'), _('明文保存，仅本机可读'));
		o.password = true;

		o = s.option(form.Value, 'pppoe_mac', _('PPPoE 克隆 MAC'),
			_('电信按 MAC 绑定 IPTV 时填机顶盒那个 MAC；不确定就留空'));
		o.placeholder = '70:D5:1E:38:C8:80';

		o = s.option(form.Value, 'auto_probe_sec', _('自动探测时长（秒）'), _('auto 模式在 MVLAN 上等多久判断有没有组播'));
		o.datatype = 'uinteger';
		o.default = '12';

		o = s.option(form.Value, 'duration', _('抓包时长上限（秒）'),
			_('上限，不是固定时长。每个台停 2 秒的话，500 个台要 17 分钟左右，填 1800；连续 45 秒没新地址、或日志涨到 40MB 会自动收尾'));
		o.datatype = 'range(30,7200)';
		o.default = '1800';

		o = s.option(form.Value, 'm3u_path', _('扫描结果文件（暂存）'), _('扫描只写这里，不会影响 rtp2httpd 正在播的表；要生效去下面「播放列表」点应用'));
		o.default = '/www/iptv-scan.m3u';

		o = s.option(form.Flag, 'rtp2httpd_sync', _('应用线路时同步 rtp2httpd'),
			_('把 rtp2httpd 的 upstream_interface 改成实际抓包设备，切换模式下必须开'));
		o.default = '1';

		o = s.option(form.Flag, 'reload_rtp2httpd', _('生成后让 rtp2httpd 立即重读'),
			_('给主进程发 SIGHUP，不影响在线客户端'));
		o.default = '1';

		o = s.option(form.Flag, 'enabled', _('定时自动扫描'), _('按间隔自动抓包，慢慢补全频道库'));
		o.default = '0';

		o = s.option(form.Value, 'interval', _('自动扫描间隔（分钟）'), _('0 = 不自动；建议 720'));
		o.datatype = 'uinteger';
		o.default = '720';

		o = s.option(form.TextValue, 'names', _('频道名映射'), _('每行「组播IP 频道名」，例：239.77.0.166 深圳卫视超清'));
		o.rows = 6;
		o.default = '';

		var s2 = m.section(form.NamedSection, 'main', 'iptvscan', _('状态与操作'));
		s2.anonymous = true;

		o = s2.option(form.DummyValue, '_opguide', _('操作顺序'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<span class="cbi-value-description">' +
				_('① 先点「自动识别并填入」，自动读出业务 VLAN、组播 VLAN 和抓包接口（识别时请让机顶盒正在播放，或先切一个台）；② 再点「应用线路」把配置落地；③ 最后点「开始抓包」，用遥控逐个换台，每个台停 2 秒以上。') +
				'</span>';
		};

		o = s2.option(form.DummyValue, '_status', _('扫描状态'));
		o.rawhtml = true;
		o.cfgvalue = function() { return statusHtml; };

		o = s2.option(form.DummyValue, '_dev', _('当前抓包设备'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<span class="cbi-value-description">' +
				esc(uci.get('iptvscan', 'main', 'raw_dev') || _('（点「应用线路」后由后端解析）')) + '</span>';
		};

		o = s2.option(form.DummyValue, '_nics', _('本机网卡'));
		o.rawhtml = true;
		o.cfgvalue = function() { return esc(nics.join('  ')); };

		
		o = s2.option(form.DummyValue, '_count', _('已收录频道'));
		o.cfgvalue = function() { return String(db.length); };

		o = s2.option(form.DummyValue, '_table', _('频道表'));
		o.rawhtml = true;
		o.cfgvalue = function() { return tableHtml; };

		function runAndReport(cmd, args, title) {
			return fs.exec('/usr/sbin/iptvscan', args || [ cmd ]).then(function(res) {
				var txt = ((res && (res.stdout || res.stderr)) || '').trim() || _('无输出');
				ui.addNotification(null, E('p', {}, title + '：' + txt));
			}).catch(function(err) {
				ui.addNotification(null,
					E('p', {}, title + _('失败：') + (err && err.message ? err.message : err)));
			});
		}

		o = s2.option(form.Button, '_scanconf', _('线路参数'));
		o.inputtitle = _('① 自动识别并填入');
		o.inputstyle = 'action';
		o.onclick = function(ev) {
			ev.preventDefault();

			var btn = ev.currentTarget || ev.target;
			var old = btn.tagName === 'INPUT' ? btn.value : btn.textContent;

			setBtn(btn, true, _('识别中…'));

			return fs.exec('/usr/sbin/iptvscan', [ 'scanconf', '-w' ]).then(function(res) {
				var txt = ((res && (res.stdout || res.stderr)) || '').trim() || _('无输出');
				var mv = /mvlan=(\S+)/.exec(txt);
				var bz = /biz=(\S+)/.exec(txt);
				var pt = /port=(\d+)/.exec(txt);

				ui.addNotification(null, E('p', {},
					mv ? _('已识别 组播 VLAN ') + mv[1] + _('、业务 VLAN ') + (bz ? bz[1] : '?') +
						_('、端口 ') + (pt ? pt[1] : '?') : txt));
				window.setTimeout(function() { window.location.reload(); }, 1500);
			}).catch(function(err) {
				setBtn(btn, false, old);
				ui.addNotification(null, E('p', {}, _('识别失败：') +
					(err && err.message ? err.message : err)));
			});
		};

		o = s2.option(form.Button, '_probe', _('线路检测'));
		o.inputtitle = _('检测线路');
		o.inputstyle = 'action';
		o.onclick = function(ev) { ev.preventDefault(); return runAndReport('probe', [ 'probe' ], _('检测结果')); };

		o = s2.option(form.Button, '_apply', _('应用线路'));
		o.inputtitle = _('② 应用线路');
		o.inputstyle = 'apply';
		o.onclick = function(ev) { ev.preventDefault(); return runAndReport('apply', [ 'apply' ], _('已应用')); };

		o = s2.option(form.DummyValue, '_cred', _('拨号凭据嗅探结果'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			if (!cred.type || cred.type === 'NONE')
				return '<span class="cbi-value-description">' +
					_('未嗅探。PAP 认证是明文可抓；CHAP 只能拿到用户名，密码不可恢复。') + '</span>';

			var t = (cred.type === 'PAP') ? _('PAP（明文）')
				: (cred.type === 'CHAP') ? _('CHAP（仅用户名）') : _('未知');

			return '<span>%s</span>&nbsp;&nbsp;<span>user=%s</span>&nbsp;&nbsp;<span>pass=%s</span>'
				.format(esc(t), esc(cred.user || '-'), esc(cred.pass || '-'));
		};

		o = s2.option(form.Button, '_sniff', _('嗅探机顶盒拨号'));
		o.inputtitle = _('嗅探拨号凭据');
		o.inputstyle = 'action';
		o.onclick = function(ev) {
			ev.preventDefault();
			ui.addNotification(null,
				E('p', {}, _('开始监听 PPPoE，请在 45 秒内把机顶盒断电重启触发重拨；抓到报文会自动提前结束，完成后本页自动刷新。')));

			return fs.exec('/usr/sbin/iptvscan', [ 'sniff-bg' ]).then(function() {
				var check = function() {
					fs.read('/tmp/iptvscan.status').then(function(txt) {
						if (parseKv(txt).state === 'running')
							window.setTimeout(check, 2000);
						else
							window.location.reload();
					}).catch(function() { window.setTimeout(check, 2000); });
				};

				window.setTimeout(check, 2000);
			}).catch(function(err) {
				ui.addNotification(null, E('p', {}, _('启动嗅探失败：') + (err && err.message ? err.message : err)));
			});
		};

		o = s2.option(form.Button, '_usecred', _('填入凭据'));
		o.inputtitle = _('填入 PPPoE 字段');
		o.inputstyle = 'action';
		o.onclick = function(ev) {
			ev.preventDefault();
			return runAndReport('use-creds', [ 'use-creds' ], _('已填入'));
		};

		var scanCnt = 0, scanTimer = null, scanCntTimer = null;

		function setLive(html) {
			var el = document.querySelector('.iptvscan-live');

			if (el)
				el.innerHTML = html;
		}

		function setStatusSpan(text, color) {
			var el = document.querySelector('.iptvscan-state');

			if (el) {
				el.textContent = text;
				el.style.color = color;
			}
		}

		function setBtn(btn, disabled, text) {
			if (!btn)
				return;

			btn.disabled = disabled;

			if (text) {
				if (btn.tagName === 'INPUT')
					btn.value = text;
				else
					btn.textContent = text;
			}
		}

		function stopScanTimers() {
			window.clearInterval(scanTimer);
			window.clearInterval(scanCntTimer);
			scanTimer = null;
			scanCntTimer = null;
		}

		function countGroups() {
			return fs.exec('/usr/sbin/iptvscan', [ 'count' ]).then(function(res) {
				scanCnt = parseInt(String((res && res.stdout) || '0').trim(), 10) || 0;
			}).catch(function() {});
		}

		o = s2.option(form.Button, '_scan', _('立即扫描'));
		o.inputtitle = _('③ 开始抓包');
		o.inputstyle = 'apply';
		o.onclick = function(ev) {
			ev.preventDefault();

			var btn = ev.currentTarget || ev.target;
			var dur = parseInt(uci.get('iptvscan', 'main', 'duration') || '1800', 10) || 1800;
			var t0 = Date.now();
			var entered = false;

			/* 点下去就地反馈：状态改成抓包中，按钮锁住，下面开始走秒 */
			scanCnt = 0;
			setStatusSpan(_('抓包中'), '#f0a020');
			setLive('⏳ ' + _('正在启动抓包…'));
			setBtn(btn, true, _('正在启动…'));

			var paint = function() {
				var el = Math.floor((Date.now() - t0) / 1000);
				var left = Math.max(0, dur - el);

				setLive('⏳ <b>' + _('抓包中') + '</b> ' + el + ' / ' + dur + ' ' + _('秒') +
					'　·　' + _('已发现') + ' <b>' + scanCnt + '</b> ' + _('组') +
					'<div style="color:#888;margin-top:.2em">' +
					_('剩余') + ' ' + left + ' ' + _('秒') + '。' +
					_('请用机顶盒遥控逐个换台，每个台停 2 秒以上；结束后本页自动刷新。') +
					'</div>');

				setBtn(btn, true, _('抓包中…') + ' ' + el + 's');
			};

			paint();
			stopScanTimers();
			scanTimer = window.setInterval(paint, 1000);
			scanCntTimer = window.setInterval(countGroups, 5000);

			return fs.exec('/usr/sbin/iptvscan', [ 'scan-bg' ]).then(function(res) {
				var out = String((res && res.stdout) || '').trim();

				if (out !== 'started') {
					stopScanTimers();
					setStatusSpan(_('未启动'), '#d03030');
					setLive('<span style="color:#d03030">' + _('后端没有返回 started：') +
						esc(out || _('无输出')) + '</span>');
					setBtn(btn, false, _('③ 开始抓包'));
					return;
				}

				countGroups();

				var check = function() {
					fs.read('/tmp/iptvscan.status').then(function(txt) {
						var s = parseKv(txt);

						if (s.state === 'running') {
							entered = true;
							window.setTimeout(check, 1500);
							return;
						}

						if (!entered && (Date.now() - t0) < 10000) {
							window.setTimeout(check, 1500);
							return;
						}

						stopScanTimers();

						if (!entered) {
							setStatusSpan(_('未启动'), '#d03030');
							setLive('<span style="color:#d03030">' + _('10 秒内没有进入抓包状态') +
								(s.msg ? '：' + esc(s.msg) : '') + '</span>');
							setBtn(btn, false, _('③ 开始抓包'));
							return;
						}

						window.location.reload();
					}).catch(function() {
						window.setTimeout(check, 1500);
					});
				};

				window.setTimeout(check, 1000);
			}).catch(function(err) {
				stopScanTimers();
				setStatusSpan(_('空闲'), '#888');
				setLive('<span style="color:#d03030">' + _('启动抓包失败：') +
					esc(err && err.message ? err.message : err) + '</span>');
				setBtn(btn, false, _('③ 开始抓包'));
			});
		};

		var s3 = m.section(form.NamedSection, 'main', 'iptvscan', _('主动扫描（不需要机顶盒）'));
		s3.anonymous = true;

		o = s3.option(form.DummyValue, '_sweepguide', _('操作顺序'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<span class="cbi-value-description">' +
				_('① 先点「自动识别并填入」：从已有频道库和台名表推出网段与端口（扫过一次后也能识别，可以直接跳过这步）；② 再点「开始主动扫描」，全程不用动机顶盒；③ 扫完到最下面「播放列表」区点「应用到播放列表」，rtp2httpd 才会用上新表。') +
				'</span>';
		};

		o = s3.option(form.Value, 'sweep_nets', _('扫描网段'),
			_('逗号分隔的 /24 前缀，每个网段扫 1–254。深圳电信实测在这三个段里：239.77.0、239.77.1、239.253.43'));
		o.placeholder = '239.77.0,239.77.1,239.253.43';
		o.default = '239.77.0,239.77.1,239.253.43';

		o = s3.option(form.Value, 'sweep_port', _('组播端口'), _('深圳电信统一 5146'));
		o.datatype = 'uinteger';
		o.default = '5146';

		o = s3.option(form.Value, 'sweep_conc', _('并发数'),
			_('同时 join 的地址数。2–4 比较稳，开太大容易把正常流挤掉造成误判'));
		o.datatype = 'uinteger';
		o.default = '3';

		o = s3.option(form.Value, 'sweep_timeout', _('单地址超时（秒）'),
			_('有流的地址会持续送数据，2 秒足够判定；线路抖动大可以加到 3'));
		o.datatype = 'uinteger';
		o.default = '2';

		o = s3.option(form.DummyValue, '_sweepnote', _('工作原理'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<span class="cbi-value-description">' +
				_('让本机 rtp2httpd 逐个去 join 组播，HTTP 返回 200 就说明这个地址真的有流，立即写进频道库并重新生成播放列表。全程不用动机顶盒，也不用等它换台。') +
				'</span>';
		};

		o = s3.option(form.DummyValue, '_sweeplive', _('扫描进度'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<div class="iptvscan-sweep-live" style="line-height:1.6"></div>';
		};

		o = s3.option(form.Button, '_sweepconf', _('网段与端口'));
		o.inputtitle = _('① 自动识别并填入');
		o.inputstyle = 'action';
		o.onclick = function(ev) {
			ev.preventDefault();

			var btn = ev.currentTarget || ev.target;
			var old = btn.tagName === 'INPUT' ? btn.value : btn.textContent;

			setBtn(btn, true, _('识别中…'));

			return fs.exec('/usr/sbin/iptvscan', [ 'sweepconf', '-w' ]).then(function(res) {
				var txt = ((res && (res.stdout || res.stderr)) || '').trim() || _('无输出');
				var m = /nets=([^\s]*)/.exec(txt);
				var p = /port=(\d+)/.exec(txt);

				ui.addNotification(null, E('p', {},
					m ? _('已识别 ') + m[1] + _('，端口 ') + (p ? p[1] : '?') : txt));
				window.setTimeout(function() { window.location.reload(); }, 1200);
			}).catch(function(err) {
				setBtn(btn, false, old);
				ui.addNotification(null, E('p', {}, _('识别失败：') +
					(err && err.message ? err.message : err)));
			});
		};

		var swTimer = null, swCntTimer = null, swCnt = 0;

		function setSweepLive(html) {
			var el = document.querySelector('.iptvscan-sweep-live');

			if (el)
				el.innerHTML = html;
		}

		function sweepCount() {
			return fs.exec('/usr/sbin/iptvscan', [ 'sweepcount' ]).then(function(res) {
				swCnt = parseInt(String((res && res.stdout) || '0').trim(), 10) || 0;
			}).catch(function() {});
		}

		function stopSweepTimers() {
			window.clearInterval(swTimer);
			window.clearInterval(swCntTimer);
			swTimer = null;
			swCntTimer = null;
		}

		o = s3.option(form.Button, '_sweep', _('主动扫描'));
		o.inputtitle = _('② 开始主动扫描');
		o.inputstyle = 'apply';
		o.onclick = function(ev) {
			ev.preventDefault();

			var btn = ev.currentTarget || ev.target;
			var t0 = Date.now();
			var entered = false;

			swCnt = 0;
			setSweepLive('⏳ ' + _('正在启动主动扫描…'));
			setBtn(btn, true, _('正在启动…'));
			stopSweepTimers();

			var paint = function() {
				var el = Math.floor((Date.now() - t0) / 1000);

				setSweepLive('⏳ <b>' + _('主动扫描中') + '</b> ' + el + ' ' + _('秒') +
					'　·　' + _('已命中') + ' <b>' + swCnt + '</b> ' + _('组') +
					'<div style="color:#888;margin-top:.2em">' +
					_('逐个地址 join 组播，命中一个收一个；扫完本页自动刷新。') + '</div>');

				setBtn(btn, true, _('扫描中…') + ' ' + el + 's');
			};

			paint();
			swTimer = window.setInterval(paint, 1000);
			swCntTimer = window.setInterval(sweepCount, 4000);

			return fs.exec('/usr/sbin/iptvscan', [ 'sweep-bg' ]).then(function(res) {
				var out = String((res && res.stdout) || '').trim();

				if (out !== 'started') {
					stopSweepTimers();
					setSweepLive('<span style="color:#d03030">' + _('后端没有返回 started：') +
						esc(out || _('无输出')) + '</span>');
					setBtn(btn, false, _('② 开始主动扫描'));
					return;
				}

				sweepCount();

				var check = function() {
					fs.read('/tmp/iptvscan.status').then(function(txt) {
						var s = parseKv(txt);

						if (s.state === 'running') {
							entered = true;
							window.setTimeout(check, 1500);
							return;
						}

						if (!entered && (Date.now() - t0) < 15000) {
							window.setTimeout(check, 1500);
							return;
						}

						stopSweepTimers();

						if (!entered) {
							setSweepLive('<span style="color:#d03030">' + _('15 秒内没有进入扫描状态') +
								(s.msg ? '：' + esc(s.msg) : '') + '</span>');
							setBtn(btn, false, _('② 开始主动扫描'));
							return;
						}

						window.location.reload();
					}).catch(function() {
						window.setTimeout(check, 1500);
					});
				};

				window.setTimeout(check, 1000);
			}).catch(function(err) {
				stopSweepTimers();
				setSweepLive('<span style="color:#d03030">' + _('启动主动扫描失败：') +
					esc(err && err.message ? err.message : err) + '</span>');
				setBtn(btn, false, _('② 开始主动扫描'));
			});
		};

		var s4 = m.section(form.NamedSection, 'main', 'iptvscan', _('播放列表：扫描结果与生效文件'));
		s4.anonymous = true;

		o = s4.option(form.DummyValue, '_m3uguide', _('操作顺序'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<span class="cbi-value-description">' +
				_('扫描或抓包只写上面那个暂存文件，正在播的表不动。确认扫描结果条数没问题后，点「应用到播放列表」：备份旧表为 .bak，覆盖生效文件并通知 rtp2httpd 重读，几秒后新频道就能播。') +
				'</span>';
		};

		o = s4.option(form.DummyValue, '_m3usum', _('文件状态'));
		o.rawhtml = true;
		o.cfgvalue = function() {
			return '<div class="iptvscan-m3u-sum" style="line-height:1.7">' +
				_('读取中…') + '</div>';
		};

		o = s4.option(form.Button, '_publish', _('生效'));
		o.inputtitle = _('③ 应用到播放列表');
		o.inputstyle = 'apply';
		o.onclick = function(ev) {
			ev.preventDefault();

			var btn = ev.currentTarget || ev.target;
			var old = btn.tagName === 'INPUT' ? btn.value : btn.textContent;

			setBtn(btn, true, _('应用中…'));

			return fs.exec('/usr/sbin/iptvscan', [ 'publish' ]).then(function(res) {
				var txt = ((res && (res.stdout || res.stderr)) || '').trim() || _('无输出');

				ui.addNotification(null, E('p', {}, txt));
				window.setTimeout(function() { window.location.reload(); }, 1500);
			}).catch(function(err) {
				setBtn(btn, false, old);
				ui.addNotification(null, E('p', {}, _('应用失败：') +
					(err && err.message ? err.message : err)));
			});
		};

		function paintM3uSum(tryN) {
			var el = document.querySelector('.iptvscan-m3u-sum');

			if (!el) {
				if ((tryN || 0) < 25)
					window.setTimeout(function() { paintM3uSum((tryN || 0) + 1); }, 200);
				return;
			}

			fs.exec('/usr/sbin/iptvscan', [ 'm3usum' ]).then(function(res) {
				var v = parseKv(String((res && res.stdout) || ''));

				var html = '<div>' + _('扫描结果') + '：<b>' + esc(v.scan || '-') + '</b>　' +
					(v.scan_n || '0') + ' ' + _('条') + '</div>';

				if (v.live)
					html += '<div>' + _('当前生效') + '：<b>' + esc(v.live) + '</b>　' +
						(v.live_n || '0') + ' ' + _('条') + '</div>';
				else
					html += '<div>' + _('当前生效') + '：<b>' + _('未指向本地文件') + '</b></div>';

				if (v.scan === v.live)
					html += '<div style="color:#888">' + _('两边是同一个文件，扫描会直接生效；建议把扫描结果换到独立文件') + '</div>';
				else
					html += '<div style="color:#888">' + _('应用会用扫描结果覆盖生效文件，旧表备份为 .bak，并通知 rtp2httpd 重读') + '</div>';

				el.innerHTML = html;
			}).catch(function() {
				el.innerHTML = '<span style="color:#d03030">' + _('读取失败') + '</span>';
			});
		}

		var node = m.render();

		var applyMode = function() {
			var sel = rowByTitle('线路模式');
			var v = sel && sel.querySelector('select') ? sel.querySelector('select').value : 'auto';

			toggleRows([ 'PON 侧网卡', '业务 VLAN ID', '组播 VLAN ID', '自动探测时长（秒）' ], v !== 'raw' && v !== 'pppoe');
			toggleRows([ '业务 VLAN ID', '组播 VLAN ID' ], v === 'pppoe' || v === 'mvlan');
			toggleRows([ 'PPPoE 账号（IPTV）', 'PPPoE 密码（IPTV）', 'PPPoE 克隆 MAC' ], v === 'pppoe' || v === 'auto');
			toggleRows([ '直接指定网卡' ], v === 'raw');
		};

		Promise.resolve(node).then(function() {
			var selRow = rowByTitle('线路模式');
			var sel = selRow && selRow.querySelector('select');

			if (sel) {
				sel.addEventListener('change', applyMode);
				applyMode();
			}

			paintM3uSum();
			paintJob();
		});

		/* 后台任务在跑时，页面打开就接着显示进度；空闲时也写上「空闲」，别让进度区一片空白看着像卡死 */
		function paintJob() {
			fs.read('/tmp/iptvscan.status').then(function(txt) {
				var st = parseKv(txt) || {};

				if (st.state !== 'running') {
					var tail = st.msg ? _('上次：') + esc(st.msg) : _('这台设备还没跑过扫描或抓包');
					var idle = '<span style="color:#888">' + _('空闲') + '　' + tail + '</span>';

					setLive(idle);
					setSweepLive(idle);
					return;
				}

				var tick = function() {
					fs.read('/tmp/iptvscan.status').then(function(t2) {
						var s = parseKv(t2) || {};
						var msg = s.msg || _('进行中');
						var html = '⏳ <b>' + _('后台任务进行中') + '</b>　' + esc(msg) +
							'<div style="color:#888;margin-top:.2em">' +
							_('进度每 2 秒自动更新；任务结束后本页自动重载并显示结果。') + '</div>';

						if (/主动扫描|已扫 /.test(msg))
							setSweepLive(html);
						if (!/主动扫描|已扫 /.test(msg) || /抓包|已见/.test(msg))
							setLive(html);

						if (s.state === 'running')
							window.setTimeout(tick, 2000);
						else
							window.location.reload();
					}).catch(function() {
						window.setTimeout(tick, 3000);
					});
				};

				tick();
			}).catch(function() {});
		}

		return node;
	}
});
