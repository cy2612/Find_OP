/*
 * Find_OP · 线索提交页逻辑
 * 职责：调用摄像头取景 -> 用 jsQR 解出二维码内容 -> 取 ?opid= 之后的全部内容
 *       -> 原封不动写入 IndexedDB -> 跳转到 pages/home.html
 * 不做任何发信逻辑。
 */
(function () {
    'use strict';

    var DB_NAME = 'find-op';        /* 数据库名 */
    var DB_VERSION = 1;
    var STORE_NAME = 'opid';        /* 对象仓库名，主键为自增 id */
    var FIELD = 'opid';             /* 存 ?opid= 之后那串内容的字段名 */
    var SCAN_GAP = 150;             /* 取帧间隔，毫秒 */
    var NEXT_PAGE = 'pages/home.html';   /* 入库成功后跳转的页面 */

    var text = {
        ready: '请将老人随身佩戴的二维码对准下方取景框',
        noSupport: '当前浏览器不支持摄像头调用',
        noCamera: '无法获取摄像头，请允许访问后重试',
        noOpid: '未识别到 opid，请扫描平台提供的二维码',
        badStore: '写入失败，请稍后重试'
    };

    var db = null;
    var opening = false;
    var video = null;
    var canvas = null;
    var ctx = null;
    var running = false;
    var started = false;
    var lastRaw = null;

    var tipEl = null;
    var boxEl = null;

    function byId(id) {
        return document.getElementById(id);
    }

    function setTip(s) {
        if (tipEl) {
            tipEl.innerHTML = s;
        }
    }

    /* ---------------- IndexedDB ---------------- */

    function openDB() {
        if (opening || !window.indexedDB) {
            return;
        }
        opening = true;
        var req = window.indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = function (e) {
            var d = e.target.result;
            if (!d.objectStoreNames.contains(STORE_NAME)) {
                d.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
            }
        };
        req.onsuccess = function (e) {
            db = e.target.result;
        };
        req.onerror = function () {
            db = null;
        };
    }

    /* 把取到的内容原样写入，不转换、不解码、不裁剪 */
    function save(raw, cb) {
        if (!db) {
            cb(false);
            return;
        }
        try {
            var tx = db.transaction(STORE_NAME, 'readwrite');
            var os = tx.objectStore(STORE_NAME);
            var rec = { at: new Date().getTime() };
            rec[FIELD] = raw;
            os.add(rec);
            tx.oncomplete = function () {
                cb(true);
            };
            tx.onerror = function () {
                cb(false);
            };
            tx.onabort = function () {
                cb(false);
            };
        } catch (err) {
            cb(false);
        }
    }

    /* ---------------- 解析 ---------------- */

    /* 取字符串里 opid= 之后的全部内容，原样返回；取不到返回 null */
    function pickOpid(raw) {
        var s = (raw === null || raw === undefined) ? '' : String(raw);
        var mark = 'opid=';
        var i = s.indexOf(mark);
        if (i < 0) {
            return null;
        }
        var rest = s.substring(i + mark.length);
        if (rest.length === 0) {
            return null;
        }
        return rest;
    }

    /* ---------------- 摄像头取景 ---------------- */

    function buildVideo() {
        video = document.createElement('video');
        video.setAttribute('autoplay', 'autoplay');
        video.setAttribute('muted', 'muted');
        video.setAttribute('playsinline', 'playsinline');
        video.setAttribute('webkit-playsinline', 'webkit-playsinline');
        boxEl.appendChild(video);
    }

    function startCamera() {
        var nav = window.navigator;
        if (!nav || !nav.mediaDevices || !nav.mediaDevices.getUserMedia) {
            setTip(text.noSupport);
            return;
        }
        var want = { video: { facingMode: { ideal: 'environment' } }, audio: false };
        nav.mediaDevices.getUserMedia(want).then(onStream, function () {
            /* 后置摄像头拿不到时退回默认摄像头 */
            nav.mediaDevices.getUserMedia({ video: true, audio: false }).then(onStream, function () {
                setTip(text.noCamera);
            });
        });
    }

    function onStream(stream) {
        try {
            video.srcObject = stream;
        } catch (e) {
            video.srcObject = null;
        }
        if (!video.srcObject && window.URL && window.URL.createObjectURL) {
            video.src = window.URL.createObjectURL(stream);
        }
        video.onloadedmetadata = onReady;
        video.oncanplay = onReady;
        try {
            video.play();
        } catch (e2) {
            /* 交给 autoplay 属性 */
        }
    }

    function onReady() {
        if (started) {
            return;
        }
        started = true;
        var w = video.videoWidth || 0;
        var h = video.videoHeight || 0;
        if (w > 0 && h > 0) {
            canvas.width = w;
            canvas.height = h;
        }
        running = true;
        schedule();
    }

    function schedule() {
        setTimeout(function () {
            scan();
            schedule();
        }, SCAN_GAP);
    }

    /* 逐帧解码 */
    function scan() {
        if (!running) {
            return;
        }
        var w = video.videoWidth || 0;
        var h = video.videoHeight || 0;
        if (w <= 0 || h <= 0) {
            return;
        }
        if (canvas.width !== w) {
            canvas.width = w;
        }
        if (canvas.height !== h) {
            canvas.height = h;
        }
        ctx.drawImage(video, 0, 0, w, h);
        var frame = ctx.getImageData(0, 0, w, h);
        var found = window.jsQR ? window.jsQR(frame.data, w, h) : null;
        if (found && found.data) {
            onFound(found.data);
        }
    }

    /* 解出内容后的处理 */
    function onFound(decoded) {
        var raw = pickOpid(decoded);
        if (raw === null) {
            setTip(text.noOpid);
            return;
        }
        if (raw === lastRaw) {
            /* 同一张码不重复入库 */
            return;
        }
        lastRaw = raw;
        save(raw, function (ok) {
            if (!ok) {
                lastRaw = null;
                setTip(text.badStore);
                return;
            }
            go();
        });
    }

    /* 入库成功，直接跳转到下一页 */
    function go() {
        window.location.href = NEXT_PAGE;
    }

    /* ---------------- 启动 ---------------- */

    function init() {
        tipEl = byId('tip');
        boxEl = byId('box');
        if (!tipEl || !boxEl) {
            return;
        }
        setTip(text.ready);
        canvas = document.createElement('canvas');
        if (!canvas.getContext) {
            setTip(text.noSupport);
            return;
        }
        ctx = canvas.getContext('2d');
        if (!ctx) {
            setTip(text.noSupport);
            return;
        }
        openDB();
        buildVideo();
        startCamera();
    }

    if (document.readyState === 'complete' || document.readyState === 'interactive') {
        setTimeout(init, 0);
    } else if (document.addEventListener) {
        document.addEventListener('DOMContentLoaded', init, false);
    } else {
        window.onload = init;
    }
}());
