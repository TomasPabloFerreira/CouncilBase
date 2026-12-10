import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { COUNCILBASE_DESKTOP_ICONS } from "./brand-assets.ts";
import { encodePngIco, WINDOWS_ICON_SIZES } from "./icon-export.ts";

export function renderCouncilBaseIcons(repositoryRoot: string) {
  const source = join(repositoryRoot, "apps/web/public/councilbase.svg");
  const render = (size: number, inset = 0) =>
    execFileSync("rsvg-convert", [
      "--width",
      String(size - 2 * inset),
      "--height",
      String(size - 2 * inset),
      "--page-width",
      String(size),
      "--page-height",
      String(size),
      "--left",
      String(inset),
      "--top",
      String(inset),
      source,
    ]);
  const ico = encodePngIco(WINDOWS_ICON_SIZES.map((size) => ({ size, contents: render(size) })));
  return new Map<string, Buffer>([
    [COUNCILBASE_DESKTOP_ICONS.macIconPng, render(1024, 100)],
    [COUNCILBASE_DESKTOP_ICONS.linuxIconPng, render(1024)],
    [COUNCILBASE_DESKTOP_ICONS.windowsIconIco, ico],
    ["apps/web/public/favicon-16x16.png", render(16)],
    ["apps/web/public/favicon-32x32.png", render(32)],
    ["apps/web/public/apple-touch-icon.png", render(180)],
    ["apps/web/public/icon-192x192.png", render(192)],
    ["apps/web/public/icon-512x512.png", render(512)],
  ]);
}
