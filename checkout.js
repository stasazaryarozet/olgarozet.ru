/* checkout.js — inline multi-offer server checkout controller (N >= 1 equal options).
 * Shared buyer-serving client for event landings covered by server-start offers.
 * Reads neutral JSON config from #checkout-cfg and upgrades progressive-enhancement
 * [data-offer-select] links to one inline form + shared status/recovery/aid without navigation.
 */
(function (root) {
  'use strict';

  var cfgNode = document.getElementById('checkout-cfg');
  if (!cfgNode) return;
  var cfg;
  try { cfg = JSON.parse(cfgNode.textContent || '{}'); } catch (e) { return; }
  if (!cfg || !cfg.offers) return;

  function statusApi() {
    var tag = document.querySelector('script[data-api]');
    var name = tag && tag.getAttribute('data-api');
    return name && root[name] ? root[name] : null;
  }

  var api = statusApi();
  var statusCtl = cfg.status && api ? api.start(cfg.status) : null;

  var form = document.getElementById('checkout-server-form');
  var email = document.getElementById('checkout-email');
  var err = document.getElementById('checkout-error');
  var submitBtn = document.getElementById('checkout-submit');
  var selectedBox = document.getElementById('checkout-selected');
  var selectedTitle = document.getElementById('checkout-selected-title');
  var selectedPrice = document.getElementById('checkout-selected-price');
  var promoBox = document.getElementById('checkout-promo');
  var promoIn = document.getElementById('checkout-promo-in');
  var promoMsg = document.getElementById('checkout-promo-msg');
  var typoBox = document.getElementById('checkout-typo');
  var typoText = document.getElementById('checkout-typo-text');
  var typoBtn = document.getElementById('checkout-typo-btn');
  var aidBox = document.getElementById('checkout-aid');
  var aidForm = document.getElementById('checkout-aid-form');
  var aidEmail = document.getElementById('checkout-aid-email');
  var aidAmount = document.getElementById('checkout-aid-amount');
  var aidNote = document.getElementById('checkout-aid-note');
  var aidBtn = document.getElementById('checkout-aid-submit');
  var aidMsg = document.getElementById('checkout-aid-msg');
  var selectBtns = Array.prototype.slice.call(document.querySelectorAll('[data-offer-select]'));
  if (!form || !email || !submitBtn) return;

  var offerStoreKey = location.pathname + '#offer';
  var keptOid = '';
  try { keptOid = sessionStorage.getItem(offerStoreKey) || ''; } catch (e) {}
  var activeOid = (keptOid && cfg.offers[keptOid])
    ? keptOid
    : (cfg.initial && cfg.offers[cfg.initial] ? cfg.initial : '');
  var promoPreview = null;
  var busy = false;
  var aidBusy = false;
  var typoSuggested = '';
  var preconnectedOrigins = {};
  var pseq = 0;
  var ptimer = null;
  var repriceTimer = null;
  var SAFE_URL = /^https?:\/\//i;
  var EMAIL_RE = cfg.email_pattern
    ? new RegExp(cfg.email_pattern)
    : /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{2,59})$/;
  var INT_RUB_RE = /^\d+$/;

  function safeUrl(u) {
    var s = String(u == null ? '' : u).trim();
    return SAFE_URL.test(s) ? s : null;
  }

  function fetchJsonWithTimeout(url, opts, waitMs) {
    var ms = Number(waitMs || 0);
    var ctrl = (ms > 0 && typeof AbortController === 'function') ? new AbortController() : null;
    var tid = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (_) {} }, ms) : null;
    var req = Object.assign({}, opts || {});
    if (ctrl) req.signal = ctrl.signal;
    var clear = function () { if (tid !== null) { clearTimeout(tid); tid = null; } };
    return fetch(url, req).then(function (r) {
      return r.json().then(
        function (d) { clear(); return {status: r.status, data: d}; },
        function () { clear(); return {status: r.status, data: null}; }
      );
    }).catch(function (err) {
      clear();
      throw err;
    });
  }

  function activeOffer() {
    return activeOid && cfg.offers[activeOid] ? cfg.offers[activeOid] : null;
  }

  function warmOrigin(url) {
    if (!url) return;
    try {
      var u = new URL(url);
      if (preconnectedOrigins[u.origin]) return;
      preconnectedOrigins[u.origin] = true;
      var l = document.createElement('link');
      l.rel = 'preconnect';
      l.href = u.origin;
      l.crossOrigin = 'anonymous';
      document.head.appendChild(l);
    } catch (e) {}
  }

  function fmtKop(kop, glyph) {
    var n = Math.round(Number(kop || 0));
    var whole = Math.floor(n / 100);
    var frac = n % 100;
    var s = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0');
    if (frac) s += ',' + (frac < 10 ? '0' : '') + String(frac);
    return s + '\u00a0' + (glyph || '');
  }

  function suggestEmail(raw, domains) {
    if (!domains) return '';
    var s = String(raw || '').trim();
    var at = s.lastIndexOf('@');
    if (at <= 0 || at === s.length - 1) return '';
    var local = s.slice(0, at);
    var dom = s.slice(at + 1).toLowerCase();
    return Object.prototype.hasOwnProperty.call(domains, dom) ? local + '@' + domains[dom] : '';
  }

  function syncTypo() {
    if (!typoBox || !typoText || !typoBtn || !cfg.email_typo) return;
    var sug = suggestEmail(email.value, cfg.email_typo.domains);
    typoSuggested = sug;
    if (!sug) { typoBox.hidden = true; return; }
    typoText.textContent = String(cfg.email_typo.hint || '').replace('{suggested}', sug);
    typoBtn.textContent = String(cfg.email_typo.apply || '');
    typoBox.hidden = false;
  }

  if (typoBtn) {
    typoBtn.addEventListener('click', function () {
      if (!typoSuggested) return;
      email.value = typoSuggested;
      email.dispatchEvent(new Event('input'));
      email.focus();
    });
  }

  function showErr(msg) {
    if (!err) return;
    err.hidden = false;
    err.textContent = msg;
  }

  function clearErr() {
    if (err) { err.hidden = true; err.textContent = ''; }
    email.removeAttribute('aria-invalid');
    if (promoIn) promoIn.removeAttribute('aria-invalid');
  }

  function setPromoMsg(t) {
    if (!promoMsg) return;
    promoMsg.textContent = t || '';
    promoMsg.hidden = !t;
  }

  function syncPromoClaims(offer) {
    if (!promoBox) return;
    var old = promoBox.querySelectorAll('.checkout-claim');
    for (var i = 0; i < old.length; i++) old[i].parentNode.removeChild(old[i]);
    var routes = (offer && offer.routes) ? offer.routes : [];
    var anchor = promoBox.querySelector('label, input');
    for (var j = 0; j < routes.length; j++) {
      var p = document.createElement('p');
      p.className = 'checkout-hint checkout-claim';
      p.id = 'checkout-claim-' + j;
      p.textContent = routes[j];
      if (anchor) promoBox.insertBefore(p, anchor);
      else promoBox.appendChild(p);
    }
  }

  function pickSpan(offer) {
    if (!offer || !offer.spans) return null;
    var now = Date.now();
    for (var i = 0; i < offer.spans.length; i++) {
      var s = offer.spans[i];
      var a = s.from ? Date.parse(s.from) : NaN;
      var b = s.to ? Date.parse(s.to) : NaN;
      if ((isNaN(a) || now >= a) && (isNaN(b) || now < b)) return s;
    }
    return null;
  }

  function nextBoundary(offer) {
    if (!offer || !offer.spans) return null;
    var now = Date.now();
    var best = null;
    for (var i = 0; i < offer.spans.length; i++) {
      var marks = [offer.spans[i].from, offer.spans[i].to];
      for (var j = 0; j < marks.length; j++) {
        if (!marks[j]) continue;
        var t = Date.parse(marks[j]);
        if (!isNaN(t) && t > now && (best === null || t < best)) best = t;
      }
    }
    return best;
  }

  function scheduleReprice() {
    if (repriceTimer) { clearTimeout(repriceTimer); repriceTimer = null; }
    var offer = activeOffer();
    var t = nextBoundary(offer);
    if (t === null) return;
    var delay = Math.max(t - Date.now() + 1000, 1000);
    repriceTimer = setTimeout(function () { render(); scheduleReprice(); }, Math.min(delay, 2147000000));
  }

  function submitText(priceText) {
    return priceText && cfg.submit_tpl
      ? cfg.submit_tpl.replace('{price}', priceText)
      : cfg.submit_label;
  }

  function syncButtons() {
    for (var i = 0; i < selectBtns.length; i++) {
      var btn = selectBtns[i];
      var oid = btn.getAttribute('data-offer-select') || '';
      var on = !!activeOid && oid === activeOid;
      btn.setAttribute('role', 'button');
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
      var card = btn.closest ? btn.closest('.offer-cta-item') : null;
      if (card) {
        if (on) card.setAttribute('data-selected', 'true');
        else card.removeAttribute('data-selected');
      }
    }
  }

  // Single authority for payment-status locking (`pay_status.js` stamps `data-status-lock="1"`
  // for BOTH `open_url` AND `confirming` after `?result=success`, preventing double-payment).
  function isStatusBlockingForm() {
    if (form.getAttribute('data-status-lock') === '1') return true;
    var openLink = document.getElementById('pay-status-open');
    if (openLink && !openLink.hidden && openLink.getAttribute('href')) return true;
    return false;
  }

  function render() {
    syncButtons();
    var offer = activeOffer();
    var locked = isStatusBlockingForm();
    if (!offer) {
      form.setAttribute('data-awaiting-selection', '1');
      form.hidden = true;
      if (aidBox) aidBox.hidden = true;
      return;
    }
    form.removeAttribute('data-awaiting-selection');
    form.setAttribute('data-selected-offer', activeOid);
    form.hidden = locked;
    if (aidBox) aidBox.hidden = locked || !(offer.aid && offer.aid.url);

    var span = pickSpan(offer);
    var activeText = !span
      ? cfg.no_price
      : (promoPreview ? fmtKop(promoPreview.amount_minor, offer.glyph) : span.text);

    if (selectedBox && selectedTitle && selectedPrice) {
      var showHeader = (cfg.order && cfg.order.length >= 2);
      selectedBox.hidden = !showHeader;
      selectedTitle.textContent = offer.title || '';
      selectedPrice.textContent = activeText || '';
    }

    if (promoBox) {
      promoBox.hidden = !offer.promo;
    }

    if (!span) {
      submitBtn.disabled = true;
      submitBtn.textContent = cfg.no_price;
      return;
    }
    if (!busy) {
      submitBtn.disabled = false;
      submitBtn.textContent = submitText(activeText);
    }
  }

  function normCode(raw, pform) {
    try {
      var trimSrc = pform.trim || '';
      var validSrc = pform.charset || '';
      var t = String(raw == null ? '' : raw).normalize('NFKC');
      if (trimSrc) {
        var trimRe = new RegExp('^[' + trimSrc + ']+|[' + trimSrc + ']+$', 'g');
        t = t.replace(trimRe, '');
      }
      if (!t || !validSrc) return '';
      var validRe = new RegExp('^[' + validSrc + ']+$');
      return validRe.test(t) ? t.toLowerCase() : '';
    } catch (e) {
      return '';
    }
  }

  function checkServerPromo() {
    var offer = activeOffer();
    if (!offer || !offer.promo || !promoIn) return;
    var raw = String(promoIn.value || '').trim();
    var my = ++pseq;
    if (!raw) { promoPreview = null; setPromoMsg(''); render(); return; }
    var code = normCode(raw, offer.promo.form || {});
    if (!code) { promoPreview = null; setPromoMsg(offer.promo.bad); render(); return; }
    if (!offer.promo.url) { promoPreview = null; setPromoMsg(''); render(); return; }
    var params = new URLSearchParams();
    params.set('promo', code);
    fetchJsonWithTimeout(offer.promo.url, {method: 'POST', body: params}, offer.client_wait_ms).then(function (res) {
      if (my !== pseq) return;
      var d = res.data;
      if (res.status === 200 && d && d.ok && typeof d.amount_minor === 'number') {
        promoPreview = {code: code, amount_minor: d.amount_minor, cut_minor: d.cut_minor || 0};
        var okTxt = offer.promo.ok_tpl
          ? offer.promo.ok_tpl.replace('{amount}', fmtKop(d.cut_minor || 0, offer.glyph))
          : '';
        setPromoMsg(okTxt);
        render();
        return;
      }
      promoPreview = null;
      setPromoMsg(res.status === 400 ? offer.promo.bad : '');
      render();
    }).catch(function () {
      if (my !== pseq) return;
      promoPreview = null;
      render();
    });
  }

  function promoStoreKey() {
    return location.pathname + '#promo:' + (activeOid || '_');
  }

  if (promoIn) {
    promoIn.addEventListener('input', function () {
      clearErr();
      // Invalidate any stale preview or in-flight promo check immediately on every edit
      ++pseq;
      promoPreview = null;
      clearTimeout(ptimer);
      var offer = activeOffer();
      try {
        if (promoIn.value) sessionStorage.setItem(promoStoreKey(), promoIn.value);
        else sessionStorage.removeItem(promoStoreKey());
      } catch (e) {}
      if (!offer || !offer.promo) { setPromoMsg(''); render(); return; }
      var raw = String(promoIn.value || '').trim();
      if (!raw) { setPromoMsg(''); render(); return; }
      if (!normCode(raw, offer.promo.form || {})) {
        setPromoMsg(offer.promo.bad); render(); return;
      }
      setPromoMsg('');
      render();
      ptimer = setTimeout(checkServerPromo, 300);
    });
    promoIn.addEventListener('blur', function () {
      clearTimeout(ptimer);
      if (String(promoIn.value || '').trim()) checkServerPromo();
    });
  }

  function resetAidState(offer) {
    aidBusy = false;
    var aid = offer && offer.aid;
    if (aidBtn) {
      aidBtn.disabled = false;
      if (aid && aid.submit) aidBtn.textContent = aid.submit;
    }
    if (aidEmail) aidEmail.removeAttribute('aria-invalid');
    if (aidAmount) aidAmount.removeAttribute('aria-invalid');
    if (aidMsg) { aidMsg.hidden = true; aidMsg.textContent = ''; }
    if (aidEmail && !String(aidEmail.value || '').trim() && email && String(email.value || '').trim()) {
      aidEmail.value = String(email.value).trim();
    }
  }

  function scrollIntoViewRespectingMotion(el) {
    if (!el) return;
    try {
      var rect = el.getBoundingClientRect();
      if (rect.top < 0 || rect.bottom > window.innerHeight) {
        var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        el.scrollIntoView({behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest'});
      }
    } catch (e) {}
  }

  function selectOffer(oid, userTriggered) {
    if (busy || !oid || !cfg.offers[oid]) return;
    var changed = oid !== activeOid;
    activeOid = oid;
    try { sessionStorage.setItem(offerStoreKey, activeOid); } catch (e) {}
    if (changed) {
      ++pseq;
      clearTimeout(ptimer);
      promoPreview = null;
      clearErr();
      setPromoMsg('');
      syncPromoClaims(cfg.offers[oid]);
      if (promoIn) {
        var keptPromo = '';
        try { keptPromo = sessionStorage.getItem(promoStoreKey()) || ''; } catch (e) {}
        promoIn.value = keptPromo;
        if (keptPromo && cfg.offers[oid].promo) checkServerPromo();
      }
      resetAidState(cfg.offers[oid]);
      scheduleReprice();
    }
    render();
    warmOrigin(cfg.offers[oid].init_url);
    if (userTriggered) {
      if (isStatusBlockingForm()) {
        scrollIntoViewRespectingMotion(document.getElementById('pay-status'));
      } else if (!form.hidden) {
        scrollIntoViewRespectingMotion(form);
        try { email.focus({preventScroll: true}); } catch (e) { try { email.focus(); } catch (_) {} }
      }
    }
  }

  for (var j = 0; j < selectBtns.length; j++) {
    (function (btn) {
      btn.addEventListener('click', function (ev) {
        if (ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || ev.button !== 0) return;
        ev.preventDefault();
        selectOffer(btn.getAttribute('data-offer-select') || '', true);
      });
      btn.addEventListener('keydown', function (ev) {
        if (ev.key === ' ' || ev.key === 'Spacebar') {
          ev.preventDefault();
          selectOffer(btn.getAttribute('data-offer-select') || '', true);
        }
      });
    })(selectBtns[j]);
  }

  function mintIdemKey() {
    if (root.crypto && crypto.getRandomValues) {
      var bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      return Array.prototype.map.call(bytes, function (b) {
        return (b < 16 ? '0' : '') + b.toString(16);
      }).join('');
    }
    return String(Date.now()) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  }

  function idemFor(sig) {
    var storeKey = location.pathname + '#idem:' + sig;
    try {
      var prev = sessionStorage.getItem(storeKey);
      if (prev && prev.length >= 16) return prev;
      var fresh = mintIdemKey();
      sessionStorage.setItem(storeKey, fresh);
      return fresh;
    } catch (e) {
      return mintIdemKey();
    }
  }

  (function restoreEmail() {
    var key = location.pathname + '#' + email.id;
    try {
      var kept = sessionStorage.getItem(key);
      if (kept && !email.value) { email.value = kept; syncTypo(); }
    } catch (e) {}
    email.addEventListener('input', function () {
      clearErr();
      syncTypo();
      var offer = activeOffer();
      if (email.value && offer) warmOrigin(offer.init_url);
      try {
        if (email.value) sessionStorage.setItem(key, email.value);
        else sessionStorage.removeItem(key);
      } catch (e) {}
    });
    email.addEventListener('blur', syncTypo);
  })();

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (busy || isStatusBlockingForm()) return;
    clearErr();
    var offer = activeOffer();
    if (!offer) return;
    var addr = (email.value || '').trim();
    if (!addr || !email.validity.valid) {
      email.setAttribute('aria-invalid', 'true');
      showErr(cfg.bad_email);
      email.focus();
      return;
    }
    var span = pickSpan(offer);
    if (!span) { showErr(cfg.no_window); return; }
    var rawPromo = (offer.promo && promoIn) ? String(promoIn.value || '').trim() : '';
    var idemKey = idemFor(activeOid + '|' + addr.toLowerCase() + '|' + rawPromo.toLowerCase() + '|' + String(span.kop || ''));
    var params = new URLSearchParams();
    params.set('email', addr);
    params.set('idempotency_key', idemKey);
    if (rawPromo) params.set('promo', rawPromo);

    busy = true;
    submitBtn.disabled = true;
    submitBtn.textContent = cfg.busy_text;
    fetchJsonWithTimeout(offer.init_url, {method: 'POST', body: params}, offer.client_wait_ms).then(function (res) {
      var d = res.data;
      var targetUrl = d && d.ok ? safeUrl(d.payment_url) : null;
      if (res.status === 200 && targetUrl) {
        if (statusCtl && d.order_key) statusCtl.shown(d.order_key, span.until_ms != null ? span.until_ms : null);
        location.assign(targetUrl);
        return;
      }
      var ecode = d && typeof d.error === 'string' ? d.error : '';
      if (ecode === 'invalid promo' && promoIn) {
        if (promoBox && promoBox.tagName === 'DETAILS') promoBox.open = true;
        promoIn.setAttribute('aria-invalid', 'true');
        showErr(cfg.promo_bad);
        promoIn.focus();
      } else {
        showErr(cfg.server_error);
      }
      busy = false;
      render();
    }).catch(function () {
      showErr(cfg.server_error);
      busy = false;
      render();
    });
  });

  if (aidBox && aidBox.tagName === 'DETAILS') {
    aidBox.addEventListener('toggle', function () {
      if (aidBox.open && aidEmail && !String(aidEmail.value || '').trim() && email && String(email.value || '').trim()) {
        aidEmail.value = String(email.value).trim();
      }
    });
  }

  if (aidForm) {
    aidForm.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var offer = activeOffer();
      var aid = offer && offer.aid;
      if (aidBusy || !aid || !aid.url) return;
      if (aidEmail) aidEmail.removeAttribute('aria-invalid');
      if (aidAmount) aidAmount.removeAttribute('aria-invalid');
      var em = String((aidEmail && aidEmail.value) || (email && email.value) || '').trim();
      var rawAmt = String((aidAmount && aidAmount.value) || '').trim();
      var badEmail = !em || !EMAIL_RE.test(em);
      var badAmt = !INT_RUB_RE.test(rawAmt);
      var rub = badAmt ? NaN : Number(rawAmt);
      if (badEmail || badAmt || !isFinite(rub) || rub < 0) {
        if (aidMsg) { aidMsg.hidden = false; aidMsg.textContent = aid.err; }
        if (badEmail && aidEmail) { aidEmail.setAttribute('aria-invalid', 'true'); aidEmail.focus(); }
        else if (aidAmount) { aidAmount.setAttribute('aria-invalid', 'true'); aidAmount.focus(); }
        return;
      }
      aidBusy = true;
      if (aidBtn) { aidBtn.disabled = true; aidBtn.textContent = aid.busy; }
      if (aidMsg) { aidMsg.hidden = true; aidMsg.textContent = ''; }
      var payload = {email: em, proposed_minor: rub * 100, note: String((aidNote && aidNote.value) || '').trim()};
      fetchJsonWithTimeout(
        aid.url,
        {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(payload)},
        offer.client_wait_ms
      )
        .then(function (res) {
          if (res.status === 202 && res.data && res.data.ok) {
            if (aidMsg) { aidMsg.hidden = false; aidMsg.textContent = aid.ok; }
            if (aidBtn) { aidBtn.textContent = aid.submit; }
            return;
          }
          aidBusy = false;
          if (aidBtn) { aidBtn.disabled = false; aidBtn.textContent = aid.submit; }
          if (aidMsg) { aidMsg.hidden = false; aidMsg.textContent = aid.err; }
        }).catch(function () {
          aidBusy = false;
          if (aidBtn) { aidBtn.disabled = false; aidBtn.textContent = aid.submit; }
          if (aidMsg) { aidMsg.hidden = false; aidMsg.textContent = aid.err; }
        });
    });
  }

  if (location.hash === '#pay-status-recover') {
    var recFold = document.getElementById('checkout-inline-recover');
    if (recFold && recFold.tagName === 'DETAILS') recFold.open = true;
  }

  if (activeOffer()) syncPromoClaims(activeOffer());
  document.addEventListener('dela:pay-status', render);
  setInterval(render, 30000);
  render();
  scheduleReprice();

  // Floating translucent jump-to-payment button: visible strictly when user scrolls BELOW its target band.
  // Mounts immediately if `#checkout-float-cta` is already parsed, or on `DOMContentLoaded` when
  // the anchor follows `<aside id="register">` after this synchronous `<script>` tag.
  var floatCtaMounted = false;
  function mountFloatCta() {
    if (floatCtaMounted) return;
    var floatCta = document.getElementById('checkout-float-cta');
    var floatHref = floatCta ? (floatCta.getAttribute('href') || '') : '';
    var offerBand = (floatHref.charAt(0) === '#' ? document.getElementById(floatHref.slice(1)) : null)
      || document.querySelector('aside.offer-options');
    if (!floatCta || !offerBand) return;
    floatCtaMounted = true;
    var syncFloatCta = function () {
      var rect = offerBand.getBoundingClientRect();
      var belowPayment = rect.bottom < 0;
      floatCta.hidden = !belowPayment || isStatusBlockingForm();
    };
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(syncFloatCta, {threshold: 0});
      io.observe(offerBand);
    }
    window.addEventListener('scroll', syncFloatCta, {passive: true});
    window.addEventListener('resize', syncFloatCta, {passive: true});
    document.addEventListener('dela:pay-status', syncFloatCta);
    floatCta.addEventListener('click', function (ev) {
      ev.preventDefault();
      var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      offerBand.scrollIntoView({behavior: reduce ? 'auto' : 'smooth', block: 'start'});
    });
    syncFloatCta();
  }
  mountFloatCta();
  if (!floatCtaMounted && document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountFloatCta, {once: true});
  }

  window.addEventListener('pageshow', function () {
    if (busy) { busy = false; render(); }
    if (aidBusy) resetAidState(activeOffer());
  });
})(typeof window !== 'undefined' ? window : this);
