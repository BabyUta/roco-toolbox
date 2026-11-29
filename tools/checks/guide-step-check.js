/**
 * index.html 引导步骤验收：6 步（0..5）齐全、编号连续、文本非空、结构合法。
 * 注：步骤 0 是「功能介绍（必看）」入口，后续正式步骤为 1..5。
 */
const fs = require('fs');
const { JSDOM } = require('jsdom');
const WEB = require('./paths').WEB;

let pass = 0, fail = 0;
const ok = (c, l, e) => { if (c) { pass++; console.log('  OK   ' + l + (e ? '  → ' + e : '')); } else { fail++; console.log('  FAIL ' + l + (e ? '  → ' + e : '')); } };

const html = fs.readFileSync(WEB + '/index.html', 'utf8');
const dom = new JSDOM(html);
const d = dom.window.document;

console.log('=== 引导步骤 ===');
const box = d.querySelector('.guide-box');
ok(!!box, 'guide-box 存在');
const steps = box ? Array.from(box.querySelectorAll('.guide-step')) : [];
ok(steps.length === 6, '共 6 步', steps.length + ' 步');

const nums = steps.map((s) => (s.querySelector('.step-num') || {}).textContent);
ok(nums.join(',') === '0,1,2,3,4,5', '编号连续 0..5', nums.join(','));

const texts = steps.map((s) => (s.querySelector('.step-text') || {}).textContent || '');
ok(texts.every((t) => t.trim().length > 0), '每步都有文字');
texts.forEach((t, i) => console.log('    ' + nums[i] + '. ' + t.replace(/\s+/g, ' ').trim()));

ok(/功能介绍/.test(texts[0] || ''), '第 0 步是功能介绍入口');
ok(/about\.html/.test(steps[0] ? steps[0].innerHTML : ''), '第 0 步链接到 about.html');
ok(/停止获取/.test(texts[3] || ''), '第 3 步仍提到「停止获取」（原有内容没被动）');
ok(/download\//.test(texts[4] || ''), '第 4 步仍含下载地址');
ok(texts[5] && texts[5].trim().length > 0, '第 5 步有内容', texts[5]);

console.log('\n=== 结构合法性 ===');
// 加完步骤后 .guide-box 的下一个兄弟节点应该仍是 nic-box（没把标签插错层级）
ok(box && box.nextElementSibling && box.nextElementSibling.classList.contains('nic-box'),
  'guide-box 后面仍是 nic-box（没有插错层级）',
  box && box.nextElementSibling ? box.nextElementSibling.className : '(无)');
ok(steps.every((s) => s.parentElement === box), '所有步骤都在 guide-box 里');
// 每步只应有 step-num + step-text 两个直接子元素
ok(steps.every((s) => s.children.length === 2), '每步结构都是「编号 + 文本」两个子元素',
  steps.map((s) => s.children.length).join(','));

console.log('\n' + '='.repeat(56));
console.log(fail === 0 ? '结果: 全部通过 ✔' : '结果: 有 ' + fail + ' 项失败 ✘');
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
process.exit(fail === 0 ? 0 : 1);
