import server from "./api/ws.js";
import { createServer, preview } from "vite";
server.listen(4174, "127.0.0.1");
const options = {
  port: 4173,
  strictPort: true,
  proxy: { "/api": { target: "http://127.0.0.1:4174", ws: true } },
};
if (process.argv.includes("--prod")) await preview({ preview: options });
else await (await createServer({ server: options })).listen();
