// Landing de SION Music: menú en el teléfono, formulario "Solicitar información" e instalación como app (PWA).
(function(){
  'use strict';
  var $ = function(id){ return document.getElementById(id); };

  /* ---------- Menú en el teléfono ---------- */
  var menu = $('menubtn'), links = document.querySelector('.links');
  if (menu && links) {
    menu.addEventListener('click', function(){ var on = links.classList.toggle('mobile'); menu.setAttribute('aria-expanded', on); });
    links.addEventListener('click', function(e){ if (e.target.closest('a')) { links.classList.remove('mobile'); menu.setAttribute('aria-expanded', 'false'); } });
  }

  /* ---------- Menú: marca la sección visible ---------- */
  var navLinks = links ? links.querySelectorAll('a[href^="#"]') : [];
  if ('IntersectionObserver' in window && navLinks.length) {
    var mark = function(id){ navLinks.forEach(function(a){ a.classList.toggle('on', a.getAttribute('href') === '#' + id); }); };
    var io = new IntersectionObserver(function(es){ es.forEach(function(e){ if (e.isIntersecting) mark(e.target.id); }); }, { rootMargin: '-45% 0px -50% 0px' });
    navLinks.forEach(function(a){ var s = document.querySelector(a.getAttribute('href')); if (s) io.observe(s); });
  }

  /* ---------- Solicitar información ---------- */
  var form = $('askform'), msg = $('formmsg'), done = $('askdone');
  if (form) form.addEventListener('submit', function(e){
    e.preventDefault();
    var d = {}; new FormData(form).forEach(function(v, k){ d[k] = String(v).trim(); });
    msg.textContent = '';
    if (!d.name) { msg.textContent = 'Contanos tu nombre.'; form.name.focus(); return; }
    if (!d.phone && !d.email) { msg.textContent = 'Dejanos un WhatsApp o un correo para contactarte.'; form.phone.focus(); return; }
    var btn = form.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Enviando…';
    fetch('/api/public/info-request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d) })
      .then(function(r){ return r.json().catch(function(){ return {}; }).then(function(j){ if (!r.ok) throw new Error(j.error || 'No se pudo enviar'); }); })
      .then(function(){ form.hidden = true; done.hidden = false; done.scrollIntoView({ behavior: 'smooth', block: 'center' }); })
      .catch(function(err){ msg.textContent = (err.message || 'No se pudo enviar') + ' Probá de nuevo o escribinos por WhatsApp.'; })
      .then(function(){ btn.disabled = false; btn.textContent = 'Enviar solicitud →'; });
  });

  /* ---------- Instalar como app (PWA) ---------- */
  var standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  if (standalone) { location.replace('/#/'); return; } // la app instalada abre directo el sistema
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(function(){});

  var ua = navigator.userAgent;
  var ios = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var iosSafari = ios && /safari/i.test(ua) && !/crios|fxios|edgios/i.test(ua);
  var card = $('pwa'), go = $('pwa-go'), chips = document.querySelectorAll('[data-install]');
  var pushCard = $('push'), pushOpen = false;
  var deferred = null, KEY = 'sion_pwa_later';
  var snoozed = function(){ try { return Date.now() < Number(localStorage.getItem(KEY) || 0); } catch (e) { return false; } };

  var pwaWaiting = false;
  function show(force){
    if (!card || (!force && snoozed())) return;
    if (!force && pushOpen) { pwaWaiting = true; return; }
    $('pwa-ios').hidden = !(ios && !deferred);
    go.hidden = ios && !deferred;
    $('pwa-later').textContent = ios && !deferred ? 'Entendido' : 'Ahora no';
    card.hidden = false; document.body.classList.add('pwa-on');
  }
  function hide(snooze){
    card.hidden = true; document.body.classList.remove('pwa-on');
    if (snooze) try { localStorage.setItem(KEY, String(Date.now() + 5 * 86400000)); } catch (e) { /* */ }
  }
  function showChips(){ chips.forEach(function(c){ c.hidden = false; }); }

  window.addEventListener('beforeinstallprompt', function(e){
    e.preventDefault(); deferred = e; showChips();
    setTimeout(function(){ show(false); }, 2500);
  });
  window.addEventListener('appinstalled', function(){ deferred = null; hide(false); chips.forEach(function(c){ c.hidden = true; }); });
  if (iosSafari) { showChips(); setTimeout(function(){ show(false); }, 3500); }

  go && go.addEventListener('click', function(){
    if (!deferred) return;
    deferred.prompt();
    deferred.userChoice.then(function(r){ if (r && r.outcome === 'accepted') hide(false); }).catch(function(){});
    deferred = null;
  });
  $('pwa-later') && $('pwa-later').addEventListener('click', function(){ hide(true); });
  $('pwa-x') && $('pwa-x').addEventListener('click', function(){ hide(true); });
  chips.forEach(function(c){ c.addEventListener('click', function(){ if (deferred) go.click(); else show(true); }); });

  /* ---------- Notificaciones: versículo del día (sin cuenta) ---------- */
  function pushDone(){ pushOpen = false; pushCard.hidden = true; document.body.classList.remove('pwa-on'); if (pwaWaiting) setTimeout(function(){ show(false); }, 900); }
  function keyBytes(b64){
    var s = (b64 + '='.repeat((4 - b64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
    return Uint8Array.from(atob(s), function(c){ return c.charCodeAt(0); });
  }
  function postSub(sub){
    return fetch('/api/push/public/subscribe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ subscription: sub.toJSON() }) })
      .then(function(r){ if (!r.ok) throw new Error('El servidor no pudo guardar la suscripción'); });
  }
  function logFail(step, err){
    try { fetch('/api/client-log', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
      body: JSON.stringify({ kind: 'push', message: 'Página pública: no se pudo activar (' + step + '): ' + (err && err.message || err), where: '/inicio', ua: navigator.userAgent }) }); } catch (e) { /* */ }
  }
  function subscribe(){
    var step = 'servicio';
    return navigator.serviceWorker.register('/sw.js').then(function(){ return navigator.serviceWorker.ready; })
      .then(function(reg){
        step = 'clave';
        return fetch('/api/push/key').then(function(r){ return r.json(); }).then(function(k){
          step = 'suscripción';
          return reg.pushManager.getSubscription().then(function(sub){
            return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(k.key) });
          });
        });
      })
      .then(function(sub){ step = 'registro'; return postSub(sub); })
      .catch(function(e){ logFail(step, e); throw e; });
  }
  var pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !(ios && !standalone);
  var PKEY = 'sion_push_later';
  var pushSnoozed = function(){ try { return Date.now() < Number(localStorage.getItem(PKEY) || 0); } catch (e) { return false; } };
  if (pushSupported && pushCard) {
    if (Notification.permission === 'granted') subscribe().catch(function(){}); // ya aceptó antes: se asegura de que siga registrado
    else if (Notification.permission === 'default' && !pushSnoozed()) {
      pushOpen = true;
      setTimeout(function(){ pushCard.hidden = false; document.body.classList.add('pwa-on'); }, 1800);
    }
  }
  $('push-x') && $('push-x').addEventListener('click', function(){ try { localStorage.setItem(PKEY, String(Date.now() + 5 * 86400000)); } catch (e) { /* */ } pushDone(); });
  $('push-later') && $('push-later').addEventListener('click', function(){ try { localStorage.setItem(PKEY, String(Date.now() + 5 * 86400000)); } catch (e) { /* */ } pushDone(); });
  $('push-go') && $('push-go').addEventListener('click', function(){
    var btn = this, msg = $('push-msg');
    btn.disabled = true; btn.textContent = 'Activando…';
    var say = function(t, cls){ msg.textContent = t; msg.className = 'push-msg ' + (cls || ''); msg.hidden = false; };
    Promise.resolve(Notification.requestPermission()).then(function(p){
      if (p !== 'granted') throw new Error(p === 'denied' ? 'Quedaron bloqueadas. Podés activarlas desde el candado junto a la dirección → Notificaciones → Permitir.' : 'No se activaron. Podés volver a intentarlo cuando quieras.');
      return subscribe();
    }).then(function(){
      say('¡Listo! Mañana a las 6:00 te llega tu versículo del día. 🙌', 'ok');
      btn.hidden = true; $('push-later').textContent = 'Cerrar';
      setTimeout(pushDone, 4500);
    }).catch(function(e){
      say(e.message || 'No se pudo activar. Probá de nuevo.', 'bad');
      btn.disabled = false; btn.textContent = '🔔 Intentar de nuevo';
    });
  });
})();
