// mcp-lint quick-check API — POST {tools: [{name, description, inputSchema}...]}
// Best-effort per-instance quota. No payment or key verification service is connected.
const FREE_PER_DAY = 20;
const isObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
let bucketDay;
const buckets = new Map(); // ip -> count

function checkTool(t, i) {
  const issues = [];
  if (!isObject(t)) return [{ level: "error", msg: `tool[${i}] is not an object` }];
  if (typeof t.name !== "string" || !t.name.trim()) return [{ level: "error", msg: `tool[${i}]: missing string name` }];
  if (!t.description || typeof t.description !== "string") issues.push({ level: "warning", msg: `tool[${i}] (${t.name || "?"}): missing 'description' — agents guess blind` });
  const s = t.inputSchema;
  if (!isObject(s)) {
    issues.push({ level: "error", msg: `tool[${i}] (${t.name || "?"}): missing 'inputSchema'` });
  } else {
    if (s.type !== "object") issues.push({ level: "error", msg: `tool[${i}] (${t.name || "?"}): inputSchema.type must be 'object'` });
    const error = msg => issues.push({ level: "error", msg: `tool[${i}] (${t.name}): ${msg}` });
    if (s.properties !== undefined && !isObject(s.properties)) error("inputSchema.properties must be an object");
    const props = isObject(s.properties) ? s.properties : {};
    if (s.required !== undefined) {
      if (!Array.isArray(s.required) || s.required.some(r => typeof r !== "string") || new Set(s.required).size !== s.required.length) {
        error("required must be an array of unique strings");
      } else {
        for (const r of s.required) if (!Object.hasOwn(props, r)) issues.push({ level: "warning", msg: `tool[${i}] (${t.name}): required '${r}' not in properties` });
      }
    }
    for (const [k, v] of Object.entries(props)) {
      if (typeof v === "boolean") continue;
      if (!isObject(v)) error(`property '${k}' must be a schema object or boolean`);
      else if (!v.type && !v.$ref) issues.push({ level: "warning", msg: `tool[${i}] (${t.name}): property '${k}' has no type` });
    }
  }
  return issues;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "POST {tools: [...]}" });
    return;
  }
  const tools = req.body?.tools;
  if (!Array.isArray(tools)) return res.status(400).json({ error: "body.tools must be an array" });
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "local";
  const day = new Date().toISOString().slice(0, 10);
  if (bucketDay !== day) {
    buckets.clear();
    bucketDay = day;
  }
  const count = buckets.get(ip) || 0;
  if (count >= FREE_PER_DAY) {
    return res.status(429).json({ error: "daily free quota used", free_left_today: 0 });
  }
  buckets.set(ip, count + 1);
  const issues = tools.flatMap((t, i) => checkTool(t, i));
  const errors = issues.filter(x => x.level === "error").length;
  const score = Math.max(0, 100 - errors * 20 - (issues.length - errors) * 5);
  res.status(200).json({ ok: errors === 0, score, checked: tools.length, issues, free_left_today: Math.max(0, FREE_PER_DAY - count - 1) });
};
