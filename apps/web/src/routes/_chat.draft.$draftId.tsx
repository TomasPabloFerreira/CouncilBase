import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_chat/draft/$draftId")({
  beforeLoad: () => {
    throw redirect({ to: "/", replace: true });
  },
});
