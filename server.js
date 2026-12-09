// Optional zero-dependency static server: `node server.js`, then open http://localhost:5173
const http = require("http");
const fs = require("fs");
const path = require("path");

const root = __dirname;
const port = Number(process.env.PORT) || 5173;

// Only the app's own files are served; everything else in the folder stays private.
const FILES = {
  "/": ["index.html", "text/html"],
  "/index.html": ["index.html", "text/html"],
  "/styles.css": ["styles.css", "text/css"],
  "/app.js": ["app.js", "text/javascript"],
};

const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-cache",
};

const server = http.createServer((req, res) => {
  let pathname;
  try {
    pathname = new URL(req.url, "http://localhost").pathname;
  } catch {
    res.writeHead(400, SECURITY_HEADERS);
    return res.end("Bad request");
  }

  const entry = FILES[pathname];
  if (!entry || (req.method !== "GET" && req.method !== "HEAD")) {
    res.writeHead(404, SECURITY_HEADERS);
    return res.end("Not found");
  }

  fs.readFile(path.join(root, entry[0]), (err, data) => {
    if (err) {
      res.writeHead(500, SECURITY_HEADERS);
      return res.end("Could not read file");
    }
    res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": `${entry[1]}; charset=utf-8` });
    res.end(req.method === "HEAD" ? undefined : data);
  });
});

server.on("clientError", (_err, socket) => socket.destroy());
server.listen(port, "127.0.0.1", () => console.log(`EAT running at http://localhost:${port}`));
