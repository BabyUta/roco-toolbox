/**
 * 安卓端手机 UI 适配开关（PC 浏览器下自动静默）
 *
 * 【作用】
 *   只做一件事：在**安卓 App 里**给页面挂上 `css/android-mobile.css`。
 *   首页（index.html）和结果页（result.html）都会引入这个文件。
 *
 * 【什么时候需要动它】
 *   · 改手机端的样式 → 改 `css/android-mobile.css`，**并把下面的 `?v=` 一起改掉**
 *     （WebView 会缓存旧样式，不换版本号不生效）
 *   · 要加别的「只有手机端才做」的事 → 加在这里，
 *     注意开头有 `if (!window.RocoNative) return;`，PC 端不会往下走
 *
 * 【为什么不把样式直接写进两个 HTML】
 *   PC 端不该加载这套「手机优先」的覆盖样式，而 CSS 没法条件加载，
 *   所以用这个几行的脚本当开关，样式本身仍然留在可读的 .css 文件里。
 */
(function () {
  "use strict";

  if (!window.RocoNative) return;   // 非安卓环境：什么都不做

  // 带版本号，避免 WebView 缓存旧样式（改了 android-mobile.css 记得同步改这里）
  var href = "./css/android-mobile.css?v=2026101501";

  // 避免重复注入（例如页面被重复加载脚本时）
  var exists = document.querySelector('link[data-android-mobile="1"]');
  if (exists) return;

  var link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  link.setAttribute("data-android-mobile", "1");
  (document.head || document.documentElement).appendChild(link);

  console.log("[android-mobile] 已注入手机端适配样式");
})();
