// 사용자에게 보이는 한국어 문구를 모두 뽑는다 (데이터 JSON + app.js + index.html)
import fs from "node:fs";
import path from "node:path";
const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const HANGUL = /[가-힣]/;
// 사용자에게 안 보이는 키
const SKIP = /^(_|id$|value$|source|sources$|ref$|url$|key$|code$|version$|when$|condition$|critical_if$|boosts$|axis$|domain$|group$|also_groups$|section$|type$|letters$|emoji$|icon$)/;

export function extract() {
  const out = [];
  const dir = path.join(ROOT, "public/data/hbti");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
    const walk = (v, p) => {
      if (typeof v === "string") { if (HANGUL.test(v)) out.push({ file: f, path: p, text: v }); return; }
      if (Array.isArray(v)) return v.forEach((x, i) => walk(x, `${p}[${i}]`));
      if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (!SKIP.test(k)) walk(x, p ? `${p}.${k}` : k);
    };
    walk(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")), "");
  }
  for (const f of ["public/js/app.js", "public/index.html"]) {
    const src = fs.readFileSync(path.join(ROOT, f), "utf8").split("\n");
    src.forEach((line, i) => {
      const t = line.trim();
      if (!HANGUL.test(t) || /name="keywords"/.test(t) || t.startsWith("//") || t.startsWith("/*") || t.startsWith("*") || t.startsWith("<!--")) return;
      // 문자열·태그 사이 한글 덩어리
      const parts = t.replace(/\/\/ .*$/, "").match(/[^"'`<>{}$]*[가-힣][^"'`<>{}$]*/g) || [];
      for (const p of parts) if (HANGUL.test(p)) out.push({ file: path.basename(f), path: `L${i + 1}`, text: p.trim() });
    });
  }
  return out;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const all = extract();
  console.log(all.length, "개 문구");
  if (process.argv[2]) fs.writeFileSync(process.argv[2], all.map((x) => `${x.file}\t${x.path}\t${x.text}`).join("\n"));
}
