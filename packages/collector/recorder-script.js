// Injected into every page via addInitScript.
// Captures user interactions into window.__qaSteps[] for Node to poll.
// Runs entirely in the browser — no Node APIs.

(function () {
  window.__qaSteps = window.__qaSteps || [];

  // ---------------------------------------------------------------------------
  // Selector builder — tries cleanest identifier first, falls back to CSS path
  // ---------------------------------------------------------------------------
  function getSelector(el) {
    if (!el || el === document.body) return 'body';

    // Prefer semantic / stable attributes
    if (el.dataset && el.dataset.testid)     return `[data-testid="${el.dataset.testid}"]`;
    if (el.dataset && el.dataset.cy)         return `[data-cy="${el.dataset.cy}"]`;
    if (el.id)                               return `#${CSS.escape(el.id)}`;
    if (el.getAttribute('aria-label'))       return `[aria-label="${el.getAttribute('aria-label')}"]`;
    if (el.name)                             return `[name="${CSS.escape(el.name)}"]`;
    if (el.getAttribute('placeholder'))      return `[placeholder="${el.getAttribute('placeholder')}"]`;

    // Role + text for buttons / links (capped at 40 chars)
    const tag  = el.tagName.toLowerCase();
    const text = el.textContent?.trim().slice(0, 40);
    if ((tag === 'button' || tag === 'a') && text) {
      return `${tag}:has-text("${text.replace(/"/g, '\\"')}")`;
    }

    // CSS path fallback (up to 4 ancestors)
    const parts = [];
    let node = el;
    for (let i = 0; i < 4 && node && node !== document.body; i++) {
      let seg = node.tagName.toLowerCase();
      if (node.id) { parts.unshift(`#${CSS.escape(node.id)}`); break; }
      const siblings = node.parentElement
        ? [...node.parentElement.children].filter(c => c.tagName === node.tagName)
        : [];
      if (siblings.length > 1) seg += `:nth-of-type(${siblings.indexOf(node) + 1})`;
      parts.unshift(seg);
      node = node.parentElement;
    }
    return parts.join(' > ');
  }

  // ---------------------------------------------------------------------------
  // Push a step (deduplication: skip identical consecutive steps)
  // ---------------------------------------------------------------------------
  function push(step) {
    const last = window.__qaSteps[window.__qaSteps.length - 1];
    if (last && last.action === step.action && JSON.stringify(last) === JSON.stringify(step)) return;
    window.__qaSteps.push({ ...step, ts: Date.now() });
  }

  // ---------------------------------------------------------------------------
  // Click capture — skip root/structural elements and error pages
  // ---------------------------------------------------------------------------
  document.addEventListener('click', (e) => {
    const el = e.target;
    if (!el) return;
    const tag = el.tagName?.toLowerCase();
    // Skip clicks on html/body/document root — never meaningful for replay
    if (!tag || tag === 'html' || tag === 'body') return;
    // Skip auth/error pages — check title, body text, and URL
    const title   = document.title?.toLowerCase() ?? '';
    const bodyTxt = document.body?.innerText?.slice(0, 200).toLowerCase() ?? '';
    const urlStr  = location.href.toLowerCase();
    const isErrorPage =
      title.includes('authentication required') || title.includes('access denied') ||
      title.includes('403') || title.includes('401') || title.includes('error') ||
      bodyTxt.includes('authentication required') || bodyTxt.includes('401 unauthorized') ||
      urlStr.includes('error') || urlStr.includes('auth-required');
    if (isErrorPage) return;
    // Skip bare <pre> or <code> that are direct children of body — typical error page pattern
    if ((tag === 'pre' || tag === 'code') && el.parentElement === document.body) return;
    push({ action: 'click', selector: getSelector(el), tag, text: el.textContent?.trim().slice(0, 60) });
  }, { capture: true, passive: true });

  // ---------------------------------------------------------------------------
  // Fill / select capture (fires on blur so we capture the final value)
  // ---------------------------------------------------------------------------
  document.addEventListener('change', (e) => {
    const el = e.target;
    if (!el) return;
    const tag = el.tagName?.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      push({ action: 'fill', selector: getSelector(el), value: el.value, inputType: el.type });
    }
  }, { capture: true, passive: true });

  // ---------------------------------------------------------------------------
  // Navigation — history API + hash changes
  // ---------------------------------------------------------------------------
  function onNavigate(url) {
    push({ action: 'goto', url: url || location.href });
  }

  const _pushState    = history.pushState.bind(history);
  const _replaceState = history.replaceState.bind(history);
  history.pushState    = function (s, t, u) { _pushState(s, t, u); onNavigate(typeof u === 'string' ? new URL(u, location.href).href : location.href); };
  history.replaceState = function (s, t, u) { _replaceState(s, t, u); onNavigate(typeof u === 'string' ? new URL(u, location.href).href : location.href); };
  window.addEventListener('popstate',   () => onNavigate(location.href), { passive: true });
  window.addEventListener('hashchange', () => onNavigate(location.href), { passive: true });

  // ---------------------------------------------------------------------------
  // Scroll — debounced, only record significant jumps (>200px from last)
  // ---------------------------------------------------------------------------
  let lastScrollY = 0;
  let scrollTimer = null;
  window.addEventListener('scroll', () => {
    clearTimeout(scrollTimer);
    scrollTimer = setTimeout(() => {
      const y = Math.round(window.scrollY);
      if (Math.abs(y - lastScrollY) >= 200) {
        push({ action: 'scroll', y });
        lastScrollY = y;
      }
    }, 400);
  }, { passive: true });
})();
