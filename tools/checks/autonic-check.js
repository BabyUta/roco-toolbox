/**
 * 网卡自动选择检查（autonic-check）
 *
 * 需求：**电脑端服务启动成功、驱动也正常时，网页自动选中正确的网卡**。
 *
 * 实现分两端：
 *   · 服务端 `cap-bridge.py`：`_default_local_ip()` 用 UDP socket 探测「系统当前上网用的
 *     那张网卡」的本机 IP（只 connect、不发包，内核按路由表挑出口），
 *     `list_adapters()` 据此给每张网卡标 `default: true/false`。
 *     ⚠ 必须在服务端做 —— 网页拿不到本机出口 IP。
 *   · 网页 `index-ui.js`：`loadDevices()` 里 ① 用户选过的就保留；② 没选过 / 原选择失效
 *     才自动选 `default` 那张。服务端没给标记（旧版 exe）时走 `guessDeviceByHeuristic()` 兜底。
 *
 * 跑法：node autonic-check.js
 */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { ROOT, WEB } = require('./paths');

const PY = ROOT + '/cap-bridge/cap-bridge.py';

let pass = 0, fail = 0;
const ok = (c, name, extra) => {
  if (c) { pass++; console.log('  \u2713 ' + name + (extra ? '   [' + extra + ']' : '')); }
  else { fail++; console.log('  \u2717 ' + name + (extra ? '   [' + extra + ']' : '')); }
};

// ============================================================ A. 服务端
console.log('\n=== A. 服务端：能探出「哪张网卡在联网」 ===');
const py = fs.readFileSync(PY, 'utf8');
ok(/def _default_local_ip\(\)/.test(py), '有 _default_local_ip()');
ok(/SOCK_DGRAM/.test(py), '用 UDP socket 探测（只 connect、不发包）');
ok(/getsockname\(\)\[0\]/.test(py), '取 getsockname() 的本机地址');
ok(/ip != "0\.0\.0\.0"/.test(py) && /return ""/.test(py), '拿不到时返回空串（完全没网的情况）');
ok(/a\["default"\]\s*=/.test(py), 'list_adapters() 给每张网卡写 default 字段');
ok(/_default_local_ip\(\)/.test(py.slice(py.indexOf('def list_adapters'))) === true,
  'default 的判定在 list_adapters() 里生效（跟着同一份 3 秒缓存）');

// ============================================================ B. 网页源码
console.log('\n=== B. 网页：自动选择的逻辑 ===');
const ui = fs.readFileSync(WEB + '/js/index-ui.js', 'utf8');
ok(/isDefault:\s*!!d\.default/.test(ui), '读服务端的 default 标记');
ok(/guessDeviceByHeuristic/.test(ui), '有兜底推断（旧版 exe 没有 default 字段时）');
ok(/VIRTUAL_NIC_RE/.test(ui), '兜底里排除虚拟/回环/蓝牙网卡');
ok(/isPrivateV4/.test(ui), '兜底按私网 IPv4 判断');
ok(/kept = true/.test(ui), '用户手动选过的会被保留');
ok(/if \(!kept && state\.devices\.length\)/.test(ui), '只在「没选过」时才自动选');
ok(/showNicHint/.test(ui), '有提示行反馈自动选择结果');
const html = fs.readFileSync(WEB + '/index.html', 'utf8');
ok(/id="nicHint"/.test(html), 'index.html 有 #nicHint');
ok(/\.nic-hint\{/.test(fs.readFileSync(WEB + '/css/style.css', 'utf8')), 'style.css 有 .nic-hint');

// ============================================================ C. 端到端（真跑 index-ui.js）
const DATA_FILES = ['encyclopedia-patch', 'encyclopedia-fixes', 'size-weight-patch', 'size-fixes',
  'gulu-ball-names', 'glass-colors', 'egg-icons', 'topic-tasks', 'topic-skill-tasks',
  'topic-meta', 'yise-sprites'];

/**
 * 用 jsdom 真实加载页面与脚本，跑一遍 initCapEnv → loadDevices。
 * @param devices  mock 的 /api/devices 返回
 * @param preset   模拟「用户之前已经选过网卡」：把 select 预设成这个值
 */
async function runCase(devices, preset) {
  // 只取 DOM，不执行 <script>（脚本由我们按顺序手动 eval，好在中间插 mock）
  const html = fs.readFileSync(WEB + '/index.html', 'utf8').replace(/<script[\s\S]*?<\/script>/g, '');
  const vc = new VirtualConsole(); vc.on('jsdomError', () => {});
  const dom = new JSDOM(html, { url: 'https://x/', runScripts: 'outside-only', virtualConsole: vc, pretendToBeVisual: true });
  const w = dom.window;
  w.console.log = () => {}; w.console.warn = () => {};
  const load = (rel) => w.eval(fs.readFileSync(path.join(WEB, rel), 'utf8'));

  load('js/shim.js');
  load('js/engine.js');
  DATA_FILES.forEach((n) => load('data/' + n + '.js'));
  load('js/data-patch.js');

  // 换掉桥接层：绕开真实 HTTP 服务与截图环境
  w.Roco.capture.listDevices = async () => devices;
  w.Roco.capture.checkCapReady = async () => ({ ready: true });
  w.Roco.capture.isInstalled = () => true;

  const sel = w.document.getElementById('deviceSelect');
  if (preset) {   // 模拟「上一轮已经建好下拉、用户选过」的状态
    sel.innerHTML = '<option value="">点击选择网卡</option>' +
      devices.map((d) => '<option value="' + d.name + '">' + d.name + '</option>').join('');
    sel.value = preset;
  }

  load('js/index-ui.js');           // 加载即会跑 initCapEnv()
  for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 20));
  return { sel, hint: w.document.getElementById('nicHint'), doc: w.document };
}

