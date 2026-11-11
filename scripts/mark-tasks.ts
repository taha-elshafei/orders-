// One-off: mark completed tasks as [x] in tasks.md.
import fs from 'node:fs';

const path = 'specs/002-user-authentication/tasks.md';
let content = fs.readFileSync(path, 'utf8');
const ids = process.argv.slice(2);
for (const id of ids) {
  const pattern = new RegExp(`- \\[ \\] ${id} `);
  if (!pattern.test(content)) {
    console.log(`NOT FOUND (already marked?): ${id}`);
    continue;
  }
  content = content.replace(pattern, `- [x] ${id} `);
  console.log(`marked: ${id}`);
}
fs.writeFileSync(path, content);
