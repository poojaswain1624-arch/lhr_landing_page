/* Shared lead delivery. Keep this file identical in all four projects. */
(function () {
  'use strict';
  const CRM_URL = 'https://ulc-api.leadsquaredapps.com/v1/UniversalLeadSync.svc/RealtimeWebhook/Connector/80368/300416b6-4a1c-44c1-bc8c-f4ae3fc68993/deaa37a7e2e1b3ca16570bd82f748fdeb800574546725b18b1d7f799382193b29d8f31c93b1969fb8e4ba188a1627495';
  // Set after deploying google-sheets-backup.gs as an Anyone web app.
  const GOOGLE_SHEETS_WEBHOOK_URL = 'https://script.google.com/macros/s/AKfycbxNt5lGrQJ7eaL1cOVgMoAEPxIwJFij3IbMhEJrmZfeal_OjbCBE2x19f1zYVa9cCi23g/exec';
  const script = document.currentScript;
  const treatment = script.dataset.treatment;
  const thankYouUrl = new URL('thank-you.html', script.src).href;
  const keys = ['gclid', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'ad_group', 'gbraid', 'wbraid', 'fbclid'];
  const storageKey = 'miss_skin_lead_tracking_v1';
  let tracking = {};
  try { tracking = JSON.parse(sessionStorage.getItem(storageKey) || '{}') || {}; } catch (_) {}
  const params = new URLSearchParams(location.search);
  keys.forEach(key => { if (params.get(key)) tracking[key] = params.get(key).slice(0, 2000); });
  const adGroup = params.get('ad_group') || params.get('adgroup') || params.get('adgroupid');
  if (adGroup) tracking.ad_group = adGroup.slice(0, 2000);
  // Preserve the first landing URL separately; landing_page identifies the submitting page.
  if (!tracking.first_landing_page) tracking.first_landing_page = location.href;
  try { sessionStorage.setItem(storageKey, JSON.stringify(tracking)); } catch (_) {}

  function populate(form) {
    keys.concat('landing_page').forEach(key => {
      let field = form.querySelector('[name="' + key + '"]');
      if (!field) {
        field = document.createElement('input');
        field.type = 'hidden';
        field.name = key;
        form.appendChild(field);
      }
      field.value = key === 'landing_page' ? location.href : tracking[key] || '';
    });
  }

  function decorateLinks() {
    document.querySelectorAll('a[href]').forEach(link => {
      const url = new URL(link.href, location.href);
      if (!/^https?:$/.test(url.protocol) || !/\/(?:(?:lhr|hifu|hydrafacial|iv)-lp(?:\.html)?|lhr|hifu|hydrafacial|ivtreatments)\/?$/i.test(url.pathname)) return;
      if (url.origin !== location.origin && url.hostname !== 'appointment.misskin.in') return;
      keys.forEach(key => { if (tracking[key] && !url.searchParams.has(key)) url.searchParams.set(key, tracking[key]); });
      if (link.href !== url.href) link.href = url.href;
    });
  }

  async function post(url, payload, isSheet) {
    const body = JSON.stringify(payload);
    async function request(mode) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      try {
        return await fetch(url, {
          method: 'POST', mode, keepalive: true, credentials: 'omit',
          headers: { 'Content-Type': mode === 'no-cors' || isSheet ? 'text/plain;charset=UTF-8' : 'application/json' },
          body, signal: controller.signal
        });
      } finally { clearTimeout(timer); }
    }
    let response;
    try { response = await request('cors'); }
    catch (error) {
      // Only network/CORS failures get an opaque retry. Never retry a known HTTP error.
      if (!(error instanceof TypeError)) throw error;
      response = await request('no-cors');
    }
    if (response.type === 'opaque') return { delivery: 'unverified', status: null };
    if (!response.ok) throw new Error('HTTP ' + response.status);
    if (isSheet) {
      const result = await response.json();
      if (!result.ok) throw new Error('Sheet rejected submission');
    }
    return { delivery: 'confirmed', status: response.status };
  }

  const inFlight = new WeakMap();
  async function deliver(payload, form) {
    populate(form);
    const mobile = String(payload.phone || '').replace(/[\s()-]/g, '').replace(/^\+91/, '');
    if (!/^[6-9]\d{9}$/.test(mobile)) throw new Error('Invalid mobile');
    if (form.querySelector('[name="website"], [name="company_website"]')?.value.trim()) throw new Error('Spam rejected');
    if (!form.querySelector('[name="consent"]')?.checked) throw new Error('Consent required');
    // Stable across retries on this form; do not store personal lead data in browser storage.
    if (!form.dataset.submissionId) form.dataset.submissionId = crypto.randomUUID();
    const lead = Object.assign({}, payload, tracking, {
      submission_id: form.dataset.submissionId, treatment, sheet_name: treatment,
      mobile, phone: mobile, landing_page: location.href,
      company_website: '', website: '', consent_agreed: true
    });
    keys.forEach(key => { lead[key] = tracking[key] || ''; });
    const results = await Promise.allSettled([post(CRM_URL, lead, false), post(GOOGLE_SHEETS_WEBHOOK_URL, lead, true)]);
    const delivery = results.map((result, index) => ({
      destination: index === 0 ? 'leadsquared' : 'google_sheets',
      ...(result.status === 'fulfilled' ? result.value : { delivery: 'failed', status: null })
    }));
    console.info('Lead delivery', delivery); // Status only; never log contact details.
    if (results.every(result => result.status === 'rejected')) throw new Error('Both destinations failed');
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push({ event: 'lead_delivery', treatment, delivery });
    location.assign(thankYouUrl);
    return { ok: true };
  }

  window.LeadForms = {
    ready: () => /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec$/.test(GOOGLE_SHEETS_WEBHOOK_URL),
    submit(payload, form) {
      if (!this.ready()) return Promise.reject(new Error('Google Sheets deployment is not configured'));
      if (inFlight.has(form)) return inFlight.get(form);
      const task = deliver(payload, form).finally(() => inFlight.delete(form));
      inFlight.set(form, task);
      return task;
    }
  };
  function init() {
    document.querySelectorAll('form').forEach(form => {
      populate(form);
      // Native email/required checks complement each page's existing inline validation.
      form.addEventListener('submit', event => {
        if (!form.checkValidity()) { event.preventDefault(); event.stopImmediatePropagation(); form.reportValidity(); }
      }, true);
    });
    decorateLinks();
    new MutationObserver(decorateLinks).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
