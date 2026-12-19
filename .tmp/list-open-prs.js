const fs = require('fs');
const raw = fs.readFileSync(process.argv[2], 'utf8');
const data = JSON.parse(raw);
const open = data.filter(p => p.state === 'open' || p.draft);
console.log(JSON.stringify(open.map(p => ({ n: p.number, t: p.title.slice(0, 100), s: p.state, d: p.draft, u: p.html_url })), null, 2));
