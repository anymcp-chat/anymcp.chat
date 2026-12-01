// anymcp-tick: the clock for scheduled runs. A Cloudflare Worker with a "*/5 * * * *" cron trigger that only calls
// POST /api/tick on each URL in TICK_URLS (comma-separated) with TICK_SECRET (a secret, the same as the Pages project's),
// again while it answers a full 10 due (up to 30 times: 300 agents a tick; a run over 15 min late is skipped).
// Deployed with the Workers API (script upload with a plain_text TICK_URLS and a secret_text TICK_SECRET, then PUT .../schedules).
export default {
  async scheduled(_, env) {
    for (const url of env.TICK_URLS.split(",").filter(Boolean)) {
      for (let i = 0; i < 30; i++) {
        const r = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${env.TICK_SECRET}` } }).catch((e) => ({ status: e.message, text: () => "" }));
        const t = await r.text();
        console.log(url, r.status, t);
        if (r.status !== 200 || JSON.parse(t).due < 10) break;
      }
    }
  },
};
