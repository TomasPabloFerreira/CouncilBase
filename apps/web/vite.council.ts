import { defineConfig } from "vite-plus";
import react from "@vitejs/plugin-react";
import { tailwindPlugins } from "./vite/tailwind";
import { dispatch, RequestError } from "../server/src/council/dispatch.ts";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  server: { host: "127.0.0.1", port: 5733, strictPort: true },
  plugins: [
    react(),
    tailwindPlugins(false),
    {
      name: "councilbase-local-reviews",
      configureServer(server) {
        server.middlewares.use(async (req, res, next) => {
          const url = new URL(req.url ?? "/", "http://localhost");
          if (!url.pathname.startsWith("/api/council/")) return next();
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");
          try {
            const route = req.method + " " + url.pathname;
            if (!["GET /api/council/pulls", "GET /api/council/user", "POST /api/council/run"].includes(route)) {
              throw new RequestError(404, "Unknown review operation.");
            }
            let raw = "";
            for await (const chunk of req) {
              raw += chunk;
              if (raw.length > 4096) throw new RequestError(413, "Request is too large.");
            }
            const reply = await dispatch(url, req.headers.authorization, raw ? JSON.parse(raw) : null);
            res.statusCode = reply.status;
            res.end(JSON.stringify(reply.data));
          } catch (error) {
            res.statusCode = error instanceof RequestError ? error.status : 400;
            res.end(JSON.stringify({error: error instanceof Error ? error.message : "Request failed."}));
          }
        });
      },
    },
  ],
});
