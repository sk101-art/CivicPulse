/*
 * CivicPulse offline report form.
 *
 * Works with no network at all once the service worker has cached it. It captures the photo and
 * GPS fix, signs the evidence with this phone's device key (the same key and canonical payload the
 * app uses), and saves the report in the same IndexedDB queue the app syncs from. The time the
 * photo was taken is signed into the evidence; the server records the upload time separately, so
 * both are kept and the issue's clock starts from the moment of capture.
 *
 * Plain JavaScript on purpose: no framework, no bundle, nothing that needs the network to load.
 */
(function () {
  'use strict';

  var QUEUE_DB = 'CivicPulseDB';
  var QUEUE_STORE = 'reports_queue';
  var KEY_DB = 'civicpulse_keys';
  var KEY_STORE = 'device_keys';
  var KEY_ID = 'primary';
  var MAX_ACCURACY_M = 500;
  var MAX_AGE_MS = 24 * 3600 * 1000;
  var MAX_SIDE_PX = 1600;

  var $ = function (id) { return document.getElementById(id); };
  var state = { photo: null, fix: null, capturedAt: null };

  // --- IndexedDB helpers -----------------------------------------------------------------------
  function openDb(name, store, keyPath) {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(name, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(store)) {
          if (keyPath) db.createObjectStore(store, { keyPath: keyPath });
          else db.createObjectStore(store);
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }
  function idbReq(db, store, mode, fn) {
    return new Promise(function (resolve, reject) {
      var tx = db.transaction(store, mode);
      var r = fn(tx.objectStore(store));
      tx.oncomplete = function () { resolve(r && r.result); };
      tx.onerror = function () { reject(tx.error); };
      tx.onabort = function () { reject(tx.error); };
    });
  }

  // --- device key (shared with the app's src/lib/evidence/deviceKey.ts) -------------------------
  function getDeviceKey() {
    return openDb(KEY_DB, KEY_STORE).then(function (db) {
      return idbReq(db, KEY_STORE, 'readonly', function (s) { return s.get(KEY_ID); }).then(function (entry) {
        if (entry && entry.keyPair && entry.keyPair.privateKey) return entry;
        // First use on this phone: create the key; the app registers it with the server on sync.
        return crypto.subtle
          .generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
          .then(function (keyPair) {
            return crypto.subtle.exportKey('jwk', keyPair.publicKey).then(function (publicJwk) {
              var fresh = { keyPair: keyPair, publicJwk: publicJwk, createdAt: new Date().toISOString() };
              return idbReq(db, KEY_STORE, 'readwrite', function (s) { return s.put(fresh, KEY_ID); }).then(function () {
                return fresh;
              });
            });
          });
      });
    });
  }

  // Must match toCanonicalJson in src/lib/evidence/sign.ts exactly (key order, no spaces).
  function canonical(p) {
    return JSON.stringify({
      accuracy: p.accuracy,
      capturedAt: p.capturedAt,
      lat: p.lat,
      lng: p.lng,
      nonce: p.nonce,
      photoHash: p.photoHash,
      role: p.role,
    });
  }

  function toB64(buf) {
    var bytes = new Uint8Array(buf);
    var s = '';
    for (var i = 0; i < bytes.length; i += 0x8000) {
      s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(s);
  }
  function hex(buf) {
    return Array.prototype.map.call(new Uint8Array(buf), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  function uuid() {
    if (crypto.randomUUID) return crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  // --- photo: downscale to keep uploads small, then hash the exact bytes that will be sent ------
  function loadImage(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { resolve({ img: img, url: url }); };
      img.onerror = function () { reject(new Error('Could not read that photo.')); };
      img.src = url;
    });
  }
  function compress(file) {
    return loadImage(file).then(function (o) {
      var w = o.img.naturalWidth, h = o.img.naturalHeight;
      var k = Math.min(1, MAX_SIDE_PX / Math.max(w, h));
      var c = document.createElement('canvas');
      c.width = Math.round(w * k);
      c.height = Math.round(h * k);
      c.getContext('2d').drawImage(o.img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(o.url);
      return new Promise(function (resolve) {
        c.toBlob(function (blob) { resolve(blob); }, 'image/jpeg', 0.82);
      });
    }).then(function (blob) {
      return blob.arrayBuffer().then(function (buf) { return { blob: blob, buf: buf }; });
    });
  }

  function locate() {
    return new Promise(function (resolve, reject) {
      if (!navigator.geolocation) return reject(new Error('This phone has no location service.'));
      navigator.geolocation.getCurrentPosition(
        function (pos) { resolve(pos.coords); },
        function (err) {
          reject(new Error(err.code === 1 ? 'Allow location access to report.' : 'No GPS fix yet. Step outside or wait a moment and try again.'));
        },
        { enableHighAccuracy: true, timeout: 30000, maximumAge: 0 }
      );
    });
  }

  // --- UI ---------------------------------------------------------------------------------------
  function setMsg(el, text, ok) {
    el.className = ok ? 'ok' : 'err';
    el.textContent = text || '';
  }
  function canSave() {
    $('save').disabled = !($('category').value && state.photo && state.fix);
  }
  function fmt(ts) {
    var d = new Date(ts);
    return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  }
  function radio(name) {
    var el = document.querySelector('input[name="' + name + '"]:checked');
    return el ? el.value : undefined;
  }

  function refreshNet() {
    var on = navigator.onLine;
    $('net').textContent = on ? 'Online' : 'Offline';
    $('net').className = on ? 'pill on' : 'pill';
  }

  function renderList() {
    return openDb(QUEUE_DB, QUEUE_STORE, 'id').then(function (db) {
      return idbReq(db, QUEUE_STORE, 'readonly', function (s) { return s.getAll(); });
    }).then(function (items) {
      var ul = $('list');
      ul.innerHTML = '';
      if (!items || items.length === 0) {
        ul.innerHTML = '<li><span class="hint">Nothing waiting.</span></li>';
        return;
      }
      items.forEach(function (it) {
        var li = document.createElement('li');
        var left = document.createElement('span');
        var cap = it.payload && it.payload.capturedAt;
        left.textContent = (it.category || 'Report').replace(/_/g, ' ').toLowerCase() + ' · taken ' + (cap ? fmt(cap) : '');
        var right = document.createElement('span');
        var expired = cap && Date.now() - new Date(cap).getTime() > MAX_AGE_MS;
        right.className = 'hint';
        right.textContent = expired ? 'too old to send' : 'waiting';
        li.appendChild(left);
        li.appendChild(right);
        ul.appendChild(li);
      });
    }).catch(function () {});
  }

  $('category').addEventListener('change', canSave);

  $('photo').addEventListener('change', function () {
    var file = this.files && this.files[0];
    state.photo = null;
    state.fix = null;
    canSave();
    if (!file) return;
    // The capture moment: when the photo is taken, before any processing.
    state.capturedAt = new Date().toISOString();
    $('gps').textContent = 'Getting your location…';
    Promise.all([compress(file), locate()]).then(function (r) {
      state.photo = r[0];
      var c = r[1];
      if (!(c.accuracy <= MAX_ACCURACY_M)) {
        throw new Error('Location is too rough (±' + Math.round(c.accuracy) + ' m). Wait for a better GPS fix and retake.');
      }
      state.fix = { lat: c.latitude, lng: c.longitude, accuracy: Math.round(c.accuracy * 10) / 10 };
      $('gps').textContent = state.fix.lat.toFixed(5) + ', ' + state.fix.lng.toFixed(5) + ' (±' + Math.round(c.accuracy) + ' m)';
      var p = $('preview');
      p.src = URL.createObjectURL(state.photo.blob);
      p.style.display = 'block';
      canSave();
    }).catch(function (e) {
      $('gps').textContent = '';
      setMsg($('msg'), e.message, false);
    });
  });

  $('form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    if ($('save').disabled) return;
    $('save').disabled = true;
    setMsg($('msg'), '', true);

    var payload;
    crypto.subtle.digest('SHA-256', state.photo.buf).then(function (h) {
      payload = {
        accuracy: state.fix.accuracy,
        capturedAt: state.capturedAt,
        lat: state.fix.lat,
        lng: state.fix.lng,
        nonce: 'offline',
        photoHash: hex(h),
        role: 'REPORT',
      };
      return getDeviceKey();
    }).then(function (key) {
      return crypto.subtle.sign({ name: 'ECDSA', hash: { name: 'SHA-256' } }, key.keyPair.privateKey, new TextEncoder().encode(canonical(payload)));
    }).then(function (sig) {
      var note = $('note').value.trim();
      var item = {
        id: 'offline-' + Date.now() + '-' + Math.random().toString(36).slice(2, 9),
        clientReportId: uuid(),
        category: $('category').value,
        payload: payload,
        signature: toB64(sig),
        photoBase64: toB64(state.photo.buf),
        mimeType: 'image/jpeg',
        note: note || undefined,
        sizeClass: radio('size'),
        blockedShare: radio('blocked'),
        offline: true,
        createdAt: Date.now(),
        synced: false,
      };
      return openDb(QUEUE_DB, QUEUE_STORE, 'id').then(function (db) {
        return idbReq(db, QUEUE_STORE, 'readwrite', function (s) { return s.put(item); });
      });
    }).then(function () {
      setMsg($('msg'), 'Saved. It will be sent automatically when you are back online.', true);
      $('form').reset();
      $('preview').style.display = 'none';
      $('gps').textContent = 'Waiting for photo…';
      state = { photo: null, fix: null, capturedAt: null };
      canSave();
      renderList();
      if (navigator.onLine) sendAll();
    }).catch(function (e) {
      $('save').disabled = false;
      setMsg($('msg'), 'Could not save: ' + (e && e.message ? e.message : e), false);
    });
  });

  // Sending from this page too (signed-in cookie is used); the app also syncs the same queue.
  var sending = false;
  function sendAll() {
    if (sending || !navigator.onLine) return;
    sending = true;
    var db;
    openDb(QUEUE_DB, QUEUE_STORE, 'id').then(function (d) {
      db = d;
      return idbReq(db, QUEUE_STORE, 'readonly', function (s) { return s.getAll(); });
    }).then(function (items) {
      var sent = 0, failed = 0, needLogin = false;
      return (items || []).reduce(function (chain, it) {
        return chain.then(function () {
          var body = Object.assign({}, it);
          delete body.id; delete body.createdAt; delete body.synced;
          return fetch('/api/reports', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }).then(function (res) {
            if (res.status === 401) { needLogin = true; return; }
            var permanent = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
            if (res.ok || permanent) {
              if (res.ok) sent++; else failed++;
              return idbReq(db, QUEUE_STORE, 'readwrite', function (s) { return s.delete(it.id); });
            }
          }).catch(function () {});
        });
      }, Promise.resolve()).then(function () {
        if (needLogin) setMsg($('sendMsg'), 'Sign in to CivicPulse to send your saved reports.', false);
        else if (sent || failed) setMsg($('sendMsg'), sent + ' sent' + (failed ? ', ' + failed + ' rejected (too old or outside the service area)' : '') + '.', failed === 0);
      });
    }).catch(function () {}).then(function () {
      sending = false;
      renderList();
    });
  }

  $('send').addEventListener('click', function () {
    if (!navigator.onLine) return setMsg($('sendMsg'), 'Still offline. It will send automatically when the connection is back.', false);
    sendAll();
  });
  window.addEventListener('online', function () { refreshNet(); sendAll(); });
  window.addEventListener('offline', refreshNet);

  refreshNet();
  renderList();
  if (navigator.onLine) sendAll();
})();
