// Copies the renderer's static files (html, css, js, images) next to the compiled main process.
const fs = require("fs");
const path = require("path");
const src = path.join(__dirname, "..", "src", "app", "renderer");
const dst = path.join(__dirname, "..", "dist", "app", "renderer");
function copy(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const f of fs.readdirSync(from, { withFileTypes: true })) {
    if (f.isDirectory()) copy(path.join(from, f.name), path.join(to, f.name));
    else if (/\.(html|css|js|png|svg|woff2)$/.test(f.name)) fs.copyFileSync(path.join(from, f.name), path.join(to, f.name));
  }
}
copy(src, dst);
