import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_chat/new")({
  beforeLoad: () => {
    throw redirect({ to: "/", replace: true });
  },
});
