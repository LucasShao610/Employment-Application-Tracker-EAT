// Optional zero-dependency static server: `node server.js`, then open http://127.0.0.1:5173
//
// The app itself runs entirely in the browser, so this server's only job is to
// hand over three files. Opening index.html directly works too; the server
// just gives the page a normal http:// address (some browsers restrict
// localStorage on file:// pages) and adds security headers.
//
// It uses only modules built into Node.js, so there's nothing to `npm install`.
const http = require("http"); // creates the web server
const fs = require("fs"); // reads files from disk
const path = require("path"); // joins folder and file names correctly on any OS

const root = __dirname; // the folder this file is in
const port = Number(process.env.PORT) || 5173; // override with the PORT environment variable
// The Host header values this server answers to (see the check in the request handler).
const ALLOWED_HOSTS = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

// An allowlist: request path -> [file on disk, Content-Type].
// Only these files are ever served; any other path (server.js, .claude/, a
// future .env file, "../" tricks) gets a 404. This is safer than serving
// "whatever file the URL names" and then trying to block the bad cases.
const FILES = {
  "/": ["index.html", "text/html"],
  "/index.html": ["index.html", "text/html"],
  "/styles.css": ["styles.css", "text/css"],
  "/app.js": ["app.js", "text/javascript"],
};

// Headers sent with every response:
//  - Content-Security-Policy: the browser may only load scripts, styles and
//    images from this same server, and no plugins or frames. If an attacker
//    ever managed to inject HTML, any script they pointed at elsewhere would
//    be blocked. Inline styles are blocked too: app.js sets its few
//    dynamic styles through element.style, which the policy allows.
//  - X-Content-Type-Options: nosniff: trust our Content-Type, don't guess.
//  - Referrer-Policy: no-referrer: don't tell other sites where a click came from.
//  - Cache-Control: no-cache: always check for the latest file (handy while editing).
const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-cache",
};

// This function runs once for every request the browser makes.
const server = http.createServer((req, res) => {
  let pathname;
  try {
    // Take just the path ("/app.js") from the request, dropping any ?query.
    // A malformed address makes new URL() throw; catching it here matters,
    // because an uncaught error would crash the whole server.
    pathname = new URL(req.url, "http://localhost").pathname;
  } catch {
    res.writeHead(400, SECURITY_HEADERS);
    return res.end("Bad request");
  }

  // Only answer requests addressed to this server by its local name. This
  // blocks "DNS rebinding", where a web page points its own domain name
  // at 127.0.0.1 to make your browser fetch from this server on its behalf.
  if (!ALLOWED_HOSTS.has(req.headers.host)) {
    res.writeHead(403, SECURITY_HEADERS);
    return res.end("Forbidden");
  }

  const entry = FILES[pathname];
  if (!entry || (req.method !== "GET" && req.method !== "HEAD")) {
    res.writeHead(404, SECURITY_HEADERS);
    return res.end("Not found");
  }

  // Read the file and send it. readFile is asynchronous: the callback runs
  // once the file has been read, and the server keeps handling other requests meanwhile.
  fs.readFile(path.join(root, entry[0]), (err, data) => {
    if (err) {
      res.writeHead(500, SECURITY_HEADERS);
      return res.end("Could not read file");
    }
    res.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": `${entry[1]}; charset=utf-8` });
    res.end(req.method === "HEAD" ? undefined : data); // HEAD = headers only, no body
  });
});

// If a client sends something that isn't valid HTTP at all, just drop that
// connection instead of letting the error take the server down.
server.on("clientError", (_err, socket) => socket.destroy());

// Listen on 127.0.0.1 (this computer only), so nobody else on your network can open it.
server.listen(port, "127.0.0.1", () => console.log(`EAT running at http://127.0.0.1:${port}`));
