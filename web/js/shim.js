/**
 * Re洛克工具箱 · 垫片（挂在 window 上的几个小工具）
 *
 * 【作用】
 *   给引擎和界面提供浏览器端的基础能力，全部挂在 window 上：
 *     window.RocoToast      轻提示（浮层，约 2.2 秒自动消失）
 *     window.RocoStorage    键值存储（localStorage，自动 JSON 编解码）
 *     window.RocoBigStore   大对象存储（IndexedDB，放超大导出）
 *     window.RocoClipboard  复制到剪贴板
 *     window.RocoConfirm    确认弹窗（Promise 风格）
 *     window.RocoAlert      只有一个「知道了」的提示框
 *
 * 【什么时候需要动它】
 *   这是工具文件不是数据文件，**平时不用改**。
 *   只有「引擎要跟宿主环境打交道」时才在这里补方法，补完记得两件事：
 *     · 把新方法挂到对应对象上（见文件里的 window.xxx = ...）
 *     · ⚠ 本文件必须在 engine.js **之前**加载（引擎内部会调 window.RocoToast）
 *
 * 【存储有两条路，别用错】
 *   · 普通键（PARSED_*、界面偏好之类）→ RocoStorage，走 JSON 编解码
 *   · EXPORT_JSON 这种「本身已经是 JSON 字符串的大对象」→ setExport / getExport，
 *     或 RocoBigStore。直接 set 会被二次编码撑大体积，撞上 localStorage 的 ~5MB 配额。
 */
