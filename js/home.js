/*
 * Find_OP · 串台页逻辑（pages/home.html）
 * 1) 接收子页面 Careland/careland.html 推送的消息，解码出 K 码，填入只读的"坐标代码"框；
 * 2) 勾选承诺后按钮才可用；
 * 3) 点击发件：从 IndexedDB（find-op/opid）取出二维码里的 public key，
 *    以 EmailJS 模板变量 location_code 提交工单。
 * 本页只负责上述三段，不做任何其它业务。
 */
(function () {
    'use strict';

    /* ---------------- 常量 ---------------- */

    var CONFIG_URL        = '../EmailJS/emailjs.config.json';  /* 两个 ID 的配置文件 */
    var FALLBACK_SERVICE  = 'service_x43glhs';                 /* 配置读不到时的兜底 service_id */
    var FALLBACK_TEMPLATE = 'template_x20xttb';                /* 配置读不到时的兜底 template_id */

    var DB_NAME    = 'find-op';   /* 与扫码页共用的库 */
    var DB_VERSION = 1;
    var STORE_NAME = 'opid';
    var FIELD      = 'opid';      /* 二维码里 ?opid= 之后那串，即 EmailJS public key */

    var KCODE_PATTERN = /([0-9a-z]{3}-[0-9a-z]{3}-[0-9a-z]{3})/i;

    var TEXT = {
        wait   : '请在上方地图中点击定位按钮获取坐标代码',
        needKey: '请先扫描二维码以提交工单',
        send   : '正在提交…',
        done   : '非常感谢您提供线索，工单已提交',
        fail   : '提交失败，请稍后重试',
        noLib  : '邮件组件未加载，请检查 js/emailjs.min.js',
        noDB   : '本地存储不可用，无法提交'
    };

    /* ---------------- 状态 ---------------- */

    var kcode = '';
    var publicKey = '';
    var serviceId = FALLBACK_SERVICE;
    var templateId = FALLBACK_TEMPLATE;
    var busy = false;        /* 正在提交 */
    var settled = false;     /* 已出结果，提示不再被自动文案覆盖 */

    var elCode = null, elAgree = null, elSend = null, elMsg = null, elFrame = null;

    function byId(id) { return document.getElementById(id); }

    function setMsg(s) { if (elMsg) { elMsg.innerHTML = s; } }

    /* 自动提示：缺什么给什么 */
    function hint() {
        if (!publicKey) { return TEXT.needKey; }
        if (!kcode)     { return TEXT.wait; }
        return '';
    }

    /* 按钮可用性 + 自动提示 */
    function refresh() {
        if (elSend) {
            elSend.disabled = !(kcode && publicKey && elAgree && elAgree.checked && !busy);
        }
        if (!busy && !settled) { setMsg(hint()); }
    }

    /* ---------------- 解码子页面消息 ---------------- */

    /* 从 XXX-XXX-XXX(L=Xm) 里取出 K 码，去掉精度后缀，统一小写 */
    function decodeKcode(raw) {
        var s = (raw === null || raw === undefined) ? '' : String(raw);
        var m = s.match(KCODE_PATTERN);
        return m ? m[1].toLowerCase() : '';
    }

    /* 只接受来自地图子页面的消息 */
    function onMessage(e) {
        if (elFrame && e.source && e.source !== elFrame.contentWindow) { return; }
        var k = decodeKcode(e.data);
        if (!k) { return; }
        kcode = k;
        settled = false;
        if (elCode) { elCode.value = k; }
        refresh();
    }

    /* ---------------- 读配置里的两个 ID ---------------- */

    function loadConfig() {
        if (!window.XMLHttpRequest) { return; }
        try {
            var xhr = new XMLHttpRequest();
            xhr.open('GET', CONFIG_URL, true);
            xhr.onreadystatechange = function () {
                if (xhr.readyState !== 4) { return; }
                if (xhr.status !== 200 && xhr.status !== 0) { return; }
                try {
                    var cfg = JSON.parse(xhr.responseText);
                    var ej = cfg && cfg.emailjs;
                    if (ej && ej.service_id) { serviceId = ej.service_id; }
                    if (ej && ej.template_id) { templateId = ej.template_id; }
                } catch (err) {}
            };
            xhr.send(null);
        } catch (err2) {}
    }

    /* ---------------- 读取库里的 public key ---------------- */

    function readPublicKey() {
        if (!window.indexedDB) { setMsg(TEXT.noDB); return; }
        var req;
        try {
            req = window.indexedDB.open(DB_NAME, DB_VERSION);
        } catch (e) { setMsg(TEXT.noDB); return; }

        req.onupgradeneeded = function (e) {
            var d = e.target.result;
            if (!d.objectStoreNames.contains(STORE_NAME)) {
                d.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
            }
        };
        req.onsuccess = function (e) {
            var d = e.target.result;
            var latest = '';
            function settle() {
                publicKey = latest;
                refresh();
            }
            try {
                var store = d.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME);
                var cur = store.openCursor();
                cur.onsuccess = function (ev) {
                    var c = ev.target.result;
                    if (c) {
                        var v = c.value ? c.value[FIELD] : '';
                        if (v) { latest = v; }   /* 游标按主键升序，最后一条最新 */
                        c.continue();
                    } else {
                        settle();
                    }
                };
                cur.onerror = function () { settle(); };
            } catch (err) {
                settle();
            }
        };
        req.onerror = function () { setMsg(TEXT.noDB); };
    }

    /* ---------------- 发件 ---------------- */

    function doSend() {
        if (busy) { return; }
        if (!kcode) { setMsg(TEXT.wait); return; }
        if (!publicKey) { setMsg(TEXT.needKey); return; }
        if (!elAgree || !elAgree.checked) { return; }

        var api = window.emailjs;
        if (!api || typeof api.send !== 'function') { setMsg(TEXT.noLib); return; }

        busy = true;
        settled = false;
        setMsg(TEXT.send);
        refresh();

        var finished = false;
        function finish(text) {
            if (finished) { return; }
            finished = true;
            busy = false;
            settled = true;
            setMsg(text);
            refresh();
        }

        /* 模板变量：位置代码 */
        var params = { location_code: kcode };

        try {
            api.send(serviceId, templateId, params, { publicKey: publicKey }).then(
                function () { finish(TEXT.done); },
                function (err) {
                    var t = (err && (err.text || err.message)) ? String(err.text || err.message) : '';
                    finish(t ? (TEXT.fail + '：' + t) : TEXT.fail);
                }
            );
        } catch (err3) {
            finish(TEXT.fail);
        }
    }

    /* ---------------- 启动 ---------------- */

    function init() {
        elCode  = byId('code');
        elAgree = byId('agree');
        elSend  = byId('send');
        elMsg   = byId('msg');
        elFrame = byId('cmap');
        if (!elCode || !elAgree || !elSend || !elMsg) { return; }

        elCode.value = '';
        elSend.disabled = true;

        if (elAgree.addEventListener) {
            elAgree.addEventListener('change', refresh, false);
        } else if (elAgree.attachEvent) {
            elAgree.attachEvent('onchange', refresh);
        }

        if (elSend.addEventListener) {
            elSend.addEventListener('click', doSend, false);
        } else if (elSend.attachEvent) {
            elSend.attachEvent('onclick', doSend);
        }

        if (window.addEventListener) {
            window.addEventListener('message', onMessage, false);
        } else if (window.attachEvent) {
            window.attachEvent('onmessage', onMessage);
        }

        loadConfig();
        readPublicKey();
        refresh();
    }

    if (document.readyState === 'complete' || document.readyState === 'interactive') {
        setTimeout(init, 0);
    } else if (document.addEventListener) {
        document.addEventListener('DOMContentLoaded', init, false);
    } else {
        window.onload = init;
    }
}());
