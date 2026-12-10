import { createFileRoute } from "@tanstack/react-router";
import { CouncilBase } from "../council/CouncilBase";

export const Route = createFileRoute("/_chat/")({ component: CouncilBase });