(function () {
  "use strict";

  // ---------- Toast ----------
  function toast(title, icon) {
    if (!title) return;
    var el = document.getElementById("__roco_toast__");
    if (!el) {
      el = document.createElement("div");
      el.id = "__roco_toast__";
      el.style.cssText = [
        "position:fixed", "left:50%", "bottom:18%", "transform:translateX(-50%)",
        "z-index:2147483646", "max-width:76%",
        "padding:10px 16px", "border-radius:10px",
        "background:rgba(15,23,42,0.86)", "color:#fff",
        "font:13px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',system-ui,sans-serif",
        "text-align:center", "opacity:0", "transition:opacity .18s",
        "pointer-events:none", "box-shadow:0 4px 16px rgba(0,0,0,.2)"
      ].join(";");
      document.body.appendChild(el);
    }
    el.textContent = title;
    el.style.opacity = "1";
    if (el.__t) clearTimeout(el.__t);
    el.__t = setTimeout(function () { el.style.opacity = "0"; }, 2200);
  }
  window.RocoToast = toast;

  // ---------- 存储（localStorage 键值） ----------
  // 约定：set / get 会**明确返回成功或失败**，调用方要判返回值 —— 别当成不会失败。
  //   原因：localStorage 配额约 5MB，超了就写不进去；静默失败会让用户导入了数据却
  //   刷新后全空。所以 index-ui 的关键路径会检查返回值、失败时另想办法兜底。
  //
  // 默认行为：set / get 对值做 JSON.stringify / JSON.parse，适用于 PARSED_* 等普通键。
  // 例外：EXPORT_JSON 本身就是 JSON 字符串的大对象 —— 走 setExport / getExport 这对
  //   专门方法，原文存原文取，避免二次编码把体积翻倍、撞配额。
  window.RocoStorage = {
    get: function (key) {
      try {
        var r = localStorage.getItem(key);
        return r == null ? null : JSON.parse(r);
      } catch (e) {
        console.warn("[RocoStorage.get]", key, e && e.message);
        return null;
      }
    },
    set: function (key, val) {
      try {
        localStorage.setItem(key, JSON.stringify(val));
        return { ok: true };
      } catch (e) {
        var sz = -1;
        try { sz = JSON.stringify(val).length; } catch (_) {}
        console.error("[RocoStorage.set FAIL]", key, "size~" + sz, e && e.name, e && e.message);
        return { ok: false, error: e, size: sz };
      }
    },
    remove: function (key) {
      try { localStorage.removeItem(key); return { ok: true }; } catch (e) { return { ok: false, error: e }; }
    },
    // 存 EXPORT_JSON 这种「已经是 JSON 字符串」用这一对：原文落盘/原文读取，避免二次编码膨胀体积
    getExport: function (key) {
      try {
        var r = localStorage.getItem(key);
        return r == null ? null : r;
      } catch (e) { console.warn("[RocoStorage.getExport]", key, e && e.message); return null; }
    },
    setExport: function (key, jsonString) {
      try {
        localStorage.setItem(key, jsonString);
        return { ok: true, size: jsonString.length };
      } catch (e) {
        console.error("[RocoStorage.setExport FAIL]", key, "size=" + (typeof jsonString === "string" ? jsonString.length : -1), e && e.name);
        return { ok: false, error: e, size: typeof jsonString === "string" ? jsonString.length : -1 };
      }
    },
    getRaw: function (key) {
      try { return { ok: true, value: localStorage.getItem(key) }; }
      catch (e) { return { ok: false, error: e }; }
    }
  };

  // ---------- 大对象存储（IndexedDB） ----------
  // 什么时候用它：localStorage 配额只有 ~5MB，一份完整导出可能 8MB+，
  //   写不进去就会「导入成功、一刷新全空」。IndexedDB 配额大得多，
  //   拿来兜底存超大导出，保证刷新后数据还在。
  // 只存一个键：完整的导出 JSON 原文。
  (function () {
    var DB_NAME = "roco_toolbox";
    var STORE = "export";
    var KEY = "EXPORT_JSON";
    var VER = 1;
    var hasIDB = typeof indexedDB !== "undefined" && indexedDB !== null;

    function openDB() {
      return new Promise(function (resolve, reject) {
        if (!hasIDB) { reject(new Error("IndexedDB 不可用")); return; }
        var req;
        try { req = indexedDB.open(DB_NAME, VER); }
        catch (e) { reject(e); return; }
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { reject(req.error || new Error("打开 IndexedDB 失败")); };
        req.onblocked = function () { reject(new Error("IndexedDB 被其它标签页阻塞")); };
      });
    }

    function txDone(tx) {
      return new Promise(function (resolve, reject) {
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error || new Error("IndexedDB 事务失败")); };
        tx.onabort = function () { reject(tx.error || new Error("IndexedDB 事务中止")); };
      });
    }

    window.RocoBigStore = {
      available: hasIDB,
      save: function (jsonString) {
        if (!hasIDB) return Promise.resolve({ ok: false, error: "IndexedDB 不可用" });
        return openDB().then(function (db) {
          var tx = db.transaction(STORE, "readwrite");
          tx.objectStore(STORE).put(jsonString, KEY);
          return txDone(tx).then(function () { return { ok: true, size: jsonString.length }; });
        }).catch(function (e) {
          console.error("[RocoBigStore.save FAIL]", e && e.message);
          return { ok: false, error: e };
        });
      },
      load: function () {
        if (!hasIDB) return Promise.resolve(null);
        return openDB().then(function (db) {
          return new Promise(function (resolve, reject) {
            var tx = db.transaction(STORE, "readonly");
            var req = tx.objectStore(STORE).get(KEY);
            req.onsuccess = function () { resolve(req.result || null); };
            req.onerror = function () { reject(req.error || new Error("IndexedDB 读取失败")); };
          });
        }).catch(function (e) {
          console.warn("[RocoBigStore.load FAIL]", e && e.message);
          return null;
        });
      },
      clear: function () {
        if (!hasIDB) return Promise.resolve({ ok: false });
        return openDB().then(function (db) {
          var tx = db.transaction(STORE, "readwrite");
          tx.objectStore(STORE).delete(KEY);
          return txDone(tx).then(function () { return { ok: true }; });
        }).catch(function () { return { ok: false }; });
      },
      // localStorage 里与导出相关的键 —— 可能残留上一次 / 写了一半的数据。
      // 清理时必须连这些一起删，否则 result 页可能先读到旧导出。
      // ⚠ EXPORT_SUMMARY 是那份「几十字节的小摘要」（首页按钮报数用），也要清；
      //   调用方（capture-session.persistExport）是**清完再写**，所以不会被误清。
      LOCAL_KEYS: ["EXPORT_JSON", "EXPORT_SUMMARY", "PLAYER_INFO", "PARSED_PETS_LIST", "PARSED_BOXES_LIST",
        "PARSED_EGGS_LIST", "PARSED_HANDBOOKS_LIST", "PARSED_FRUITS_LIST",
        "PARSED_FASHIONS_LIST", "PARSED_GULU_INVENTORY", "PARSED_TOPICS_MAP"],
      clearLocal: function () {
        var self = this;
        (self.LOCAL_KEYS || []).forEach(function (k) {
          try { localStorage.removeItem(k); } catch (_) {}
        });
      }
    };
  })();

  // ---------- 剪贴板 ----------
  window.RocoClipboard = function (text) {
    return new Promise(function (resolve) {
      function done() { toast("已复制到剪贴板", "none"); resolve(true); }
      function fail() { toast("复制失败，请手动长按复制", "none"); resolve(false); }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(done).catch(fail);
      } else {
        var ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;opacity:0";
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand("copy"); done(); } catch (e) { fail(); }
        document.body.removeChild(ta);
      }
    });
  };

  // ---------- 确认弹窗 ----------
  // opts: { title, content, confirmText, cancelText, onConfirm, onCancel }
  window.RocoConfirm = function (opts) {
    opts = opts || {};
    var overlay = document.createElement("div");
    overlay.className = "roco-modal-overlay";
    overlay.style.cssText = "position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(15,23,42,.6);display:flex;align-items:center;justify-content:center;padding:20px;z-index:2147483647;";
    overlay.innerHTML =
      '<div style="background:#fff;width:100%;max-width:300px;border-radius:14px;padding:20px;box-sizing:border-box;">' +
      '<div style="font-size:17px;font-weight:800;color:#0f172a;text-align:center;">' + esc(opts.title || "提示") + '</div>' +
      '<div style="font-size:13px;color:#475569;text-align:center;margin-top:10px;line-height:1.6;white-space:pre-line;">' + esc(opts.content || "") + '</div>' +
      '<div style="display:flex;gap:10px;margin-top:18px;">' +
      (opts.cancelText !== null && opts.cancelText !== "" ?
        '<button class="roco-btn-cancel" style="flex:1;background:#f1f5f9;color:#334155;border:1px solid #e2e8f0;border-radius:10px;padding:11px;font-size:14px;font-weight:600;">' + esc(opts.cancelText || "取消") + '</button>' : '') +
      '<button class="roco-btn-confirm" style="flex:1;background:linear-gradient(135deg,#3b82f6,#2563eb);color:#fff;border:none;border-radius:10px;padding:11px;font-size:14px;font-weight:700;">' + esc(opts.confirmText || "确定") + '</button>' +
      '</div></div>';
    function close() { document.body.removeChild(overlay); }
    overlay.addEventListener("click", function (e) {
      if (e.target === overlay && opts.onCancel !== undefined) { close(); opts.onCancel(); }
    });
    var cancelBtn = overlay.querySelector(".roco-btn-cancel");
    var okBtn = overlay.querySelector(".roco-btn-confirm");
    if (cancelBtn) cancelBtn.addEventListener("click", function () { close(); if (opts.onCancel) opts.onCancel(); });
    okBtn.addEventListener("click", function () { close(); if (opts.onConfirm) opts.onConfirm(); });
    document.body.appendChild(overlay);
  };

  window.RocoAlert = function (opts) {
    opts = opts || {};
    window.RocoConfirm({
      title: opts.title, content: opts.content, confirmText: opts.confirmText || "知道了",
      cancelText: null, onConfirm: opts.onConfirm
    });
  };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
})();
