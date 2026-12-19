// mcp-lint quick-check API — POST {tools: [{name, description, inputSchema}...]}
// Free: 20 checks/day per IP. Then HTTP 402 (Machine Payments Protocol style).
const FREE_PER_DAY = 20;
const PRICE_USD = 0.01;
const buckets = new Map(); // ip -> {day, count}

function checkTool(t, i) {
  const issues = [];
  if (!t || typeof t !== "object") return [{ level: "error", msg: `tool[${i}] is not an object` }];
  if (!t.name || typeof t.name !== "string") issues.push({ level: "error", msg: `tool[${i}]: missing string 'name'` });
  if (!t.description || typeof t.description !== "string") issues.push({ level: "warning", msg: `tool[${i}] (${t.name || "?"}): missing 'description' — agents guess blind` });
  const s = t.inputSchema;
  if (!s || typeof s !== "object") {
    issues.push({ level: "error", msg: `tool[${i}] (${t.name || "?"}): missing 'inputSchema'` });
  } else {
    if (s.type !== "object") issues.push({ level: "error", msg: `tool[${i}] (${t.name || "?"}): inputSchema.type must be 'object'` });
    if (s.properties && typeof s.properties !== "object") issues.push({ level: "error", msg: `tool[${i}] (${t.name || "?"}): inputSchema.properties must be an object` });
    if (Array.isArray(s.required)) {
      const props = s.properties || {};
      for (const r of s.required) if (!(r in props)) issues.push({ level: "warning", msg: `tool[${i}] (${t.name || "?"}): required '${r}' not in properties` });
    }
    for (const [k, v] of Object.entries(s.properties || {})) {
      if (!v || typeof v !== "object" || !v.type) issues.push({ level: "warning", msg: `tool[${i}] (${t.name || "?"}): property '${k}' has no type` });
    }
  }
  return issues;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "POST {tools: [...]}" });
    return;
  }
  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "local";
  const day = new Date().toISOString().slice(0, 10);
  const b = buckets.get(ip) || { day, count: 0 };
  if (b.day !== day) { b.day = day; b.count = 0; }
  if (b.count >= FREE_PER_DAY && !req.headers["x-mcp-lint-key"]) {
    buckets.set(ip, b);
    res.status(402).json({
      error: "daily free quota used",
      price_usd: PRICE_USD,
      protocol: "MPP (Machine Payments Protocol)",
      pay_with: "Stripe Link / card, then send header X-MCP-Lint-Key",
      docs: "https://github.com/robert19001-cmyk/mcp-lint"
    });
    return;
  }
  b.count += 1;
  buckets.set(ip, b);
  const tools = req.body && req.body.tools;
  if (!Array.isArray(tools)) { res.status(400).json({ error: "body.tools must be an array" }); return; }
  const issues = tools.flatMap((t, i) => checkTool(t, i));
  const errors = issues.filter(x => x.level === "error").length;
  const score = Math.max(0, 100 - errors * 20 - (issues.length - errors) * 5);
  res.status(200).json({ ok: errors === 0, score, checked: tools.length, issues, free_left_today: Math.max(0, FREE_PER_DAY - b.count) });
};
