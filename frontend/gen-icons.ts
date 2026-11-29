// One-shot: rasterize public/favicon.svg into PWA PNG icons via headless browser canvas.
// Mirrors taskman's frontend/e2e/gen_icons.ts (proven on Windows Edge and Linux Chrome).
// Run from repo root or frontend/: pnpm gen-icons
// Override browser binary via LYMPH_BROWSER=/path/to/chrome
//
// Background rules:
//   - "any" icons keep the logo's own background (favicon.svg paints #111111).
//   - maskable and apple-touch icons ALSO paint a solid background first:
//     Android circle-crops maskable icons and iOS composites apple-touch
//     icons over black — both mangle transparency, so give them #111111.

import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PUBLIC = new URL("./public/", import.meta.url);

// Serve favicon.svg over http (canvas on a file:// or null origin taints
// same-origin images and toDataURL throws SecurityError).
const server = createServer(async (req, res) => {
  const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
  if (path === "/favicon.svg") {
    const bytes = await readFile(new URL("favicon.svg", PUBLIC));
    res.writeHead(200, { "content-type": "image/svg+xml" });
    res.end(bytes);
    return;
  }
  res.writeHead(404);
  res.end("404");
});

await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address() as AddressInfo;
const origin = `http://127.0.0.1:${port}`;

// Launch headless Edge/Chrome (flags only — never pass a URL on the command line)
const stamp = Date.now();
const baseDir = process.env.LOCALAPPDATA ?? tmpdir();
const profileDir = join(baseDir, `lymph-icon-gen-${stamp}`);
const cdpPort = 9500 + Math.floor(Math.random() * 400);
const browserBin =
  process.env.LYMPH_BROWSER ??
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";

const proc = spawn(
  browserBin,
  [
    `--remote-debugging-port=${cdpPort}`,
    `--user-data-dir=${profileDir}`,
    "--headless=new",
    "--no-first-run",
    "--no-sandbox",
  ],
  { stdio: "ignore" },
);

interface CdpMessage {
  id?: number;
  result?: unknown;
  error?: { message: string };
}

try {
  let wsUrl = "";
  for (let i = 0; i < 75; i++) {
    await new Promise((r) => setTimeout(r, 400));
    try {
      const res = await fetch(`http://127.0.0.1:${cdpPort}/json/version`);
      if (res.ok) {
        const info = (await res.json()) as { webSocketDebuggerUrl: string };
        wsUrl = info.webSocketDebuggerUrl;
        break;
      }
    } catch {
      /* keep polling */
    }
  }
  if (!wsUrl) throw new Error("Browser debug port never came up");

  // Minimal CDP over Node 22 native WebSocket
  const sock = new WebSocket(wsUrl);
  await new Promise<void>((res, rej) => {
    sock.onopen = () => res();
    sock.onerror = (e) => rej(new Error(`WS open failed: ${String(e)}`));
  });

  let nextId = 1;
  const pending = new Map<number, (msg: CdpMessage) => void>();
  sock.onmessage = (e) => {
    const raw = typeof e.data === "string" ? e.data : String(e.data);
    const m = JSON.parse(raw) as CdpMessage;
    if (typeof m.id === "number" && Number.isInteger(m.id)) {
      const res = pending.get(m.id);
      if (typeof res === "function") {
        pending.delete(m.id);
        res(m);
      }
    }
  };

  let activeSessionId: string | undefined;
  function send(method: string, params?: Record<string, unknown>) {
    const id = nextId++;
    return new Promise<Record<string, unknown>>((resolve, reject) => {
      pending.set(id, (m) => {
        if (m.error) reject(new Error(`${method}: ${m.error.message}`));
        else resolve(m.result as Record<string, unknown>);
      });
      const msg: Record<string, unknown> = { id, method };
      if (params) msg.params = params;
      if (activeSessionId !== undefined) msg.sessionId = activeSessionId;
      sock.send(JSON.stringify(msg));
    });
  }

  const { targetId } = (await send("Target.createTarget", {
    url: "about:blank",
  })) as { targetId: string };
  const { sessionId } = (await send("Target.attachToTarget", {
    targetId,
    flatten: true,
  })) as { sessionId: string };
  activeSessionId = sessionId;
  await send("Runtime.enable");

  // Navigate to the served origin first — evaluating on about:blank (null
  // origin) makes same-origin http images "cross-origin" and taints the
  // canvas, so toDataURL() throws SecurityError.
  await send("Page.navigate", { url: origin });
  await new Promise((r) => setTimeout(r, 1000));

  const expr = `(async () => {
    const img = new Image();
    img.src = ${JSON.stringify(`${origin}/favicon.svg`)};
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
    const BG = "#111111"; // LymphBlack — manifest theme_color/background_color
    function draw(size, mode) {
      const c = document.createElement("canvas");
      c.width = size; c.height = size;
      const x = c.getContext("2d");
      if (mode !== "transparent") x.fillStyle = BG, x.fillRect(0, 0, size, size);
      const inset = mode === "maskable" ? size * 0.10 : 0;
      const box = size - 2 * inset;
      const s = Math.min(box / img.width, box / img.height);
      const w = img.width * s, h = img.height * s;
      x.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      return c.toDataURL("image/png");
    }
    return {
      "icon-192.png": draw(192, "transparent"),
      "icon-512.png": draw(512, "transparent"),
      "icon-512-maskable.png": draw(512, "maskable"),
      "apple-touch-icon.png": draw(180, "apple"),
    };
  })()`;

  const r = (await send("Runtime.evaluate", {
    expression: expr,
    returnByValue: true,
    awaitPromise: true,
  })) as Record<string, unknown>;
  const icons = (r.result as { value: Record<string, string> }).value;
  if (!icons || Object.keys(icons).length === 0) {
    throw new Error("Canvas eval returned no icons");
  }
  const outDir = new URL("icons/", PUBLIC);
  await mkdir(outDir, { recursive: true });
  for (const [name, dataurl] of Object.entries(icons)) {
    const b64 = dataurl.split(",", 2)[1];
    const bytes = Buffer.from(b64, "base64");
    await writeFile(new URL(`icons/${name}`, PUBLIC), bytes);
    console.log(`${name}: ${bytes.length} bytes`);
  }
  sock.close();
} finally {
  proc.kill();
  server.closeAllConnections?.();
  await new Promise<void>((res) => server.close(() => res())).catch(() => {});
  await rm(profileDir, { recursive: true, force: true }).catch(() => {});
}
console.log("icons written to frontend/public/icons/");
