// Re-check Denver-area booking pages that failed the fast check: one request at a time per host, a browser
// user agent, and "not found" judged by the page title and final URL rather than any "404" text in scripts.
const list = require('./booking-recheck.json');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const byHost = {}; for (const x of list) { const h = new URL(x.url).host; (byHost[h] = byHost[h] || []).push(x); }
  const out = [];
  await Promise.all(Object.entries(byHost).map(async ([host, items]) => {
    for (const x of items) {
      let status = 0, title = '', finalUrl = '', note = '';
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const r = await fetch(x.url, { redirect: 'follow', signal: AbortSignal.timeout(25000), headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml', 'accept-language': 'en-US,en;q=0.9' } });
          status = r.status; finalUrl = r.url; const t = await r.text(); title = ((t.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').replace(/\s+/g, ' ').trim().slice(0, 90);
          if (status === 429) { await sleep(5000 * (attempt + 1)); continue; }
          break;
        } catch (e) { note = e.cause?.code || e.name; }
      }
      const notFound = /not found|404|doesn.t exist|no longer available|page unavailable/i.test(title) || /\/(404|not-found|notfound)\b/i.test(finalUrl);
      out.push({ id: x.id, host, status, title, finalUrl: finalUrl.slice(0, 120), notFound, note });
      await sleep(/booksy/.test(host) ? 2500 : 600);
    }
  }));
  const summary = {};
  for (const o of out) { const s = summary[o.host] = summary[o.host] || { n: 0, ok: 0, notFound: 0, blocked: 0, error: 0 }; s.n++; if (o.note) s.error++; else if ([401, 403, 429].includes(o.status)) s.blocked++; else if (o.notFound || o.status >= 400) s.notFound++; else s.ok++; }
  console.log('RECHECK-SUMMARY ' + JSON.stringify(summary));
  console.log('RECHECK-NOTFOUND ' + JSON.stringify(out.filter((o) => !o.note && (o.notFound || (o.status >= 400 && ![401, 403, 429].includes(o.status))))));
  console.log('RECHECK-TITLES ' + JSON.stringify(Object.values(byHost).map((items) => out.find((o) => o.host === new URL(items[0].url).host)).filter(Boolean).map((o) => `${o.host} ${o.status} "${o.title}"`)));
})();
