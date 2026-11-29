/**
 * Re洛克工具箱 · Web 端桥接垫片
 *
 * 把本地伴生服务 (cap-bridge) 的 HTTP/SSE 接口伪装成 window.electronAPI，
 * 使原本跑在 Electron 里的 h5 页面能在普通浏览器中正常使用。
 *
 * 同时暴露 window.CapBridge 供首页「服务状态栏」使用：
 *   - health(timeoutMs)  查询 cap-bridge 是否在运行（含 Npcap 就绪状态与运行目录）
 *   - shutdown()         退出本地伴生服务
 *   - save(filename, str) 把 JSON 保存到运行目录（cap-bridge.exe 所在目录）
 *   - downloadUrl        可选的下载链接
 */
(function () {
  "use strict";

  // 默认连本机的伴生服务（http://127.0.0.1:8765）。
  // 页面托管在你的服务器上时，桥接垫片就走本机路径，无需再配。
  // 如需自定义地址，可通过 <meta name="cap-bridge" content="..."> 或 window.CAP_BRIDGE_BASE 覆盖。
  var BASE = (function () {
    try {
      var meta = document.querySelector('meta[name="cap-bridge"]');
      if (meta && meta.content) return meta.content.replace(/\/+$/, "");
    } catch (e) {}
    if (window.CAP_BRIDGE_BASE) return String(window.CAP_BRIDGE_BASE).replace(/\/+$/, "");
    return "http://127.0.0.1:8765";
  })();
  var bytesCallback = null;
  var es = null;

  function post(path, body) {
    return fetch(BASE + path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body || {})
    }).then(function (r) {
      return r.json();
    });
  }

  function get(path) {
    return fetch(BASE + path, { cache: "no-store" }).then(function (r) {
      return r.json();
    });
  }

  function b64ToU8(b64) {
    var bin = atob(b64);
    var u8 = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  function openStream() {
    if (es) return;
    es = new EventSource(BASE + "/api/stream");
    es.onmessage = function (ev) {
      if (!bytesCallback) return;
      try {
        bytesCallback(b64ToU8(ev.data));
      } catch (e) {
        /* 忽略单包解析异常，不影响后续 */
      }
    };
    es.onerror = function () {
      // 浏览器会自动重连，这里不做处理
    };
  }

  function notify(title, body) {
    try {
      if (typeof Notification === "undefined") return;
      if (Notification.permission === "granted") {
        new Notification(title, { body: body || "" });
      } else if (Notification.permission !== "denied") {
        Notification.requestPermission().then(function (p) {
          if (p === "granted") new Notification(title, { body: body || "" });
        });
      }
    } catch (e) {}
  }

  window.electronAPI = {
    // 检测抓包环境是否就绪
    capReady: function () {
      return get("/api/health")
        .then(function (r) {
          return { ready: !!r.ready, error: r.error || "" };
        })
        .catch(function (e) {
          return { ready: false, error: "无法连接本地伴生服务：" + (e && e.message ? e.message : e) };
        });
    },

    // 枚举网卡，返回 {name, description, addresses}
    listDevices: function () {
      return get("/api/devices")
        .then(function (r) {
          return Array.isArray(r.devices) ? r.devices : [];
        })
        .catch(function () {
          return [];
        });
    },

    // 开始抓包，必须返回 {ok:true}
    startCapture: function (opts) {
      opts = opts || {};
      // 每次抓包都重连 SSE：cap-bridge 只在 SSE 连接建立时下发一次 pcap 全局头。
      // 若复用上一次抓包留下的旧连接，这次抓包会拿不到头部，导致实时解析器缺头部、
      // 全部数据解析为 0（表现为「停止后无数据 / 内存导出(liveAgg=0)」）。
      if (es) {
        es.close();
        es = null;
      }
      openStream();
      return post("/api/start", { device: opts.device || "", port: opts.port || 8195 }).catch(function (e) {
        return { ok: false, error: String((e && e.message) || e) };
      });
    },

    stopCapture: function () {
      return post("/api/stop", {}).catch(function () {
        return { ok: true };
      });
    },

    // 注册 pcap 字节流回调（只登记回调，连接在 startCapture 里按需建立）
    onPcapBytes: function (cb) {
      bytesCallback = cb;
    },

    /**
     * 只订阅「当前正在进行」的抓包流，**不 restart 抓包**。
     *
     * 给结果页用：首页负责 start/stop，结果页只想继续看数据。
     * 跳转是 location.href，首页 unload 时它的 SSE 就断了 —— 但 cap-bridge 的
     * 捕获本身不受订阅影响（`/api/stream` 是「每客户端独立队列 + 广播」，断开只是
     * 把队列移出广播集合），所以这里再挂一条 SSE 就能接着收。
     *
     * ⚠ 调用方必须**先**让引擎注册好字节回调（initLiveParser + _ensureOnPcapBytes），
     *   否则 onmessage 里 bytesCallback 还是空的，数据会被直接丢掉。
     * ⚠ 每次连接 cap-bridge 都会补发一次 pcap 全局头，正好喂给本页全新的 liveParser。
     */
    attachStream: function () {
      openStream();
      return { ok: true };
    },

    notifyCollectionComplete: function (opts) {
      opts = opts || {};
      notify("Re洛克工具箱", opts.body || "数据已收集完成");
      return post("/api/notify", { body: opts.body || "" }).catch(function () {});
    },

    // 保存 JSON 到运行目录（cap-bridge /api/save）。引擎 saveExportFile 会优先调用它。
    saveFile: function (opts) {
      opts = opts || {};
      return post("/api/save", { filename: opts.filename || "export.json", jsonStr: opts.jsonStr || "" })
        .then(function (r) {
          if (r && r.ok) return { success: true, path: r.path, canceled: false };
          return { success: false, canceled: false, error: (r && r.error) || "保存失败" };
        })
        .catch(function (e) {
          return { success: false, canceled: false, error: String((e && e.message) || e) };
        });
    }
  };

  // 注意：不要在这里提前 openStream()！
  // cap-bridge 会在每次 SSE 连接建立时先下发 pcap 全局头，而引擎的字节回调(bytesCallback)
  // 要等用户点「开始获取」、调用 onPcapBytes() 时才注册。若页面加载即连，全局头会先于回调
  // 到达而被丢弃，导致实时解析器缺头部、全部数据解析为 0（表现为「停止后无数据」）。
  // 因此 SSE 连接改由 startCapture() 按需建立；且每次抓包都会先关掉旧连接再重连，
  // 保证每一轮抓包都能重新拿到全局头（否则第二轮抓包会因复用旧连接而缺头、解析为 0）。
  console.log("[web-bridge] 已接管 window.electronAPI，伴生服务：" + BASE);

  // ---------------------------------------------------------------------------
  // CapBridge：给首页「服务状态栏」用的轻量 API
  // ---------------------------------------------------------------------------
  function getDownloadUrl() {
    try {
      var meta = document.querySelector('meta[name="cap-bridge-download"]');
      if (meta && meta.content) return meta.content;
    } catch (e) {}
    return "";
  }

  window.CapBridge = {
    base: BASE,
    downloadUrl: getDownloadUrl(),

    // 查询服务运行状态：返回 { running, ready, error, baseDir }
    //   running=true  表示 cap-bridge 正在响应（进程在跑）
    //   ready=true    表示 Npcap 驱动也已就绪，可以开始抓包
    health: function (timeoutMs) {
      var ac = new AbortController();
      var timer = setTimeout(function () { ac.abort(); }, timeoutMs || 1500);
      return fetch(BASE + "/api/health", { cache: "no-store", signal: ac.signal })
        .then(function (r) { return r.json(); })
        .then(function (j) {
          clearTimeout(timer);
          return {
            running: true,
            ready: !!(j && j.ready),
            error: (j && j.error) || "",
            baseDir: (j && j.baseDir) || "",
            engine: (j && j.engine) || "",
            npcapInstalled: (j && typeof j.npcapInstalled === "boolean") ? j.npcapInstalled : null,
            npcapDownloadUrl: (j && j.npcapDownloadUrl) || "",
            rawSocket: (j && typeof j.rawSocket === "boolean") ? j.rawSocket : null
          };
        })
        .catch(function () {
          clearTimeout(timer);
          return { running: false, ready: false, error: "", baseDir: "", engine: "", npcapInstalled: null, npcapDownloadUrl: "", rawSocket: null };
        });
    },

    // 退出本地伴生服务
    shutdown: function () {
      return post("/api/shutdown", {})
        .then(function (r) { return !!(r && r.ok !== false); })
        .catch(function () { return false; });
    },

    /**
     * 查询抓包运行状态（cap-bridge /api/status）。
     * 返回 { capturing, packets, bytes, device, port, engine, clients }；
     * 服务不可达时返回 null —— ⚠ 调用方别拿 null 当「没在抓」。
     * 用途：首页从结果页返回时，靠它确认「服务是不是真的还在抓」。
     */
    status: function () {
      // ⚠ 没有 fetch 的环境（jsdom / 极老的 WebView）里 get() 会**同步抛**，
      //   这时 .catch 还没挂上 —— 必须自己兜住，否则调用方拿到异常而不是 null。
      try {
        return get("/api/status").catch(function () { return null; });
      } catch (e) { return Promise.resolve(null); }
    },

    // 保存 JSON 到运行目录，返回 { ok, path, error }
    save: function (filename, jsonStr) {
      return post("/api/save", { filename: filename, jsonStr: jsonStr })
        .catch(function (e) { return { ok: false, error: String((e && e.message) || e) }; });
    },

    // 查询驱动安装状态，返回 { npcap: {installed, detail}, windivert: {installed, state, detail} }
    driverStatus: function () {
      return get("/api/driver/status").catch(function () { return null; });
    },

    // 安装驱动，type: "npcap" | "windivert"，返回 { ok, message, error }
    driverInstall: function (type) {
      return post("/api/driver/install", { type: type || "npcap" })
        .catch(function (e) { return { ok: false, error: String((e && e.message) || e) }; });
    },

    // 卸载驱动，type: "npcap" | "windivert"，返回 { ok, message, error }
    driverUninstall: function (type) {
      return post("/api/driver/uninstall", { type: type || "npcap" })
        .catch(function (e) { return { ok: false, error: String((e && e.message) || e) }; });
    },

    // 查询 Npcap 下载进度，返回 { state, downloaded, total, percent, error, path }
    npcapDownloadProgress: function () {
      return get("/api/npcap/download/progress").catch(function () { return null; });
    }
  };
})();