const ETH = { name: '以太网', description: 'Realtek PCIe GbE Family Controller', addresses: ['192.168.2.2'], default: true };
const LOOP = { name: 'Loopback Pseudo-Interface 1', description: 'Loopback', addresses: ['127.0.0.1'], default: false };
const WIFI = { name: 'WLAN', description: 'Intel Wi-Fi 6 AX201', addresses: ['192.168.1.7'], default: false };

(async () => {
  console.log('\n=== C. 端到端：真跑 index-ui.js ===');

  // ① 服务端标了 default → 自动选中
  let r = await runCase([ETH, LOOP], null);
  ok(r.sel.value === '以太网', '① 服务端标了 default → 自动选中「以太网」', '当前选中: ' + JSON.stringify(r.sel.value));
  ok(r.hint && r.hint.style.display === 'block' && /已自动选中/.test(r.hint.textContent),
    '   并给出「已自动选中」提示', r.hint && r.hint.textContent.slice(0, 26));
  const opt = Array.from(r.sel.options).find((o) => o.value === '以太网');
  ok(opt && /正在上网/.test(opt.textContent), '   下拉里那张网卡带「· 正在上网」标记', opt && opt.textContent);

  // ② 用户自己选过 → 不覆盖
  r = await runCase([ETH, WIFI], 'WLAN');
  ok(r.sel.value === 'WLAN', '② 用户手动选过 WLAN → 不被自动选择覆盖', '当前选中: ' + JSON.stringify(r.sel.value));
  ok(r.hint && r.hint.style.display === 'none', '   且不弹「已自动选中」提示');

  // ③ 旧版 exe（没 default 字段）+ 只有一张私网网卡 → 兜底选中
  const ethNoFlag = { name: '以太网', description: 'Realtek PCIe GbE', addresses: ['192.168.2.2'] };
  r = await runCase([ethNoFlag, { name: 'Loopback Pseudo-Interface 1', description: 'Loopback', addresses: ['127.0.0.1'] }], null);
  ok(r.sel.value === '以太网', '③ 没有 default 字段时按地址兜底（唯一私网网卡）', '当前选中: ' + JSON.stringify(r.sel.value));
  ok(r.hint && /按地址推断/.test(r.hint.textContent), '   提示里说明是「按地址推断」（不冒充探测结果）');

  // ④ 没有 default 字段 + 多张私网网卡 → 不猜，让用户选
  r = await runCase([
    { name: '以太网', description: 'Realtek', addresses: ['192.168.2.2'] },
    { name: 'WLAN', description: 'Intel Wi-Fi', addresses: ['192.168.1.7'] }
  ], null);
  ok(r.sel.value === '', '④ 多张私网网卡 → 不乱猜（保持未选）', '当前选中: ' + JSON.stringify(r.sel.value));
  ok(r.hint && /手动选/.test(r.hint.textContent), '   并提示用户手动选', r.hint && r.hint.textContent.slice(0, 30));

  // ⑤ 只有一张网卡（连虚拟的都没有）→ 选它
  r = await runCase([{ name: '以太网', description: 'Realtek', addresses: ['192.168.2.2'] }], null);
  ok(r.sel.value === '以太网', '⑤ 只有一张网卡 → 直接选它');

  // ⑥ 一张网卡都没有（服务没起来）→ 不报错、保持空
  r = await runCase([], null);
  ok(r.sel.value === '' && r.sel.options[0].textContent === '未发现网卡', '⑥ 无网卡时不报错，提示「未发现网卡」');

  console.log('\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail ? 1 : 0);
})();
