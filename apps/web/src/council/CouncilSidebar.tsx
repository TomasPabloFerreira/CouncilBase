import { Link, useLocation } from "@tanstack/react-router";
import { GitPullRequest, Settings } from "lucide-react";
import { T } from "gt-react";
import {
  SidebarContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "../components/ui/sidebar";

export function CouncilSidebar() {
  const path = useLocation({ select: (location) => location.pathname });
  const { setOpenMobile } = useSidebar();
  return (
    <>
      <SidebarHeader>
        <div className="flex items-center gap-2 py-2 pl-10 font-semibold">
          <img alt="" width={22} height={22} src="/councilbase.svg" />
          CouncilBase
        </div>
      </SidebarHeader>
      <SidebarContent>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              isActive={path === "/" || path === "/pull-requests"}
              render={<Link to="/" onClick={() => setOpenMobile(false)} />}
            >
              <GitPullRequest />
              <T>Review queue</T>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton
              isActive={path.startsWith("/settings")}
              render={<Link to="/settings" onClick={() => setOpenMobile(false)} />}
            >
              <Settings />
              <T>Settings</T>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarContent>
    </>
  );
}
