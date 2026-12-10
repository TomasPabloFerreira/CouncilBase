import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { dispatch, RequestError } from "./dispatch.ts";

const handler = Effect.gen(function* () {
  const req = yield* HttpServerRequest.HttpServerRequest;
  if (req.method === "POST" && req.headers.origin !== undefined) {
    const origin = URL.canParse(req.headers.origin) ? new URL(req.headers.origin) : null;
    if (
      !origin ||
      !["http:", "https:"].includes(origin.protocol) ||
      origin.host !== req.headers.host
    ) {
      return HttpServerResponse.empty({ status: 403 });
    }
  }
  const input =
    req.method === "POST" ? yield* req.json.pipe(Effect.orElseSucceed(() => null)) : null;
  const result = yield* Effect.tryPromise(() =>
    dispatch(new URL(req.url, "http://localhost"), req.headers.authorization, input),
  ).pipe(
    Effect.catch((error) => {
      const cause = error.cause;
      return Effect.succeed({
        status: cause instanceof RequestError ? cause.status : 400,
        data: { error: cause instanceof Error ? cause.message : "Review request failed." },
      });
    }),
  );
  if (result.status === 202) return HttpServerResponse.empty({ status: 202 });
  return HttpServerResponse.jsonUnsafe(result.data, {
    status: result.status,
    headers: { "cache-control": "no-store" },
  });
});

export const councilRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/api/council/pulls", handler),
  HttpRouter.add("GET", "/api/council/recent-pulls", handler),
  HttpRouter.add("GET", "/api/council/user", handler),
  HttpRouter.add("GET", "/api/council/gh", handler),
  HttpRouter.add("GET", "/api/council/pull", handler),
  HttpRouter.add("GET", "/api/council/thread", handler),
  HttpRouter.add("POST", "/api/council/mcp", handler),
);
